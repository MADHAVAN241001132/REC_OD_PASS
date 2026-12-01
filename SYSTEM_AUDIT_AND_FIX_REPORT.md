# PassProof 2.0 — System Audit & Fix Report

## 1. Critical Bugs Identified & Fixed

### Bug 1: `mentor_groups.academic_year_id` NOT NULL Constraint & Misleading Error Message
- **Root Cause:** `public.mentor_groups` enforces `academic_year_id uuid not null references public.academic_years(id)`, but `RoleAssignmentsPage.tsx` omitted `academic_year_id` from the form and `insert` payload. Additionally, mutation errors were rendered using `<ErrorStateCard />`, whose default heading is `"Unable to load records"`.
- **Corrective Action:**
  - Kept the `NOT NULL` database constraint intact (no dummy UUIDs or constraint removal).
  - Updated [RoleAssignmentsPage.tsx](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/features/admin/RoleAssignmentsPage.tsx) to fetch active academic years, auto-select the current active academic year (`is_current = true`), allow switching between authorized academic years, link to `/admin/academic/periods` if none exist, validate before submission, and pass `academic_year_id` on insert.
  - Replaced `<ErrorStateCard />` for save failures with a dedicated contextual alert (`"Unable to save changes"` + `extractErrorMessage`).
  - Upgraded `extractErrorMessage` in [utils.ts](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/lib/utils.ts) to translate PostgreSQL constraint codes (`23502`, `23503`, `23505`, `42501`) into clear institutional messages while logging full technical details to `console.error`.

### Bug 2: Assigned Mentees Not Reflecting in Mentor Dashboard
- **Root Cause:** `0024_multi_role_architecture_and_mentors.sql` created `mentor_assignments` without `assigned_at` or `academic_year_id`, causing `fetchMentorAssignments()` (`.order('assigned_at', { ascending: false })`) to fail with a PostgREST `42703` missing-column error and `seed-demo-data.mjs` inserts to fail silently.
- **Corrective Action:**
  - Created and pushed incremental migration [0028_fix_mentor_assignments_and_sync.sql](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/supabase/migrations/0028_fix_mentor_assignments_and_sync.sql) adding `academic_year_id`, `assigned_at`, backfilling existing rows, adding indexes, and enabling Supabase Realtime on `mentor_groups`, `mentor_assignments`, `user_roles`, `od_records`, `od_passes`, and `notifications`.
  - Updated `fetchMentorGroups` and `fetchMentorAssignments` in [passproofService.ts](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/services/passproofService.ts) to join `departments`, `classes`, `mentor_groups`, and `academic_years`.
  - Updated [MentorPortal.tsx](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/features/mentor/MentorPortal.tsx) with live Realtime subscriptions, active Mentor Groups, Assigned Mentees preview & directory, and per-mentee OD history filtering.
  - Added Mentee unassignment/removal support in [RoleAssignmentsPage.tsx](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/features/admin/RoleAssignmentsPage.tsx) and cross-portal invalidation.

### Bug 3: Multi-Role Query Cache Isolation & Student Advisor/Timeline Sync
- Updated `switchRole` in [AuthContext.tsx](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/contexts/AuthContext.tsx) to clear TanStack Query cache (`queryClient.clear()`) on role switch so previous-role data never leaks into the new role's dashboard.
- Updated [StudentDashboard.tsx](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/features/student/StudentDashboard.tsx) to display assigned Mentor & Class Incharge details, and [StudentRecordsAndPasses.tsx](file:///c:/Users/R.DHANUSH/OneDrive/Desktop/REC_OD_PASS/src/features/student/StudentRecordsAndPasses.tsx) to open `ApprovalTimelineCard` on `Details`.
- Removed obsolete `src/features/department-head/DepartmentHeadPortal.tsx` and `src/features/class-admin/ClassAdminPortal.tsx`.

---

## 2. Database Migrations Applied
- `0023_extend_role_and_status_enums.sql` through `0027_multi_role_rls_and_helpers.sql`
- `0028_fix_mentor_assignments_and_sync.sql` (applied cleanly via `npx supabase db push`)

---

## 3. Automated Verification & Responsive Testing Results
- **ESLint (`npm run lint`)**: Passed (`0` errors, `3` react-refresh warnings).
- **TypeScript (`npm run typecheck`)**: Passed (`0` errors).
- **Vitest (`npm run test`)**: `4` test files passed (`timetableOverlap`, `passValidity`, `spreadsheetSanitizer`, `components` incl. `extractErrorMessage` constraint translation).
- **Production & PWA Build (`npm run build`)**: Passed (`dist/sw.js` generated).
- **Live Supabase RLS & Workflow Script (`node scripts/verify-db-rls.mjs`)**: Passed (all 8 roles + 1 multi-role account authenticated, `Mentor sees 3 mentee mappings`, `mentor_groups` NOT NULL constraint enforced, HOD proof-view enforced, Smart Faculty Notification isolation verified).
- **Playwright E2E (`npm run test:e2e`)**: `28/28` tests passed (`0` skipped, `0` failed) across `chromium-desktop` and `chromium-mobile`, including 13-viewport responsive sweep (`320px` to `1920px`) with zero horizontal overflow, multi-role switching, Advance/Retrospective OD forms, HOD Digital Signature, and Admin Mentor Group -> Mentor Portal synchronization.
- **Local Dev Server**: Running at `http://localhost:5173/` (`npm run dev -- --host 0.0.0.0 --port 5173`).
