-- Migration 0046: Comprehensive Enhancements (Avatars, Event Posters, Withdrawal/Conflict Rules,
-- Global Authorized Revocation, Reviewer Identity Resolution RPC, Controlled Bulk Proof Exception).

-- 1. Profile Avatar & Storage Buckets
alter table public.profiles
  add column if not exists avatar_url text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('profile-avatars', 'profile-avatars', false, 2097152, array['image/png', 'image/jpeg', 'image/webp']),
  ('event-posters', 'event-posters', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "profile_avatars_read_all_auth" on storage.objects;
create policy "profile_avatars_read_all_auth"
on storage.objects for select to authenticated
using (bucket_id = 'profile-avatars');

drop policy if exists "profile_avatars_own_write" on storage.objects;
create policy "profile_avatars_own_write"
on storage.objects for all to authenticated
using (
  bucket_id = 'profile-avatars'
  and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
)
with check (
  bucket_id = 'profile-avatars'
  and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
);

drop policy if exists "event_posters_read_all_auth" on storage.objects;
create policy "event_posters_read_all_auth"
on storage.objects for select to authenticated
using (bucket_id = 'event-posters');

drop policy if exists "event_posters_eh_admin_write" on storage.objects;
create policy "event_posters_eh_admin_write"
on storage.objects for all to authenticated
using (
  bucket_id = 'event-posters'
  and (public.is_admin() or public.has_role('event_head'))
)
with check (
  bucket_id = 'event-posters'
  and (public.is_admin() or public.has_role('event_head'))
);

-- 2. Pass Revocations role tracking + Event Participant registration_source
alter table public.pass_revocations
  add column if not exists revoked_role text;

alter table public.event_participants
  add column if not exists registration_source text not null default 'student_self'
    check (registration_source in ('student_self', 'event_head_added'));

-- 3. Year-Semester Pair Validator (1->1,2; 2->3,4; 3->5,6; 4->7,8)
create or replace function public.is_valid_year_semester(p_year integer, p_semester integer)
returns boolean
language sql
immutable
as $$
  select case p_year
    when 1 then p_semester in (1, 2)
    when 2 then p_semester in (3, 4)
    when 3 then p_semester in (5, 6)
    when 4 then p_semester in (7, 8)
    else false
  end;
$$;

-- 4. Backfill missing actor IDs on historical od_records from od_approvals
update public.od_records o
set class_incharge_id = coalesce(o.class_incharge_id, (
      select a.actor_id from public.od_approvals a
      where a.od_record_id = o.id and a.actor_role in ('class_incharge', 'class_admin')
      order by a.created_at desc limit 1
    )),
    mentor_id = coalesce(o.mentor_id, (
      select a.actor_id from public.od_approvals a
      where a.od_record_id = o.id and a.actor_role = 'mentor'
      order by a.created_at desc limit 1
    )),
    ahod_id = coalesce(o.ahod_id, (
      select a.actor_id from public.od_approvals a
      where a.od_record_id = o.id and a.actor_role in ('ahod', 'department_head')
      order by a.created_at desc limit 1
    )),
    hod_id = coalesce(o.hod_id, (
      select a.actor_id from public.od_approvals a
      where a.od_record_id = o.id and a.actor_role = 'hod'
      order by a.created_at desc limit 1
    )),
    event_head_verified_by = coalesce(o.event_head_verified_by, (
      select a.actor_id from public.od_approvals a
      where a.od_record_id = o.id and a.actor_role = 'event_head'
      order by a.created_at desc limit 1
    ));

-- 5. Authoritative SECURITY DEFINER Reviewer Identity Resolution RPC (never returns false "Unassigned" due to RLS)
create or replace function public.get_od_reviewer_details(p_od_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_ci_name text;
  v_mentor_name text;
  v_ahod_name text;
  v_hod_name text;
  v_eh_name text;
  v_rev_name text;
  v_rev_role text;
  v_rev_reason text;
  v_rev_at timestamptz;
  v_pass_hod_name text;
begin
  select * into v_od from public.od_records where id = p_od_id;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  -- Class Incharge: acting -> approval log -> active class assignment
  select p.full_name into v_ci_name
  from public.profiles p
  where p.id = coalesce(
    v_od.class_incharge_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role in ('class_incharge','class_admin') order by a.created_at desc limit 1),
    (select caa.user_id from public.class_admin_assignments caa where caa.class_id = v_od.class_id and caa.is_active = true order by caa.created_at desc limit 1)
  );

  -- Mentor: acting -> approval log -> active mentor assignment
  select p.full_name into v_mentor_name
  from public.profiles p
  where p.id = coalesce(
    v_od.mentor_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'mentor' order by a.created_at desc limit 1),
    (select ma.mentor_user_id from public.mentor_assignments ma where ma.student_id = v_od.student_id and ma.is_active = true order by ma.created_at desc limit 1)
  );

  -- AHOD: acting -> approval log -> active department AHOD
  select p.full_name into v_ahod_name
  from public.profiles p
  where p.id = coalesce(
    v_od.ahod_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role in ('ahod','department_head') order by a.created_at desc limit 1),
    (select daa.user_id from public.department_authority_assignments daa where daa.department_id = v_od.department_id and daa.authority_role in ('ahod','department_head') and daa.is_active = true order by daa.created_at desc limit 1)
  );

  -- HOD: pass snapshot -> acting -> approval log -> active department HOD
  select hod_name into v_pass_hod_name from public.od_passes where od_record_id = v_od.id limit 1;
  select p.full_name into v_hod_name
  from public.profiles p
  where p.id = coalesce(
    v_od.hod_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'hod' order by a.created_at desc limit 1),
    (select daa.user_id from public.department_authority_assignments daa where daa.department_id = v_od.department_id and daa.authority_role = 'hod' and daa.is_active = true order by daa.created_at desc limit 1)
  );
  v_hod_name := coalesce(nullif(v_pass_hod_name, ''), v_hod_name);

  -- Event Head: verified_by -> event_head_id -> linked event.event_head_id -> active event_head user
  select p.full_name into v_eh_name
  from public.profiles p
  where p.id = coalesce(
    v_od.event_head_verified_by,
    v_od.event_head_id,
    (select e.event_head_id from public.events e where e.id = v_od.event_id limit 1),
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'event_head' order by a.created_at desc limit 1)
  );

  -- Revocation details if revoked
  select p.full_name, coalesce(pr.revoked_role, 'authority'), pr.revocation_reason, pr.revoked_at
  into v_rev_name, v_rev_role, v_rev_reason, v_rev_at
  from public.pass_revocations pr
  left join public.profiles p on p.id = pr.revoked_by
  where pr.od_record_id = v_od.id
  order by pr.revoked_at desc
  limit 1;

  return jsonb_build_object(
    'found', true,
    'ci_name', v_ci_name,
    'mentor_name', v_mentor_name,
    'ahod_name', v_ahod_name,
    'hod_name', v_hod_name,
    'event_head_name', v_eh_name,
    'revoked_by_name', v_rev_name,
    'revoked_by_role', v_rev_role,
    'revocation_reason', v_rev_reason,
    'revoked_at', v_rev_at
  );
