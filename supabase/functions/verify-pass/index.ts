import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const token = String(body?.token ?? '').trim();
    if (!token) {
      return new Response(JSON.stringify({ found: false, validity: 'invalid' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = getServiceClient();
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

    // Public verification rate limit (60 requests/min/IP)
    const { data: rl } = await admin
      .from('auth_rate_limits')
      .select('*')
      .eq('scope', 'verify_pass')
      .eq('rate_key', ip)
      .maybeSingle();

    const now = new Date();
    const windowExpired = !rl || now.getTime() - new Date(rl.window_started_at).getTime() > 60 * 1000;
    const count = windowExpired ? 1 : rl.attempt_count + 1;
    if (count > 60) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await admin.from('auth_rate_limits').upsert(
      {
        scope: 'verify_pass',
        rate_key: ip,
        attempt_count: count,
        window_started_at: windowExpired ? now.toISOString() : rl.window_started_at,
      },
      { onConflict: 'scope,rate_key' },
    );

    const { data, error } = await admin.rpc('verify_od_pass_public', { p_token: token });
    if (error) {
      throw error;
    }

    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Verification error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
