-- Migration 0080:
-- Q1: Allow active faculty to upload event posters/docs & manage/submit/withdraw their own events
-- Q4: Maintenance Control Centre (maintenance_settings, maintenance_allowlist, RPCs, restrictive RLS, realtime)
-- Q7: Web Push subscription & outbox enhancements + VAPID public key in system_settings

-- =============================================================================
-- Q1: Faculty Event Creation, Storage & Management Permissions
-- =============================================================================

drop policy if exists "event_posters_eh_admin_write" on storage.objects;
create policy "event_posters_eh_admin_write"
on storage.objects for all to authenticated
using (
  bucket_id = 'event-posters'
  and (
    public.is_admin()
    or public.has_role('event_head')
    or (public.is_active_faculty() and owner = auth.uid())
  )
)
with check (
  bucket_id = 'event-posters'
  and (
    public.is_admin()
    or public.has_role('event_head')
    or public.is_active_faculty()
  )
);

drop policy if exists "storage_event_docs_manage" on storage.objects;
create policy "storage_event_docs_manage"
on storage.objects for all to authenticated
using (
  bucket_id = 'event-docs'
  and (
    public.is_admin()
    or public.has_role('hod')
    or public.has_role('department_head')
    or ((public.has_role('event_head') or public.is_active_faculty()) and (storage.foldername(name))[1] = auth.uid()::text)
  )
)
with check (
  bucket_id = 'event-docs'
  and (
    public.is_admin()
    or ((public.has_role('event_head') or public.is_active_faculty()) and (storage.foldername(name))[1] = auth.uid()::text)
  )
);

