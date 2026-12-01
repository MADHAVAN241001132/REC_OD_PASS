-- Migration 0013: Smart Timetable-Based OD Notification Engine
-- Strict overlap: od_start < period_end AND od_end > period_start
-- overlap_start = greatest(od_start, period_start), overlap_end = least(od_end, period_end)

create table if not exists public.faculty_od_notifications (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  revision_number integer not null default 1,
  od_pass_id uuid not null references public.od_passes(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete restrict,
  faculty_id uuid not null references public.faculty(id) on delete restrict,
  department_id uuid not null references public.departments(id) on delete restrict,
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  semester_id uuid not null references public.semesters(id) on delete restrict,
  class_id uuid not null references public.classes(id) on delete restrict,
  subject_id uuid not null references public.subjects(id) on delete restrict,
  timetable_version_id uuid references public.timetable_versions(id) on delete set null,
  class_timetable_id uuid references public.class_timetable(id) on delete set null,
  od_date date not null,
  period_number integer not null,
  period_start time not null,
  period_end time not null,
  overlap_start time not null,
  overlap_end time not null,
  is_viewed boolean not null default false,
  viewed_at timestamptz,
  is_valid boolean not null default true,
  invalidation_reason text,
  created_at timestamptz not null default now(),
  -- Idempotency constraint preventing duplicate period notifications
  unique(od_record_id, revision_number, faculty_id, od_date, period_number, subject_id)
);

create table if not exists public.notification_generation_logs (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  od_pass_id uuid references public.od_passes(id) on delete set null,
  student_id uuid not null references public.students(id) on delete cascade,
  timetable_version_ids jsonb not null default '[]'::jsonb,
  matched_periods_count integer not null default 0,
  identified_faculty_count integer not null default 0,
  generated_notifications_count integer not null default 0,
  skipped_periods jsonb not null default '[]'::jsonb,
  missing_assignments jsonb not null default '[]'::jsonb,
  inactive_faculty_exclusions jsonb not null default '[]'::jsonb,
  missing_timetable_dates jsonb not null default '[]'::jsonb,
  duplicate_prevented_count integer not null default 0,
  processing_status public.notification_job_status not null default 'completed',
  error_message text,
  triggered_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  od_record_id uuid not null references public.od_records(id) on delete cascade,
  od_pass_id uuid references public.od_passes(id) on delete cascade,
  revision_number integer not null default 1,
  status public.notification_job_status not null default 'pending',
  attempt_count integer not null default 0,
  max_attempts integer not null default 5,
  last_error text,
  next_retry_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(od_record_id, revision_number)
);

create trigger trg_notification_jobs_updated_at
before update on public.notification_jobs
for each row execute function public.set_updated_at();

-- Core Smart Notification Engine Function (transaction-safe, idempotent)
create or replace function public.generate_faculty_od_notifications(
  p_od_record_id uuid,
  p_triggered_by uuid default auth.uid()
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_pass public.od_passes%rowtype;
  v_student public.students%rowtype;
  v_date date;
  v_cal public.academic_calendar%rowtype;
  v_dow integer;
  v_tv_id uuid;
  v_rec record;
  v_effective_faculty_id uuid;
  v_effective_subject_id uuid;
  v_effective_start time;
  v_effective_end time;
  v_faculty_active boolean;
  v_faculty_user_id uuid;
  v_faculty_name text;
  v_overlap_start time;
  v_overlap_end time;
  v_enrolled_match boolean;
  v_has_student_subjects boolean;
  v_matched integer := 0;
  v_generated integer := 0;
  v_dups integer := 0;
  v_tv_ids jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_missing_assign jsonb := '[]'::jsonb;
  v_inactive_excl jsonb := '[]'::jsonb;
  v_missing_tt jsonb := '[]'::jsonb;
  v_faculty_ids uuid[] := '{}';
  v_log_id uuid;
  v_inserted_id uuid;
  v_status public.notification_job_status := 'completed';
begin
  select * into v_od from public.od_records where id = p_od_record_id;
  if not found then
    raise exception 'OD record not found: %', p_od_record_id;
  end if;

  -- Strictly only generate after final HOD approval
  if v_od.status <> 'hod_approved' then
    raise exception 'Notifications can only be generated for hod_approved OD records (current: %)', v_od.status;
  end if;

  select * into v_pass from public.od_passes where od_record_id = v_od.id and is_revoked = false;
  if not found then
    raise exception 'Active OD pass not found for OD record %', v_od.id;
  end if;

  select * into v_student from public.students where id = v_od.student_id;

  -- Check if student has explicit subject mappings in this semester
  select exists (
    select 1 from public.student_subject_assignments ssa
    where ssa.student_id = v_student.id
      and ssa.academic_year_id = v_od.academic_year_id
      and (v_od.semester_id is null or ssa.semester_id = v_od.semester_id)
      and ssa.is_active = true
  ) into v_has_student_subjects;

  -- Iterate through every calendar date in [start_date, end_date]
  v_date := v_od.start_date;
  while v_date <= v_od.end_date loop
    -- 1. Check Academic Calendar
    select * into v_cal
    from public.academic_calendar
    where academic_year_id = v_od.academic_year_id
      and calendar_date = v_date;

    if found and v_cal.day_type = 'holiday' then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'date', v_date, 'reason', 'academic_holiday', 'title', coalesce(v_cal.title, 'Holiday')
      ));
      v_date := v_date + 1;
      continue;
    end if;

    if found and v_cal.day_type = 'special_working_day' and v_cal.day_order_override is not null then
      v_dow := v_cal.day_order_override;
    else
      -- ISO DOW: 1=Monday .. 6=Saturday, 7=Sunday
      v_dow := extract(isodow from v_date)::integer;
    end if;

    if v_dow = 7 then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'date', v_date, 'reason', 'sunday'
      ));
      v_date := v_date + 1;
      continue;
    end if;

    -- 2. Resolve published timetable version effective on v_date
    select tv.id into v_tv_id
    from public.timetable_versions tv
    where tv.class_id = coalesce(v_od.class_id, v_student.class_id)
      and tv.academic_year_id = v_od.academic_year_id
      and (v_od.semester_id is null or tv.semester_id = v_od.semester_id)
      and tv.status = 'published'
      and tv.effective_from <= v_date
      and (tv.effective_to is null or tv.effective_to >= v_date)
    order by tv.effective_from desc, tv.version_number desc
    limit 1;

    if v_tv_id is null then
      v_missing_tt := v_missing_tt || jsonb_build_array(jsonb_build_object(
        'date', v_date, 'class_id', coalesce(v_od.class_id, v_student.class_id)
      ));
      v_status := 'partial_warning';
      v_date := v_date + 1;
      continue;
    end if;

    if not (v_tv_ids @> to_jsonb(v_tv_id::text)) then
      v_tv_ids := v_tv_ids || to_jsonb(v_tv_id::text);
    end if;

    -- 3. Evaluate all periods on v_dow for that timetable version
    for v_rec in
      select ct.*, s.subject_code, s.subject_name, s.subject_type
      from public.class_timetable ct
      join public.subjects s on s.id = ct.subject_id
      where ct.timetable_version_id = v_tv_id
        and ct.day_of_week = v_dow
      order by ct.period_number asc
    loop
      -- Check timetable exception (substitution / cancelled / rescheduled)
      v_effective_faculty_id := v_rec.faculty_id;
      v_effective_subject_id := v_rec.subject_id;
      v_effective_start := v_rec.start_time;
      v_effective_end := v_rec.end_time;

      declare
        v_exc public.timetable_exceptions%rowtype;
      begin
        select * into v_exc
        from public.timetable_exceptions te
        where te.class_id = v_rec.class_id
          and te.exception_date = v_date
          and te.period_number = v_rec.period_number
        limit 1;

        if found then
          if v_exc.exception_type = 'cancelled' then
            v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
              'date', v_date, 'period', v_rec.period_number, 'reason', 'period_cancelled'
            ));
            continue;
          end if;
          if v_exc.substitute_faculty_id is not null then
            v_effective_faculty_id := v_exc.substitute_faculty_id;
          end if;
          if v_exc.override_subject_id is not null then
            v_effective_subject_id := v_exc.override_subject_id;
          end if;
          if v_exc.override_start_time is not null then
            v_effective_start := v_exc.override_start_time;
          end if;
          if v_exc.override_end_time is not null then
            v_effective_end := v_exc.override_end_time;
          end if;
        end if;
      end;

      -- Check student subject / group enrollment
      if v_has_student_subjects then
        select exists (
          select 1
          from public.student_subject_assignments ssa
          join public.subject_offerings so on so.id = ssa.subject_offering_id
          where ssa.student_id = v_student.id
            and ssa.is_active = true
            and so.subject_id = v_effective_subject_id
            and so.class_id = v_rec.class_id
            and (v_rec.student_group = 'ALL' or ssa.student_group = v_rec.student_group or ssa.student_group = 'ALL')
        ) into v_enrolled_match;
        if not v_enrolled_match then
          v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
            'date', v_date, 'period', v_rec.period_number, 'reason', 'student_not_enrolled_in_subject_or_group'
          ));
          continue;
        end if;
      else
        -- If no per-student mapping exists yet, only match 'ALL' periods (never arbitrarily assign elective/lab group periods)
        if v_rec.student_group <> 'ALL' then
          v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
            'date', v_date, 'period', v_rec.period_number, 'reason', 'student_group_mapping_missing'
          ));
          continue;
        end if;
      end if;

      -- STRICT TIME OVERLAP CHECK: od_start < period_end AND od_end > period_start
      if not (v_od.start_time < v_effective_end and v_od.end_time > v_effective_start) then
        continue;
      end if;

      v_matched := v_matched + 1;
      v_overlap_start := greatest(v_od.start_time, v_effective_start);
      v_overlap_end := least(v_od.end_time, v_effective_end);

      -- Validate faculty assignment
      if v_effective_faculty_id is null then
        v_missing_assign := v_missing_assign || jsonb_build_array(jsonb_build_object(
          'date', v_date, 'period', v_rec.period_number, 'subject_id', v_effective_subject_id
        ));
        v_status := 'partial_warning';
        continue;
      end if;

      select f.is_active, f.user_id, f.full_name
      into v_faculty_active, v_faculty_user_id, v_faculty_name
      from public.faculty f
      where f.id = v_effective_faculty_id;

      if not coalesce(v_faculty_active, false) then
        v_inactive_excl := v_inactive_excl || jsonb_build_array(jsonb_build_object(
          'date', v_date, 'period', v_rec.period_number, 'faculty_id', v_effective_faculty_id, 'faculty_name', v_faculty_name
        ));
        v_status := 'partial_warning';
        continue;
      end if;

      if not (v_effective_faculty_id = any(v_faculty_ids)) then
        v_faculty_ids := array_append(v_faculty_ids, v_effective_faculty_id);
      end if;

      -- Idempotent insert
      v_inserted_id := null;
      insert into public.faculty_od_notifications (
        od_record_id, revision_number, od_pass_id, student_id, faculty_id,
        department_id, academic_year_id, semester_id, class_id, subject_id,
        timetable_version_id, class_timetable_id,
        od_date, period_number, period_start, period_end, overlap_start, overlap_end
      ) values (
        v_od.id, v_od.current_revision, v_pass.id, v_student.id, v_effective_faculty_id,
        v_rec.department_id, v_rec.academic_year_id, v_rec.semester_id, v_rec.class_id, v_effective_subject_id,
        v_tv_id, v_rec.id,
        v_date, v_rec.period_number, v_effective_start, v_effective_end, v_overlap_start, v_overlap_end
      )
      on conflict (od_record_id, revision_number, faculty_id, od_date, period_number, subject_id) do nothing
      returning id into v_inserted_id;

      if v_inserted_id is not null then
        v_generated := v_generated + 1;
      else
        v_dups := v_dups + 1;
      end if;
    end loop;

    v_date := v_date + 1;
  end loop;

  insert into public.notification_generation_logs (
    od_record_id, od_pass_id, student_id, timetable_version_ids,
    matched_periods_count, identified_faculty_count, generated_notifications_count,
    skipped_periods, missing_assignments, inactive_faculty_exclusions, missing_timetable_dates,
    duplicate_prevented_count, processing_status, triggered_by
  ) values (
    v_od.id, v_pass.id, v_student.id, v_tv_ids,
    v_matched, coalesce(array_length(v_faculty_ids, 1), 0), v_generated,
    v_skipped, v_missing_assign, v_inactive_excl, v_missing_tt,
    v_dups, v_status, p_triggered_by
  ) returning id into v_log_id;

  update public.notification_jobs
  set status = v_status,
      attempt_count = attempt_count + 1,
      completed_at = now()
  where od_record_id = v_od.id and revision_number = v_od.current_revision;

  return v_log_id;
end;
$$;

alter table public.faculty_od_notifications enable row level security;
alter table public.notification_generation_logs enable row level security;
alter table public.notification_jobs enable row level security;
