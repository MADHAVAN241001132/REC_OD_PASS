-- Migration 0075: Semester VI Schema Support
-- 1. Allow nullable email on profiles & faculty (for Guest Lecturer IT36 with intentionally blank email)
-- 2. Add schedule_key support for flexible student-specific timetable & subject allocations
-- 3. Update verify_identifier_for_login, get_student_personal_timetable, v_faculty_timetable,
--    get_faculty_timetable_approved_ods, and add get_timetable_session_students RPC.

alter table public.profiles alter column email drop not null;
alter table public.faculty alter column email drop not null;

alter table public.subject_offerings add column if not exists schedule_key text;
alter table public.subject_offerings alter column class_id drop not null;
alter table public.subject_offerings drop constraint if exists subject_offerings_subject_id_class_id_student_group_key;
do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'subject_offerings_subject_schedule_group_key'
  ) then
    alter table public.subject_offerings
      add constraint subject_offerings_subject_schedule_group_key unique (subject_id, schedule_key, student_group);
  end if;
end $$;
alter table public.faculty_subject_assignments add column if not exists schedule_key text;
alter table public.student_subject_assignments add column if not exists schedule_key text;
alter table public.class_timetable alter column class_id drop not null;

create index if not exists idx_subject_offerings_schedule_key on public.subject_offerings(schedule_key);
create index if not exists idx_fsa_schedule_key on public.faculty_subject_assignments(schedule_key);
create index if not exists idx_ssa_schedule_key on public.student_subject_assignments(schedule_key);
create index if not exists idx_ct_allocation_id on public.class_timetable(allocation_id);

-- Update verify_identifier_for_login to fall back to auth.users.email when profiles.email is NULL/blank
create or replace function public.verify_identifier_for_login(
  p_identifier text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_norm text := lower(trim(coalesce(p_identifier, '')));
  v_user_id uuid;
  v_email text;
  v_enc_pw text;
  v_is_active boolean;
  v_must_change boolean;
  v_rl public.auth_rate_limits%rowtype;
begin
  if char_length(v_norm) = 0 or char_length(coalesce(p_password, '')) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Invalid credentials.');
  end if;

  select * into v_rl
  from public.auth_rate_limits
  where scope = 'login_rpc' and rate_key = v_norm;

  if found and v_rl.blocked_until is not null and v_rl.blocked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'Too many login attempts. Please wait 15 minutes and try again.');
  end if;

  select li.user_id into v_user_id
  from public.login_identifiers li
  where li.normalized_value = v_norm
  limit 1;

  if v_user_id is not null then
    select coalesce(nullif(trim(p.email), ''), u.email), p.is_active, p.must_change_password, u.encrypted_password
    into v_email, v_is_active, v_must_change, v_enc_pw
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = v_user_id;
  end if;

  if v_user_id is null or v_enc_pw is null or extensions.crypt(p_password, v_enc_pw) <> v_enc_pw then
    insert into public.auth_rate_limits (scope, rate_key, attempt_count, window_started_at, blocked_until)
    values ('login_rpc', v_norm, 1, now(), null)
    on conflict (scope, rate_key) do update set
      attempt_count = case
        when auth_rate_limits.window_started_at < now() - interval '15 minutes' then 1
        else auth_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when auth_rate_limits.window_started_at < now() - interval '15 minutes' then now()
        else auth_rate_limits.window_started_at
      end,
      blocked_until = case
        when auth_rate_limits.window_started_at >= now() - interval '15 minutes'
          and auth_rate_limits.attempt_count + 1 >= 10
        then now() + interval '15 minutes'
        else null
      end;

    return jsonb_build_object('ok', false, 'error', 'Invalid credentials.');
  end if;

  if not coalesce(v_is_active, false) then
    return jsonb_build_object('ok', false, 'error', 'Your account is deactivated. Contact the administrator.');
  end if;

  delete from public.auth_rate_limits where scope = 'login_rpc' and rate_key = v_norm;

  return jsonb_build_object(
    'ok', true,
    'email', v_email,
    'must_change_password', v_must_change
  );
end;
$$;

revoke all on function public.verify_identifier_for_login(text, text) from public;
grant execute on function public.verify_identifier_for_login(text, text) to anon, authenticated;

