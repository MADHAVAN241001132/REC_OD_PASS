import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';
import {
  PRODUCTION_APP_URL,
  buildTempPasswordResetEmail,
  encryptSecret,
  enqueueAndSendEmail,
  formatIST,
  generateSecureToken,
  sha256Hex,
} from '../_shared/emailService.ts';

function validatePasswordStrength(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(pw)) return 'Password must include at least one number.';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must include at least one special character.';
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = getServiceClient();
    const jwt = authHeader.replace('Bearer ', '');
    const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
    if (callerErr || !callerData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: callerRole } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', callerData.user.id)
      .eq('role', 'admin')
      .maybeSingle();

    if (!callerRole) {
      return new Response(JSON.stringify({ error: 'Admin authorization required.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { target_user_id, new_password } = await req.json();
    const targetId = String(target_user_id || '').trim();
    const newPassword = String(new_password || '');

    if (!targetId) {
      return new Response(JSON.stringify({ error: 'Target user ID is required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const strengthError = validatePasswordStrength(newPassword);
    if (strengthError) {
      return new Response(JSON.stringify({ error: strengthError }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Protect Admin accounts from ordinary reset
    const { data: targetAdminRole } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', targetId)
      .eq('role', 'admin')
      .maybeSingle();

    if (targetAdminRole && targetId !== callerData.user.id) {
      return new Response(JSON.stringify({ error: 'Protected Admin accounts cannot be reset here.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: targetProfile } = await admin
      .from('profiles')
      .select('id, full_name, email')
      .eq('id', targetId)
      .maybeSingle();

    if (!targetProfile) {
      return new Response(JSON.stringify({ error: 'Target user profile not found.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { error: updErr } = await admin.auth.admin.updateUserById(targetId, {
      password: newPassword,
    });
    if (updErr) {
      return new Response(JSON.stringify({ error: updErr.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await admin
      .from('profiles')
      .update({ must_change_password: true })
      .eq('id', targetId);

    // Invalidate existing sessions for target user
    try {
      await admin.auth.admin.signOut(targetId, 'global');
    } catch {
      // Non-fatal if user had no active session
    }

    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + 24 * 3600_000).toISOString();
    const retrievalToken = generateSecureToken();
    const retrievalHash = await sha256Hex(retrievalToken);
    const encryptedTemp = await encryptSecret(newPassword);
    const retrievalUrl = `${PRODUCTION_APP_URL}/reset-password?temp_token=${encodeURIComponent(retrievalToken)}`;

    // Close any prior active request for this user so unique active index stays clean
    await admin
      .from('password_reset_requests')
      .update({ status: 'cancelled', cancelled_at: nowIso, cancelled_by: callerData.user.id })
      .eq('user_id', targetId)
      .in('status', [
        'pending_approval',
        'approved',
        'email_queued',
        'email_sent',
        'awaiting_password_change',
        'email_failed',
      ]);

    const { data: callerProf } = await admin
      .from('profiles')
      .select('full_name')
      .eq('id', callerData.user.id)
      .maybeSingle();

    const { data: rolesRes } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', targetId)
      .eq('is_active', true);

    const { data: reqRow } = await admin
      .from('password_reset_requests')
      .insert({
        user_id: targetId,
        user_email: targetProfile.email,
        user_name: targetProfile.full_name,
        roles_snapshot: Array.from(new Set((rolesRes ?? []).map((r) => String(r.role)))),
        status: 'awaiting_password_change',
        reset_method: 'temporary_password',
        validity_minutes: 24 * 60,
        admin_remarks: 'Direct password reset via Admin User Management',
        processed_by: callerData.user.id,
        processed_by_name: callerProf?.full_name || 'Administrator',
        processed_at: nowIso,
        temp_password_expires_at: expiresAtIso,
        temp_retrieval_token_hash: retrievalHash,
        temp_retrieval_encrypted: encryptedTemp,
        temp_retrieval_expires_at: expiresAtIso,
        email_status: 'queued',
      })
      .select('id, request_code')
      .maybeSingle();

    let emailSent = false;
    let emailError: string | undefined;
    if (targetProfile.email) {
      const tpl = buildTempPasswordResetEmail({
        userName: targetProfile.full_name,
        registeredEmail: targetProfile.email,
        retrievalUrl,
        resetAtIST: formatIST(nowIso),
        validityLabel: '24 hours',
      });
      const sendRes = await enqueueAndSendEmail(admin, {
        idempotencyKey: `direct_reset:${reqRow?.id || targetId}:${nowIso}`,
        to: targetProfile.email,
        recipientUserId: targetId,
        requestId: reqRow?.id ?? null,
        category: 'password_reset_temp_password',
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        createdBy: callerData.user.id,
      });
      emailSent = sendRes.ok;
      emailError = sendRes.error;
      if (reqRow?.id) {
        await admin
          .from('password_reset_requests')
          .update({
            email_status: sendRes.ok ? 'accepted_by_smtp' : 'failed',
            last_email_error: sendRes.ok ? null : (sendRes.error ?? 'Failed'),
          })
          .eq('id', reqRow.id);
      }
    }

    // Record in audit_logs without storing any plaintext password
    await admin.from('audit_logs').insert({
      actor_user_id: callerData.user.id,
      actor_role: 'admin',
      action: 'admin_password_reset',
      entity_type: 'profiles',
      entity_id: targetId,
      details: {
        target_name: targetProfile.full_name,
        target_email: targetProfile.email,
        must_change_password_enforced: true,
        sessions_revoked: true,
        email_sent: emailSent,
        request_code: reqRow?.request_code ?? null,
        reset_at: nowIso,
      },
    });

    return new Response(
      JSON.stringify({
        ok: true,
        target_user_id: targetId,
        target_name: targetProfile.full_name,
        must_change_password: true,
        email_sent: emailSent,
        email_error: emailError,
        request_code: reqRow?.request_code ?? null,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
