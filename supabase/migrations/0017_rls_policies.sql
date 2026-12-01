-- Migration 0017: Comprehensive Row Level Security (RLS) Policies for All 7 Roles
-- Note: login_identifiers & auth_rate_limits intentionally have NO public/authenticated policies (service-role only).

-- ── Profiles ────────────────────────────────────────────────────────────────
create policy "profiles_select_own_or_staff_scope"
on public.profiles for select to authenticated
using (
  id = auth.uid()
  or public.is_admin()
  or public.has_role('hod')
  or public.has_role('department_head')
);

create policy "profiles_update_own_safe"
on public.profiles for update to authenticated
using (id = auth.uid() or public.is_admin())
with check (id = auth.uid() or public.is_admin());

-- ── User Roles (Admin only for writes; user can read own role) ───────────────
create policy "user_roles_select_own_or_admin"
on public.user_roles for select to authenticated
using (user_id = auth.uid() or public.is_admin());

create policy "user_roles_admin_manage"
on public.user_roles for all to authenticated
using (public.is_admin())
with check (public.is_admin());

-- ── Account Security Settings ───────────────────────────────────────────────
create policy "account_security_own_or_admin"
on public.account_security_settings for all to authenticated
using (user_id = auth.uid() or public.is_admin())
with check (user_id = auth.uid() or public.is_admin());

-- ── Academic Structure (Read for authenticated; write for Admin only) ───────
create policy "academic_years_read" on public.academic_years for select to authenticated using (true);
create policy "academic_years_admin_write" on public.academic_years for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "semesters_read" on public.semesters for select to authenticated using (true);
create policy "semesters_admin_write" on public.semesters for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "departments_read" on public.departments for select to authenticated using (true);
create policy "departments_admin_write" on public.departments for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "dept_authority_read" on public.department_authority_assignments for select to authenticated
using (user_id = auth.uid() or public.is_admin() or public.has_role('hod'));
create policy "dept_authority_admin_write" on public.department_authority_assignments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "classes_read" on public.classes for select to authenticated using (true);
create policy "classes_admin_write" on public.classes for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "class_admin_assign_read" on public.class_admin_assignments for select to authenticated
using (user_id = auth.uid() or public.is_admin() or public.has_role('hod') or public.has_role('department_head'));
create policy "class_admin_assign_admin_write" on public.class_admin_assignments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

-- ── People: Faculty & Students ──────────────────────────────────────────────
create policy "faculty_select_authenticated"
on public.faculty for select to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
  or public.has_role('hod')
  or public.has_role('department_head')
  or exists (
    select 1 from public.class_timetable ct
    join public.students st on st.class_id = ct.class_id
    where ct.faculty_id = faculty.id and st.user_id = auth.uid()
  )
);

create policy "faculty_admin_write"
on public.faculty for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "students_select_scoped"
on public.students for select to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
  or public.has_role('hod')
  or public.has_role('event_head')
  or (
    public.has_role('department_head')
    and exists (
      select 1 from public.department_authority_assignments daa
      where daa.user_id = auth.uid()
        and daa.department_id = students.department_id
        and daa.authority_role = 'department_head'
        and daa.is_active = true
    )
  )
  or (
    public.has_role('class_admin')
    and (
      students.class_id is null -- eligible for assignment lookup by roll_no within dept
      or exists (
        select 1 from public.class_admin_assignments caa
        where caa.user_id = auth.uid() and caa.class_id = students.class_id and caa.is_active = true
      )
    )
  )
  or (
    public.has_role('faculty')
    and exists (
      select 1 from public.faculty f
      join public.class_timetable ct on ct.faculty_id = f.id
      where f.user_id = auth.uid() and ct.class_id = students.class_id
    )
  )
);

create policy "students_admin_write"
on public.students for all to authenticated
using (public.is_admin()) with check (public.is_admin());

-- Class Admin may update ONLY class_id on eligible students for their own assigned class
create policy "students_class_admin_assign"
on public.students for update to authenticated
using (
  public.has_role('class_admin')
  and (
    students.class_id is null
    or exists (
      select 1 from public.class_admin_assignments caa
      where caa.user_id = auth.uid() and caa.class_id = students.class_id and caa.is_active = true
    )
  )
)
with check (
  public.has_role('class_admin')
  and (
    students.class_id is null
    or exists (
      select 1 from public.class_admin_assignments caa
      where caa.user_id = auth.uid() and caa.class_id = students.class_id and caa.is_active = true
    )
  )
);

