import webpush from 'npm:web-push@3.6.7';
import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

interface OutboxRow {
  id: string;
  notification_id: string;
  user_id: string;
  title: string;
  body: string;
  action_url: string;
  category: string;
  status: string;
  attempts: number;
  max_attempts: number;
}

const APP_BASE_URL = 'https://rec-od-pass.vercel.app';

function normalizeTargetUrl(rawUrl: string | null | undefined): string {
  const val = (rawUrl || '/').trim();
  if (val.startsWith('http://') || val.startsWith('https://')) {
    return val;
  }
  return `${APP_BASE_URL}${val.startsWith('/') ? val : `/${val}`}`;
}

async function deliverToSubscriptions(
  admin: ReturnType<typeof getServiceClient>,
  subs: Array<{ id: string; user_id: string; endpoint: string; p256dh: string; auth_secret: string }>,
  payload: string,
  notificationId: string | null,
) {
  let sent = 0;
  let failed = 0;
  let expired = 0;
  let lastError: string | null = null;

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
        const msg = err instanceof Error ? err.message : 'Push delivery failed';
        lastError = msg;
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
          error_message: msg,
        });
      }
    }),
  );

  return { sent, failed, expired, lastError };
}

async function processOutboxItem(
  admin: ReturnType<typeof getServiceClient>,
  outboxId: string,
) {
  // Atomically claim the outbox row to prevent duplicate deliveries
  const { data: existing, error: fetchErr } = await admin
    .from('push_outbox')
    .select('id, notification_id, user_id, title, body, action_url, category, status, attempts, max_attempts')
    .eq('id', outboxId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { skipped: true, reason: 'not_found' };
  }

  const row = existing as OutboxRow;
  if (row.status === 'sent' || row.status === 'skipped' || row.status === 'processing') {
    return { skipped: true, reason: `already_${row.status}` };
  }

  const nextAttempts = (row.attempts || 0) + 1;
  const { data: claimed, error: claimErr } = await admin
    .from('push_outbox')
    .update({ status: 'processing', attempts: nextAttempts })
    .eq('id', row.id)
    .in('status', ['pending', 'failed'])
    .select('id')
    .maybeSingle();

  if (claimErr || !claimed) {
    return { skipped: true, reason: 'claim_conflict' };
  }

  const { data: subs, error: subsErr } = await admin
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth_secret')
    .eq('user_id', row.user_id)
    .eq('is_active', true);

  if (subsErr) {
    await admin
      .from('push_outbox')
      .update({
        status: 'failed',
        last_error: subsErr.message,
        next_retry_at: new Date(Date.now() + 60_000 * nextAttempts).toISOString(),
      })
      .eq('id', row.id);
    return { sent: 0, failed: 1, expired: 0 };
  }

  if (!subs || subs.length === 0) {
    await admin
      .from('push_outbox')
      .update({ status: 'skipped', last_error: 'No active push subscriptions' })
      .eq('id', row.id);
    return { sent: 0, failed: 0, expired: 0, skipped: true };
  }

  const payload = JSON.stringify({
    title: row.title,
    body: row.body,
    url: normalizeTargetUrl(row.action_url),
    tag: `passproof-${row.notification_id}`,
    notification_id: row.notification_id,
    category: row.category,
  });

  const result = await deliverToSubscriptions(admin, subs, payload, row.notification_id);

  if (result.sent > 0 || (result.failed === 0 && result.expired > 0)) {
    await admin
      .from('push_outbox')
      .update({
        status: 'sent',
        sent_at: new Date().toISOString(),
        last_error: result.lastError,
      })
      .eq('id', row.id);
  } else {
    await admin
      .from('push_outbox')
      .update({
        status: 'failed',
        last_error: result.lastError || 'Delivery failed',
        next_retry_at: new Date(Date.now() + 60_000 * nextAttempts).toISOString(),
      })
      .eq('id', row.id);
  }

  return result;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
    const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@rajalakshmi.edu.in';
    const dispatchSecret = Deno.env.get('PUSH_DISPATCH_SECRET');

    if (!vapidPublicKey || !vapidPrivateKey) {
      return new Response(
        JSON.stringify({
          configured: false,
          message: 'Web Push VAPID server secrets are not configured in this environment.',
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const admin = getServiceClient();

    const incomingSecret = req.headers.get('x-push-dispatch-secret');
    const isInternalDispatch = Boolean(dispatchSecret && incomingSecret && incomingSecret === dispatchSecret);

    const bodyJson = await req.json();
    const action = String(bodyJson?.action || 'send');

    // Internal Postgres pg_net / outbox dispatch path
    if (action === 'dispatch_outbox' || action === 'flush_outbox') {
      if (!isInternalDispatch) {
        return new Response(JSON.stringify({ error: 'Unauthorized internal dispatch' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      let primaryResult: Record<string, unknown> | null = null;
      if (action === 'dispatch_outbox' && bodyJson?.outbox_id) {
        primaryResult = await processOutboxItem(admin, String(bodyJson.outbox_id));
      }

      // Opportunistically retry any due pending/failed outbox rows
      const { data: dueRows } = await admin
        .from('push_outbox')
        .select('id, attempts, max_attempts')
        .in('status', ['pending', 'failed'])
        .lte('next_retry_at', new Date().toISOString())
        .neq('id', String(bodyJson?.outbox_id || '00000000-0000-0000-0000-000000000000'))
        .order('created_at', { ascending: true })
        .limit(10);

      let retried = 0;
      for (const r of dueRows ?? []) {
        if ((r.attempts || 0) < (r.max_attempts || 3)) {
          await processOutboxItem(admin, r.id);
          retried++;
        }
      }

      return new Response(
        JSON.stringify({ configured: true, primary: primaryResult, retried }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // Authenticated user-facing path (test / broadcast / send)
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const jwt = authHeader.replace('Bearer ', '');
    const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
    if (callerErr || !callerData.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const title = String(bodyJson?.title || 'REC PassProof');
    const messageBody = String(
      bodyJson?.body || 'You have a new update in REC PassProof. Open the app to view details.',
    );
    const targetUrl = normalizeTargetUrl(bodyJson?.url);
    const notificationId = bodyJson?.notification_id ?? null;

    let subsQuery = admin
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth_secret')
      .eq('is_active', true);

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

    const result = await deliverToSubscriptions(admin, subs, payload, notificationId);

    return new Response(
      JSON.stringify({ configured: true, sent: result.sent, failed: result.failed, expired: result.expired }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Push delivery error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
