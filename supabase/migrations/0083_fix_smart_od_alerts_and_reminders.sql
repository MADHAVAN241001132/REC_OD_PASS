-- Migration 0083: Fix Smart Pending OD Alerts, Correct Enum/Table Joins, and Immediate + Scheduled Reminders

-- 1. Drop old signature of get_urgent_tomorrow_od_alerts so we can return today, tomorrow & overdue counts
drop function if exists public.get_urgent_tomorrow_od_alerts(text);

create or replace function public.get_urgent_tomorrow_od_alerts(
  p_role text default null
)
returns table (
  stage text,
  role_key text,
  today_date date,
  tomorrow_date date,
  today_count integer,
  tomorrow_count integer,
  overdue_count integer,
  total_urgent_count integer,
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
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_tomorrow date := v_today + 1;
begin
  if v_uid is null then
    return;
  end if;

  -- Class Incharge: pending_class_incharge via class_admin_assignments
  if p_role is null or p_role = 'class_incharge' then
    return query
    select
      'ci'::text,
      'class_incharge'::text,
      v_today,
      v_tomorrow,
      count(distinct o.id) filter (where o.start_date <= v_today and o.end_date >= v_today)::integer,
      count(distinct o.id) filter (where o.start_date = v_tomorrow)::integer,
      count(distinct o.id) filter (where o.end_date < v_today)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow)::integer,
      0::integer
    from public.od_records o
    join public.students s on s.id = o.student_id
    join public.class_admin_assignments caa
      on caa.user_id = v_uid
     and caa.is_active = true
     and caa.class_id = s.class_id
    where o.status = 'pending_class_incharge'
      and coalesce(o.od_type, 'individual') <> 'event'
      and o.start_date <= v_tomorrow
    having count(distinct o.id) filter (where o.start_date <= v_tomorrow) > 0;
  end if;

  -- Mentor: pending_mentor via mentor_assignments
  if p_role is null or p_role = 'mentor' then
    return query
    select
      'mentor'::text,
      'mentor'::text,
      v_today,
      v_tomorrow,
      count(distinct o.id) filter (where o.start_date <= v_today and o.end_date >= v_today)::integer,
      count(distinct o.id) filter (where o.start_date = v_tomorrow)::integer,
      count(distinct o.id) filter (where o.end_date < v_today)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow)::integer,
      0::integer
    from public.od_records o
    join public.mentor_assignments ma
      on ma.student_id = o.student_id
     and ma.mentor_user_id = v_uid
     and ma.is_active = true
    where o.status = 'pending_mentor'
      and coalesce(o.od_type, 'individual') <> 'event'
      and o.start_date <= v_tomorrow
    having count(distinct o.id) filter (where o.start_date <= v_tomorrow) > 0;
  end if;

  -- AHOD: pending_ahod / pending_department (individual + event ODs)
  if p_role is null or p_role = 'ahod' then
    return query
    select
      'ahod'::text,
      'ahod'::text,
      v_today,
      v_tomorrow,
      count(distinct o.id) filter (where o.start_date <= v_today and o.end_date >= v_today)::integer,
      count(distinct o.id) filter (where o.start_date = v_tomorrow)::integer,
      count(distinct o.id) filter (where o.end_date < v_today)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow and coalesce(o.od_type, 'individual') <> 'event')::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow and o.od_type = 'event')::integer
    from public.od_records o
    join public.department_authority_assignments daa
      on daa.user_id = v_uid
     and daa.is_active = true
     and daa.authority_role in ('ahod', 'department_head')
     and daa.department_id = o.department_id
    where o.status in ('pending_ahod', 'pending_department')
      and o.start_date <= v_tomorrow
    having count(distinct o.id) filter (where o.start_date <= v_tomorrow) > 0;
  end if;

  -- HOD: pending_hod (individual + event ODs)
  if p_role is null or p_role = 'hod' then
    return query
    select
      'hod'::text,
      'hod'::text,
      v_today,
      v_tomorrow,
      count(distinct o.id) filter (where o.start_date <= v_today and o.end_date >= v_today)::integer,
      count(distinct o.id) filter (where o.start_date = v_tomorrow)::integer,
      count(distinct o.id) filter (where o.end_date < v_today)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow)::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow and coalesce(o.od_type, 'individual') <> 'event')::integer,
      count(distinct o.id) filter (where o.start_date <= v_tomorrow and o.od_type = 'event')::integer
    from public.od_records o
    join public.department_authority_assignments daa
      on daa.user_id = v_uid
     and daa.is_active = true
     and daa.authority_role = 'hod'
     and daa.department_id = o.department_id
    where o.status = 'pending_hod'
      and o.start_date <= v_tomorrow
    having count(distinct o.id) filter (where o.start_date <= v_tomorrow) > 0;
  end if;