create policy "student_enrollments_read" on public.student_enrollments for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.students s where s.id = student_enrollments.student_id and s.user_id = auth.uid())
  or public.has_role('hod')
  or exists (select 1 from public.class_admin_assignments caa where caa.user_id = auth.uid() and caa.class_id = student_enrollments.class_id and caa.is_active = true)
);
create policy "student_enrollments_admin_write" on public.student_enrollments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

-- ── Subjects & Mappings ─────────────────────────────────────────────────────
create policy "subjects_read" on public.subjects for select to authenticated using (true);
create policy "subjects_admin_write" on public.subjects for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "subject_offerings_read" on public.subject_offerings for select to authenticated using (true);
create policy "subject_offerings_admin_write" on public.subject_offerings for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "faculty_subject_read" on public.faculty_subject_assignments for select to authenticated using (true);
create policy "faculty_subject_admin_write" on public.faculty_subject_assignments for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "student_subject_read" on public.student_subject_assignments for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.students s where s.id = student_subject_assignments.student_id and s.user_id = auth.uid())
  or public.has_role('faculty')
  or public.has_role('hod')
  or public.has_role('department_head')
);
create policy "student_subject_admin_write" on public.student_subject_assignments for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ── Timetable & Calendar ────────────────────────────────────────────────────
create policy "calendar_read" on public.academic_calendar for select to authenticated using (true);
create policy "calendar_admin_write" on public.academic_calendar for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "tt_versions_read" on public.timetable_versions for select to authenticated
using (public.is_admin() or status = 'published' or public.has_role('hod') or public.has_role('department_head'));
create policy "tt_versions_admin_write" on public.timetable_versions for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "class_timetable_read" on public.class_timetable for select to authenticated
using (
  public.is_admin()
  or public.has_role('hod')
  or public.has_role('department_head')
  or exists (select 1 from public.faculty f where f.id = class_timetable.faculty_id and f.user_id = auth.uid())
  or exists (select 1 from public.students s where s.class_id = class_timetable.class_id and s.user_id = auth.uid())
  or exists (select 1 from public.class_admin_assignments caa where caa.class_id = class_timetable.class_id and caa.user_id = auth.uid() and caa.is_active = true)
);
create policy "class_timetable_admin_write" on public.class_timetable for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "tt_exceptions_read" on public.timetable_exceptions for select to authenticated using (true);
create policy "tt_exceptions_admin_write" on public.timetable_exceptions for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "tt_change_req_read" on public.timetable_change_requests for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.faculty f where f.id = timetable_change_requests.faculty_id and f.user_id = auth.uid())
);
create policy "tt_change_req_faculty_insert" on public.timetable_change_requests for insert to authenticated
with check (
  public.has_role('faculty')
  and exists (select 1 from public.faculty f where f.id = timetable_change_requests.faculty_id and f.user_id = auth.uid())
);
create policy "tt_change_req_admin_update" on public.timetable_change_requests for update to authenticated
using (public.is_admin()) with check (public.is_admin());

-- ── Events & Participants ───────────────────────────────────────────────────
create policy "events_select_authorized" on public.events for select to authenticated
using (
  public.is_admin()
  or event_head_id = auth.uid()
  or public.has_role('hod')
  or public.has_role('department_head')
);
create policy "events_event_head_insert" on public.events for insert to authenticated
with check ((public.has_role('event_head') and event_head_id = auth.uid()) or public.is_admin());
create policy "events_event_head_update" on public.events for update to authenticated
using ((event_head_id = auth.uid() and status in ('draft', 'rejected')) or public.is_admin())
with check ((event_head_id = auth.uid()) or public.is_admin());

create policy "event_participants_manage" on public.event_participants for all to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.events e where e.id = event_participants.event_id and e.event_head_id = auth.uid())
  or public.has_role('hod')
  or public.has_role('department_head')
)
with check (
  public.is_admin()
  or exists (select 1 from public.events e where e.id = event_participants.event_id and e.event_head_id = auth.uid() and e.status = 'draft')
);

