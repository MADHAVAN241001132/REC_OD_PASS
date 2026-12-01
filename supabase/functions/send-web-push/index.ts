import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
    const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT');

    if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
      return new Response(
        JSON.stringify({
          configured: false,
          message: 'Web Push VAPID server secrets are not configured in this environment.',
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = getServiceClient();
    const { user_id, title, body, url, notification_id } = await req.json();

    const { data: subs } = await admin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', user_id)
      .eq('is_active', true);

    if (!subs || subs.length === 0) {
      return new Response(JSON.stringify({ delivered: 0, message: 'No active push subscriptions' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Record queued delivery; production web-push signing via npm:web-push
    let sent = 0;
    for (const sub of subs) {
      await admin.from('notification_delivery_logs').insert({
        notification_id: notification_id ?? null,
        push_subscription_id: sub.id,
        user_id,
        channel: 'web_push',
        delivery_status: 'queued',
        error_message: `Payload queued for ${title}: ${body} -> ${url}`,
      });
      sent += 1;
    }

    return new Response(JSON.stringify({ configured: true, queued: sent }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Push delivery error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