-- Update v_faculty_timetable to use LEFT JOIN classes and expose schedule_key / teaching_group / session_type
drop view if exists public.v_faculty_timetable;
create or replace view public.v_faculty_timetable as
select
  ct.id as class_timetable_id,
  ct.timetable_version_id,
  tv.version_number,
  tv.version_label,
  tv.effective_from,
  tv.effective_to,
  tv.status as version_status,
  ct.department_id,
  d.name as department_name,
  ct.academic_year_id,
  ct.semester_id,
  ct.year_of_study,
  ct.class_id,
  c.section,
  coalesce(c.display_name, ct.teaching_group, 'Flexible Group') as class_name,
  ct.day_of_week,
  ct.period_number,
  ct.start_time,
  ct.end_time,
  ct.subject_id,
  s.subject_code,
  s.subject_name,
  ct.faculty_id,
  f.full_name as faculty_name,
  f.staff_id,
  ct.student_group,
  ct.room_code,
  ct.session_type,
  ct.teaching_group,
  ct.allocation_id as schedule_key
from public.class_timetable ct
join public.timetable_versions tv on tv.id = ct.timetable_version_id
left join public.classes c on c.id = ct.class_id
join public.departments d on d.id = ct.department_id
join public.subjects s on s.id = ct.subject_id
left join public.faculty f on f.id = ct.faculty_id;

