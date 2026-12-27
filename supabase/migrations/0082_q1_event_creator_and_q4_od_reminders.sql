-- Migration 0082: Q1 Actual Event Creator Identity & Q4 Smart Pending OD Reminder Mechanism

-- =============================================================================
-- Q1: Preserve Actual Event Creator Identity & Designation on public.events
-- =============================================================================

alter table public.events
  add column if not exists created_by uuid references public.profiles(id) on delete set null,
  add column if not exists creator_name text,
  add column if not exists creator_designation text;

-- Backfill existing events using event_head_id (the original organizer/creator)
update public.events e
set
  created_by = coalesce(e.created_by, e.event_head_id),
  creator_name = coalesce(nullif(e.creator_name, ''), p.full_name),
  creator_designation = coalesce(nullif(e.creator_designation, ''), f.designation)
from public.profiles p
left join public.faculty f on f.user_id = p.id
where p.id = coalesce(e.created_by, e.event_head_id);

create or replace function public.populate_event_creator()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_name text;
  v_desig text;
begin
  if tg_op = 'INSERT' then
    v_uid := coalesce(new.created_by, auth.uid(), new.event_head_id);
    new.created_by := v_uid;
    if v_uid is not null then
      select p.full_name, f.designation
      into v_name, v_desig
      from public.profiles p
      left join public.faculty f on f.user_id = p.id
      where p.id = v_uid
      limit 1;
      new.creator_name := coalesce(nullif(new.creator_name, ''), v_name);
      new.creator_designation := coalesce(nullif(new.creator_designation, ''), v_desig);
    end if;
  elsif tg_op = 'UPDATE' then
    -- Preserve original creator identity permanently even if roles/assignments change later
    if old.created_by is not null then
      new.created_by := old.created_by;
    end if;
    if old.creator_name is not null and old.creator_name <> '' then
      new.creator_name := old.creator_name;
    end if;
    if old.creator_designation is not null and old.creator_designation <> '' then
      new.creator_designation := old.creator_designation;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_populate_event_creator on public.events;
create trigger trg_populate_event_creator
  before insert or update on public.events
  for each row
  execute function public.populate_event_creator();

-- =============================================================================
-- Q4: Smart Pending OD Reminder & Alert Mechanism
-- =============================================================================

create table if not exists public.od_reminder_settings (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default true,
  schedules jsonb not null default '[
    {"key":"prev_morning","label":"Previous Day — Morning","day_offset":1,"time_ist":"09:00","enabled":true},
    {"key":"prev_evening","label":"Previous Day — Evening","day_offset":1,"time_ist":"17:00","enabled":true},
    {"key":"prev_final","label":"Previous Day — Final Reminder","day_offset":1,"time_ist":"20:00","enabled":true},
    {"key":"od_day_morning","label":"OD Day — Still Pending","day_offset":0,"time_ist":"07:00","enabled":true}
  ]'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.od_reminder_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.od_reminder_settings enable row level security;

drop policy if exists "od_reminder_settings_read" on public.od_reminder_settings;
create policy "od_reminder_settings_read" on public.od_reminder_settings
  for select to authenticated
  using (true);

