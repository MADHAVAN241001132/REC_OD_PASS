-- Migration 0090: Fix od_pass_id lookup in sync_completed_od_certificate_requirements (join od_passes)
create or replace function public.sync_completed_od_certificate_requirements(p_student_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_enabled boolean := public.get_setting_bool('cert_compliance_enabled', true);
  v_grace_days integer := public.get_setting_int('cert_grace_period_days', 0);
  v_today_ist date := (now() at time zone 'Asia/Kolkata')::date;
  v_cutoff date := v_today_ist - v_grace_days;
  v_exempt_cats text[] := array[]::text[];
  v_rec record;
  v_sub_id uuid;
  v_inserted integer := 0;
begin
  if not v_enabled then
    return 0;
  end if;

  select coalesce(array_agg(lower(x)), array[]::text[])
  into v_exempt_cats
  from (
    select jsonb_array_elements_text(value) as x
    from public.system_settings
    where key = 'cert_auto_exempt_categories'
      and jsonb_typeof(value) = 'array'
  ) t;

  for v_rec in
    select
      r.id as od_record_id,
      op.pass_id as od_pass_id,
      r.student_id,
      r.event_id,
      r.event_or_activity_name as event_name,
      coalesce(r.event_category, 'individual') as event_category,
      r.end_date,
      s.user_id as student_user_id,
      ev.event_head_id as responsible_user_id
    from public.od_records r
    join public.students s on s.id = r.student_id and s.is_active = true
    left join public.od_passes op on op.od_record_id = r.id
    left join public.events ev on ev.id = r.event_id
    where r.status = 'hod_approved'
      and r.end_date < v_cutoff
      and (p_student_id is null or r.student_id = p_student_id)
      and not (lower(coalesce(r.event_category, '')) = any(v_exempt_cats))
      and not exists (
        select 1 from public.event_certificate_submissions ecs
        where ecs.od_record_id = r.id
      )
  loop
    insert into public.event_certificate_submissions (
      od_record_id, od_pass_id, student_id, event_id, event_name, event_category,
      event_date, responsible_user_id, status, due_date, is_mandatory
    ) values (
      v_rec.od_record_id, v_rec.od_pass_id, v_rec.student_id, v_rec.event_id,
      v_rec.event_name, v_rec.event_category, v_rec.end_date, v_rec.responsible_user_id,
      'awaiting_upload', v_rec.end_date + 7, true
    )
    on conflict (od_record_id) do nothing
    returning id into v_sub_id;

    if v_sub_id is not null then
      v_inserted := v_inserted + 1;
      insert into public.event_certificate_history (
        submission_id, action, actor_name, remarks, metadata
      ) values (
        v_sub_id, 'Certificate Requirement Activated', 'System',
        'Completed OD pass requires post-event certificate upload.',
        jsonb_build_object('od_pass_id', v_rec.od_pass_id, 'event_date', v_rec.end_date)
      );

      if v_rec.student_user_id is not null then
        insert into public.notifications (
          user_id, category, title, message, action_url, related_entity_type, related_entity_id
        ) values (
          v_rec.student_user_id,
          'event_status',
          'Certificate Upload Required',
          format('Please upload your post-event certificate for "%s" (%s) to maintain OD eligibility.', v_rec.event_name, coalesce(v_rec.od_pass_id, 'OD Pass')),
          '/student/certificates',
          'event_certificate_submissions',
          v_sub_id
        );
      end if;
    end if;
  end loop;

  return v_inserted;
end;
$$;