-- Update event_head_update_event so active faculty can edit their own created events
create or replace function public.event_head_update_event(
  p_event_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_approved_count integer := 0;
  v_name text := trim(coalesce(p_payload->>'event_name', ''));
begin
  if not (public.has_role('event_head') or public.is_active_faculty() or public.is_admin()) then
    raise exception 'Faculty or Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() and not public.has_role('event_head') then
    raise exception 'You can only edit your own events.';
  end if;
  if char_length(v_name) < 3 then
    raise exception 'Event name must be at least 3 characters.';
  end if;

  select count(*) into v_approved_count
  from public.od_records
  where event_id = p_event_id and status = 'hod_approved';

  if v_approved_count > 0 and (
    (p_payload->>'start_date')::date is distinct from v_ev.start_date
    or (p_payload->>'end_date')::date is distinct from v_ev.end_date
    or (p_payload->>'start_time')::time is distinct from v_ev.start_time
    or (p_payload->>'end_time')::time is distinct from v_ev.end_time
  ) then
    raise exception 'Cannot change event dates or timings after HOD-approved OD passes have been issued.';
  end if;

  update public.events
  set
    event_name = v_name,
    category = coalesce(nullif(trim(p_payload->>'category'), ''), v_ev.category),
    event_type = coalesce(nullif(trim(p_payload->>'category'), ''), v_ev.event_type),
    club_name = nullif(trim(coalesce(p_payload->>'club_name', '')), ''),
    organizer = coalesce(nullif(trim(p_payload->>'organizer'), ''), v_ev.organizer),
    venue = coalesce(nullif(trim(p_payload->>'venue'), ''), v_ev.venue),
    description = coalesce(p_payload->>'description', v_ev.description),
    start_date = coalesce((p_payload->>'start_date')::date, v_ev.start_date),
    end_date = coalesce((p_payload->>'end_date')::date, v_ev.end_date),
    start_time = coalesce((p_payload->>'start_time')::time, v_ev.start_time),
    end_time = coalesce((p_payload->>'end_time')::time, v_ev.end_time),
    registration_mode = coalesce(nullif(trim(p_payload->>'registration_mode'), ''), v_ev.registration_mode),
    registration_open_date = (p_payload->>'registration_open_date')::date,
    registration_open_time = coalesce((p_payload->>'registration_open_time')::time, v_ev.registration_open_time),
    registration_deadline_date = coalesce((p_payload->>'registration_deadline_date')::date, v_ev.registration_deadline_date),
    registration_deadline_time = coalesce((p_payload->>'registration_deadline_time')::time, v_ev.registration_deadline_time),
    max_capacity = nullif(p_payload->>'max_capacity', '')::integer,
    eligible_years = case when p_payload ? 'eligible_years' then array(select jsonb_array_elements_text(p_payload->'eligible_years')::integer) else v_ev.eligible_years end,
    eligible_semesters = case when p_payload ? 'eligible_semesters' then array(select jsonb_array_elements_text(p_payload->'eligible_semesters')::integer) else v_ev.eligible_semesters end,
    eligible_sections = case when p_payload ? 'eligible_sections' then array(select jsonb_array_elements_text(p_payload->'eligible_sections')) else v_ev.eligible_sections end,
    additional_instructions = nullif(trim(coalesce(p_payload->>'additional_instructions', '')), ''),
    poster_path = case when p_payload ? 'poster_path' then nullif(p_payload->>'poster_path', '') else v_ev.poster_path end,
    supporting_doc_path = case when p_payload ? 'supporting_doc_path' then nullif(p_payload->>'supporting_doc_path', '') else v_ev.supporting_doc_path end,
    status = case
      when coalesce((p_payload->>'publish_now')::boolean, false) and v_ev.status = 'draft' then 'registration_open'::public.event_status
      else v_ev.status
    end,
    updated_at = now()
  where id = p_event_id;

  return jsonb_build_object('ok', true, 'event_id', p_event_id);
end;
$$;

-- Update submit_event_od_participants so active faculty can submit OD for their own events
create or replace function public.submit_event_od_participants(
  p_event_id uuid,
  p_participant_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_part record;
  v_od_id uuid;
  v_rev integer;
  v_count integer := 0;
  v_skipped integer := 0;
  v_ahod_user uuid;
begin
  if not (public.has_role('event_head') or public.is_active_faculty() or public.is_admin()) then
    raise exception 'Faculty or Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() and not public.has_role('event_head') then
    raise exception 'You can only submit your own events.';
  end if;

  for v_part in
    select ep.id as part_id, ep.od_record_id, s.*
    from public.event_participants ep
    join public.students s on s.id = ep.student_id
    where ep.event_id = p_event_id
      and ep.registration_status = 'registered'
      and (p_participant_ids is null or ep.id = any(p_participant_ids))
    order by s.roll_no asc
  loop
    if v_part.od_record_id is not null then
      if exists (
        select 1 from public.od_records o
        where o.id = v_part.od_record_id
          and o.status in ('pending_ahod', 'pending_hod', 'hod_approved')
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
    end if;

    v_rev := 0;
    select coalesce(max(revision_no), 0) + 1 into v_rev
    from public.od_records
    where student_id = v_part.id and event_id = p_event_id;

    insert into public.od_records (
      student_id, department_id, academic_year_id, semester_id, class_id,
      od_type, application_category, event_id, event_or_activity_name,
      reason, start_date, end_date, start_time, end_time,
      status, event_head_verified_by, event_head_verified_at,
      revision_no, submitted_at
    ) values (
      v_part.id, v_part.department_id, v_part.academic_year_id, v_part.semester_id, v_part.class_id,
      'event', 'event', p_event_id, v_ev.event_name,
      coalesce(nullif(trim(v_ev.description), ''), v_ev.event_name),
      v_ev.start_date, v_ev.end_date, v_ev.start_time, v_ev.end_time,
      'pending_ahod', auth.uid(), now(),
      v_rev, now()
    )
    returning id into v_od_id;

    update public.event_participants
    set od_record_id = v_od_id, status = 'submitted'
    where id = v_part.part_id;

    insert into public.od_approvals (
      od_record_id, action, acting_role, actor_user_id, actor_name, remarks
    ) values (
      v_od_id, 'event_head_verify',
      case when public.has_role('event_head') then 'event_head'::public.app_role else 'faculty'::public.app_role end,
      auth.uid(),
      coalesce((select full_name from public.profiles where id = auth.uid()), 'Faculty Organizer'),
      'Submitted by event organizer to AHOD for bulk review'
    );

    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    update public.events
    set status = 'pending_ahod', updated_at = now()
    where id = p_event_id and status in ('registration_open', 'registration_closed', 'draft');

    for v_ahod_user in
      select daa.user_id from public.department_authority_assignments daa
      where daa.department_id = v_ev.department_id
        and daa.authority_role in ('ahod', 'department_head')
        and daa.is_active = true
    loop
      insert into public.notifications (user_id, title, message, type, related_entity_id)
      values (
        v_ahod_user,
        'New Event OD Batch Pending AHOD',
        format('%s participant OD(s) submitted for "%s".', v_count, v_ev.event_name),
        'event_od_submitted',
        p_event_id
      );
    end loop;
  end if;

  return jsonb_build_object('submitted', v_count, 'skipped', v_skipped);
end;
$$;

-- =============================================================================
-- Q4: Admin Maintenance Control Centre
-- =============================================================================

create table if not exists public.maintenance_settings (
  id integer primary key default 1 check (id = 1),
  is_enabled boolean not null default false,
  mode text not null default 'immediate' check (mode in ('immediate', 'scheduled', 'emergency')),
  title text not null default 'Scheduled System Maintenance',
  message text not null default 'REC PassProof is temporarily undergoing scheduled maintenance. Please return at the scheduled restoration time.',
  start_at timestamptz,
  end_at timestamptz,
  auto_deactivate boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.maintenance_settings (id, is_enabled, mode, title, message)
values (
  1,
  false,
  'immediate',
  'Scheduled System Maintenance',
  'REC PassProof is temporarily undergoing scheduled maintenance. Please return at the scheduled restoration time.'
)
on conflict (id) do nothing;

create table if not exists public.maintenance_allowlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  granted_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);

alter table public.maintenance_settings enable row level security;
alter table public.maintenance_allowlist enable row level security;

drop policy if exists ms_read_all on public.maintenance_settings;
create policy ms_read_all on public.maintenance_settings
for select to anon, authenticated
using (true);

drop policy if exists ms_admin_write on public.maintenance_settings;
create policy ms_admin_write on public.maintenance_settings
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists ma_read_own_or_admin on public.maintenance_allowlist;
create policy ma_read_own_or_admin on public.maintenance_allowlist
for select to authenticated
using (user_id = auth.uid() or public.is_admin());

drop policy if exists ma_admin_write on public.maintenance_allowlist;
create policy ma_admin_write on public.maintenance_allowlist
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

create or replace function public.is_maintenance_active_now()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ms public.maintenance_settings%rowtype;
begin
  select * into v_ms from public.maintenance_settings where id = 1;
  if not found or not v_ms.is_enabled then
    return false;
  end if;
  if v_ms.auto_deactivate and v_ms.end_at is not null and v_ms.end_at <= now() then
    return false;
  end if;
  if v_ms.mode = 'scheduled' and v_ms.start_at is not null and v_ms.start_at > now() then
    return false;
  end if;
  return true;
end;
$$;

create or replace function public.is_maintenance_blocked()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_maintenance_active_now() then
    return false;
  end if;
  if v_uid is null then
    return true;
  end if;
  if public.is_admin() then
    return false;
  end if;
  if exists (
    select 1 from public.maintenance_allowlist ma
    where ma.user_id = v_uid
      and (ma.expires_at is null or ma.expires_at > now())
  ) then
    return false;
  end if;
  return true;
end;
$$;

-- Restrictive RLS enforcement during active maintenance on core operational tables
drop policy if exists maint_restrict_od_records on public.od_records;
create policy maint_restrict_od_records on public.od_records
as restrictive for all to authenticated
using (not public.is_maintenance_blocked())
with check (not public.is_maintenance_blocked());

drop policy if exists maint_restrict_events on public.events;
create policy maint_restrict_events on public.events
as restrictive for all to authenticated
using (not public.is_maintenance_blocked())
with check (not public.is_maintenance_blocked());

drop policy if exists maint_restrict_support on public.support_tickets;
create policy maint_restrict_support on public.support_tickets
as restrictive for all to authenticated
using (not public.is_maintenance_blocked())
with check (not public.is_maintenance_blocked());

create or replace function public.get_maintenance_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ms public.maintenance_settings%rowtype;
  v_active boolean := false;
  v_allowed boolean := false;
  v_is_admin boolean := public.is_admin();
  v_count integer := 0;
begin
  select * into v_ms from public.maintenance_settings where id = 1;
  if v_ms.is_enabled and v_ms.auto_deactivate and v_ms.end_at is not null and v_ms.end_at <= now() then
    update public.maintenance_settings
    set is_enabled = false, updated_at = now()
    where id = 1;
    v_ms.is_enabled := false;
  end if;

  v_active := public.is_maintenance_active_now();
  if v_is_admin or not v_active then
    v_allowed := true;
  elsif auth.uid() is not null then
    v_allowed := exists (
      select 1 from public.maintenance_allowlist ma
      where ma.user_id = auth.uid()
        and (ma.expires_at is null or ma.expires_at > now())
    );
  end if;

  select count(*) into v_count
  from public.maintenance_allowlist ma
  where ma.expires_at is null or ma.expires_at > now();

  return jsonb_build_object(
    'is_enabled', coalesce(v_ms.is_enabled, false),
    'active', v_active,
    'allowed', v_allowed,
    'is_admin', v_is_admin,
    'mode', coalesce(v_ms.mode, 'immediate'),
    'title', coalesce(v_ms.title, 'Scheduled System Maintenance'),
    'message', coalesce(v_ms.message, ''),
    'start_at', v_ms.start_at,
    'end_at', v_ms.end_at,
    'auto_deactivate', coalesce(v_ms.auto_deactivate, true),
    'allowlist_count', v_count
  );
end;
$$;

revoke all on function public.get_maintenance_status() from public;
grant execute on function public.get_maintenance_status() to anon, authenticated;

create or replace function public.admin_set_maintenance_config(
  p_is_enabled boolean,
  p_mode text,
  p_title text,
  p_message text,
  p_start_at timestamptz default null,
  p_end_at timestamptz default null,
  p_auto_deactivate boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  update public.maintenance_settings
  set
    is_enabled = p_is_enabled,
    mode = case when p_mode in ('immediate', 'scheduled', 'emergency') then p_mode else 'immediate' end,
    title = coalesce(nullif(trim(p_title), ''), 'Scheduled System Maintenance'),
    message = coalesce(nullif(trim(p_message), ''), 'REC PassProof is temporarily undergoing scheduled maintenance.'),
    start_at = p_start_at,
    end_at = p_end_at,
    auto_deactivate = coalesce(p_auto_deactivate, true),
    updated_by = auth.uid(),
    updated_at = now()
  where id = 1;

  insert into public.audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'admin',
    case when p_is_enabled then 'maintenance_enabled' else 'maintenance_disabled' end,
    'maintenance_settings',
    '1',
    jsonb_build_object(
      'mode', p_mode,
      'title', p_title,
      'start_at', p_start_at,
      'end_at', p_end_at,
      'auto_deactivate', p_auto_deactivate
    )
  );

  return public.get_maintenance_status();
end;
$$;

revoke all on function public.admin_set_maintenance_config(boolean, text, text, text, timestamptz, timestamptz, boolean) from public;
grant execute on function public.admin_set_maintenance_config(boolean, text, text, text, timestamptz, timestamptz, boolean) to authenticated;

-- =============================================================================
-- Q7: Web Push Subscriptions, Outbox & VAPID Public Key
-- =============================================================================

alter table public.push_subscriptions
  add column if not exists device_id text,
  add column if not exists platform text,
  add column if not exists updated_at timestamptz not null default now();

insert into public.system_settings (key, value, description)
values (
  'vapid_public_key',
  to_jsonb('BAC_6KBMoCCToEhSTugx-gwOsSH0yxnexa22-yFcXt_pVlN4sH8p8Oz59FTi5bD9LJKbAtAnbOaqyqrxSfjMC0M'::text),
  'Public VAPID application server key for native Web Push subscriptions'
)
on conflict (key) do update set value = excluded.value;

-- Ensure realtime publication includes maintenance & notification tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array['maintenance_settings', 'maintenance_allowlist', 'notification_delivery_logs'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
