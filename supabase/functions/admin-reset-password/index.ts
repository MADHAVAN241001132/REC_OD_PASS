import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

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
        reset_at: new Date().toISOString(),
      },
    });

    return new Response(
      JSON.stringify({
        ok: true,
        target_user_id: targetId,
        target_name: targetProfile.full_name,
        must_change_password: true,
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
