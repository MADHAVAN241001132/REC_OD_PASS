-- Migration 0081: Real-Time Push Outbox, pg_net Dispatch & Complete Application Event Triggers

create extension if not exists pg_net with schema extensions;

-- 1. Private internal config for Postgres -> Edge Function push dispatch (never exposed to anon/authenticated)
create table if not exists public.internal_push_config (
  id integer primary key default 1 check (id = 1),
  edge_url text not null,
  dispatch_secret text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  updated_at timestamptz not null default now()
);

alter table public.internal_push_config enable row level security;
revoke all on table public.internal_push_config from anon, authenticated, public;

insert into public.internal_push_config (id, edge_url)
values (1, 'https://mkeeleuzvoylsauggdve.supabase.co/functions/v1/send-web-push')
on conflict (id) do update
  set edge_url = excluded.edge_url,
      updated_at = now();

-- 2. Reliable Push Outbox table (deduplicated per notification_id, supports retries)
create table if not exists public.push_outbox (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  action_url text not null default '/',
  category text not null default 'general',
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  next_retry_at timestamptz not null default now(),
  last_error text,
  pg_net_request_id bigint,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists idx_push_outbox_pending
  on public.push_outbox (status, next_retry_at)
  where status in ('pending', 'failed');

alter table public.push_outbox enable row level security;
drop policy if exists "push_outbox_admin_read" on public.push_outbox;
create policy "push_outbox_admin_read" on public.push_outbox
  for select to authenticated
  using (public.is_admin());

-- 3. Trigger on public.notifications -> enqueue to push_outbox & trigger send-web-push via pg_net
create or replace function public.enqueue_push_from_notification()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_has_sub boolean;
  v_outbox_id uuid;
  v_edge_url text;
  v_secret text;
  v_req_id bigint;
begin
  select exists (
    select 1
    from public.push_subscriptions ps
    where ps.user_id = new.user_id
      and ps.is_active = true
  ) into v_has_sub;

  if not v_has_sub then
    return new;
  end if;

  insert into public.push_outbox (
    notification_id,
    user_id,
    title,
    body,
    action_url,
    category,
    status
  ) values (
    new.id,
    new.user_id,
    new.title,
    new.message,
    coalesce(nullif(new.action_url, ''), '/notifications'),
    coalesce(nullif(new.category, ''), 'general'),
    'pending'
  )
  on conflict (notification_id) do nothing
  returning id into v_outbox_id;

  if v_outbox_id is null then
    return new;
  end if;

  select edge_url, dispatch_secret
  into v_edge_url, v_secret
  from public.internal_push_config
  where id = 1;

  if v_edge_url is not null and v_secret is not null then
    begin
      select net.http_post(
        url := v_edge_url,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-push-dispatch-secret', v_secret
        ),
        body := jsonb_build_object(
          'action', 'dispatch_outbox',
          'outbox_id', v_outbox_id
        ),
        timeout_milliseconds := 5000
      ) into v_req_id;

      update public.push_outbox
      set pg_net_request_id = v_req_id
      where id = v_outbox_id;
    exception when others then
      update public.push_outbox
      set last_error = left(sqlerrm, 300),
          next_retry_at = now() + interval '30 seconds'
      where id = v_outbox_id;
    end;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notifications_enqueue_push on public.notifications;
create trigger trg_notifications_enqueue_push
  after insert on public.notifications
  for each row
  execute function public.enqueue_push_from_notification();

-- 4. Fix submit_event_od_participants notification insert (category instead of non-existent type column)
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
  v_student public.students%rowtype;
  v_od_id uuid;
  v_count integer := 0;
  v_skipped integer := 0;
  v_ahod_user uuid;
  v_is_eh boolean := public.has_role('event_head');
  v_is_fac boolean := public.is_active_faculty();