end;
$$;

revoke all on function public.get_od_reviewer_details(uuid) from public;
grant execute on function public.get_od_reviewer_details(uuid) to authenticated;

-- 6. Event Participant Conflict Helper + Updated Student Registration/Withdrawal + Event Head Add/Remove
create or replace function public.check_student_event_conflict(
  p_student_id uuid,
  p_event_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_hit record;
begin
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    return jsonb_build_object('conflict', false);
  end if;

  select e.id, e.event_name, e.start_date, e.end_date, e.start_time, e.end_time
  into v_hit
  from public.event_participants ep
  join public.events e on e.id = ep.event_id
  where ep.student_id = p_student_id
    and ep.event_id <> p_event_id
    and ep.registration_status = 'registered'
    and e.status not in ('cancelled', 'completed', 'submission_revoked')
    and e.start_date <= v_ev.end_date
    and e.end_date >= v_ev.start_date
    and e.start_time < v_ev.end_time
    and e.end_time > v_ev.start_time
  limit 1;

  if found then
    return jsonb_build_object(
      'conflict', true,
      'conflicting_event_id', v_hit.id,
      'conflicting_event_name', v_hit.event_name,
      'conflicting_dates', format('%s to %s', v_hit.start_date, v_hit.end_date),
      'conflicting_time', format('%s - %s', v_hit.start_time, v_hit.end_time)
    );
  end if;

  return jsonb_build_object('conflict', false);
end;
$$;

create or replace function public.student_register_for_event(p_event_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_event public.events%rowtype;
  v_conflict jsonb;
  v_part_id uuid;
begin
  if not public.has_role('student') then
    raise exception 'Student authorization required.';
  end if;

  select * into v_student from public.students where user_id = auth.uid() and is_active = true limit 1;
  if not found then raise exception 'Active student profile not found.'; end if;

  select * into v_event from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_event.status not in ('published', 'registration_open') then
    raise exception 'Registrations are not open for this event.';
  end if;

  v_conflict := public.check_student_event_conflict(v_student.id, p_event_id);
  if (v_conflict->>'conflict')::boolean then
    raise exception 'Schedule conflict with existing event "%" (% | %)',
      v_conflict->>'conflicting_event_name',
      v_conflict->>'conflicting_dates',
      v_conflict->>'conflicting_time';
  end if;

  insert into public.event_participants (
    event_id, student_id, registration_status, registration_source, registered_by, status
  ) values (
    p_event_id, v_student.id, 'registered', 'student_self', auth.uid(), 'registered'
  )
  on conflict (event_id, student_id) do update
  set registration_status = 'registered',
      registration_source = 'student_self',
      withdrawn_at = null
  returning id into v_part_id;

  return v_part_id;
end;
$$;

create or replace function public.student_withdraw_from_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_part public.event_participants%rowtype;
begin
  if not public.has_role('student') then
    raise exception 'Student authorization required.';
  end if;

  select * into v_student from public.students where user_id = auth.uid() limit 1;
  select * into v_part from public.event_participants
  where event_id = p_event_id and student_id = v_student.id;
  if not found then
    raise exception 'Registration record not found.';
  end if;

  if v_part.registration_source = 'event_head_added' then
    raise exception 'You were added to this event by the Event Head and cannot withdraw independently. Contact the Event Head.';
  end if;
  if v_part.od_pass_id is not null then
    raise exception 'Cannot withdraw after OD pass issuance. Request authorized revocation instead.';
  end if;

  update public.event_participants
  set registration_status = 'withdrawn',
      withdrawn_at = now()
  where id = v_part.id;
end;
$$;

create or replace function public.event_head_add_participants(
  p_event_id uuid,
  p_student_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_sid uuid;
  v_stu public.students%rowtype;
  v_conflict jsonb;
  v_added integer := 0;
  v_conflicts jsonb := '[]'::jsonb;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'Unauthorized: You do not own this event.';
  end if;

  foreach v_sid in array p_student_ids
  loop
    select * into v_stu from public.students where id = v_sid;
    continue when not found;

    v_conflict := public.check_student_event_conflict(v_sid, p_event_id);
    if (v_conflict->>'conflict')::boolean then
      v_conflicts := v_conflicts || jsonb_build_object(
        'student_id', v_sid,
        'student_name', v_stu.full_name,
        'roll_no', v_stu.roll_no,
        'conflicting_event_name', v_conflict->>'conflicting_event_name',
        'conflicting_dates', v_conflict->>'conflicting_dates',
        'conflicting_time', v_conflict->>'conflicting_time'
      );
    else
      insert into public.event_participants (
        event_id, student_id, registration_status, registration_source, registered_by, status
      ) values (
        p_event_id, v_sid, 'registered', 'event_head_added', auth.uid(), 'registered'
      )
      on conflict (event_id, student_id) do update
      set registration_status = 'registered',
          registration_source = 'event_head_added',
          registered_by = auth.uid(),
          withdrawn_at = null;
      v_added := v_added + 1;
    end if;
  end loop;

  return jsonb_build_object('added_count', v_added, 'conflicts', v_conflicts);
end;
$$;

create or replace function public.event_head_remove_participant(
  p_event_id uuid,
  p_participant_id uuid,
  p_reason text default 'Removed by Event Head'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_part public.event_participants%rowtype;
  v_stu public.students%rowtype;
begin
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found or (v_ev.event_head_id <> auth.uid() and not public.is_admin()) then
    raise exception 'Unauthorized event access.';
  end if;

  select * into v_part from public.event_participants where id = p_participant_id and event_id = p_event_id;
  if not found then raise exception 'Participant not found.'; end if;

  -- If OD pass already issued, revoke pass & record cleanly
  if v_part.od_pass_id is not null then
    update public.od_passes set is_revoked = true, revoked_at = now() where id = v_part.od_pass_id and is_revoked = false;
    update public.faculty_od_notifications set is_valid = false, invalidation_reason = 'Event participant removed: ' || coalesce(p_reason, 'Removed by Event Head') where od_pass_id = v_part.od_pass_id;
    insert into public.pass_revocations (od_pass_id, od_record_id, revoked_by, revoked_role, revocation_reason)
    values (v_part.od_pass_id, v_part.od_record_id, auth.uid(), 'event_head', coalesce(nullif(trim(p_reason), ''), 'Participant removed by Event Head'));
  end if;
  if v_part.od_record_id is not null then
    update public.od_records set status = 'revoked' where id = v_part.od_record_id;
  end if;

  update public.event_participants
  set registration_status = 'withdrawn',
      withdrawn_at = now()
  where id = v_part.id;

  select * into v_stu from public.students where id = v_part.student_id;
  if v_stu.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_stu.user_id, 'event_status', 'Removed from Event Roster',
      format('You were removed from "%s" by the Event Head: %s', v_ev.event_name, coalesce(nullif(trim(p_reason), ''), 'Administrative update')),
      '/student/events', 'events', v_ev.id
    );
  end if;
end;
$$;

-- 7. Global Authorized OD Revocation (CI, Mentor, AHOD, HOD, Event Head, Admin)
create or replace function public.revoke_od_record_authorized(
  p_od_record_id uuid,
  p_reason text,
  p_acting_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_pass public.od_passes%rowtype;
  v_student public.students%rowtype;
  v_role text := lower(trim(coalesce(p_acting_role, public.current_user_role()::text)));
  v_authorized boolean := false;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) < 10 then
    raise exception 'Revocation reason must be at least 10 characters.';
  end if;

  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;
  if v_od.status = 'revoked' then
    raise exception 'This OD application has already been revoked.';
  end if;

  if public.is_admin() then
    v_authorized := true;
    v_role := coalesce(nullif(v_role, ''), 'admin');
  elsif v_role = 'hod' and public.has_role('hod') then
    v_authorized := exists (
      select 1 from public.department_authority_assignments daa
      where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
        and daa.authority_role = 'hod' and daa.is_active = true
    );
  elsif v_role in ('ahod', 'department_head') and public.has_role('ahod') then
    v_authorized := exists (
      select 1 from public.department_authority_assignments daa
      where daa.user_id = auth.uid() and daa.department_id = v_od.department_id
        and daa.authority_role in ('ahod', 'department_head') and daa.is_active = true
    );
  elsif v_role = 'class_incharge' and public.has_role('class_incharge') then
    v_authorized := public.is_class_admin_for(v_od.class_id);
  elsif v_role = 'mentor' and public.has_role('mentor') then
    v_authorized := exists (
      select 1 from public.mentor_assignments ma
      where ma.student_id = v_od.student_id and ma.mentor_user_id = auth.uid() and ma.is_active = true
    );
  elsif v_role = 'event_head' and public.has_role('event_head') then
    v_authorized := (
      v_od.event_head_id = auth.uid()
      or v_od.event_head_verified_by = auth.uid()
      or v_od.application_category = 'retrospective'
      or exists (select 1 from public.events e where e.id = v_od.event_id and e.event_head_id = auth.uid())
    );
  end if;

  if not v_authorized then
    raise exception 'Unauthorized: You do not have revocation authority for this OD application.';
  end if;

  select * into v_pass from public.od_passes where od_record_id = v_od.id limit 1;
  if found and not v_pass.is_revoked then
    update public.od_passes set is_revoked = true, revoked_at = now() where id = v_pass.id;
    update public.faculty_od_notifications
    set is_valid = false, invalidation_reason = format('Revoked by %s: %s', upper(v_role), v_reason)
    where od_pass_id = v_pass.id;
  end if;

  update public.od_records set status = 'revoked' where id = v_od.id;

  insert into public.pass_revocations (od_pass_id, od_record_id, revoked_by, revoked_role, revocation_reason)
  values (v_pass.id, v_od.id, auth.uid(), v_role, v_reason);

  select * into v_student from public.students where id = v_od.student_id;
  if v_student.user_id is not null then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_student.user_id, 'pass_revoked', 'OD Application / Pass Revoked',
      format('Your OD "%s"%s was revoked by %s: %s',
        v_od.event_or_activity_name,
        case when v_pass.pass_id is not null then ' (' || v_pass.pass_id || ')' else '' end,
        upper(v_role),
        v_reason
      ),
      '/student/records', 'od_records', v_od.id
    );
  end if;

  perform public.write_audit_log(
    auth.uid(), v_role, 'revoke_od_authorized', 'od_records', v_od.id,
    jsonb_build_object('status', v_od.status), jsonb_build_object('status', 'revoked', 'pass_id', v_pass.pass_id), v_reason
  );

  return jsonb_build_object('od_record_id', v_od.id, 'pass_id', v_pass.pass_id, 'status', 'revoked');
end;
$$;

-- 8. Intelligent Bulk Decision with Controlled Proof-Review Exception
create or replace function public.bulk_decide_od_records_v2(
  p_od_ids uuid[],
  p_role text,
  p_decision text,
  p_remarks text default null,
  p_allow_unreviewed_exception boolean default false,
  p_exception_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_od public.od_records%rowtype;
  v_succeeded integer := 0;
  v_failed integer := 0;
  v_errors jsonb := '[]'::jsonb;
  v_err text;
  v_att_id uuid;
  v_sig public.hod_signatures%rowtype;
  v_student public.students%rowtype;
  v_dept public.departments%rowtype;
  v_hod_profile public.profiles%rowtype;
  v_pass_id text;
  v_token text;
  v_ref text;
  v_pass_uuid uuid;
  v_seq integer;
begin
  if p_allow_unreviewed_exception then
    if p_decision <> 'approve' then
      raise exception 'Controlled proof-review exception applies only to event-based bulk approvals.';
    end if;
    if char_length(trim(coalesce(p_exception_reason, p_remarks, ''))) < 10 then
      raise exception 'Explicit confirmation reason (min 10 chars) is required for bulk approval.';
    end if;
  end if;

  foreach v_id in array p_od_ids
  loop
    begin
      select * into v_od from public.od_records where id = v_id;
      if not found then raise exception 'OD record not found'; end if;

      if not p_allow_unreviewed_exception then
        perform public.require_proof_reviewed(v_id);
      end if;
      perform public.check_separation_of_duties(v_id, p_role);

      if p_allow_unreviewed_exception then
        -- Controlled exception: temporarily bypass require_proof_reviewed WITHOUT inserting fake proof_view_logs
        -- Perform stage transition directly with strict role & stage verification + audit log of exception
        if p_role = 'class_incharge' then
          if not public.has_role('class_incharge') or (not public.is_class_admin_for(v_od.class_id) and not public.is_admin()) then
            raise exception 'Unauthorized Class Incharge';
          end if;
          if v_od.status <> 'pending_class_incharge' then raise exception 'Not pending Class Incharge'; end if;
          update public.od_records set status = 'pending_mentor', class_incharge_id = auth.uid(), class_incharge_approved_at = now() where id = v_id;
          insert into public.od_approvals (od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks)
          values (v_id, v_od.current_revision, auth.uid(), 'class_incharge', 'pending_class_incharge', 'pending_mentor', coalesce(p_remarks, p_exception_reason));
        elsif p_role = 'mentor' then
          if not public.has_role('mentor') then raise exception 'Unauthorized Mentor'; end if;
          if not exists (select 1 from public.mentor_assignments ma where ma.student_id = v_od.student_id and ma.mentor_user_id = auth.uid() and ma.is_active = true) and not public.is_admin() then
            raise exception 'Student not assigned as mentee';
          end if;
          if v_od.status <> 'pending_mentor' then raise exception 'Not pending Mentor'; end if;
          update public.od_records set status = 'pending_ahod', mentor_id = auth.uid(), mentor_approved_at = now() where id = v_id;
          insert into public.od_approvals (od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks)
          values (v_id, v_od.current_revision, auth.uid(), 'mentor', 'pending_mentor', 'pending_ahod', coalesce(p_remarks, p_exception_reason));
        elsif p_role = 'event_head' then
          if not public.has_role('event_head') then raise exception 'Unauthorized Event Head'; end if;
          if v_od.application_category <> 'retrospective' or v_od.status <> 'pending_event_head' then raise exception 'Not awaiting Event Head verification'; end if;
          update public.od_records set status = 'pending_ahod', event_head_verified_by = auth.uid(), event_head_verified_at = now() where id = v_id;
          insert into public.od_approvals (od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks)
          values (v_id, v_od.current_revision, auth.uid(), 'event_head', 'pending_event_head', 'pending_ahod', coalesce(p_remarks, p_exception_reason));
        elsif p_role = 'ahod' then
          if not public.has_role('ahod') then raise exception 'Unauthorized AHOD'; end if;
          if not exists (select 1 from public.department_authority_assignments daa where daa.user_id = auth.uid() and daa.department_id = v_od.department_id and daa.authority_role in ('ahod','department_head') and daa.is_active = true) and not public.is_admin() then
            raise exception 'Unauthorized department';
          end if;
          if v_od.status not in ('pending_ahod','pending_department') then raise exception 'Not pending AHOD'; end if;
          update public.od_records set status = 'pending_hod', ahod_id = auth.uid(), ahod_approved_at = now(), department_head_id = auth.uid(), department_approved_at = now() where id = v_id;
          insert into public.od_approvals (od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks)
          values (v_id, v_od.current_revision, auth.uid(), 'ahod', v_od.status, 'pending_hod', coalesce(p_remarks, p_exception_reason));
        elsif p_role = 'hod' then
          if not public.has_role('hod') then raise exception 'Unauthorized HOD'; end if;
          if not exists (select 1 from public.department_authority_assignments daa where daa.user_id = auth.uid() and daa.department_id = v_od.department_id and daa.authority_role = 'hod' and daa.is_active = true) and not public.is_admin() then
            raise exception 'Unauthorized department';
          end if;
          if v_od.status <> 'pending_hod' then raise exception 'Not pending HOD'; end if;
          select * into v_sig from public.hod_signatures where hod_user_id = auth.uid() and is_active = true order by version_number desc limit 1;
          if not found then raise exception 'Please configure your HOD Digital Signature first.'; end if;

          select * into v_student from public.students where id = v_od.student_id;
          select * into v_dept from public.departments where id = v_od.department_id;
          select * into v_hod_profile from public.profiles where id = auth.uid();

          v_seq := nextval('public.od_pass_seq');
          v_pass_id := format('OD-%s-%s-%s', extract(year from current_date)::int, coalesce(v_dept.code, 'REC'), lpad(v_seq::text, 4, '0'));
          v_token := encode(extensions.gen_random_bytes(24), 'hex');
          v_ref := format('REC-SIGN-%s-%s', to_char(now(), 'YYYYMMDD'), upper(substring(v_token from 1 for 8)));

          update public.od_records
          set status = 'hod_approved', hod_id = auth.uid(), hod_approved_at = now(),
              hod_signature_id = v_sig.id, hod_signature_version = v_sig.version_number,
              hod_designation = v_sig.designation, approval_reference = v_ref
          where id = v_id;

          insert into public.od_passes (
            pass_id, verification_token, od_record_id, student_id, department_id, academic_year_id,
            od_type, application_category, event_or_activity_name, reason,
            start_date, end_date, start_time, end_time, hod_id, hod_name, hod_letter_path,
            hod_signature_id, hod_signature_version, hod_designation, approval_reference
          ) values (
            v_pass_id, v_token, v_id, v_od.student_id, v_od.department_id, v_od.academic_year_id,
            v_od.od_type, v_od.application_category, v_od.event_or_activity_name, v_od.reason,
            v_od.start_date, v_od.end_date, v_od.start_time, v_od.end_time, auth.uid(),
            coalesce(v_hod_profile.full_name, 'HOD'), 'digital-signature:' || v_sig.storage_path,
            v_sig.id, v_sig.version_number, v_sig.designation, v_ref
          ) returning id into v_pass_uuid;

          insert into public.od_approvals (od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks)
          values (v_id, v_od.current_revision, auth.uid(), 'hod', 'pending_hod', 'hod_approved', coalesce(p_remarks, p_exception_reason));

          if v_student.user_id is not null then
            insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
            values (v_student.user_id, 'pass_issued', 'Digital OD Pass Issued',
              format('Your OD pass %s for "%s" is issued.', v_pass_id, v_od.event_or_activity_name),
              '/student/passes', 'od_passes', v_pass_uuid);
          end if;
        else
          raise exception 'Unsupported role %', p_role;
        end if;

        perform public.write_audit_log(
          auth.uid(), p_role, 'bulk_approve_proof_exception', 'od_records', v_id,
          jsonb_build_object('status', v_od.status),
          jsonb_build_object('exception', true, 'reason', coalesce(p_exception_reason, p_remarks)),
          coalesce(p_exception_reason, p_remarks)
        );
      else
        -- Standard strict path (proof already reviewed)
        if p_role = 'class_incharge' then
          perform public.class_incharge_decide_od(v_id, p_decision, p_remarks);
        elsif p_role = 'mentor' then
          perform public.mentor_decide_od(v_id, p_decision, p_remarks);
        elsif p_role = 'event_head' then
          perform public.event_head_verify_retrospective_od(v_id, p_decision, p_remarks);
        elsif p_role = 'ahod' then
          perform public.ahod_decide_od(v_id, p_decision, p_remarks);
        elsif p_role = 'hod' then
          if p_decision = 'approve' then
            perform public.hod_sign_and_approve_od(v_id, p_remarks);
          else
            perform public.hod_reject_od(v_id, p_remarks);
          end if;
        else
          raise exception 'Unsupported role %', p_role;
        end if;
      end if;

      v_succeeded := v_succeeded + 1;
    exception when others then
      v_failed := v_failed + 1;
      v_err := SQLERRM;
      v_errors := v_errors || jsonb_build_object('od_id', v_id, 'error', v_err);
    end;
  end loop;

  return jsonb_build_object(
    'succeeded', v_succeeded,
    'failed', v_failed,
    'errors', v_errors
  );
end;
$$;

revoke all on function public.student_register_for_event(uuid) from public;
grant execute on function public.student_register_for_event(uuid) to authenticated;
revoke all on function public.student_withdraw_from_event(uuid) from public;
grant execute on function public.student_withdraw_from_event(uuid) to authenticated;
revoke all on function public.event_head_add_participants(uuid, uuid[]) from public;
grant execute on function public.event_head_add_participants(uuid, uuid[]) to authenticated;
revoke all on function public.event_head_remove_participant(uuid, uuid, text) from public;
grant execute on function public.event_head_remove_participant(uuid, uuid, text) to authenticated;
revoke all on function public.revoke_od_record_authorized(uuid, text, text) from public;
grant execute on function public.revoke_od_record_authorized(uuid, text, text) to authenticated;
revoke all on function public.bulk_decide_od_records_v2(uuid[], text, text, text, boolean, text) from public;
grant execute on function public.bulk_decide_od_records_v2(uuid[], text, text, text, boolean, text) to authenticated;

