-- Fix student_edit_od_record: application_category is text (not enum public.application_category)
create or replace function public.student_edit_od_record(
  p_od_record_id uuid,
  p_event_name text,
  p_event_category text default null,
  p_organizer text default null,
  p_venue text default null,
  p_reason text default null,
  p_start_date date default null,
  p_end_date date default null,
  p_start_time time default null,
  p_end_time time default null,
  p_application_category text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_stu public.students%rowtype;
  v_new_start_date date;
  v_new_end_date date;
  v_new_start_time time;
  v_new_end_time time;
begin
  select * into v_od from public.od_records where id = p_od_record_id for update;
  if not found then raise exception 'OD application not found.'; end if;

  select * into v_stu from public.students where id = v_od.student_id;
  if not found or v_stu.user_id <> auth.uid() then
    raise exception 'Unauthorized: you can only edit your own OD applications.';
  end if;

  if v_od.od_type <> 'individual' then
    raise exception 'Event Head-assigned group OD applications cannot be edited by students.';
  end if;

  if v_od.status not in ('pending_class_incharge', 'pending_event_head')
     or v_od.class_incharge_approved_at is not null
     or v_od.mentor_approved_at is not null
     or v_od.event_head_verified_at is not null
     or v_od.ahod_approved_at is not null
     or v_od.hod_approved_at is not null
     or exists (select 1 from public.od_approvals a where a.od_record_id = v_od.id and a.revision_number = v_od.current_revision) then
    raise exception 'This OD application has already been reviewed and can no longer be edited.';
  end if;

  v_new_start_date := coalesce(p_start_date, v_od.start_date);
  v_new_end_date := coalesce(p_end_date, v_od.end_date);
  v_new_start_time := coalesce(p_start_time, v_od.start_time);
  v_new_end_time := coalesce(p_end_time, v_od.end_time);

  if (v_new_end_date < v_new_start_date) or (v_new_end_date = v_new_start_date and v_new_end_time <= v_new_start_time) then
    raise exception 'End date and time must be later than start date and time.';
  end if;

  update public.od_records
  set event_or_activity_name = coalesce(nullif(trim(p_event_name), ''), event_or_activity_name),
      event_category = coalesce(nullif(trim(p_event_category), ''), event_category),
      organizer = coalesce(nullif(trim(p_organizer), ''), organizer),
      venue = coalesce(nullif(trim(p_venue), ''), venue),
      reason = coalesce(nullif(trim(p_reason), ''), reason),
      start_date = v_new_start_date,
      end_date = v_new_end_date,
      start_time = v_new_start_time,
      end_time = v_new_end_time,
      application_category = case
        when p_application_category in ('advance', 'retrospective') then p_application_category
        else application_category
      end,
      updated_at = now()
  where id = v_od.id;

  perform public.write_audit_log(
    auth.uid(), 'student', 'student_edit_od', 'od_records', v_od.id,
    jsonb_build_object('event_or_activity_name', v_od.event_or_activity_name, 'start_date', v_od.start_date, 'end_date', v_od.end_date, 'start_time', v_od.start_time, 'end_time', v_od.end_time),
    jsonb_build_object('event_or_activity_name', trim(p_event_name), 'start_date', v_new_start_date, 'end_date', v_new_end_date, 'start_time', v_new_start_time, 'end_time', v_new_end_time),
    'Student updated OD before review'
  );

  return jsonb_build_object('ok', true, 'od_record_id', v_od.id);
end;
$$;
