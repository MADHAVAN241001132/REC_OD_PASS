import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';
import {
  PRODUCTION_APP_URL,
  buildPasswordChangedEmail,
  buildRequestApprovedEmail,
  buildRequestReceivedEmail,
  buildRequestRejectedEmail,
  buildTempPasswordResetEmail,
  buildTestEmail,
  decryptSecret,
  encryptSecret,
  enqueueAndSendEmail,
  formatIST,
  generateSecureToken,
  getSenderConfig,
  getSmtpStatus,
  sendOfficialEmail,
  sha256Hex,
} from '../_shared/emailService.ts';

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function generateTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const special = '@#$%&*!';
  const all = upper + lower + digits + special;
  const pick = (chars: string) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return chars[arr[0]! % chars.length]!;
  };
  const chars = [
    pick(upper),
    pick(lower),
    pick(digits),
    pick(special),
    pick(all),
    pick(all),
    pick(all),
    pick(all),
  ];
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const j = arr[0]! % (i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return `REC-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const head = local.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(2, local.length - 2))}@${domain}`;
}

interface PolicySettings {
  recoveryEnabled: boolean;
  ackEmailEnabled: boolean;
  autoEmailEnabled: boolean;
  adminInappNotifEnabled: boolean;
  adminPushNotifEnabled: boolean;
  linkValidityMinutes: number;
  tempCredValidityHours: number;
  maxRequestsPerWindow: number;
  requestWindowHours: number;
  cooldownMinutes: number;
  duplicatePrevention: boolean;
  maxEmailRetries: number;
  minLength: number;
  requireUpper: boolean;
  requireLower: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
}

async function getPolicySettings(admin: ReturnType<typeof getServiceClient>): Promise<PolicySettings> {
  const { data } = await admin
    .from('system_settings')
    .select('key, value')
    .like('key', 'pwd_%');

  const m = new Map<string, unknown>();
  for (const r of data ?? []) {
    m.set(String(r.key), r.value);
  }
  const b = (k: string, def: boolean) => {
    const v = m.get(k);
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
    return def;
  };
  const n = (k: string, def: number) => {
    const v = Number(m.get(k));
    return Number.isFinite(v) && v > 0 ? v : def;
  };

  return {
    recoveryEnabled: b('pwd_recovery_enabled', true),
    ackEmailEnabled: b('pwd_ack_email_enabled', true),
    autoEmailEnabled: b('pwd_auto_email_enabled', true),
    adminInappNotifEnabled: b('pwd_admin_inapp_notif_enabled', true),
    adminPushNotifEnabled: b('pwd_admin_push_notif_enabled', true),
    linkValidityMinutes: n('pwd_reset_link_validity_minutes', 60),
    tempCredValidityHours: n('pwd_temp_cred_validity_hours', 24),
    maxRequestsPerWindow: n('pwd_max_requests_per_window', 3),
    requestWindowHours: n('pwd_request_window_hours', 24),
    cooldownMinutes: n('pwd_request_cooldown_minutes', 15),
    duplicatePrevention: b('pwd_duplicate_prevention_enabled', true),
    maxEmailRetries: n('pwd_max_email_retries', 3),
    minLength: n('pwd_min_length', 8),
    requireUpper: b('pwd_require_uppercase', true),
    requireLower: b('pwd_require_lowercase', true),
    requireNumber: b('pwd_require_number', true),
    requireSpecial: b('pwd_require_special', true),
  };
}

