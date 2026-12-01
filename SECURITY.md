# PassProof 2.0 — Security Architecture

## Implemented Controls
1. **Zero Client-Trusted Roles**: Roles are read exclusively from `user_roles` protected by RLS and checked inside `SECURITY DEFINER SET search_path = public` functions (`current_user_role()`, `has_role()`, `is_admin()`).
2. **Private Identifier Resolution**: `login_identifiers` has RLS enabled with zero `SELECT` policies for `anon` or `authenticated`. Both `auth-resolve-login` Edge Function and `verify_identifier_for_login` RPC rate-limit failed attempts (10 per 15 min) and return identical generic `"Invalid credentials."` errors.
3. **Server-Enforced Workflow Transitions**: Direct `INSERT`/`UPDATE`/`DELETE` on `od_records` from the browser is blocked by RLS. All transitions occur via transaction-safe, row-locked PostgreSQL RPCs (`submit_individual_od`, `reapply_od_application`, `submit_event_od`, `department_head_decide_od`, `acknowledge_proof_view`, `hod_final_approve_od`, `hod_reject_od`, `revoke_od_pass`).
4. **Class Admin Read-Only Enforcement**: RLS and RPC role checks ensure `class_admin` can never approve, reject, or revoke ODs, nor access unrelated classes.
5. **Faculty Notification Isolation**: `faculty_od_notifications` RLS restricts `SELECT` and `UPDATE` strictly to `faculty.user_id = auth.uid()`.
6. **Private Storage Buckets**: `od-proofs`, `event-docs`, `hod-letters`, `academic-imports`, and `generated-reports` are private buckets (`public = false`). Access uses short-lived signed URLs (120s) after authorization checks.
7. **QR Verification Privacy**: Public `/verify/:token` uses an unpredictable 24-byte random hex token and returns only minimized institutional fields (no DOB, phone, proof URLs, or internal IDs).
8. **Spreadsheet Formula Injection Protection**: `sanitizeSpreadsheetCell` neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r` in all Excel and CSV exports.
9. **Append-Only Audit Trail**: Trigger `trg_audit_logs_no_update` blocks `UPDATE` and `DELETE` on `audit_logs`.
10. **Last Admin Guard**: Triggers `trg_guard_last_admin_profile` and `trg_guard_last_admin_role` prevent deactivating or demoting the last active administrator.
11. **Service Worker Cache Isolation**: `src/sw.ts` uses `NetworkOnly` for `supabase.co` and `/verify/*`, never caching authenticated API responses or proof documents.