end;
$$;

revoke all on function public.get_urgent_tomorrow_od_alerts(text) from public;
grant execute on function public.get_urgent_tomorrow_od_alerts(text) to authenticated;

-- 2. Fix dispatch_scheduled_od_reminders with actual enum values & table names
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

    if not p_force and p_schedule_key is null then
      if v_now_time < v_sched_time or v_now_time >= (v_sched_time + interval '15 minutes') then
        continue;
      end if;
    end if;

    v_target_date := v_today + v_day_offset;

    for v_rec in
      with pending_items as (
        -- CI stage (individual ODs only)
        select
          caa.user_id as recipient_user_id,
          'ci'::text as stage,
          o.id as od_id
        from public.od_records o
        join public.students s on s.id = o.student_id
        join public.class_admin_assignments caa
          on caa.is_active = true
         and caa.class_id = s.class_id
        where o.status = 'pending_class_incharge'
          and coalesce(o.od_type, 'individual') <> 'event'
          and o.start_date <= v_target_date
          and o.end_date >= v_today

        union all

        -- Mentor stage (individual ODs only)
        select
          ma.mentor_user_id as recipient_user_id,
          'mentor'::text as stage,
          o.id as od_id
        from public.od_records o
        join public.mentor_assignments ma
          on ma.student_id = o.student_id
         and ma.is_active = true
        where o.status = 'pending_mentor'
          and coalesce(o.od_type, 'individual') <> 'event'
          and o.start_date <= v_target_date
          and o.end_date >= v_today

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
        where o.status in ('pending_ahod', 'pending_department')
          and o.start_date <= v_target_date
          and o.end_date >= v_today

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
          and o.start_date <= v_target_date
          and o.end_date >= v_today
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

-- 3. Immediate Urgent Reminder Trigger when an OD for Today/Tomorrow enters a pending stage
create or replace function public.notify_immediate_urgent_od_stage()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_tomorrow date := v_today + 1;
  v_stage text;
  v_action_url text;
  v_student public.students%rowtype;
  v_recipient uuid;
  v_disp_id uuid;
  v_notif_id uuid;
  v_when text;
begin
  if new.status not in ('pending_class_incharge', 'pending_mentor', 'pending_ahod', 'pending_department', 'pending_hod') then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.status is not distinct from new.status then
    return new;
  end if;

  -- Only fire immediate urgent reminder if OD starts today or tomorrow (or spans today)
  if not (new.start_date <= v_tomorrow and new.end_date >= v_today) then
    return new;
  end if;

  select * into v_student from public.students where id = new.student_id;
  if not found then
    return new;
  end if;

  v_when := case
    when new.start_date <= v_today and new.end_date >= v_today then 'today'
    else 'tomorrow'
  end;

  if new.status = 'pending_class_incharge' and coalesce(new.od_type, 'individual') <> 'event' then
    v_stage := 'ci';
    v_action_url := '/class-incharge/pending';
    for v_recipient in
      select caa.user_id
      from public.class_admin_assignments caa
      where caa.class_id = v_student.class_id
        and caa.is_active = true
    loop
      insert into public.od_reminder_dispatches (
        target_date, schedule_key, recipient_user_id, stage, pending_count, od_record_ids
      ) values (
        new.start_date, 'immediate_' || new.id::text, v_recipient, v_stage, 1, array[new.id]
      )
      on conflict (target_date, schedule_key, recipient_user_id, stage) do nothing
      returning id into v_disp_id;

      if v_disp_id is not null then
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_recipient,
          'od_update',
          format('Urgent OD (%s) — Class Incharge Review', initcap(v_when)),
          format('%s (%s) has an OD "%s" scheduled for %s (%s). Please review.', v_student.full_name, v_student.register_no, new.event_or_activity_name, v_when, to_char(new.start_date, 'DD Mon YYYY')),
          v_action_url,
          'od_records',
          new.id
        ) returning id into v_notif_id;
        update public.od_reminder_dispatches set notification_id = v_notif_id where id = v_disp_id;
      end if;
    end loop;

  elsif new.status = 'pending_mentor' and coalesce(new.od_type, 'individual') <> 'event' then
    v_stage := 'mentor';
    v_action_url := '/mentor/pending';
    for v_recipient in
      select ma.mentor_user_id
      from public.mentor_assignments ma
      where ma.student_id = new.student_id
        and ma.is_active = true
    loop
      insert into public.od_reminder_dispatches (
        target_date, schedule_key, recipient_user_id, stage, pending_count, od_record_ids
      ) values (
        new.start_date, 'immediate_' || new.id::text, v_recipient, v_stage, 1, array[new.id]
      )
      on conflict (target_date, schedule_key, recipient_user_id, stage) do nothing
      returning id into v_disp_id;

      if v_disp_id is not null then
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_recipient,
          'od_update',
          format('Urgent OD (%s) — Mentor Review', initcap(v_when)),
          format('%s (%s) has an OD "%s" scheduled for %s (%s). Please review.', v_student.full_name, v_student.register_no, new.event_or_activity_name, v_when, to_char(new.start_date, 'DD Mon YYYY')),
          v_action_url,
          'od_records',
          new.id
        ) returning id into v_notif_id;
        update public.od_reminder_dispatches set notification_id = v_notif_id where id = v_disp_id;
      end if;
    end loop;

  elsif new.status in ('pending_ahod', 'pending_department') then
    v_stage := 'ahod';
    v_action_url := case when new.od_type = 'event' then '/ahod/event-ods' else '/ahod/pending' end;
    for v_recipient in
      select daa.user_id
      from public.department_authority_assignments daa
      where daa.department_id = new.department_id
        and daa.authority_role in ('ahod', 'department_head')
        and daa.is_active = true
    loop
      insert into public.od_reminder_dispatches (
        target_date, schedule_key, recipient_user_id, stage, pending_count, od_record_ids
      ) values (
        new.start_date, 'immediate_' || new.id::text, v_recipient, v_stage, 1, array[new.id]
      )
      on conflict (target_date, schedule_key, recipient_user_id, stage) do nothing
      returning id into v_disp_id;

      if v_disp_id is not null then
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_recipient,
          'od_update',
          format('Urgent OD (%s) — AHOD Review', initcap(v_when)),
          format('%s (%s) has an OD "%s" scheduled for %s (%s). Please review.', v_student.full_name, v_student.register_no, new.event_or_activity_name, v_when, to_char(new.start_date, 'DD Mon YYYY')),
          v_action_url,
          'od_records',
          new.id
        ) returning id into v_notif_id;
        update public.od_reminder_dispatches set notification_id = v_notif_id where id = v_disp_id;
      end if;
    end loop;

  elsif new.status = 'pending_hod' then
    v_stage := 'hod';
    v_action_url := case when new.od_type = 'event' then '/hod/event-ods' else '/hod/pending' end;
    for v_recipient in
      select daa.user_id
      from public.department_authority_assignments daa
      where daa.department_id = new.department_id
        and daa.authority_role = 'hod'
        and daa.is_active = true
    loop
      insert into public.od_reminder_dispatches (
        target_date, schedule_key, recipient_user_id, stage, pending_count, od_record_ids
      ) values (
        new.start_date, 'immediate_' || new.id::text, v_recipient, v_stage, 1, array[new.id]
      )
      on conflict (target_date, schedule_key, recipient_user_id, stage) do nothing
      returning id into v_disp_id;

      if v_disp_id is not null then
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_recipient,
          'od_update',
          format('Urgent OD (%s) — HOD Signature Required', initcap(v_when)),
          format('%s (%s) has an OD "%s" scheduled for %s (%s). Please review and sign.', v_student.full_name, v_student.register_no, new.event_or_activity_name, v_when, to_char(new.start_date, 'DD Mon YYYY')),
          v_action_url,
          'od_records',
          new.id
        ) returning id into v_notif_id;
        update public.od_reminder_dispatches set notification_id = v_notif_id where id = v_disp_id;
      end if;
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_od_immediate_urgent_reminder on public.od_records;
create trigger trg_od_immediate_urgent_reminder
  after insert or update of status on public.od_records
  for each row
  execute function public.notify_immediate_urgent_od_stage();
