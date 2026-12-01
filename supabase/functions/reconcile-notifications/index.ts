import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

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
    const { data: callerData } = await admin.auth.getUser(jwt);
    if (!callerData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: roleRow } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', callerData.user.id)
      .in('role', ['admin', 'hod'])
      .maybeSingle();

    if (!roleRow) {
      return new Response(JSON.stringify({ error: 'Admin or HOD authorization required' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { od_record_id } = await req.json();
    const { data: logId, error } = await admin.rpc('generate_faculty_od_notifications', {
      p_od_record_id: od_record_id,
      p_triggered_by: callerData.user.id,
    });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await admin.rpc('write_audit_log', {
      p_actor_id: callerData.user.id,
      p_actor_role: roleRow.role,
      p_action: 'reconcile_notifications',
      p_entity_type: 'od_records',
      p_entity_id: od_record_id,
      p_before: null,
      p_after: { notification_log_id: logId },
      p_reason: 'Manual reconciliation',
    });

    return new Response(JSON.stringify({ notification_log_id: logId }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Reconciliation error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