function validatePasswordPolicy(pw: string, p: PolicySettings): string | null {
  if (pw.length < p.minLength) return `Password must be at least ${p.minLength} characters long.`;
  if (p.requireUpper && !/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter.';
  if (p.requireLower && !/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter.';
  if (p.requireNumber && !/[0-9]/.test(pw)) return 'Password must include at least one number.';
  if (p.requireSpecial && !/[^A-Za-z0-9]/.test(pw)) return 'Password must include at least one special character.';
  if (pw === 'Rec@2026') return 'Default temporary password Rec@2026 cannot be used.';
  return null;
}

async function requireAdmin(
  admin: ReturnType<typeof getServiceClient>,
  authHeader: string | null,
): Promise<{ userId: string; fullName: string } | Response> {
  if (!authHeader) return jsonRes({ error: 'Unauthorized' }, 401);
  const jwt = authHeader.replace('Bearer ', '');
  const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
  if (callerErr || !callerData.user) return jsonRes({ error: 'Invalid session' }, 401);

  const { data: roleRow } = await admin
    .from('user_roles')
    .select('role')
    .eq('user_id', callerData.user.id)
    .eq('role', 'admin')
    .eq('is_active', true)
    .maybeSingle();

  if (!roleRow) return jsonRes({ error: 'Admin authorization required.' }, 403);

  const { data: prof } = await admin
    .from('profiles')
    .select('full_name')
    .eq('id', callerData.user.id)
    .maybeSingle();

  return { userId: callerData.user.id, fullName: prof?.full_name || 'Administrator' };
}

function formatDurationLabel(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    const hrs = minutes / 60;
    return `${hrs} ${hrs === 1 ? 'hour' : 'hours'}`;
  }
  return `${minutes} minutes`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim();
    const admin = getServiceClient();
    const policy = await getPolicySettings(admin);

    // ------------------------------------------------------------------
    // 1. PUBLIC: Request Password Reset (Admin-controlled, zero enumeration)
    // ------------------------------------------------------------------
    if (action === 'request_reset') {
      if (!policy.recoveryEnabled) {
        return jsonRes(
          { error: 'Password recovery is currently disabled by the Administrator.' },
          503,
        );
      }

      const rawEmail = String(body?.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        return jsonRes({ error: 'Please enter a valid registered email address.' }, 400);
      }

      const genericMessage =
        'If your email is registered with REC PassProof, your password reset request will be reviewed by the Administrator. You will receive an email once your request has been processed.';

      try {
        await admin.rpc('expire_stale_password_reset_requests');
      } catch {
        // Non-fatal
      }

      const { data: profile } = await admin
        .from('profiles')
        .select('id, full_name, email, is_active')
        .ilike('email', rawEmail)
        .maybeSingle();

      if (!profile || !profile.is_active) {
        return jsonRes({ ok: true, message: genericMessage });
      }

      // Prevent duplicate active request
      if (policy.duplicatePrevention) {
        const { data: existingActive } = await admin
          .from('password_reset_requests')
          .select('id')
          .eq('user_id', profile.id)
          .in('status', [
            'pending_approval',
            'approved',
            'email_queued',
            'email_sent',
            'awaiting_password_change',
            'email_failed',
          ])
          .maybeSingle();

        if (existingActive) {
          return jsonRes({ ok: true, message: genericMessage });
        }
      }

      // Rate limit / cooldown check
      const windowSince = new Date(Date.now() - policy.requestWindowHours * 3600_000).toISOString();
      const { data: recentReqs } = await admin
        .from('password_reset_requests')
        .select('id, created_at')
        .eq('user_id', profile.id)
        .gte('created_at', windowSince)
        .order('created_at', { ascending: false });

      if ((recentReqs ?? []).length >= policy.maxRequestsPerWindow) {
        return jsonRes({ ok: true, message: genericMessage });
      }
      if (recentReqs && recentReqs[0]) {
        const lastMs = new Date(recentReqs[0].created_at).getTime();
        if (Date.now() - lastMs < policy.cooldownMinutes * 60_000) {
          return jsonRes({ ok: true, message: genericMessage });
        }
      }

      // Gather user metadata snapshot (student or faculty)
      const [studentRes, facultyRes, rolesRes] = await Promise.all([
        admin
          .from('students')
          .select('register_number, year_of_study, section, departments(name)')
          .eq('user_id', profile.id)
          .maybeSingle(),
        admin
          .from('faculty')
          .select('staff_code, departments(name)')
          .eq('user_id', profile.id)
          .maybeSingle(),
        admin
          .from('user_roles')
          .select('role')
          .eq('user_id', profile.id)
          .eq('is_active', true),
      ]);

      const st = studentRes.data as {
        register_number?: string;
        year_of_study?: number;
        section?: string;
        departments?: { name?: string } | null;
      } | null;
      const fac = facultyRes.data as {
        staff_code?: string;
        departments?: { name?: string } | null;
      } | null;

      const identifierSnapshot = st?.register_number || fac?.staff_code || null;
      const departmentName = st?.departments?.name || fac?.departments?.name || null;
      const rolesSnapshot = Array.from(
        new Set((rolesRes.data ?? []).map((r) => String(r.role))),
      );

      const ipRaw = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
      const ipHash = await sha256Hex(ipRaw);

      const { data: insertedReq, error: insErr } = await admin
        .from('password_reset_requests')
        .insert({
          user_id: profile.id,
          user_email: profile.email,
          user_name: profile.full_name,
          identifier_snapshot: identifierSnapshot,
          department_name: departmentName,
          year_of_study: st?.year_of_study ?? null,
          section: st?.section ?? null,
          roles_snapshot: rolesSnapshot,
          status: 'pending_approval',
          validity_minutes: policy.linkValidityMinutes,
          request_ip_hash: ipHash,
        })
        .select('id, request_code, created_at')
        .single();

      if (insErr || !insertedReq) {
        return jsonRes({ ok: true, message: genericMessage });
      }

      await admin.from('password_reset_audit_logs').insert({
        request_id: insertedReq.id,
        actor_user_id: profile.id,
        actor_name: profile.full_name,
        event_type: 'requested',
        details: { request_code: insertedReq.request_code },
      });

      // Notify all active Admins (in-app + auto web push via trg_notifications_enqueue_push)
      if (policy.adminInappNotifEnabled) {
        const { data: adminRoles } = await admin
          .from('user_roles')
          .select('user_id')
          .eq('role', 'admin')
          .eq('is_active', true);

        const adminIds = Array.from(new Set((adminRoles ?? []).map((r) => String(r.user_id))));
        if (adminIds.length > 0) {
          await admin.from('notifications').insert(
            adminIds.map((uid) => ({
              user_id: uid,
              title: 'New Password Reset Request',
              body: `A password reset has been requested by ${profile.full_name}. Review the request in Password Reset Management.`,
              category: 'password_reset',
              action_url: `/admin/password-resets?request=${insertedReq.id}`,
              metadata: {
                request_id: insertedReq.id,
                request_code: insertedReq.request_code,
                push_enabled: policy.adminPushNotifEnabled,
              },
            })),
          );
        }
      }

      // Send EMAIL 1 — Request Received acknowledgment
      if (policy.ackEmailEnabled && policy.autoEmailEnabled) {
        const tpl = buildRequestReceivedEmail({
          userName: profile.full_name,
          requestCode: insertedReq.request_code,
          requestedAtIST: formatIST(insertedReq.created_at),
        });
        await sendOfficialEmail(admin, {
          to: profile.email,
          recipientUserId: profile.id,
          requestId: insertedReq.id,
          category: 'password_reset_received',
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
          maxRetries: policy.maxEmailRetries,
        });
      }

      return jsonRes({ ok: true, message: genericMessage });
    }

    // ------------------------------------------------------------------
    // 2. PUBLIC: Validate Recovery Token
    // ------------------------------------------------------------------
    if (action === 'validate_token') {
      const token = String(body?.token || '').trim();
      if (!token) return jsonRes({ valid: false, reason: 'missing' }, 400);

      const hash = await sha256Hex(token);
      const { data: reqRow } = await admin
        .from('password_reset_requests')
        .select('id, request_code, user_id, user_name, user_email, status, reset_method, token_expires_at, token_used_at')
        .eq('token_hash', hash)
        .maybeSingle();

      if (!reqRow) {
        return jsonRes({ valid: false, reason: 'invalid' });
      }
      if (reqRow.token_used_at || reqRow.status === 'completed') {
        return jsonRes({ valid: false, reason: 'used' });
      }
      if (reqRow.status === 'rejected' || reqRow.status === 'cancelled') {
        return jsonRes({ valid: false, reason: reqRow.status });
      }
      if (
        !reqRow.token_expires_at ||
        new Date(reqRow.token_expires_at).getTime() < Date.now()
      ) {
        await admin
          .from('password_reset_requests')
          .update({ status: 'expired', token_hash: null })
          .eq('id', reqRow.id);
        await admin.from('password_reset_audit_logs').insert({
          request_id: reqRow.id,
          actor_name: 'System',
          event_type: 'expired',
          details: { reason: 'token_expired_on_open' },
        });
        return jsonRes({ valid: false, reason: 'expired' });
      }

      return jsonRes({
        valid: true,
        request_code: reqRow.request_code,
        user_name: reqRow.user_name,
        masked_email: maskEmail(reqRow.user_email),
        expires_at: reqRow.token_expires_at,
        policy: {
          minLength: policy.minLength,
          requireUpper: policy.requireUpper,
          requireLower: policy.requireLower,
          requireNumber: policy.requireNumber,
          requireSpecial: policy.requireSpecial,
        },
      });
    }

    // ------------------------------------------------------------------
    // 3. PUBLIC: Complete Password Reset with Single-Use Recovery Token
    // ------------------------------------------------------------------
    if (action === 'complete_reset_with_token') {
      const token = String(body?.token || '').trim();
      const newPassword = String(body?.new_password || '');
      if (!token || !newPassword) {
        return jsonRes({ error: 'Recovery token and new password are required.' }, 400);
      }

      const pwErr = validatePasswordPolicy(newPassword, policy);
      if (pwErr) return jsonRes({ error: pwErr }, 400);

      const hash = await sha256Hex(token);
      const { data: reqRow } = await admin
        .from('password_reset_requests')
        .select('id, user_id, user_name, user_email, status, reset_method, token_expires_at, token_used_at')
        .eq('token_hash', hash)
        .maybeSingle();

      if (!reqRow) {
        return jsonRes({ error: 'This password reset link is invalid or has already been used.' }, 400);
      }
      if (reqRow.token_used_at || reqRow.status === 'completed') {
        return jsonRes({ error: 'This password reset link has already been used.' }, 400);
      }
      if (reqRow.reset_method !== 'secure_link' || !['approved', 'email_queued', 'email_sent', 'awaiting_password_change'].includes(reqRow.status)) {
        return jsonRes({ error: 'This password reset request is no longer active.' }, 400);
      }
      if (!reqRow.token_expires_at || new Date(reqRow.token_expires_at).getTime() < Date.now()) {
        await admin
          .from('password_reset_requests')
          .update({ status: 'expired', token_hash: null })
          .eq('id', reqRow.id);
        return jsonRes(
          { error: 'This password reset link has expired. Please request a new password reset or contact the Administrator.' },
          410,
        );
      }

      const nowIso = new Date().toISOString();
      // Atomic single-use claim
      const { data: claimed } = await admin
        .from('password_reset_requests')
        .update({
          token_used_at: nowIso,
          token_hash: null,
          status: 'completed',
          completed_at: nowIso,
        })
        .eq('id', reqRow.id)
        .is('token_used_at', null)
        .select('id')
        .maybeSingle();

      if (!claimed) {
        return jsonRes({ error: 'This password reset link has already been used.' }, 409);
      }

      const { error: updAuthErr } = await admin.auth.admin.updateUserById(reqRow.user_id, {
        password: newPassword,
      });
      if (updAuthErr) {
        return jsonRes({ error: updAuthErr.message }, 400);
      }

      await admin
        .from('profiles')
        .update({ must_change_password: false, temp_password_expires_at: null })
        .eq('id', reqRow.user_id);

      try {
        await admin.auth.admin.signOut(reqRow.user_id, 'global');
      } catch {
        // Non-fatal
      }

      await admin.from('password_reset_audit_logs').insert({
        request_id: reqRow.id,
        actor_user_id: reqRow.user_id,
        actor_name: reqRow.user_name,
        event_type: 'completed',
        details: { method: 'secure_link', completed_at: nowIso, sessions_revoked: true },
      });

      if (policy.autoEmailEnabled) {
        const tpl = buildPasswordChangedEmail({
          userName: reqRow.user_name,
          registeredEmail: reqRow.user_email,
          changedAtIST: formatIST(nowIso),
        });
        await enqueueAndSendEmail(admin, {
          idempotencyKey: `pwd_changed:${reqRow.id}:${nowIso}`,
          to: reqRow.user_email,
          recipientUserId: reqRow.user_id,
          requestId: reqRow.id,
          category: 'password_changed',
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
          maxRetries: policy.maxEmailRetries,
        });
      }

      return jsonRes({ ok: true, message: 'Password updated successfully.' });
    }

    // ------------------------------------------------------------------
    // 3B. PUBLIC: Retrieve One-Time Temporary Credential
    // ------------------------------------------------------------------
    if (action === 'retrieve_temp_password') {
      const token = String(body?.token || '').trim();
      if (!token) {
        return jsonRes({ valid: false, error: 'Missing retrieval token.' }, 400);
      }
      const hash = await sha256Hex(token);
      const { data: reqRow } = await admin
        .from('password_reset_requests')
        .select('id, request_code, user_name, user_email, status, temp_retrieval_encrypted, temp_retrieval_used_at, temp_retrieval_expires_at')
        .eq('temp_retrieval_token_hash', hash)
        .maybeSingle();

      if (!reqRow) {
        return jsonRes({
          valid: false,
          reason: 'invalid',
          error: 'This temporary password link is invalid or has already been used.',
        });
      }
      if (reqRow.temp_retrieval_used_at || reqRow.status === 'completed') {
        return jsonRes({
          valid: false,
          reason: 'used',
          error: 'This one-time temporary password link has already been used.',
        });
      }
      if (reqRow.status === 'cancelled' || reqRow.status === 'rejected') {
        return jsonRes({
          valid: false,
          reason: reqRow.status,
          error: 'This password reset request is no longer active.',
        });
      }
      if (
        !reqRow.temp_retrieval_expires_at ||
        new Date(reqRow.temp_retrieval_expires_at).getTime() < Date.now()
      ) {
        await admin
          .from('password_reset_requests')
          .update({
            status: 'expired',
            temp_retrieval_token_hash: null,
            temp_retrieval_encrypted: null,
          })
          .eq('id', reqRow.id);
        return jsonRes({
          valid: false,
          reason: 'expired',
          error: 'This temporary password link has expired. Please request a new password reset or contact the Administrator.',
        });
      }

      if (!reqRow.temp_retrieval_encrypted) {
        return jsonRes({
          valid: false,
          reason: 'unavailable',
          error: 'Temporary credential is no longer available. Please contact the Administrator.',
        });
      }

      const nowIso = new Date().toISOString();
      const { data: claimed } = await admin
        .from('password_reset_requests')
        .update({
          temp_retrieval_used_at: nowIso,
          temp_retrieval_token_hash: null,
          temp_retrieval_encrypted: null,
        })
        .eq('id', reqRow.id)
        .is('temp_retrieval_used_at', null)
        .select('id')
        .maybeSingle();

      if (!claimed) {
        return jsonRes({
          valid: false,
          reason: 'used',
          error: 'This one-time temporary password link has already been used.',
        });
      }

      const tempPassword = await decryptSecret(reqRow.temp_retrieval_encrypted);
      return jsonRes({
        valid: true,
        request_code: reqRow.request_code,
        user_name: reqRow.user_name,
        user_email: reqRow.user_email,
        temporary_password: tempPassword,
        expires_at: reqRow.temp_retrieval_expires_at,
      });
    }

    // ------------------------------------------------------------------
    // 4. AUTHENTICATED USER: Send Password Changed Confirmation Email
    // ------------------------------------------------------------------
    if (action === 'notify_password_changed') {
      const authHeader = req.headers.get('Authorization');
      if (!authHeader) return jsonRes({ error: 'Unauthorized' }, 401);
      const jwt = authHeader.replace('Bearer ', '');
      const { data: callerData } = await admin.auth.getUser(jwt);
      if (!callerData.user) return jsonRes({ error: 'Unauthorized' }, 401);

      const { data: prof } = await admin
        .from('profiles')
        .select('id, full_name, email')
        .eq('id', callerData.user.id)
        .maybeSingle();

      if (prof && policy.autoEmailEnabled) {
        // Link to latest completed reset request if created within the last 7 days
        const { data: latestReq } = await admin
          .from('password_reset_requests')
          .select('id, email_status')
          .eq('user_id', prof.id)
          .eq('status', 'completed')
          .order('completed_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        const nowIso = new Date().toISOString();
        const tpl = buildPasswordChangedEmail({
          userName: prof.full_name,
          registeredEmail: prof.email,
          changedAtIST: formatIST(nowIso),
        });
        const sendRes = await enqueueAndSendEmail(admin, {
          idempotencyKey: `pwd_changed_user:${prof.id}:${Math.floor(Date.now() / 10_000)}`,
          to: prof.email,
          recipientUserId: prof.id,
          requestId: latestReq?.id ?? null,
          category: 'password_changed',
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
          maxRetries: policy.maxEmailRetries,
          createdBy: prof.id,
        });

        if (latestReq?.id) {
          await admin
            .from('password_reset_requests')
            .update({
              email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
              last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
            })
            .eq('id', latestReq.id);
        }
      }
      return jsonRes({ ok: true });
    }

    // ------------------------------------------------------------------
    // 5. ADMIN ACTIONS (Strict Server-Side Admin Check)
    // ------------------------------------------------------------------
    const adminCheck = await requireAdmin(admin, req.headers.get('Authorization'));
    if (adminCheck instanceof Response) return adminCheck;

    if (action === 'admin_smtp_status') {
      const smtp = getSmtpStatus();
      const sender = await getSenderConfig(admin);
      const [sentRes, pendingRes, failedRes, lastSuccessRes, lastFailRes] = await Promise.all([
        admin
          .from('email_delivery_logs')
          .select('id', { count: 'exact', head: true })
          .in('status', ['accepted_by_smtp', 'delivered']),
        admin
          .from('email_delivery_logs')
          .select('id', { count: 'exact', head: true })
          .in('status', ['queued', 'sending', 'retry_scheduled']),
        admin
          .from('email_delivery_logs')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'failed'),
        admin
          .from('email_delivery_logs')
          .select('completed_at')
          .in('status', ['accepted_by_smtp', 'delivered'])
          .order('completed_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from('email_delivery_logs')
          .select('error_message, attempted_at')
          .eq('status', 'failed')
          .order('attempted_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      return jsonRes({
        smtp,
        sender,
        metrics: {
          totalSent: sentRes.count ?? 0,
          pending: pendingRes.count ?? 0,
          failed: failedRes.count ?? 0,
          lastSuccessAt: lastSuccessRes.data?.completed_at ?? null,
          lastError: lastFailRes.data?.error_message ?? null,
        },
      });
    }

    if (action === 'admin_send_test_email') {
      const toEmail = String(body?.to_email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
        return jsonRes({ error: 'Enter a valid recipient email address.' }, 400);
      }
      const sender = await getSenderConfig(admin);
      const tpl = buildTestEmail({ senderEmail: sender.senderEmail, sentAtIST: formatIST() });
      const res = await sendOfficialEmail(admin, {
        to: toEmail,
        category: 'test_email',
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        createdBy: adminCheck.userId,
      });
      if (!res.ok) {
        return jsonRes({ ok: false, error: res.error, logId: res.logId }, 502);
      }
      return jsonRes({ ok: true, messageId: res.messageId, logId: res.logId });
    }

    if (action === 'admin_approve') {
      const requestId = String(body?.request_id || '').trim();
      const resetMethod = body?.reset_method === 'temporary_password' ? 'temporary_password' : 'secure_link';
      const validityMinutes = Math.max(
        5,
        Number(body?.validity_minutes || (resetMethod === 'secure_link' ? policy.linkValidityMinutes : policy.tempCredValidityHours * 60)),
      );
      const adminRemarks = String(body?.admin_remarks || '').trim() || null;

      if (!requestId) return jsonRes({ error: 'request_id is required.' }, 400);

      const nowIso = new Date().toISOString();
      const expiresAtIso = new Date(Date.now() + validityMinutes * 60_000).toISOString();

      // Atomic claim to prevent concurrent Admin double-processing
      const { data: claimed, error: claimErr } = await admin
        .from('password_reset_requests')
        .update({
          status: 'approved',
          reset_method: resetMethod,
          validity_minutes: validityMinutes,
          admin_remarks: adminRemarks,
          processed_by: adminCheck.userId,
          processed_by_name: adminCheck.fullName,
          processed_at: nowIso,
        })
        .eq('id', requestId)
        .eq('status', 'pending_approval')
        .select('*')
        .maybeSingle();

      if (claimErr || !claimed) {
        return jsonRes(
          { error: 'This request is no longer pending approval or was already processed.' },
          409,
        );
      }

      await admin.from('password_reset_audit_logs').insert({
        request_id: claimed.id,
        actor_user_id: adminCheck.userId,
        actor_name: adminCheck.fullName,
        event_type: 'approved',
        details: { reset_method: resetMethod, validity_minutes: validityMinutes },
      });

      if (resetMethod === 'secure_link') {
        const rawToken = generateSecureToken();
        const tokenHash = await sha256Hex(rawToken);
        const resetUrl = `${PRODUCTION_APP_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;

        await admin
          .from('password_reset_requests')
          .update({
            status: 'email_queued',
            email_status: 'queued',
            token_hash: tokenHash,
            token_expires_at: expiresAtIso,
          })
          .eq('id', claimed.id);

        const tpl = buildRequestApprovedEmail({
          userName: claimed.user_name,
          requestCode: claimed.request_code,
          approvedAtIST: formatIST(nowIso),
          validityLabel: formatDurationLabel(validityMinutes),
          resetUrl,
        });

        const sendRes = await sendOfficialEmail(admin, {
          to: claimed.user_email,
          recipientUserId: claimed.user_id,
          requestId: claimed.id,
          category: 'password_reset_approved',
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
          maxRetries: policy.maxEmailRetries,
          createdBy: adminCheck.userId,
        });

        if (sendRes.ok) {
          await admin
            .from('password_reset_requests')
            .update({
              status: 'awaiting_password_change',
              email_status: 'accepted_by_smtp',
              last_email_error: null,
            })
            .eq('id', claimed.id);
          await admin.from('password_reset_audit_logs').insert({
            request_id: claimed.id,
            actor_user_id: adminCheck.userId,
            actor_name: adminCheck.fullName,
            event_type: 'email_sent',
            details: { log_id: sendRes.logId },
          });
          return jsonRes({ ok: true, status: 'awaiting_password_change', email_sent: true });
        } else {
          await admin
            .from('password_reset_requests')
            .update({
              status: 'email_failed',
              email_status: 'failed',
              last_email_error: sendRes.error || 'Email delivery failed.',
            })
            .eq('id', claimed.id);
          await admin.from('password_reset_audit_logs').insert({
            request_id: claimed.id,
            actor_user_id: adminCheck.userId,
            actor_name: adminCheck.fullName,
            event_type: 'email_failed',
            details: { error: sendRes.error },
          });
          return jsonRes({
            ok: true,
            status: 'email_failed',
            email_sent: false,
            email_error: sendRes.error,
          });
        }
      } else {
        // Temporary Password method (unique credential + single-use retrieval email)
        const customPw = String(body?.custom_temp_password || '').trim();
        const tempPassword = customPw || generateTemporaryPassword();
        const pwErr = validatePasswordPolicy(tempPassword, policy);
        if (pwErr) {
          await admin
            .from('password_reset_requests')
            .update({ status: 'pending_approval', reset_method: null, processed_at: null })
            .eq('id', claimed.id);
          return jsonRes({ error: pwErr }, 400);
        }

        const { error: updAuthErr } = await admin.auth.admin.updateUserById(claimed.user_id, {
          password: tempPassword,
        });
        if (updAuthErr) {
          return jsonRes({ error: updAuthErr.message }, 400);
        }

        await admin
          .from('profiles')
          .update({
            must_change_password: true,
            temp_password_expires_at: expiresAtIso,
          })
          .eq('id', claimed.user_id);

        try {
          await admin.auth.admin.signOut(claimed.user_id, 'global');
        } catch {
          // Non-fatal
        }

        const retrievalToken = generateSecureToken();
        const retrievalHash = await sha256Hex(retrievalToken);
        const encryptedTemp = await encryptSecret(tempPassword);
        const retrievalUrl = `${PRODUCTION_APP_URL}/reset-password?temp_token=${encodeURIComponent(retrievalToken)}`;

        await admin
          .from('password_reset_requests')
          .update({
            status: 'awaiting_password_change',
            temp_password_expires_at: expiresAtIso,
            temp_retrieval_token_hash: retrievalHash,
            temp_retrieval_encrypted: encryptedTemp,
            temp_retrieval_expires_at: expiresAtIso,
            email_status: 'queued',
          })
          .eq('id', claimed.id);

        let emailSent = false;
        let emailError: string | undefined;
        if (policy.autoEmailEnabled) {
          const tpl = buildTempPasswordResetEmail({
            userName: claimed.user_name,
            registeredEmail: claimed.user_email,
            retrievalUrl,
            resetAtIST: formatIST(nowIso),
            validityLabel: formatDurationLabel(validityMinutes),
          });
          const sendRes = await enqueueAndSendEmail(admin, {
            idempotencyKey: `temp_reset:${claimed.id}:${nowIso}`,
            to: claimed.user_email,
            recipientUserId: claimed.user_id,
            requestId: claimed.id,
            category: 'password_reset_temp_password',
            subject: tpl.subject,
            text: tpl.text,
            html: tpl.html,
            maxRetries: policy.maxEmailRetries,
            createdBy: adminCheck.userId,
          });
          emailSent = sendRes.ok;
          emailError = sendRes.error;

          await admin
            .from('password_reset_requests')
            .update({
              email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
              last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
            })
            .eq('id', claimed.id);

          await admin.from('password_reset_audit_logs').insert({
            request_id: claimed.id,
            actor_user_id: adminCheck.userId,
            actor_name: adminCheck.fullName,
            event_type: sendRes.ok ? 'email_sent' : 'email_failed',
            details: sendRes.ok ? { log_id: sendRes.logId } : { error: sendRes.error },
          });
        }

        return jsonRes({
          ok: true,
          status: 'awaiting_password_change',
          temporary_password: tempPassword,
          expires_at: expiresAtIso,
          email_sent: emailSent,
          email_error: emailError,
        });
      }
    }

    if (action === 'admin_reject') {
      const requestId = String(body?.request_id || '').trim();
      const remarks = String(body?.admin_remarks || '').trim();
      if (!requestId || !remarks) {
        return jsonRes({ error: 'Request ID and rejection remarks are required.' }, 400);
      }

      const nowIso = new Date().toISOString();
      const { data: reqRow, error: rejErr } = await admin
        .from('password_reset_requests')
        .update({
          status: 'rejected',
          admin_remarks: remarks,
          processed_by: adminCheck.userId,
          processed_by_name: adminCheck.fullName,
          processed_at: nowIso,
          token_hash: null,
          token_expires_at: null,
        })
        .eq('id', requestId)
        .in('status', ['pending_approval', 'approved', 'email_failed'])
        .select('*')
        .maybeSingle();

      if (rejErr || !reqRow) {
        return jsonRes({ error: 'Request not found or cannot be rejected in its current state.' }, 409);
      }

      await admin.from('password_reset_audit_logs').insert({
        request_id: reqRow.id,
        actor_user_id: adminCheck.userId,
        actor_name: adminCheck.fullName,
        event_type: 'rejected',
        details: { remarks },
      });

      if (policy.autoEmailEnabled) {
        const tpl = buildRequestRejectedEmail({ userName: reqRow.user_name, remarks });
        const sendRes = await sendOfficialEmail(admin, {
          to: reqRow.user_email,
          recipientUserId: reqRow.user_id,
          requestId: reqRow.id,
          category: 'password_reset_rejected',
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
          maxRetries: policy.maxEmailRetries,
          createdBy: adminCheck.userId,
        });
        await admin
          .from('password_reset_requests')
          .update({
            email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
            last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
          })
          .eq('id', reqRow.id);
      }

      return jsonRes({ ok: true });
    }

    if (action === 'admin_cancel') {
      const requestId = String(body?.request_id || '').trim();
      if (!requestId) return jsonRes({ error: 'request_id is required.' }, 400);

      const nowIso = new Date().toISOString();
      const { data: reqRow } = await admin
        .from('password_reset_requests')
        .update({
          status: 'cancelled',
          token_hash: null,
          token_expires_at: null,
          cancelled_at: nowIso,
          cancelled_by: adminCheck.userId,
        })
        .eq('id', requestId)
        .in('status', [
          'pending_approval',
          'approved',
          'email_queued',
          'email_sent',
          'awaiting_password_change',
          'email_failed',
        ])
        .select('id, user_id, reset_method')
        .maybeSingle();

      if (!reqRow) {
        return jsonRes({ error: 'Active request not found.' }, 404);
      }

      if (reqRow.reset_method === 'temporary_password') {
        await admin
          .from('profiles')
          .update({ temp_password_expires_at: null })
          .eq('id', reqRow.user_id);
      }

      await admin.from('password_reset_audit_logs').insert({
        request_id: reqRow.id,
        actor_user_id: adminCheck.userId,
        actor_name: adminCheck.fullName,
        event_type: 'cancelled',
        details: { cancelled_at: nowIso },
      });

      return jsonRes({ ok: true });
    }

    if (action === 'admin_resend_email') {
      const requestId = String(body?.request_id || '').trim();
      if (!requestId) return jsonRes({ error: 'request_id is required.' }, 400);

      const { data: reqRow } = await admin
        .from('password_reset_requests')
        .select('*')
        .eq('id', requestId)
        .maybeSingle();

      if (!reqRow) {
        return jsonRes({ error: 'Password reset request not found.' }, 404);
      }
      if (reqRow.status === 'completed') {
        return jsonRes({ error: 'Use Resend Confirmation Email for completed requests.' }, 400);
      }

      const nowIso = new Date().toISOString();

      if (reqRow.reset_method === 'temporary_password') {
        if (reqRow.temp_retrieval_used_at || !reqRow.temp_retrieval_encrypted) {
          return jsonRes(
            {
              error:
                'The temporary credential has already been retrieved or is unavailable. Cancel this request or issue a new password reset.',
            },
            400,
          );
        }
        if (
          reqRow.temp_password_expires_at &&
          new Date(reqRow.temp_password_expires_at).getTime() < Date.now()
        ) {
          return jsonRes(
            { error: 'The temporary credential has expired. Please issue a new password reset.' },
            400,
          );
        }

        const retrievalToken = generateSecureToken();
        const retrievalHash = await sha256Hex(retrievalToken);
        const retrievalUrl = `${PRODUCTION_APP_URL}/reset-password?temp_token=${encodeURIComponent(retrievalToken)}`;
        const validityMinutes = reqRow.validity_minutes || policy.tempCredValidityHours * 60;

        await admin
          .from('password_reset_requests')
          .update({
            temp_retrieval_token_hash: retrievalHash,
            email_status: 'queued',
          })
          .eq('id', reqRow.id);

        const tpl = buildTempPasswordResetEmail({
          userName: reqRow.user_name,
          registeredEmail: reqRow.user_email,
          retrievalUrl,
          resetAtIST: formatIST(reqRow.processed_at || nowIso),
          validityLabel: formatDurationLabel(validityMinutes),
        });

        const sendRes = await enqueueAndSendEmail(admin, {
          idempotencyKey: `temp_resend:${reqRow.id}:${nowIso}`,
          to: reqRow.user_email,
          recipientUserId: reqRow.user_id,
          requestId: reqRow.id,
          category: 'password_reset_temp_password',
          subject: tpl.subject,
          text: tpl.text,
          html: tpl.html,
          maxRetries: policy.maxEmailRetries,
          createdBy: adminCheck.userId,
        });

        await admin
          .from('password_reset_requests')
          .update({
            email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
            last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
          })
          .eq('id', reqRow.id);

        await admin.from('password_reset_audit_logs').insert({
          request_id: reqRow.id,
          actor_user_id: adminCheck.userId,
          actor_name: adminCheck.fullName,
          event_type: 'email_retried',
          details: { ok: sendRes.ok, error: sendRes.error ?? null },
        });

        if (!sendRes.ok) return jsonRes({ ok: false, error: sendRes.error }, 502);
        return jsonRes({ ok: true });
      }

      if (reqRow.reset_method !== 'secure_link') {
        return jsonRes({ error: 'Unsupported reset method for email resend.' }, 400);
      }

      const rawToken = generateSecureToken();
      const tokenHash = await sha256Hex(rawToken);
      const validityMinutes = reqRow.validity_minutes || policy.linkValidityMinutes;
      const expiresAtIso = new Date(Date.now() + validityMinutes * 60_000).toISOString();
      const resetUrl = `${PRODUCTION_APP_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;

      await admin
        .from('password_reset_requests')
        .update({
          token_hash: tokenHash,
          token_expires_at: expiresAtIso,
          email_status: 'queued',
        })
        .eq('id', reqRow.id);

      const tpl = buildRequestApprovedEmail({
        userName: reqRow.user_name,
        requestCode: reqRow.request_code,
        approvedAtIST: formatIST(nowIso),
        validityLabel: formatDurationLabel(validityMinutes),
        resetUrl,
      });

      const sendRes = await enqueueAndSendEmail(admin, {
        idempotencyKey: `link_resend:${reqRow.id}:${nowIso}`,
        to: reqRow.user_email,
        recipientUserId: reqRow.user_id,
        requestId: reqRow.id,
        category: 'password_reset_approved',
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        maxRetries: policy.maxEmailRetries,
        createdBy: adminCheck.userId,
      });

      await admin
        .from('password_reset_requests')
        .update({
          status: sendRes.ok ? 'awaiting_password_change' : 'email_failed',
          email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
          last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
        })
        .eq('id', reqRow.id);

      await admin.from('password_reset_audit_logs').insert({
        request_id: reqRow.id,
        actor_user_id: adminCheck.userId,
        actor_name: adminCheck.fullName,
        event_type: 'email_retried',
        details: { ok: sendRes.ok, error: sendRes.error ?? null },
      });

      if (!sendRes.ok) {
        return jsonRes({ ok: false, error: sendRes.error }, 502);
      }
      return jsonRes({ ok: true });
    }

    if (action === 'admin_resend_confirmation') {
      const requestId = String(body?.request_id || '').trim();
      if (!requestId) return jsonRes({ error: 'request_id is required.' }, 400);

      const { data: reqRow } = await admin
        .from('password_reset_requests')
        .select('*')
        .eq('id', requestId)
        .maybeSingle();

      if (!reqRow || reqRow.status !== 'completed') {
        return jsonRes({ error: 'Confirmation emails can only be sent for completed requests.' }, 400);
      }

      const nowIso = new Date().toISOString();
      const tpl = buildPasswordChangedEmail({
        userName: reqRow.user_name,
        registeredEmail: reqRow.user_email,
        changedAtIST: formatIST(reqRow.completed_at || nowIso),
      });

      const sendRes = await enqueueAndSendEmail(admin, {
        idempotencyKey: `confirm_resend:${reqRow.id}:${nowIso}`,
        to: reqRow.user_email,
        recipientUserId: reqRow.user_id,
        requestId: reqRow.id,
        category: 'password_changed',
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        maxRetries: policy.maxEmailRetries,
        createdBy: adminCheck.userId,
      });

      await admin
        .from('password_reset_requests')
        .update({
          email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
          last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
        })
        .eq('id', reqRow.id);

      await admin.from('password_reset_audit_logs').insert({
        request_id: reqRow.id,
        actor_user_id: adminCheck.userId,
        actor_name: adminCheck.fullName,
        event_type: 'email_retried',
        details: { type: 'confirmation_resend', ok: sendRes.ok, error: sendRes.error ?? null },
      });

      if (!sendRes.ok) return jsonRes({ ok: false, error: sendRes.error }, 502);
      return jsonRes({ ok: true });
    }

    return jsonRes({ error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    return jsonRes(
      { error: err instanceof Error ? err.message : 'Unexpected server error.' },
      500,
    );
  }
});
