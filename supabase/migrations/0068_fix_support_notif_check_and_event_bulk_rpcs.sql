-- Migration 0068:
-- 1) Fix notifications_category_check so Support Tickets, OD Withdrawals, and Event Updates succeed.
-- 2) Atomic AHOD & HOD Event-Wise Bulk Approval RPCs enforcing mandatory AHOD -> HOD routing.
-- 3) Event Edit RPC with audit logging and safe protection of already-approved OD passes.

-- ── 1. Extend notifications.category check constraint (Fixes Priority 2 & 3) ─
alter table public.notifications drop constraint if exists notifications_category_check;
alter table public.notifications add constraint notifications_category_check check (
  category in (
    'submission', 'dept_approval', 'dept_rejection', 'hod_approval',
    'hod_rejection', 'pass_issued', 'pass_revoked', 'event_status',
    'faculty_od', 'admin_validation', 'account', 'general',
    'support_ticket', 'od_update', 'event_update'
  )
);

-- ── 2. AHOD One-Click Event-Wise Bulk Decision RPC (Req 1.8) ──────────────────
create or replace function public.ahod_bulk_decide_event_ods(
  p_event_id uuid,
  p_decision text,
  p_remarks text default null,
  p_od_record_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev public.events%rowtype;
  v_od record;
  v_decision text := lower(trim(coalesce(p_decision, '')));
  v_remarks text := trim(coalesce(p_remarks, ''));
  v_succeeded integer := 0;
  v_skipped integer := 0;
  v_failed integer := 0;
  v_hod_user uuid;
  v_batch_id uuid := gen_random_uuid();
begin
  if not (public.has_role('ahod') or public.is_admin()) then
    raise exception 'AHOD authorization required.';
  end if;
  if v_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject.';
  end if;
  if v_decision = 'reject' and char_length(v_remarks) < 5 then
    raise exception 'Rejection reason must be at least 5 characters.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;

  for v_od in
    select o.*
    from public.od_records o
    where o.event_id = p_event_id
      and o.od_type = 'event'
      and o.status = 'pending_ahod'
      and (p_od_record_ids is null or o.id = any(p_od_record_ids))
    for update
  loop
    begin
      if v_decision = 'approve' then
        update public.od_records
        set status = 'pending_hod',
            ahod_approved_by = auth.uid(),
            ahod_approved_at = now(),
            ahod_remarks = coalesce(nullif(v_remarks, ''), 'Accepted & Forwarded to HOD'),
            updated_at = now()
        where id = v_od.id;

        insert into public.od_approvals (
          od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
        ) values (
          v_od.id, v_od.current_revision, auth.uid(), 'ahod',
          'pending_ahod'::public.od_status, 'pending_hod'::public.od_status,
          coalesce(nullif(v_remarks, ''), 'Accepted & Forwarded by AHOD to HOD')
        );
      else
        update public.od_records
        set status = 'rejected',
            rejected_by = auth.uid(),
            rejected_role = 'ahod',
            rejected_at = now(),
            rejection_reason = v_remarks,
            updated_at = now()
        where id = v_od.id;

        insert into public.od_approvals (
          od_record_id, revision_number, actor_id, actor_role, previous_status, new_status, remarks
        ) values (
          v_od.id, v_od.current_revision, auth.uid(), 'ahod',
          'pending_ahod'::public.od_status, 'rejected'::public.od_status, v_remarks
        );
      end if;
      v_succeeded := v_succeeded + 1;
    exception when others then
      v_failed := v_failed + 1;
    end;
  end loop;

  if v_succeeded = 0 then
    raise exception 'No eligible pending AHOD participant requests found for this event.';
  end if;

  if v_decision = 'approve' then
    if not exists (
      select 1 from public.od_records where event_id = p_event_id and status = 'pending_ahod'
    ) then
      update public.events set status = 'pending_hod' where id = p_event_id and status = 'pending_ahod';
    end if;

    for v_hod_user in
      select distinct daa.user_id
      from public.department_authority_assignments daa
      where daa.authority_role = 'hod' and daa.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_hod_user, 'dept_approval', 'Event Group OD Forwarded by AHOD',
        format('AHOD forwarded %s participant(s) for "%s" to HOD Digital Signature.', v_succeeded, v_ev.event_name),
        '/hod/event-ods', 'events', p_event_id
      );
    end loop;
  end if;

  perform public.write_audit_log(
    auth.uid(), 'ahod', 'ahod_bulk_' || v_decision || '_event_od', 'events', p_event_id,
    jsonb_build_object('status', v_ev.status),
    jsonb_build_object('batch_id', v_batch_id, 'succeeded', v_succeeded, 'failed', v_failed),
    nullif(v_remarks, '')
  );

  return jsonb_build_object('succeeded', v_succeeded, 'skipped', v_skipped, 'failed', v_failed, 'batch_id', v_batch_id);
end;
$$;

grant execute on function public.ahod_bulk_decide_event_ods(uuid, text, text, uuid[]) to authenticated;

