# PassProof 2.0 — System Architecture

## Overview
PassProof 2.0 is a unified React + TypeScript + Vite web application and installable Progressive Web App (PWA) backed centrally by Supabase (PostgreSQL, Supabase Auth, Row Level Security, Private Storage, Realtime, and Edge Functions). One codebase serves Desktop, Laptop, Tablet, Android, iOS, and standalone PWA clients.

## Directory Structure
- `src/app/` & `src/App.tsx`: React Router v6 routing, `QueryClientProvider` (TanStack Query), `AuthProvider`.
- `src/components/ui/`: Styled shadcn/ui primitives matching REC Stitch `DESIGN.md`.
- `src/components/shared/cards/`: 22 reusable card components (`ResponsiveCardGrid`, `FeatureCard`, `StatCard`, `ActionCard`, `StudentCard`, `FacultyCard`, `DepartmentCard`, `ClassCard`, `SubjectCard`, `ODApplicationCard`, `ApprovalRequestCard`, `DigitalPassCard`, `TimetablePeriodCard`, `EventCard`, `NotificationCard`, `DocumentCard`, `ReportCard`, `ImportHistoryCard`, `AuditActivityCard`, `CardSkeleton`, `EmptyStateCard`, `ErrorStateCard`).
- `src/layouts/`: `AppShell.tsx` (collapsible desktop sidebar, breadcrumbs, Realtime bell, offline indicator, mobile bottom nav with <= 5 primary items, mobile More bottom sheet).
- `src/features/`: Feature-sliced modules for `authentication`, `admin`, `academic-management`, `timetable`, `student`, `department-head`, `hod`, `events`, `class-admin`, `faculty`, `verification`, `notifications`, `reports`, and `pwa`.
- `src/services/passproofService.ts`: Centralized Supabase query layer.
- `src/utils/`: Domain logic (`timetableOverlap.ts`, `passValidity.ts`, `spreadsheet.ts`, `pdfPass.ts`).
- `supabase/migrations/`: 21 ordered PostgreSQL SQL migrations (`0001`–`0021`).
- `supabase/functions/`: Server-side Deno Edge Functions (`auth-resolve-login`, `admin-create-user`, `admin-bulk-import`, `verify-pass`, `reconcile-notifications`, `send-web-push`).
- `scripts/migration/`: Legacy MongoDB-to-PostgreSQL transformation tooling.

## Core Data & Security Flows
1. **Unified Login**: Single input (`Email / Roll Number / Staff ID`) -> `auth-resolve-login` Edge Function (or server-side `verify_identifier_for_login` RPC checking `crypt()` before returning email) -> Supabase Auth JWT -> `profiles` + `user_roles` redirect.
2. **OD Workflow**: `submit_individual_od` / `submit_event_od` (`pending_department`) -> `department_head_decide_od` (`department_approved`) -> `acknowledge_proof_view` + private HOD letter PDF upload -> `hod_final_approve_od` (`hod_approved` + pass issuance + `generate_faculty_od_notifications`).
3. **Smart Timetable Engine**: Evaluates every date in `[start_date, end_date]` against `academic_calendar`, effective `timetable_versions`, `timetable_exceptions`, `student_subject_assignments`, and strict time overlap (`od_start < period_end AND od_end > period_start`), inserting idempotent rows into `faculty_od_notifications`.
