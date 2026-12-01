import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

function generateTempPassword(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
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
      return new Response(JSON.stringify({ error: 'Admin authorization required' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = await req.json();
    const {
      full_name,
      role,
      email,
      roll_no,
      staff_id,
      department_id,
      academic_year_id,
      semester_id,
      year_of_study,
      section,
      class_id,
      date_of_birth,
      designation,
      password,
    } = payload;

    const resolvedEmail = (email || (roll_no ? `${roll_no.toLowerCase()}@student.rajalakshmi.edu.in` : '')).trim().toLowerCase();
    const initialPassword = password || generateTempPassword();

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: resolvedEmail,
      password: initialPassword,
      email_confirm: true,
      user_metadata: { full_name },
    });

    if (createErr || !created.user) {
      return new Response(JSON.stringify({ error: createErr?.message ?? 'User creation failed' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const uid = created.user.id;
    await admin.from('profiles').insert({
      id: uid,
      full_name,
      email: resolvedEmail,
      is_active: true,
      must_change_password: role !== 'admin',
      created_by: callerData.user.id,
    });

    await admin.from('user_roles').insert({
      user_id: uid,
      role,
      is_primary: true,
      assigned_by: callerData.user.id,
    });

    const identifiers: Array<{ user_id: string; identifier_type: string; identifier_value: string }> = [
      { user_id: uid, identifier_type: 'email', identifier_value: resolvedEmail },
    ];
    if (roll_no) identifiers.push({ user_id: uid, identifier_type: 'roll_no', identifier_value: roll_no });
    if (staff_id) identifiers.push({ user_id: uid, identifier_type: 'staff_id', identifier_value: staff_id });
    await admin.from('login_identifiers').insert(identifiers);
    await admin.from('account_security_settings').insert({ user_id: uid });

    if (role === 'student') {
      await admin.from('students').insert({
        user_id: uid,
        roll_no,
        full_name,
        email: resolvedEmail,
        department_id,
        academic_year_id,
        semester_id,
        year_of_study,
        section,
        class_id,
        date_of_birth: date_of_birth || null,
      });
    } else if (role === 'faculty') {
      await admin.from('faculty').insert({
        user_id: uid,
        staff_id,
        full_name,
        email: resolvedEmail,
        department_id,
        designation: designation || 'Assistant Professor',
      });
    } else if (role === 'department_head' || role === 'hod') {
      await admin.from('department_authority_assignments').insert({
        department_id,
        user_id: uid,
        authority_role: role,
        assigned_by: callerData.user.id,
      });
    } else if (role === 'class_admin' && class_id) {
      await admin.from('class_admin_assignments').insert({
        class_id,
        user_id: uid,
        staff_id,
        assigned_by: callerData.user.id,
      });
    }

    await admin.rpc('write_audit_log', {
      p_actor_id: callerData.user.id,
      p_actor_role: 'admin',
      p_action: 'create_user',
      p_entity_type: 'profiles',
      p_entity_id: uid,
      p_before: null,
      p_after: { role, email: resolvedEmail },
      p_reason: null,
    });

    return new Response(
      JSON.stringify({
        user_id: uid,
        email: resolvedEmail,
        temporary_password: password ? undefined : initialPassword,
      }),
      { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