-- ── 3. HOD One-Click Event-Wise Bulk Approval & Digital Pass Generation (Req 1.9) ─
create or replace function public.hod_bulk_decide_event_ods(
  p_event_id uuid,
  p_decision text,
  p_remarks text default null,
  p_od_record_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ev public.events%rowtype;
  v_od record;
  v_decision text := lower(trim(coalesce(p_decision, '')));
  v_remarks text := trim(coalesce(p_remarks, ''));
  v_succeeded integer := 0;
  v_failed integer := 0;
  v_sig public.hod_signatures%rowtype;
  v_batch_id uuid := gen_random_uuid();
begin
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'HOD authorization required.';
  end if;
  if v_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject.';
  end if;
  if v_decision = 'reject' and char_length(v_remarks) < 5 then
    raise exception 'Rejection reason must be at least 5 characters.';
  end if;

  select * into v_ev from public.events where id = p_event_id;
  if not found then raise exception 'Event not found.'; end if;

  if v_decision = 'approve' then
    select * into v_sig from public.hod_signatures
    where hod_user_id = auth.uid() and is_active = true
    order by created_at desc limit 1;
    if not found then
      raise exception 'Active HOD digital signature not found. Configure your signature under Digital Signature first.';
    end if;
  end if;

  for v_od in
    select o.*
    from public.od_records o
    where o.event_id = p_event_id
      and o.od_type = 'event'
      and o.status = 'pending_hod'
      and o.ahod_approved_at is not null
      and (p_od_record_ids is null or o.id = any(p_od_record_ids))
    for update
  loop
    begin
      if v_decision = 'approve' then
        perform public.hod_sign_and_approve_od(
          v_od.id,
          coalesce(nullif(v_remarks, ''), 'Approved & Digitally Signed by HOD (Event Batch)')
        );
      else
        perform public.hod_reject_od(v_od.id, v_remarks);
      end if;
      v_succeeded := v_succeeded + 1;
    exception when others then
      v_failed := v_failed + 1;
    end;
  end loop;

  if v_succeeded = 0 then
    raise exception 'No eligible AHOD-approved participant requests found for HOD decision.';
  end if;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'hod_bulk_' || v_decision || '_event_od', 'events', p_event_id,
    null,
    jsonb_build_object('batch_id', v_batch_id, 'succeeded', v_succeeded, 'failed', v_failed),
    nullif(v_remarks, '')
  );

  return jsonb_build_object('succeeded', v_succeeded, 'failed', v_failed, 'batch_id', v_batch_id);
end;
$$;

grant execute on function public.hod_bulk_decide_event_ods(uuid, text, text, uuid[]) to authenticated;

-- Also enforce mandatory AHOD check inside legacy hod_approve_event_consolidated_od
create or replace function public.hod_approve_event_consolidated_od(
  p_event_id uuid,
  p_decision text,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_res jsonb;
begin
  v_res := public.hod_bulk_decide_event_ods(p_event_id, p_decision, p_remarks, null);
  return jsonb_build_object('passes_issued', coalesce((v_res->>'succeeded')::integer, 0), 'result', v_res);
end;
$$;

-- ── 4. Safe Event Head Edit Event RPC (Req 1.3) ───────────────────────────────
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
  if not (public.has_role('event_head') or public.is_admin()) then
    raise exception 'Event Head authorization required.';
  end if;

  select * into v_ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found.'; end if;
  if v_ev.event_head_id <> auth.uid() and not public.is_admin() then
    raise exception 'You can only edit your own events.';
  end if;
  if char_length(v_name) < 3 then
    raise exception 'Event name must be at least 3 characters.';
  end if;

  select count(*) into v_approved_count
  from public.od_records
  where event_id = p_event_id and status = 'hod_approved';

  -- Prevent silently mutating schedule of already-issued OD passes
  if v_approved_count > 0 and (
    (p_payload->>'start_date')::date is distinct from v_ev.start_date
    or (p_payload->>'end_date')::date is distinct from v_ev.end_date
    or (p_payload->>'start_time')::time is distinct from v_ev.start_time
    or (p_payload->>'end_time')::time is distinct from v_ev.end_time
  ) then
    raise exception 'Cannot modify event schedule dates/times because % participant(s) already have finalized HOD-approved OD passes.', v_approved_count;
  end if;

  update public.events
  set event_name = v_name,
      category = nullif(trim(coalesce(p_payload->>'category', '')), ''),
      event_type = coalesce(nullif(trim(coalesce(p_payload->>'category', '')), ''), v_ev.event_type),
      club_name = nullif(trim(coalesce(p_payload->>'club_name', '')), ''),
      organizer = nullif(trim(coalesce(p_payload->>'organizer', '')), ''),
      description = nullif(trim(coalesce(p_payload->>'description', '')), ''),
      venue = nullif(trim(coalesce(p_payload->>'venue', '')), ''),
      start_date = coalesce((p_payload->>'start_date')::date, v_ev.start_date),
      end_date = coalesce((p_payload->>'end_date')::date, v_ev.end_date),
      start_time = coalesce((p_payload->>'start_time')::time, v_ev.start_time),
      end_time = coalesce((p_payload->>'end_time')::time, v_ev.end_time),
      registration_deadline_date = (p_payload->>'registration_deadline_date')::date,
      registration_deadline_time = coalesce((p_payload->>'registration_deadline_time')::time, v_ev.registration_deadline_time),
      max_capacity = nullif(p_payload->>'max_capacity', '')::integer,
      additional_instructions = nullif(trim(coalesce(p_payload->>'additional_instructions', '')), ''),
      poster_path = case when p_payload ? 'poster_path' then nullif(p_payload->>'poster_path', '') else v_ev.poster_path end,
      status = case
        when (p_payload->>'publish_now')::boolean = true and v_ev.status = 'draft' then 'registration_open'::public.event_status
        else v_ev.status
      end,
      updated_at = now()
  where id = p_event_id;

  perform public.write_audit_log(
    auth.uid(), 'event_head', 'event_head_update_event', 'events', p_event_id,
    jsonb_build_object('event_name', v_ev.event_name, 'start_date', v_ev.start_date, 'end_date', v_ev.end_date),
    p_payload,
    null
  );

  return jsonb_build_object('event_id', p_event_id, 'updated', true);
end;
$$;

grant execute on function public.event_head_update_event(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
