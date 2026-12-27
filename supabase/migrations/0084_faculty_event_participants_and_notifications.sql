-- Migration 0084: Department-Wide Event Participant Selection & Event Publish Notifications for Faculty

-- 1. Secure RPC for Event Organizers (Faculty / Event Head / Admin) to view all eligible students in their department
create or replace function public.get_event_eligible_students(
  p_event_id uuid
)
returns table (
  id uuid,
  full_name text,
  roll_no text,
  register_no text,
  year_of_study integer,
  section text,
  department_id uuid,
  department_name text,
  semester_number integer,
  semester_label text,
  academic_year_label text
)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_dept_id uuid;
begin
  select * into v_ev from public.events where events.id = p_event_id;
  if not found then
    raise exception 'Event not found.';
  end if;

  if not (
    public.is_admin()
    or public.has_role('event_head')
    or (public.is_active_faculty() and (v_ev.event_head_id = auth.uid() or v_ev.created_by = auth.uid()))
  ) then
    raise exception 'Only the event organizer, Event Head, or Admin can view eligible participants.';
  end if;

  v_dept_id := v_ev.department_id;
  if v_dept_id is null then
    select f.department_id into v_dept_id
    from public.faculty f
    where f.user_id = auth.uid()
    limit 1;
  end if;

  return query
  select
    s.id,
    s.full_name,
    s.roll_no,
    s.register_no,
    s.year_of_study,
    s.section,
    s.department_id,
    coalesce(d.name, 'Information Technology') as department_name,
    sem.semester_number,
    sem.label as semester_label,
    ay.label as academic_year_label
  from public.students s
  join public.profiles p on p.id = s.user_id and p.is_active = true
  left join public.departments d on d.id = s.department_id
  left join public.semesters sem on sem.id = s.semester_id
  left join public.academic_years ay on ay.id = s.academic_year_id
  where s.is_active = true
    and (v_dept_id is null or s.department_id = v_dept_id)
    and (v_ev.eligible_years is null or cardinality(v_ev.eligible_years) = 0 or s.year_of_study = any(v_ev.eligible_years))
    and (v_ev.eligible_sections is null or cardinality(v_ev.eligible_sections) = 0 or s.section = any(v_ev.eligible_sections))
    and (v_ev.eligible_semesters is null or cardinality(v_ev.eligible_semesters) = 0 or sem.semester_number = any(v_ev.eligible_semesters))
  order by s.roll_no asc, s.full_name asc;
end;
$$;

revoke all on function public.get_event_eligible_students(uuid) from public;
grant execute on function public.get_event_eligible_students(uuid) to authenticated;

-- 2. Allow active faculty who own the event to add/remove participants (preserving Event Head & Admin access)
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
  if not (public.has_role('event_head') or public.is_admin() or public.is_active_faculty()) then
    raise exception 'Faculty or Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;
  if not public.is_admin() and v_ev.event_head_id <> auth.uid() and coalesce(v_ev.created_by, v_ev.event_head_id) <> auth.uid() then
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
        event_id, student_id, registration_status, registration_source, registered_by, added_by, status
      ) values (
        p_event_id, v_sid, 'registered', 'event_head_added', auth.uid(), auth.uid(), 'registered'
      )
      on conflict (event_id, student_id) do update
      set registration_status = 'registered',
          registration_source = 'event_head_added',
          registered_by = auth.uid(),
          added_by = auth.uid(),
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
  p_reason text default 'Removed by Organizer'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_part public.event_participants%rowtype;
begin
  if not (public.has_role('event_head') or public.is_admin() or public.is_active_faculty()) then
    raise exception 'Faculty or Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;
  if not public.is_admin() and v_ev.event_head_id <> auth.uid() and coalesce(v_ev.created_by, v_ev.event_head_id) <> auth.uid() then
    raise exception 'Unauthorized: You do not own this event.';
  end if;

  select * into v_part from public.event_participants where id = p_participant_id and event_id = p_event_id;
  if not found then raise exception 'Participant record not found.'; end if;
  if v_part.od_record_id is not null then
    raise exception 'Cannot remove participant after Event OD has been submitted. Withdraw OD first.';
  end if;

  update public.event_participants
  set registration_status = 'cancelled',
      status = 'cancelled',
      cancelled_at = now(),
      cancelled_by = auth.uid()
  where id = p_participant_id;
end;
$$;

-- 3. Update Event Publish Notification to include creator name, date, deadline & prevent duplicates
create or replace function public.notify_event_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_st record;
  v_creator text;
  v_deadline text;
begin
  if new.status in ('registration_open', 'published')
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and (tg_op = 'INSERT' or old.status = 'draft')
  then
    v_creator := coalesce(nullif(new.creator_name, ''), 'Faculty Organizer');
    v_deadline := case
      when new.registration_deadline_date is not null
        then format(' • Deadline: %s', to_char(new.registration_deadline_date, 'DD Mon YYYY'))
      else ''
    end;

    for v_st in
      select distinct s.user_id
      from public.students s
      join public.profiles p on p.id = s.user_id and p.is_active = true
      left join public.semesters sem on sem.id = s.semester_id
      where s.is_active = true
        and s.user_id is not null
        and (new.department_id is null or s.department_id = new.department_id)
        and (new.eligible_years is null or cardinality(new.eligible_years) = 0 or s.year_of_study = any(new.eligible_years))
        and (new.eligible_sections is null or cardinality(new.eligible_sections) = 0 or s.section = any(new.eligible_sections))
        and (new.eligible_semesters is null or cardinality(new.eligible_semesters) = 0 or sem.semester_number = any(new.eligible_semesters))
        and not exists (
          select 1 from public.notifications n
          where n.user_id = s.user_id
            and n.related_entity_type = 'events'
            and n.related_entity_id = new.id
            and n.title = 'New Institutional Event Published'
        )
    loop
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_st.user_id,
        'event_status',
        'New Institutional Event Published',
        format(
          '%s — Created by: %s (%s%s). Registration is now open. View event details and register.',
          new.event_name,
          v_creator,
          to_char(new.start_date, 'DD Mon YYYY'),
          v_deadline
        ),
        '/student/events',
        'events',
        new.id
      );
    end loop;
  end if;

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

-- 4. Ensure event_head_added also triggers direct student assignment notification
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

  if coalesce(new.registration_source, '') in ('assigned', 'faculty_assigned', 'event_head_assigned', 'event_head_added')
     or (coalesce(new.added_by, new.registered_by) is not null and coalesce(new.added_by, new.registered_by) is distinct from v_st.user_id)
  then
    if v_st.user_id is not null then
      insert into public.notifications (
        user_id, category, title, message, action_url, related_entity_type, related_entity_id
      ) values (
        v_st.user_id,
        'event_status',
        format('Assigned to Event: %s', v_ev.event_name),
        format('You have been assigned to "%s" on %s by %s.', v_ev.event_name, to_char(v_ev.start_date, 'DD Mon YYYY'), coalesce(nullif(v_ev.creator_name, ''), 'Organizer')),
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