-- ── OD Records (Strict Role Isolation; Class Admin is READ-ONLY) ────────────
create policy "od_records_select_scoped" on public.od_records for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.students s where s.id = od_records.student_id and s.user_id = auth.uid())
  or exists (select 1 from public.events e where e.id = od_records.event_id and e.event_head_id = auth.uid())
  or (
    public.has_role('department_head')
    and exists (
      select 1 from public.department_authority_assignments daa
      where daa.user_id = auth.uid()
        and daa.department_id = od_records.department_id
        and daa.authority_role = 'department_head'
        and daa.is_active = true
    )
  )
  or (
    public.has_role('hod')
    and (
      exists (
        select 1 from public.department_authority_assignments daa
        where daa.user_id = auth.uid()
          and daa.department_id = od_records.department_id
          and daa.authority_role = 'hod'
          and daa.is_active = true
      )
      or not exists (
        select 1 from public.department_authority_assignments daa
        where daa.user_id = auth.uid() and daa.authority_role = 'hod' and daa.is_active = true
      )
    )
  )
  or (
    public.has_role('class_admin')
    and exists (
      select 1 from public.class_admin_assignments caa
      where caa.user_id = auth.uid() and caa.class_id = od_records.class_id and caa.is_active = true
    )
  )
  or (
    public.has_role('faculty')
    and od_records.status in ('hod_approved', 'revoked')
    and exists (
      select 1 from public.faculty_od_notifications fon
      join public.faculty f on f.id = fon.faculty_id
      where fon.od_record_id = od_records.id and f.user_id = auth.uid()
    )
  )
);
-- Note: Direct client INSERT/UPDATE/DELETE on od_records is disabled in favor of security-definer workflow RPCs!

create policy "od_revisions_read" on public.od_application_revisions for select to authenticated
using (exists (select 1 from public.od_records r where r.id = od_application_revisions.od_record_id));

create policy "od_attachments_read" on public.od_attachments for select to authenticated
using (exists (select 1 from public.od_records r where r.id = od_attachments.od_record_id));

create policy "od_approvals_read" on public.od_approvals for select to authenticated
using (exists (select 1 from public.od_records r where r.id = od_approvals.od_record_id));

create policy "od_rejection_history_read" on public.od_rejection_history for select to authenticated
using (exists (select 1 from public.od_records r where r.id = od_rejection_history.od_record_id));

create policy "proof_view_logs_read_insert" on public.proof_view_logs for select to authenticated
using (public.is_admin() or public.has_role('hod') or viewer_id = auth.uid());

-- ── Digital Passes & Revocations ────────────────────────────────────────────
create policy "od_passes_select_scoped" on public.od_passes for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.students s where s.id = od_passes.student_id and s.user_id = auth.uid())
  or public.has_role('hod')
  or public.has_role('department_head')
  or public.has_role('faculty')
  or exists (select 1 from public.od_records r join public.events e on e.id = r.event_id where r.id = od_passes.od_record_id and e.event_head_id = auth.uid())
  or exists (select 1 from public.od_records r join public.class_admin_assignments caa on caa.class_id = r.class_id where r.id = od_passes.od_record_id and caa.user_id = auth.uid() and caa.is_active = true)
);

create policy "pass_revocations_read" on public.pass_revocations for select to authenticated
using (public.is_admin() or public.has_role('hod') or exists (select 1 from public.od_passes p join public.students s on s.id = p.student_id where p.id = pass_revocations.od_pass_id and s.user_id = auth.uid()));

-- ── Faculty OD Notifications (Strict Per-Faculty Isolation!) ────────────────
create policy "faculty_od_notifications_own_only"
on public.faculty_od_notifications for select to authenticated
using (
  public.is_admin()
  or exists (
    select 1 from public.faculty f
    where f.id = faculty_od_notifications.faculty_id and f.user_id = auth.uid()
  )
);

create policy "faculty_od_notifications_mark_viewed"
on public.faculty_od_notifications for update to authenticated
using (
  exists (
    select 1 from public.faculty f
    where f.id = faculty_od_notifications.faculty_id and f.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.faculty f
    where f.id = faculty_od_notifications.faculty_id and f.user_id = auth.uid()
  )
);

create policy "notification_gen_logs_admin_hod"
on public.notification_generation_logs for select to authenticated
using (public.is_admin() or public.has_role('hod'));

create policy "notification_jobs_admin"
on public.notification_jobs for select to authenticated
using (public.is_admin());

-- ── General Notifications & Web Push ────────────────────────────────────────
create policy "notifications_own_only" on public.notifications for select to authenticated
using (user_id = auth.uid() or public.is_admin());
create policy "notifications_mark_read_own" on public.notifications for update to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "push_subscriptions_own" on public.push_subscriptions for all to authenticated
using (user_id = auth.uid() or public.is_admin())
with check (user_id = auth.uid());

create policy "notification_delivery_logs_read" on public.notification_delivery_logs for select to authenticated
using (user_id = auth.uid() or public.is_admin());

-- ── Bulk Import Admin Only ──────────────────────────────────────────────────
create policy "upload_history_admin" on public.academic_upload_history for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "import_staging_admin" on public.import_staging_records for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "import_errors_admin" on public.academic_import_errors for all to authenticated using (public.is_admin()) with check (public.is_admin());
