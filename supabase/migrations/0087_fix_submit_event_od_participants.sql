-- Migration 0087: Fix submit_event_od_participants schema mismatch & support Faculty + Event Head event OD submission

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
  v_is_eh boolean := public.has_role('event_head');
  v_is_fac boolean := public.is_active_faculty();
  v_actor_role public.app_role;
  v_actor_name text;
begin
  if not (v_is_eh or v_is_fac or public.is_admin()) then
    raise exception 'Only the organizing Faculty, Event Head, or Admin can submit Event OD requests.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found.';
  end if;

  if not (
    public.is_admin()
    or v_is_eh
    or (v_is_fac and (v_ev.event_head_id = auth.uid() or v_ev.created_by = auth.uid()))
  ) then
    raise exception 'Unauthorized: You can only submit Event OD requests for your own events.';
  end if;

  v_actor_role := case
    when v_is_eh then 'event_head'::public.app_role
    when v_is_fac then 'faculty'::public.app_role
    else 'admin'::public.app_role
  end;

  select coalesce(nullif(trim(p.full_name), ''), v_ev.creator_name, 'Event Organizer')
  into v_actor_name
  from public.profiles p
  where p.id = auth.uid();

  for v_part in
    select ep.id as part_id, ep.od_record_id, s.*
    from public.event_participants ep
    join public.students s on s.id = ep.student_id
    where ep.event_id = p_event_id
      and coalesce(ep.registration_status, 'registered') = 'registered'
      and (p_participant_ids is null or ep.id = any(p_participant_ids))
    order by s.roll_no asc
  loop
    if v_part.od_record_id is not null then
      if exists (
        select 1 from public.od_records o
        where o.id = v_part.od_record_id
          and o.status not in ('draft', 'cancelled', 'rejected')
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      update public.od_records
      set status = 'pending_ahod',
          current_revision = current_revision + 1,
          event_or_activity_name = v_ev.event_name,
          event_category = coalesce(v_ev.category, v_ev.event_type),
          organizer = coalesce(v_ev.organizer, v_ev.club_name, 'REC Event'),
          venue = coalesce(v_ev.venue, 'Campus'),
          start_date = v_ev.start_date,
          end_date = v_ev.end_date,
          start_time = v_ev.start_time,
          end_time = v_ev.end_time,
          event_head_verified_by = auth.uid(),
          event_head_verified_at = now(),
          ahod_id = null,
          ahod_approved_at = null,
          hod_id = null,
          hod_approved_at = null,
          updated_at = now()
      where id = v_part.od_record_id
      returning id, current_revision into v_od_id, v_rev;

      update public.event_participants
      set status = 'submitted'
      where id = v_part.part_id;
    else
      insert into public.od_records (
        od_type, application_category, student_id, event_id,
        academic_year_id, semester_id, department_id, class_id,
        event_or_activity_name, event_category, organizer, venue,
        reason, start_date, end_date, start_time, end_time,
        status, event_head_verified_by, event_head_verified_at
      ) values (
        'event', 'advance', v_part.id, p_event_id,
        coalesce(v_ev.academic_year_id, v_part.academic_year_id),
        v_part.semester_id,
        coalesce(v_part.department_id, v_ev.department_id),
        v_part.class_id,
        v_ev.event_name,
        coalesce(v_ev.category, v_ev.event_type),
        coalesce(v_ev.organizer, v_ev.club_name, 'REC Event'),
        coalesce(v_ev.venue, 'Campus'),
        coalesce(nullif(v_ev.description, ''), 'Official Event Participation: ' || v_ev.event_name),
        v_ev.start_date, v_ev.end_date, v_ev.start_time, v_ev.end_time,
        'pending_ahod', auth.uid(), now()
      )
      returning id, current_revision into v_od_id, v_rev;

      update public.event_participants
      set od_record_id = v_od_id, status = 'submitted'
      where id = v_part.part_id;
    end if;

    insert into public.od_approvals (
      od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
    ) values (
      v_od_id,
      coalesce(v_rev, 1),
      auth.uid(),
      v_actor_role,
      'draft'::public.od_status,
      'pending_ahod'::public.od_status,
      format('Submitted by %s to AHOD for review', v_actor_name)
    );

    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    if v_skipped > 0 then
      raise exception 'All % selected participant(s) have already been submitted for Event OD.', v_skipped;
    else
      raise exception 'No active registered participants found for this event.';
    end if;
  end if;

  update public.events
  set status = 'pending_ahod',
      submitted_at = coalesce(submitted_at, now()),
      updated_at = now()
  where id = p_event_id;

  for v_ahod_user in
    select distinct daa.user_id
    from public.department_authority_assignments daa
    where daa.authority_role in ('ahod', 'department_head')
      and daa.is_active = true
      and (v_ev.department_id is null or daa.department_id = v_ev.department_id)
  loop
    insert into public.notifications (
      user_id, category, title, message, action_url, related_entity_type, related_entity_id
    ) values (
      v_ahod_user,
      'dept_approval',
      'Event Group OD Awaiting AHOD Review',
      format('%s submitted %s participant(s) for "%s" to AHOD review.', v_actor_name, v_count, v_ev.event_name),
      '/ahod/event-ods',
      'events',
      p_event_id
    );
  end loop;

  perform public.write_audit_log(
    auth.uid(),
    v_actor_role::text,
    'event_submit_group_od_to_ahod',
    'events',
    p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('status', 'pending_ahod', 'participant_count', v_count, 'skipped', v_skipped),
    null
  );

  return jsonb_build_object(
    'event_id', p_event_id,
    'participant_count', v_count,
    'submitted', v_count,
    'skipped', v_skipped,
    'status', 'pending_ahod'
  );
end;
$$;