begin
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    raise exception 'Event not found.';
  end if;

  if not (public.is_admin() or v_is_eh or (v_is_fac and v_ev.event_head_id = auth.uid())) then
    raise exception 'Only the organizing faculty, Event Head, or Admin can submit Event OD requests.';
  end if;

  for v_part in
    select ep.*
    from public.event_participants ep
    where ep.event_id = p_event_id
      and (p_participant_ids is null or ep.id = any(p_participant_ids))
      and ep.od_record_id is null
  loop
    select * into v_student from public.students where id = v_part.student_id;
    if not found then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into public.od_records (
      student_id,
      department_id,
      academic_year_id,
      semester_id,
      od_type,
      application_category,
      event_id,
      event_or_activity_name,
      organizer,
      venue,
      reason,
      start_date,
      end_date,
      start_time,
      end_time,
      status,
      current_stage,
      submitted_by
    ) values (
      v_student.id,
      v_student.department_id,
      coalesce(v_ev.academic_year_id, v_student.academic_year_id),
      v_student.semester_id,
      'event',
      'advance',
      p_event_id,
      v_ev.event_name,
      coalesce(v_ev.organizer, v_ev.club_name, 'REC Event'),
      coalesce(v_ev.venue, 'Campus'),
      coalesce(v_ev.description, v_ev.event_name),
      v_ev.start_date,
      v_ev.end_date,
      v_ev.start_time,
      v_ev.end_time,
      'pending_ahod',
      'ahod',
      auth.uid()
    )
    returning id into v_od_id;

    update public.event_participants
    set od_record_id = v_od_id,
        status = 'submitted'
    where id = v_part.id;

    insert into public.od_approvals (
      od_record_id,
      stage,
      actor_id,
      actor_role,
      action,
      remarks
    ) values (
      v_od_id,
      'event_submission',
      auth.uid(),
      case when v_is_eh then 'event_head' else 'faculty' end,
      'submitted',
      'Submitted via Event OD batch'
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
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_ahod_user,
        'event_status',
        'New Event OD Batch Pending AHOD',
        format('%s participant OD(s) submitted for "%s".', v_count, v_ev.event_name),
        '/ahod/event-ods',
        'events',
        p_event_id
      );
    end loop;
  end if;

  return jsonb_build_object('submitted', v_count, 'skipped', v_skipped);
end;
$$;

-- 5. Event Lifecycle Notifications (Published & Cancelled)
create or replace function public.notify_event_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_st record;
begin
  -- Event Published (draft -> registration_open / published, or inserted directly as published/registration_open)
  if new.status in ('registration_open', 'published')
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and (tg_op = 'INSERT' or old.status = 'draft')
  then
    for v_st in
      select s.user_id
      from public.students s
      join public.profiles p on p.id = s.user_id and p.is_active = true
      where s.user_id is not null
        and (new.department_id is null or s.department_id = new.department_id)
        and (new.eligible_years is null or cardinality(new.eligible_years) = 0 or s.year_of_study = any(new.eligible_years))
        and (new.eligible_sections is null or cardinality(new.eligible_sections) = 0 or s.section = any(new.eligible_sections))
    loop
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_st.user_id,
        'event_status',
        format('New Event: %s', new.event_name),
        format('Registration is now open for "%s" (%s).', new.event_name, to_char(new.start_date, 'DD Mon YYYY')),
        '/student/events',
        'events',
        new.id
      );
    end loop;
  end if;

  -- Event Cancelled -> notify registered/assigned participants
  if new.status = 'cancelled' and tg_op = 'UPDATE' and old.status is distinct from 'cancelled' then
    for v_st in
      select distinct s.user_id
      from public.event_participants ep
      join public.students s on s.id = ep.student_id
      where ep.event_id = new.id
        and s.user_id is not null
        and coalesce(ep.registration_status, 'registered') not in ('withdrawn', 'cancelled')
    loop
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_st.user_id,
        'event_status',
        format('Event Cancelled: %s', new.event_name),
        format('The event "%s" scheduled on %s has been cancelled.', new.event_name, to_char(new.start_date, 'DD Mon YYYY')),
        '/student/events',
        'events',
        new.id
      );
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notify_event_lifecycle on public.events;
create trigger trg_notify_event_lifecycle
  after insert or update of status on public.events
  for each row
  execute function public.notify_event_lifecycle();