drop policy if exists "od_reminder_settings_admin_write" on public.od_reminder_settings;
create policy "od_reminder_settings_admin_write" on public.od_reminder_settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create table if not exists public.od_reminder_dispatches (
  id uuid primary key default gen_random_uuid(),
  target_date date not null,
  schedule_key text not null,
  recipient_user_id uuid not null references public.profiles(id) on delete cascade,
  stage text not null check (stage in ('ci', 'mentor', 'ahod', 'hod')),
  pending_count integer not null default 0,
  od_record_ids uuid[] not null default '{}',
  notification_id uuid references public.notifications(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (target_date, schedule_key, recipient_user_id, stage)
);

create index if not exists idx_od_reminder_dispatches_date
  on public.od_reminder_dispatches (target_date desc, created_at desc);

alter table public.od_reminder_dispatches enable row level security;

drop policy if exists "od_reminder_dispatches_read" on public.od_reminder_dispatches;
create policy "od_reminder_dispatches_read" on public.od_reminder_dispatches
  for select to authenticated
  using (public.is_admin() or recipient_user_id = auth.uid());

-- Admin RPC to update reminder configuration
create or replace function public.admin_set_od_reminder_settings(
  p_enabled boolean,
  p_schedules jsonb
)
returns public.od_reminder_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.od_reminder_settings%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  update public.od_reminder_settings
  set enabled = coalesce(p_enabled, enabled),
      schedules = coalesce(p_schedules, schedules),
      updated_by = auth.uid(),
      updated_at = now()
  where id = 1
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.admin_set_od_reminder_settings(boolean, jsonb) from public;
grant execute on function public.admin_set_od_reminder_settings(boolean, jsonb) to authenticated;

-- Live urgent tomorrow OD alerts for the current reviewer (CI / Mentor / AHOD / HOD)
create or replace function public.get_urgent_tomorrow_od_alerts(
  p_role text default null
)
returns table (
  stage text,
  role_key text,
  target_date date,
  pending_count integer,
  individual_count integer,
  event_od_count integer
)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tomorrow date := ((now() at time zone 'Asia/Kolkata')::date + 1);
begin
  if v_uid is null then
    return;
  end if;

  -- Class Incharge: pending_ci (excluding event ODs)
  if p_role is null or p_role = 'class_incharge' then
    return query
    select
      'ci'::text as stage,
      'class_incharge'::text as role_key,
      v_tomorrow as target_date,
      count(distinct o.id)::integer as pending_count,
      count(distinct o.id)::integer as individual_count,
      0::integer as event_od_count
    from public.od_records o
    join public.students s on s.id = o.student_id
    join public.class_incharges ci
      on ci.ci_user_id = v_uid
     and ci.is_active = true
     and ci.department_id = s.department_id
     and ci.year_of_study = s.year_of_study
     and ci.section = s.section
    where o.status = 'pending_ci'
      and coalesce(o.od_type, 'individual') <> 'event'
      and o.start_date = v_tomorrow
    having count(distinct o.id) > 0;
  end if;

  -- Mentor: pending_mentor (excluding event ODs)
  if p_role is null or p_role = 'mentor' then
    return query
    select
      'mentor'::text as stage,
      'mentor'::text as role_key,
      v_tomorrow as target_date,
      count(distinct o.id)::integer as pending_count,
      count(distinct o.id)::integer as individual_count,
      0::integer as event_od_count
    from public.od_records o
    join public.mentor_group_students mgs on mgs.student_id = o.student_id
    join public.mentor_groups mg on mg.id = mgs.mentor_group_id and mg.is_active = true
    where mg.mentor_user_id = v_uid
      and o.status = 'pending_mentor'
      and coalesce(o.od_type, 'individual') <> 'event'
      and o.start_date = v_tomorrow
    having count(distinct o.id) > 0;
  end if;

  -- AHOD: pending_ahod (individual + event ODs)
  if p_role is null or p_role = 'ahod' then
    return query
    select
      'ahod'::text as stage,
      'ahod'::text as role_key,
      v_tomorrow as target_date,
      count(distinct o.id)::integer as pending_count,
      count(distinct o.id) filter (where coalesce(o.od_type, 'individual') <> 'event')::integer as individual_count,
      count(distinct o.id) filter (where o.od_type = 'event')::integer as event_od_count
    from public.od_records o
    join public.department_authority_assignments daa
      on daa.user_id = v_uid
     and daa.is_active = true
     and daa.authority_role in ('ahod', 'department_head')
     and daa.department_id = o.department_id
    where o.status = 'pending_ahod'
      and o.start_date = v_tomorrow
    having count(distinct o.id) > 0;
  end if;

  -- HOD: pending_hod (individual + event ODs)
  if p_role is null or p_role = 'hod' then
    return query
    select
      'hod'::text as stage,
      'hod'::text as role_key,
      v_tomorrow as target_date,
      count(distinct o.id)::integer as pending_count,
      count(distinct o.id) filter (where coalesce(o.od_type, 'individual') <> 'event')::integer as individual_count,
      count(distinct o.id) filter (where o.od_type = 'event')::integer as event_od_count
    from public.od_records o
    join public.department_authority_assignments daa
      on daa.user_id = v_uid
     and daa.is_active = true
     and daa.authority_role = 'hod'
     and daa.department_id = o.department_id
    where o.status = 'pending_hod'
      and o.start_date = v_tomorrow
    having count(distinct o.id) > 0;
  end if;
end;
$$;

revoke all on function public.get_urgent_tomorrow_od_alerts(text) from public;
grant execute on function public.get_urgent_tomorrow_od_alerts(text) to authenticated;

-- Scheduled / Idempotent Reminder Dispatcher (runs in Asia/Kolkata timezone)
create or replace function public.dispatch_scheduled_od_reminders(
  p_schedule_key text default null,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.od_reminder_settings%rowtype;
  v_now_ist timestamp := now() at time zone 'Asia/Kolkata';
  v_today date := v_now_ist::date;
  v_now_time time := v_now_ist::time;
  v_sched jsonb;
  v_key text;
  v_sched_time time;
  v_day_offset integer;
  v_target_date date;
  v_rec record;
  v_disp_id uuid;
  v_notif_id uuid;
  v_action_url text;
  v_dispatched integer := 0;
  v_skipped integer := 0;
begin
  -- Allow postgres/service_role (auth.uid() is null) or Admin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  select * into v_cfg from public.od_reminder_settings where id = 1;
  if not found or (not v_cfg.enabled and not p_force) then
    return jsonb_build_object('enabled', coalesce(v_cfg.enabled, false), 'dispatched', 0, 'skipped', 0);
  end if;

  for v_sched in select * from jsonb_array_elements(v_cfg.schedules)
  loop
    v_key := v_sched->>'key';
    if not coalesce((v_sched->>'enabled')::boolean, true) and not p_force then
      continue;
    end if;
    if p_schedule_key is not null and v_key <> p_schedule_key then
      continue;
    end if;

    v_sched_time := (v_sched->>'time_ist')::time;
    v_day_offset := coalesce((v_sched->>'day_offset')::integer, 1);

    -- Unless forced/explicit schedule_key, match the 15-minute window starting at time_ist
    if not p_force and p_schedule_key is null then
      if v_now_time < v_sched_time or v_now_time >= (v_sched_time + interval '15 minutes') then
        continue;
      end if;
    end if;

    v_target_date := v_today + v_day_offset;

    -- Consolidated pending ODs grouped by (recipient_user_id, stage)
    for v_rec in
      with pending_items as (
        -- CI stage (individual ODs only)
        select
          ci.ci_user_id as recipient_user_id,
          'ci'::text as stage,
          o.id as od_id
        from public.od_records o
        join public.students s on s.id = o.student_id
        join public.class_incharges ci
          on ci.is_active = true
         and ci.department_id = s.department_id
         and ci.year_of_study = s.year_of_study
         and ci.section = s.section
        where o.status = 'pending_ci'
          and coalesce(o.od_type, 'individual') <> 'event'
          and o.start_date = v_target_date

        union all

        -- Mentor stage (individual ODs only)
        select
          mg.mentor_user_id as recipient_user_id,
          'mentor'::text as stage,
          o.id as od_id
        from public.od_records o
        join public.mentor_group_students mgs on mgs.student_id = o.student_id
        join public.mentor_groups mg on mg.id = mgs.mentor_group_id and mg.is_active = true
        where o.status = 'pending_mentor'
          and coalesce(o.od_type, 'individual') <> 'event'
          and o.start_date = v_target_date

        union all

        -- AHOD stage (individual + event ODs)
        select
          daa.user_id as recipient_user_id,
          'ahod'::text as stage,
          o.id as od_id
        from public.od_records o
        join public.department_authority_assignments daa
          on daa.is_active = true
         and daa.authority_role in ('ahod', 'department_head')
         and daa.department_id = o.department_id
        where o.status = 'pending_ahod'
          and o.start_date = v_target_date

        union all

        -- HOD stage (individual + event ODs)
        select
          daa.user_id as recipient_user_id,
          'hod'::text as stage,
          o.id as od_id
        from public.od_records o
        join public.department_authority_assignments daa
          on daa.is_active = true
         and daa.authority_role = 'hod'
         and daa.department_id = o.department_id
        where o.status = 'pending_hod'
          and o.start_date = v_target_date
      )
      select
        pi.recipient_user_id,
        pi.stage,
        count(distinct pi.od_id)::integer as cnt,
        array_agg(distinct pi.od_id) as od_ids
      from pending_items pi
      join public.profiles p on p.id = pi.recipient_user_id and p.is_active = true
      group by pi.recipient_user_id, pi.stage
      having count(distinct pi.od_id) > 0
    loop
      insert into public.od_reminder_dispatches (
        target_date, schedule_key, recipient_user_id, stage, pending_count, od_record_ids
      ) values (
        v_target_date, v_key, v_rec.recipient_user_id, v_rec.stage, v_rec.cnt, v_rec.od_ids
      )
      on conflict (target_date, schedule_key, recipient_user_id, stage) do nothing
      returning id into v_disp_id;

      if v_disp_id is null then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_action_url := case v_rec.stage
        when 'ci' then '/class-incharge/pending'
        when 'mentor' then '/mentor/pending'
        when 'ahod' then '/ahod/pending'
        when 'hod' then '/hod/pending'
        else '/notifications'
      end;

      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_rec.recipient_user_id,
        'od_update',
        'Urgent OD Approval Reminder',
        format(
          'You have %s pending OD application(s) scheduled for %s (%s). Kindly review and process them.',
          v_rec.cnt,
          case when v_day_offset = 1 then 'tomorrow' else 'today' end,
          to_char(v_target_date, 'DD Mon YYYY')
        ),
        v_action_url,
        'od_reminder_dispatches',
        v_disp_id
      )
      returning id into v_notif_id;

      update public.od_reminder_dispatches
      set notification_id = v_notif_id
      where id = v_disp_id;

      v_dispatched := v_dispatched + 1;
    end loop;
  end loop;

  return jsonb_build_object(
    'enabled', v_cfg.enabled,
    'now_ist', to_char(v_now_ist, 'YYYY-MM-DD HH24:MI'),
    'dispatched', v_dispatched,
    'skipped', v_skipped
  );
end;
$$;

revoke all on function public.dispatch_scheduled_od_reminders(text, boolean) from public;
grant execute on function public.dispatch_scheduled_od_reminders(text, boolean) to authenticated;

-- Schedule pg_cron job every 15 minutes (safe if pg_cron is enabled)
do $$
begin
  create extension if not exists pg_cron with schema extensions;
  perform cron.unschedule('rec_passproof_od_reminders')
  where exists (select 1 from cron.job where jobname = 'rec_passproof_od_reminders');

  perform cron.schedule(
    'rec_passproof_od_reminders',
    '*/15 * * * *',
    'select public.dispatch_scheduled_od_reminders();'
  );
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end;
$$;
