# PassProof 2.0 — Database Schema & Relationships

All tables use UUID primary keys (`gen_random_uuid()`), `timestamptz` audit columns, strict foreign-key constraints, and Row Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`).

## Logical Entity Groups
1. **Authentication & Authorization (`0002`, `0021`)**:
   - `profiles` (1:1 with `auth.users`), `user_roles` (`app_role` enum for 7 roles), `login_identifiers` (server-only normalized lookup), `account_security_settings`, `auth_rate_limits`.
2. **Academic Structure (`0003`–`0006`)**:
   - `academic_years`, `semesters`, `departments` (14 official REC departments), `department_authority_assignments`.
   - `classes` (configurable sections A–E+), `class_admin_assignments`.
   - `faculty`, `students`, `student_enrollments` (preserves class transfers/promotions).
   - `subjects`, `subject_offerings` (`student_group`), `faculty_subject_assignments`, `student_subject_assignments`.
3. **Centralized Timetable (`0007`)**:
   - `academic_calendar` (`working_day`, `holiday`, `special_working_day`), `timetable_versions` (`effective_from`/`effective_to`, `draft`/`published`/`archived`), `class_timetable`, `timetable_exceptions` (`substitution`, `cancelled`, `rescheduled`), `timetable_change_requests`, and derived `v_faculty_timetable` view.
4. **Events & OD Management (`0008`–`0011`)**:
   - `events`, `event_participants`.
   - `od_records`, `od_application_revisions`, `od_attachments`, `od_approvals`, `od_rejection_history`, `proof_view_logs`.
   - `od_passes` (unique `pass_id` + 48-hex cryptographic `verification_token`), `pass_revocations`.
5. **Smart Notifications, Push & Bulk Import (`0013`, `0014`, `0016`, `0018`)**:
   - `faculty_od_notifications` (unique constraint on `(od_record_id, revision_number, faculty_id, od_date, period_number, subject_id)`), `notification_generation_logs`, `notification_jobs`.
   - `notifications`, `push_subscriptions`, `notification_delivery_logs`.
   - `academic_upload_history`, `import_staging_records`, `academic_import_errors`.
   - `audit_logs` (append-only trigger blocking UPDATE/DELETE), `system_settings`.
