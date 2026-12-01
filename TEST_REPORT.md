# PassProof 2.0 — Automated & Live Verification Report

## 1. Static Analysis & Production Build
- `npm run lint` (ESLint): **PASSED** — 0 errors (3 non-blocking `react-refresh/only-export-components` warnings).
- `npm run typecheck` (`tsc --noEmit`, strict mode): **PASSED** — 0 errors.
- `npm run build` (`tsc -b && vite build` + Workbox PWA `injectManifest`): **PASSED** — generated `dist/index.html`, `dist/manifest.webmanifest`, and `dist/sw.js` (25 precache entries).

## 2. Unit & Component Tests (`npm run test` — Vitest + React Testing Library)
**Result: 4 test files passed, 16/16 tests passed.**
- `tests/unit/timetableOverlap.test.ts` (5 tests):
  - Verified Mandatory Nov 30, 2026 `IT001` scenario (08:30–15:30 notifies Faculty A–E including 15:00–15:30 overlap on E).
  - Verified second mandatory scenario (08:30–15:00 notifies A–D and excludes E on exact boundary).
  - Verified partial-period overlap, pending/rejected zero-notification rule, multi-day/holiday/Sunday exclusions, faculty substitutions, elective exclusions, inactive faculty, and missing assignment tracking.
- `tests/unit/passValidity.test.ts` (5 tests):
  - Verified `upcoming`, `active_today_in_window`, `active_today_outside_window`, `expired`, and `revoked` states in `Asia/Kolkata`.
- `tests/unit/spreadsheetSanitizer.test.ts` (2 tests):
  - Verified formula injection neutralization (`=`, `+`, `-`, `@`) and legacy MongoDB role/status/Pass ID transformation.
- `tests/integration/components.test.tsx` (4 tests):
  - Verified `LoginPage` (no role selector, restricted notice), `ApprovalRequestCard` (HOD preconditions), `DigitalPassCard` (genuine SVG QR rendering), and `TimePicker12h`.

## 3. Live Supabase Database, RLS & Workflow Verification (`node scripts/verify-db-rls.mjs`)
**Result: ALL CHECKS PASSED against live project `mkeeleuzvoylsauggdve`.**
- Authenticated all 7 demo roles + extra faculty accounts via `verify_identifier_for_login` RPC + Supabase Auth.
- Confirmed `login_identifiers` is not readable by `anon`.
- Confirmed `student` and `class_admin` cannot invoke OD approval RPCs.
- Confirmed `DEMO-FAC-001` (Dr. Sundar S) receives timetable-matched notifications while unrelated faculty `DEMO-FAC-003` (Dr. Balaji V) receives 0 notifications.
- Confirmed `hod_final_approve_od` blocks approval if `proof_view_logs` is missing.
- Confirmed `verify_od_pass_public` returns minimized fields for active passes, excludes DOB/phone, and returns `revoked` for revoked passes.

## 4. Playwright End-to-End & Responsive Suite (`npm run test:e2e`)
**Result: 22/22 tests passed (11 Desktop `1440x900` + 11 Mobile `390x844`).**
- Tested responsive layout & zero horizontal overflow at `320px`, `360px`, `390px`, `768px`, `1024px`, and `1440px`.
- Verified live login & dashboard rendering for all 7 demo roles (`admin`, `student`, `faculty`, `department_head`, `hod`, `event_head`, `class_admin`).
- Verified genuine QR rendering on `/student/passes`, timetable-matched notifications on `/faculty/notifications`, public `/verify/:token` invalid-token handling, and zero approve/reject/revoke controls on `/class-admin/od-records`.
