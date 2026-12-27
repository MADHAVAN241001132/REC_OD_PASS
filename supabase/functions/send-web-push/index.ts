import webpush from 'npm:web-push@3.6.7';
import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
    const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@rajalakshmi.edu.in';

    if (!vapidPublicKey || !vapidPrivateKey) {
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
    const jwt = authHeader.replace('Bearer ', '');
    const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
    if (callerErr || !callerData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    const bodyJson = await req.json();
    const action = String(bodyJson?.action || 'send');
    const title = String(bodyJson?.title || 'REC PassProof');
    const messageBody = String(
      bodyJson?.body || 'You have a new update in REC PassProof. Open the app to view details.',
    );
    const targetUrl = String(bodyJson?.url || 'https://rec-od-pass.vercel.app/');
    const notificationId = bodyJson?.notification_id ?? null;

    let subsQuery = admin.from('push_subscriptions').select('*').eq('is_active', true);

    if (action === 'test') {
      subsQuery = subsQuery.eq('user_id', callerData.user.id);
    } else if (action === 'broadcast') {
      const { data: adminRole } = await admin
        .from('user_roles')
        .select('role')
        .eq('user_id', callerData.user.id)
        .eq('role', 'admin')
        .maybeSingle();
      if (!adminRole) {
        return new Response(JSON.stringify({ error: 'Admin authorization required for broadcast.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    } else if (Array.isArray(bodyJson?.user_ids) && bodyJson.user_ids.length > 0) {
      subsQuery = subsQuery.in('user_id', bodyJson.user_ids);
    } else if (bodyJson?.user_id) {
      subsQuery = subsQuery.eq('user_id', bodyJson.user_id);
    } else {
      subsQuery = subsQuery.eq('user_id', callerData.user.id);
    }

    const { data: subs, error: subsErr } = await subsQuery;
    if (subsErr) throw subsErr;

    if (!subs || subs.length === 0) {
      return new Response(
        JSON.stringify({ configured: true, sent: 0, failed: 0, expired: 0, message: 'No active push subscriptions.' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const payload = JSON.stringify({
      title,
      body: messageBody,
      url: targetUrl,
    });

    let sent = 0;
    let failed = 0;
    let expired = 0;

    await Promise.all(
      subs.map(async (sub) => {
        try {
          const res = await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth_secret,
              },
            },
            payload,
          );
          sent++;
          await admin
            .from('push_subscriptions')
            .update({ last_used_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('id', sub.id);
          await admin.from('notification_delivery_logs').insert({
            notification_id: notificationId,
            push_subscription_id: sub.id,
            user_id: sub.user_id,
            channel: 'web_push',
            delivery_status: 'sent',
            http_status: res.statusCode || 201,
          });
        } catch (err: unknown) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : 500;
          const isExpired = statusCode === 404 || statusCode === 410;
          if (isExpired) {
            expired++;
            await admin
              .from('push_subscriptions')
              .update({ is_active: false, updated_at: new Date().toISOString() })
              .eq('id', sub.id);
          } else {
            failed++;
          }
          await admin.from('notification_delivery_logs').insert({
            notification_id: notificationId,
            push_subscription_id: sub.id,
            user_id: sub.user_id,
            channel: 'web_push',
            delivery_status: isExpired ? 'expired' : 'failed',
            http_status: statusCode,
            error_message: err instanceof Error ? err.message : 'Push delivery failed',
          });
        }
      }),
    );

    return new Response(
      JSON.stringify({ configured: true, sent, failed, expired }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Push delivery error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