-- Update get_student_personal_timetable to join accurately via schedule_key + batch
create or replace function public.get_student_personal_timetable(p_student_id uuid)
returns table (
  id uuid,
  timetable_version_id uuid,
  department_id uuid,
  academic_year_id uuid,
  semester_id uuid,
  year_of_study integer,
  class_id uuid,
  day_of_week integer,
  period_number integer,
  start_time time,
  end_time time,
  subject_id uuid,
  subject_offering_id uuid,
  faculty_id uuid,
  student_group text,
  room_code text,
  session_type text,
  teaching_group text,
  allocation_id text,
  building_block text,
  subject_code text,
  subject_name text,
  faculty_name text,
  class_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select distinct
    ct.id,
    ct.timetable_version_id,
    ct.department_id,
    ct.academic_year_id,
    ct.semester_id,
    ct.year_of_study,
    ct.class_id,
    ct.day_of_week,
    ct.period_number,
    ct.start_time,
    ct.end_time,
    ct.subject_id,
    ct.subject_offering_id,
    ct.faculty_id,
    ct.student_group,
    ct.room_code,
    ct.session_type,
    ct.teaching_group,
    ct.allocation_id,
    ct.building_block,
    sub.subject_code,
    sub.subject_name,
    fac.full_name as faculty_name,
    coalesce(cls.display_name, ct.teaching_group, 'Flexible Group') as class_name
  from public.student_subject_assignments ssa
  join public.subject_offerings so on so.id = ssa.subject_offering_id and so.is_active = true
  join public.faculty_subject_assignments fsa
    on fsa.subject_offering_id = so.id
   and fsa.academic_year_id = ssa.academic_year_id
   and fsa.semester_id = ssa.semester_id
   and fsa.is_active = true
  join public.class_timetable ct
    on ct.subject_id = so.subject_id
   and ct.faculty_id = fsa.faculty_id
   and ct.academic_year_id = ssa.academic_year_id
   and ct.semester_id = ssa.semester_id
   and (
     ct.allocation_id is null
     or ssa.schedule_key is null
     or ct.allocation_id = ssa.schedule_key
   )
   and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
  join public.timetable_versions tv
    on tv.id = ct.timetable_version_id
   and tv.status = 'published'
  join public.subjects sub on sub.id = ct.subject_id
  left join public.faculty fac on fac.id = ct.faculty_id
  left join public.classes cls on cls.id = ct.class_id
  where ssa.student_id = p_student_id
    and ssa.is_active = true
  order by ct.day_of_week, ct.start_time, sub.subject_code;
$$;

-- Update get_faculty_timetable_approved_ods to also respect schedule_key when present
create or replace function public.get_faculty_timetable_approved_ods(p_faculty_id uuid default null)
returns table (
  class_timetable_id uuid,
  day_of_week integer,
  period_number integer,
  session_start_time time,
  session_end_time time,
  subject_id uuid,
  subject_code text,
  subject_name text,
  class_id uuid,
  class_name text,
  student_id uuid,
  student_name text,
  roll_no text,
  od_record_id uuid,
  event_or_reason text,
  od_type text,
  application_category text,
  od_start_date date,
  od_end_date date,
  od_start_time time,
  od_end_time time,
  pass_id text,
  pass_record_id uuid,
  verification_token text,
  hod_approved_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_faculty_id uuid;
begin
  if public.is_admin() and p_faculty_id is not null then
    v_faculty_id := p_faculty_id;
  else
    select f.id into v_faculty_id
    from public.faculty f
    where f.user_id = auth.uid()
    limit 1;
  end if;

  if v_faculty_id is null then
    return;
  end if;

  return query
  select distinct on (ct.id, o.id, s.id)
    ct.id as class_timetable_id,
    ct.day_of_week,
    ct.period_number,
    ct.start_time as session_start_time,
    ct.end_time as session_end_time,
    ct.subject_id,
    sub.subject_code,
    sub.subject_name,
    coalesce(s.class_id, ct.class_id) as class_id,
    coalesce(scls.display_name, ccls.display_name, ct.teaching_group, 'Section') as class_name,
    s.id as student_id,
    s.full_name as student_name,
    s.roll_no,
    o.id as od_record_id,
    coalesce(nullif(trim(o.event_or_activity_name), ''), o.reason) as event_or_reason,
    o.od_type::text,
    o.application_category::text,
    o.start_date as od_start_date,
    o.end_date as od_end_date,
    o.start_time as od_start_time,
    o.end_time as od_end_time,
    op.pass_id,
    op.id as pass_record_id,
    op.verification_token,
    o.hod_approved_at
  from public.class_timetable ct
  join public.timetable_versions tv
    on tv.id = ct.timetable_version_id
   and tv.status = 'published'
  join public.subjects sub
    on sub.id = ct.subject_id
  join public.subject_offerings so
    on so.subject_id = ct.subject_id
   and so.is_active = true
  join public.faculty_subject_assignments fsa
    on fsa.subject_offering_id = so.id
   and fsa.faculty_id = ct.faculty_id
   and fsa.academic_year_id = ct.academic_year_id
   and fsa.semester_id = ct.semester_id
   and fsa.is_active = true
  join public.student_subject_assignments ssa
    on ssa.subject_offering_id = so.id
   and ssa.academic_year_id = ct.academic_year_id
   and ssa.semester_id = ct.semester_id
   and ssa.is_active = true
   and (ct.allocation_id is null or ssa.schedule_key is null or ct.allocation_id = ssa.schedule_key)
   and (ct.student_group = 'ALL' or ct.student_group = ssa.student_group)
  join public.students s
    on s.id = ssa.student_id
   and s.is_active = true
  left join public.classes scls on scls.id = s.class_id
  left join public.classes ccls on ccls.id = ct.class_id
  join public.od_records o
    on o.student_id = s.id
   and o.status = 'hod_approved'
  join public.od_passes op
    on op.od_record_id = o.id
   and op.is_revoked = false
  where ct.faculty_id = v_faculty_id
  order by ct.id, o.id, s.id, op.issued_at desc;
end;
$$;

-- RPC to fetch enrolled students for one or more schedule_keys (for Faculty timetable session modal)
create or replace function public.get_timetable_session_students(
  p_schedule_keys text[],
  p_student_group text default 'ALL'
)
returns table (
  student_id uuid,
  register_number text,
  roll_no text,
  full_name text,
  section text,
  class_name text,
  student_group text,
  schedule_key text
)
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (s.id)
    s.id as student_id,
    coalesce(s.register_no, s.roll_no) as register_number,
    s.roll_no,
    s.full_name,
    c.section,
    c.display_name as class_name,
    ssa.student_group,
    ssa.schedule_key
  from public.student_subject_assignments ssa
  join public.students s on s.id = ssa.student_id and s.is_active = true
  left join public.classes c on c.id = s.class_id
  where ssa.is_active = true
    and ssa.schedule_key = any(p_schedule_keys)
    and (p_student_group = 'ALL' or ssa.student_group = p_student_group)
  order by s.id, s.roll_no;
$$;

revoke all on function public.get_timetable_session_students(text[], text) from public;
grant execute on function public.get_timetable_session_students(text[], text) to authenticated;
