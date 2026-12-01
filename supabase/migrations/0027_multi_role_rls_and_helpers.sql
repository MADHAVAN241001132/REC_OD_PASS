-- Migration 0027: Non-Recursive Multi-Role RLS Policies for All 8 Roles

create or replace function public.is_mentor_for(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.mentor_assignments ma
    where ma.student_id = p_student_id
      and ma.mentor_user_id = auth.uid()
      and ma.is_active = true
  );
$$;

create or replace function public.is_ahod_for(p_dept_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.department_authority_assignments daa
    where daa.user_id = auth.uid()
      and daa.department_id = p_dept_id
      and daa.authority_role in ('ahod', 'department_head')
      and daa.is_active = true
  );
$$;

-- Roles catalog readable by authenticated users
create policy "roles_read" on public.roles for select to authenticated using (true);

-- Mentor Groups & Assignments
create policy "mentor_groups_read" on public.mentor_groups for select to authenticated
using (public.is_admin() or mentor_user_id = auth.uid() or public.has_role('hod') or public.has_role('ahod'));
create policy "mentor_groups_manage" on public.mentor_groups for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "mentor_assignments_read" on public.mentor_assignments for select to authenticated
using (
  public.is_admin()
  or mentor_user_id = auth.uid()
  or student_id = public.current_student_id()
  or public.has_role('hod')
  or public.has_role('ahod')
);
create policy "mentor_assignments_admin_write" on public.mentor_assignments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

-- Event Head Assignments
create policy "event_head_assignments_read" on public.event_head_assignments for select to authenticated
using (public.is_admin() or user_id = auth.uid() or public.has_role('hod'));
create policy "event_head_assignments_admin_write" on public.event_head_assignments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

-- HOD Signatures: strict owner/admin isolation
create policy "hod_signatures_own_or_admin" on public.hod_signatures for all to authenticated
using (public.is_admin() or hod_user_id = auth.uid())
with check (public.is_admin() or (public.has_role('hod') and hod_user_id = auth.uid()));

-- Update Students RLS to include Mentor & Class Incharge
drop policy if exists "students_select_scoped" on public.students;
create policy "students_select_scoped" on public.students for select to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
  or public.has_role('hod')
  or public.has_role('event_head')
  or (public.has_role('ahod') and public.is_ahod_for(students.department_id))
  or (public.has_role('class_incharge') and (students.class_id is null or public.is_class_admin_for(students.class_id)))
  or (public.has_role('mentor') and public.is_mentor_for(students.id))
  or (public.has_role('faculty') and public.faculty_teaches_class(students.class_id))
);

-- Update OD Records RLS for all 8 roles without recursion
drop policy if exists "od_records_select_scoped" on public.od_records;
create policy "od_records_select_scoped" on public.od_records for select to authenticated
using (
  public.is_admin()
  or student_id = public.current_student_id()
  or (public.has_role('event_head') and (application_category = 'retrospective' or exists (select 1 from public.events e where e.id = od_records.event_id and e.event_head_id = auth.uid())))
  or (public.has_role('ahod') and public.is_ahod_for(od_records.department_id))
  or public.has_role('hod')
  or (public.has_role('class_incharge') and public.is_class_admin_for(od_records.class_id))
  or (public.has_role('mentor') and public.is_mentor_for(od_records.student_id))
  or (public.has_role('faculty') and od_records.status in ('hod_approved', 'revoked') and public.faculty_has_od_notification(od_records.id))
);

-- Update OD Passes RLS for all 8 roles
drop policy if exists "od_passes_select_scoped" on public.od_passes;
create policy "od_passes_select_scoped" on public.od_passes for select to authenticated
using (
  public.is_admin()
  or student_id = public.current_student_id()
  or public.has_role('hod')
  or public.has_role('ahod')
  or public.has_role('faculty')
  or public.has_role('event_head')
  or exists (select 1 from public.od_records r where r.id = od_passes.od_record_id and public.is_class_admin_for(r.class_id))
  or public.is_mentor_for(od_passes.student_id)
);

-- Update Storage policy for od-proofs to allow Class Incharge, Mentor, AHOD, Event Head, HOD, Admin
drop policy if exists "storage_od_proofs_read_authorized" on storage.objects;
create policy "storage_od_proofs_read_authorized"
on storage.objects for select to authenticated
using (
  bucket_id = 'od-proofs'
  and (
    public.is_admin()
    or (storage.foldername(name))[1] = auth.uid()::text
    or exists (
      select 1
      from public.od_attachments a
      join public.od_records r on r.id = a.od_record_id
      where a.bucket_id = 'od-proofs'
        and a.storage_path = name
        and (
          public.has_role('hod')
          or (public.has_role('ahod') and public.is_ahod_for(r.department_id))
          or (public.has_role('class_incharge') and public.is_class_admin_for(r.class_id))
          or (public.has_role('mentor') and public.is_mentor_for(r.student_id))
          or (public.has_role('event_head') and r.application_category = 'retrospective')
        )
    )
  )
);
