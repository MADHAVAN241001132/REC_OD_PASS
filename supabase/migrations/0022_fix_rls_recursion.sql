-- Migration 0022: Eliminate RLS infinite recursion between faculty, students, class_timetable, and notifications

create or replace function public.current_faculty_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.faculty where user_id = auth.uid() limit 1;
$$;

create or replace function public.current_student_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.students where user_id = auth.uid() limit 1;
$$;

create or replace function public.current_student_class_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select class_id from public.students where user_id = auth.uid() limit 1;
$$;

create or replace function public.faculty_teaches_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.faculty f
    join public.class_timetable ct on ct.faculty_id = f.id
    where f.user_id = auth.uid()
      and ct.class_id = p_class_id
  );
$$;

create or replace function public.student_has_faculty(p_faculty_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.students s
    join public.class_timetable ct on ct.class_id = s.class_id
    where s.user_id = auth.uid()
      and ct.faculty_id = p_faculty_id
  );
$$;

create or replace function public.is_dept_head_for(p_dept_id uuid)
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
      and daa.authority_role = 'department_head'
      and daa.is_active = true
  );
$$;

create or replace function public.is_class_admin_for(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.class_admin_assignments caa
    where caa.user_id = auth.uid()
      and caa.class_id = p_class_id
      and caa.is_active = true
  );
$$;

create or replace function public.faculty_has_od_notification(p_od_record_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.faculty_od_notifications fon
    join public.faculty f on f.id = fon.faculty_id
    where fon.od_record_id = p_od_record_id
      and f.user_id = auth.uid()
  );
$$;

-- Replace cyclic policies cleanly
drop policy if exists "faculty_select_authenticated" on public.faculty;
create policy "faculty_select_authenticated"
on public.faculty for select to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
  or public.has_role('hod')
  or public.has_role('department_head')
  or public.has_role('class_admin')
  or public.student_has_faculty(faculty.id)
);

drop policy if exists "students_select_scoped" on public.students;
create policy "students_select_scoped"
on public.students for select to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
  or public.has_role('hod')
  or public.has_role('event_head')
  or (public.has_role('department_head') and public.is_dept_head_for(students.department_id))
  or (public.has_role('class_admin') and (students.class_id is null or public.is_class_admin_for(students.class_id)))
  or (public.has_role('faculty') and public.faculty_teaches_class(students.class_id))
);

drop policy if exists "students_class_admin_assign" on public.students;
create policy "students_class_admin_assign"
on public.students for update to authenticated
using (
  public.has_role('class_admin')
  and (students.class_id is null or public.is_class_admin_for(students.class_id))
)
with check (
  public.has_role('class_admin')
  and (students.class_id is null or public.is_class_admin_for(students.class_id))
);

drop policy if exists "class_timetable_read" on public.class_timetable;
create policy "class_timetable_read" on public.class_timetable for select to authenticated
using (
  public.is_admin()
  or public.has_role('hod')
  or public.has_role('department_head')
  or faculty_id = public.current_faculty_id()
  or class_id = public.current_student_class_id()
  or public.is_class_admin_for(class_id)
);

drop policy if exists "od_records_select_scoped" on public.od_records;
create policy "od_records_select_scoped" on public.od_records for select to authenticated
using (
  public.is_admin()
  or student_id = public.current_student_id()
  or exists (select 1 from public.events e where e.id = od_records.event_id and e.event_head_id = auth.uid())
  or (public.has_role('department_head') and public.is_dept_head_for(od_records.department_id))
  or public.has_role('hod')
  or (public.has_role('class_admin') and public.is_class_admin_for(od_records.class_id))
  or (public.has_role('faculty') and od_records.status in ('hod_approved', 'revoked') and public.faculty_has_od_notification(od_records.id))
);

drop policy if exists "od_passes_select_scoped" on public.od_passes;
create policy "od_passes_select_scoped" on public.od_passes for select to authenticated
using (
  public.is_admin()
  or student_id = public.current_student_id()
  or public.has_role('hod')
  or public.has_role('department_head')
  or public.has_role('faculty')
  or exists (
    select 1 from public.od_records r
    join public.events e on e.id = r.event_id
    where r.id = od_passes.od_record_id and e.event_head_id = auth.uid()
  )
  or exists (
    select 1 from public.od_records r
    where r.id = od_passes.od_record_id and public.is_class_admin_for(r.class_id)
  )
);

drop policy if exists "faculty_od_notifications_own_only" on public.faculty_od_notifications;
create policy "faculty_od_notifications_own_only"
on public.faculty_od_notifications for select to authenticated
using (
  public.is_admin()
  or faculty_id = public.current_faculty_id()
);

drop policy if exists "faculty_od_notifications_mark_viewed" on public.faculty_od_notifications;
create policy "faculty_od_notifications_mark_viewed"
on public.faculty_od_notifications for update to authenticated
using (faculty_id = public.current_faculty_id())
with check (faculty_id = public.current_faculty_id());
