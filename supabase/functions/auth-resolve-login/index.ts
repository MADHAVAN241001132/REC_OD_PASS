import { corsHeaders } from '../_shared/cors.ts';
import { getAnonClient, getServiceClient } from '../_shared/supabaseAdmin.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const identifier = String(body?.identifier ?? '').trim().toLowerCase();
    const password = String(body?.password ?? '');

    if (!identifier || !password) {
      return new Response(
        JSON.stringify({ error: 'Identifier and password are required.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const admin = getServiceClient();
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const rateKey = `${ip}:${identifier}`;

    // Rate limiting check (max 10 failed attempts per 15 min)
    const { data: rl } = await admin
      .from('auth_rate_limits')
      .select('*')
      .eq('scope', 'login')
      .eq('rate_key', rateKey)
      .maybeSingle();

    if (rl?.blocked_until && new Date(rl.blocked_until) > new Date()) {
      return new Response(
        JSON.stringify({ error: 'Too many login attempts. Please wait 15 minutes and try again.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Resolve identifier privately on the server (never expose mapping publicly)
    const { data: identRow } = await admin
      .from('login_identifiers')
      .select('user_id')
      .eq('normalized_value', identifier)
      .maybeSingle();

    if (!identRow?.user_id) {
      await recordFailedAttempt(admin, rateKey, rl);
      return new Response(
        JSON.stringify({ error: 'Invalid credentials.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('id, email, is_active, must_change_password, temp_password_expires_at')
      .eq('id', identRow.user_id)
      .maybeSingle();

    if (!profile) {
      await recordFailedAttempt(admin, rateKey, rl);
      return new Response(
        JSON.stringify({ error: 'Invalid credentials.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (!profile.is_active) {
      return new Response(
        JSON.stringify({ error: 'Your account is deactivated. Contact the administrator.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (
      profile.must_change_password &&
      profile.temp_password_expires_at &&
      new Date(profile.temp_password_expires_at).getTime() < Date.now()
    ) {
      await admin
        .from('password_reset_requests')
        .update({ status: 'expired' })
        .eq('user_id', profile.id)
        .eq('reset_method', 'temporary_password')
        .in('status', ['approved', 'awaiting_password_change']);

      return new Response(
        JSON.stringify({
          error:
            'Your temporary password has expired. Please request a new password reset or contact the Administrator.',
        }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    let authEmail = profile.email;
    if (!authEmail) {
      const { data: authUserRes } = await admin.auth.admin.getUserById(profile.id);
      authEmail = authUserRes?.user?.email ?? null;
    }

    if (!authEmail) {
      await recordFailedAttempt(admin, rateKey, rl);
      return new Response(
        JSON.stringify({ error: 'Invalid credentials.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const anon = getAnonClient();
    const { data: authData, error: authErr } = await anon.auth.signInWithPassword({
      email: authEmail,
      password,
    });

    if (authErr || !authData.session) {
      await recordFailedAttempt(admin, rateKey, rl);
      return new Response(
        JSON.stringify({ error: 'Invalid credentials.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Clear rate-limit on success
    await admin.from('auth_rate_limits').delete().eq('scope', 'login').eq('rate_key', rateKey);

    const { data: roleRow } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', profile.id)
      .order('is_primary', { ascending: false })
      .limit(1)
      .maybeSingle();

    await admin.rpc('write_audit_log', {
      p_actor_id: profile.id,
      p_actor_role: roleRow?.role ?? 'unknown',
      p_action: 'login',
      p_entity_type: 'profiles',
      p_entity_id: profile.id,
      p_before: null,
      p_after: { ip },
      p_reason: null,
    });

    return new Response(
      JSON.stringify({
        session: authData.session,
        role: roleRow?.role ?? null,
        must_change_password: profile.must_change_password,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Authentication service error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});

async function recordFailedAttempt(admin: ReturnType<typeof getServiceClient>, rateKey: string, existing: { attempt_count: number; window_started_at: string } | null) {
  const now = new Date();
  const windowExpired = !existing || now.getTime() - new Date(existing.window_started_at).getTime() > 15 * 60 * 1000;
  const attempts = windowExpired ? 1 : existing.attempt_count + 1;
  const blockedUntil = attempts >= 10 ? new Date(now.getTime() + 15 * 60 * 1000).toISOString() : null;

  await admin.from('auth_rate_limits').upsert(
    {
      scope: 'login',
      rate_key: rateKey,
      attempt_count: attempts,
      window_started_at: windowExpired ? now.toISOString() : existing.window_started_at,
      blocked_until: blockedUntil,
    },
    { onConflict: 'scope,rate_key' },
  );
}
