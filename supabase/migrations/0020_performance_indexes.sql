-- Migration 0020: Performance Indexes

create index if not exists idx_user_roles_user_role on public.user_roles(user_id, role);
create index if not exists idx_login_identifiers_norm on public.login_identifiers(normalized_value);
create index if not exists idx_students_dept_class on public.students(department_id, class_id, is_active);
create index if not exists idx_students_roll on public.students(roll_no);
create index if not exists idx_faculty_dept_active on public.faculty(department_id, is_active);
create index if not exists idx_class_tt_version_dow on public.class_timetable(timetable_version_id, day_of_week, period_number);
create index if not exists idx_class_tt_faculty_dow on public.class_timetable(faculty_id, day_of_week);
create index if not exists idx_od_records_status_dept on public.od_records(status, department_id, created_at desc);
create index if not exists idx_od_records_student_dates on public.od_records(student_id, start_date, end_date);
create index if not exists idx_od_records_class_dates on public.od_records(class_id, start_date, end_date);
create index if not exists idx_od_passes_token on public.od_passes(verification_token);
create index if not exists idx_od_passes_pass_id on public.od_passes(pass_id);
create index if not exists idx_faculty_od_notif_lookup on public.faculty_od_notifications(faculty_id, od_date, is_valid, is_viewed);
create index if not exists idx_notifications_user_unread on public.notifications(user_id, is_read, created_at desc);
create index if not exists idx_audit_logs_created on public.audit_logs(created_at desc, entity_type);