-- 6. Event Participant Notifications (Registration & Assignment)
create or replace function public.notify_event_participant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_st public.students%rowtype;
begin
  select * into v_ev from public.events where id = new.event_id;
  select * into v_st from public.students where id = new.student_id;
  if not found or v_ev.id is null then
    return new;
  end if;

  if coalesce(new.registration_source, '') in ('assigned', 'faculty_assigned', 'event_head_assigned')
     or (new.added_by is not null and new.added_by is distinct from v_st.user_id)
  then
    if v_st.user_id is not null then
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_st.user_id,
        'event_status',
        format('Assigned to Event: %s', v_ev.event_name),
        format('You have been assigned to "%s" on %s.', v_ev.event_name, to_char(v_ev.start_date, 'DD Mon YYYY')),
        '/student/events',
        'events',
        v_ev.id
      );
    end if;
  else
    if v_ev.event_head_id is not null and v_ev.event_head_id is distinct from v_st.user_id then
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_ev.event_head_id,
        'event_status',
        'New Event Registration',
        format('%s (%s) registered for "%s".', v_st.full_name, v_st.register_no, v_ev.event_name),
        '/faculty/events',
        'events',
        v_ev.id
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notify_event_participant on public.event_participants;
create trigger trg_notify_event_participant
  after insert on public.event_participants
  for each row
  execute function public.notify_event_participant();

-- 7. Certificate Submission Notifications (Student submits / resubmits -> Event Head)
create or replace function public.notify_certificate_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_st public.students%rowtype;
  v_target uuid;
begin
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    select * into v_st from public.students where id = new.student_id;

    if new.responsible_user_id is not null then
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        new.responsible_user_id,
        'event_status',
        'Certificate Submitted for Verification',
        format('%s (%s) submitted certificate(s) for "%s".', coalesce(v_st.full_name, 'Student'), coalesce(v_st.register_no, ''), coalesce(new.event_name, 'Event')),
        '/event-head/certificates',
        'event_certificate_submissions',
        new.id
      );
    else
      for v_target in
        select ur.user_id
        from public.user_roles ur
        where ur.role = 'event_head' and ur.is_active = true
      loop
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_target,
          'event_status',
          'Certificate Submitted for Verification',
          format('%s (%s) submitted certificate(s) for "%s".', coalesce(v_st.full_name, 'Student'), coalesce(v_st.register_no, ''), coalesce(new.event_name, 'Event')),
          '/event-head/certificates',
          'event_certificate_submissions',
          new.id
        );
      end loop;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_notify_certificate_submission on public.event_certificate_submissions;
create trigger trg_notify_certificate_submission
  after insert or update of status on public.event_certificate_submissions
  for each row
  execute function public.notify_certificate_submission();

-- 8. Maintenance Announcement Notifications
create or replace function public.notify_maintenance_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user record;
begin
  if new.is_enabled = true and (tg_op = 'INSERT' or coalesce(old.is_enabled, false) = false) then
    for v_user in
      select distinct ps.user_id
      from public.push_subscriptions ps
      join public.profiles p on p.id = ps.user_id and p.is_active = true
      where ps.is_active = true
    loop
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_user.user_id,
        'admin_validation',
        coalesce(nullif(new.title, ''), 'Scheduled Maintenance Notice'),
        coalesce(nullif(new.message, ''), 'REC PassProof is entering maintenance mode.'),
        '/notifications',
        'maintenance_settings',
        null
      );
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notify_maintenance_change on public.maintenance_settings;
create trigger trg_notify_maintenance_change
  after insert or update of is_enabled on public.maintenance_settings
  for each row
  execute function public.notify_maintenance_change();
