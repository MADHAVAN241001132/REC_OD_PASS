# PassProof 2.0 — Stitch UI & Card-Based Architecture Audit

**Visual Authority:** `rec_passproof_design_system/DESIGN.md` & 16 Google Stitch exported screens (`institutional_login`, `student_od_dashboard`, `digital_od_pass_details`, `hod_daily_od_summary`, `hod_faculty_od_approvals`, `batch_approval_confirmation`, `batch_signature_success_cryptogram_receipt`, `daily_od_dossier_pdf_preview_modal`, `daily_od_dossier_excel_export_modal`, `gate_exit_receipt_dispatch_alerts`, `individual_student_od_attendance_slip`, `manual_pass_id_entry_modal`, `optical_barcode_scan_failure_modal`, `security_gate_checkpoint_clearance_log`, `security_qr_scanner`, `student_return_check_in_verification`).

## 1. Design Token Fidelity
- **Primary Royal Purple:** `#681B91` (`primary-container`) / `#4C0070` (`primary`) — verified across headers, active sidebar pills, primary CTAs, and pass headers.
- **Golden Yellow Accent:** `#E9B949` / `#FCCB59` (`secondary-container`) — verified on login divider, QR corner brackets, pass header trim, and accent CTAs (`Present QR`, `Start Camera`).
- **Neutral Surfaces:** `#F3F3F3` (`canvas-base`) and `#FFFFFF` (`surface-white`) with `1px solid #E5E5E5` (`border-subtle`).
- **Soft Lavender:** `#F3E8FA` (`rec-lavender`) — verified on feature card icon containers and category chips.
- **Typography:** `Plus Jakarta Sans` + `Inter` loaded in `index.html`.
- **Zero Emojis:** Verified across all components; Lucide React icons used consistently.
- **REC Logo:** Original `rec-logo.png` preserved without distortion on Login, Digital Pass, and Public Verification pages.

## 2. Screen-by-Screen Inventory & Verification

| Role / Domain | Screen Name | Stitch Reference | Route | Desktop (1440px) | Mobile (390px / 320px) | Notes & Corrections |
|---|---|---|---|---|---|---|
| Auth | Unified Login | `institutional_login` | `/login` | Verified (Playwright) | Verified (Playwright) | Removed role-selection tabs & fake biometrics per Priority 1 & 2; added restricted access notice. |
| Auth | Forgot / Change Password / Profile | New matching screens | `/forgot-password`, `/change-password`, `/profile` | Implemented | Implemented | Uses Stitch card containers, Royal Purple CTAs, Phone OTP & Web Push cards. |
| Student | Student Dashboard | `student_od_dashboard` | `/student/dashboard` | Verified (Playwright) | Verified (Playwright) | Profile header card, 2x2 metrics, featured pass card, 11 feature cards, recent OD cards. |
| Student | Apply Individual OD | New matching screen | `/student/apply` | Implemented | Implemented | Sectioned form cards, custom 12h AM/PM picker, drag/drop proof upload. |
| Student | My OD Records & Timetable | New matching screens | `/student/records`, `/student/timetable` | Implemented | Implemented | Advanced debounced filters, reapply modal (max 2x), daily/weekly timetable cards. |
| Student | My Digital Passes | `digital_od_pass_details` | `/student/passes` | Verified (Playwright) | Verified (Playwright) | Replaced decorative SVG QR with live `qrcode.react` QRCodeSVG + dynamic validity badge + PDF export. |
| Faculty | Faculty Dashboard | New matching screen | `/faculty/dashboard` | Verified (Playwright) | Verified (Playwright) | Today's periods in `Asia/Kolkata`, accurate per-period OD count, 7 feature cards. |
| Faculty | My OD Notifications | `gate_exit_receipt_dispatch_alerts` | `/faculty/notifications` | Verified (Playwright) | Verified (Playwright) | Timetable-matched `NotificationCard` with overlap window & Realtime updates. |
| Faculty | Timetable / Class Summary / Search | New matching screens | `/faculty/timetable/*`, `/faculty/class-summary`, `/faculty/student-search` | Implemented | Implemented | Server RPC `get_faculty_class_summary`, unique student count. |
| Faculty / Public | QR Scanner & Public Verify | `security_qr_scanner`, `manual_pass_id_entry_modal` | `/faculty/verify`, `/verify/:token` | Verified (Playwright) | Verified (Playwright) | Genuine camera scanner (`html5-qrcode`) + manual Pass ID + minimized-PII live verify page. |
| Dept Head | Dashboard, Pending, Approved, Rejected, Students | `hod_faculty_od_approvals` | `/department-head/*` | Verified (Playwright) | Verified (Playwright) | `ApprovalRequestCard`, batch approve, signed URL proof preview, >=10 char reject. |
| HOD | Dashboard, Pending Final Approvals, Passes, Analytics, Reports, Audit | `hod_daily_od_summary`, `hod_faculty_od_approvals`, `batch_approval_confirmation`, `daily_od_dossier_*` | `/hod/*` | Verified (Playwright) | Verified (Playwright) | Mandatory proof-view & HOD letter preconditions enforced visually and server-side. |
| Event Head | Dashboard, Create Event, Manage Participants, Tracking | New matching screens | `/event-head/*` | Verified (Playwright) | Verified (Playwright) | `EventCard` with participant counts, per-student OD submission. |
| Class Admin | Dashboard, Students, View-Only OD Records | New matching screens | `/class-admin/*` | Verified (Playwright) | Verified (Playwright) | Strictly view-only OD access verified via Playwright & RLS tests. |
| Admin | Console, Users, Academic Hub, Depts, Classes, Faculty, Students, Subjects, Timetable, Bulk Import, Notification Logs, Audit, Settings | New matching screens | `/admin/*` | Verified (Playwright) | Verified (Playwright) | Card-based sections, Card/Table view toggle, conflict detector, sanitized Excel/CSV templates. |
