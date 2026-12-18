-- Fix get_od_reviewer_details removing non-existent v_od.event_head_id field reference
create or replace function public.get_od_reviewer_details(p_od_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_od public.od_records%rowtype;
  v_stu_class_id uuid;
  v_stu_dept_id uuid;
  v_class_id uuid;
  v_dept_id uuid;
  v_ci_name text;
  v_mentor_name text;
  v_ahod_name text;
  v_hod_name text;
  v_eh_name text;
  v_rev_name text;
  v_rev_role text;
  v_rev_reason text;
  v_rev_at timestamptz;
  v_pass_hod_name text;
begin
  select * into v_od from public.od_records where id = p_od_id;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select s.class_id, s.department_id into v_stu_class_id, v_stu_dept_id
  from public.students s where s.id = v_od.student_id;

  v_class_id := coalesce(v_od.class_id, v_stu_class_id);
  v_dept_id := coalesce(v_od.department_id, v_stu_dept_id);

  select p.full_name into v_ci_name
  from public.profiles p
  where p.id = coalesce(
    v_od.class_incharge_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role in ('class_incharge','class_admin') order by a.created_at desc limit 1),
    (select caa.user_id from public.class_admin_assignments caa where caa.class_id = v_class_id and caa.is_active = true order by caa.created_at desc limit 1)
  );

  select p.full_name into v_mentor_name
  from public.profiles p
  where p.id = coalesce(
    v_od.mentor_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'mentor' order by a.created_at desc limit 1),
    (select ma.mentor_user_id from public.mentor_assignments ma where ma.student_id = v_od.student_id and ma.is_active = true order by ma.created_at desc limit 1)
  );

  select p.full_name into v_ahod_name
  from public.profiles p
  where p.id = coalesce(
    v_od.ahod_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role in ('ahod','department_head') order by a.created_at desc limit 1),
    (select daa.user_id from public.department_authority_assignments daa where daa.department_id = v_dept_id and daa.authority_role in ('ahod','department_head') and daa.is_active = true order by daa.created_at desc limit 1)
  );

  select hod_name into v_pass_hod_name from public.od_passes where od_record_id = v_od.id limit 1;
  select p.full_name into v_hod_name
  from public.profiles p
  where p.id = coalesce(
    v_od.hod_id,
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'hod' order by a.created_at desc limit 1),
    (select daa.user_id from public.department_authority_assignments daa where daa.department_id = v_dept_id and daa.authority_role = 'hod' and daa.is_active = true order by daa.created_at desc limit 1)
  );
  v_hod_name := coalesce(nullif(v_pass_hod_name, ''), v_hod_name);

  select p.full_name into v_eh_name
  from public.profiles p
  where p.id = coalesce(
    v_od.event_head_verified_by,
    (select e.event_head_id from public.events e where e.id = v_od.event_id limit 1),
    (select a.actor_id from public.od_approvals a where a.od_record_id = v_od.id and a.actor_role = 'event_head' order by a.created_at desc limit 1)
  );

  select p.full_name, coalesce(pr.revoked_role, 'authority'), pr.revocation_reason, pr.revoked_at
  into v_rev_name, v_rev_role, v_rev_reason, v_rev_at
  from public.pass_revocations pr
  left join public.profiles p on p.id = pr.revoked_by
  where pr.od_record_id = v_od.id
  order by pr.revoked_at desc
  limit 1;

  return jsonb_build_object(
    'found', true,
    'ci_name', v_ci_name,
    'mentor_name', v_mentor_name,
    'ahod_name', v_ahod_name,
    'hod_name', v_hod_name,
    'event_head_name', v_eh_name,
    'revoked_by_name', v_rev_name,
    'revoked_by_role', v_rev_role,
    'revocation_reason', v_rev_reason,
    'revoked_at', v_rev_at
  );
end;
$$;

grant execute on function public.get_od_reviewer_details(uuid) to authenticated;
