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
      .eq('role', 'admin')
      .maybeSingle();

    if (!roleRow) {
      return new Response(JSON.stringify({ error: 'Admin authorization required' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const { dataset_type, file_name, file_sha256, idempotency_key, duplicate_mode, rows } = body;

    if (!dataset_type || !idempotency_key || !Array.isArray(rows)) {
      return new Response(JSON.stringify({ error: 'Invalid import payload' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Idempotency check
    const { data: existingUpload } = await admin
      .from('academic_upload_history')
      .select('*')
      .eq('idempotency_key', idempotency_key)
      .maybeSingle();

    if (existingUpload?.status === 'committed') {
      return new Response(
        JSON.stringify({ error: 'This import batch has already been committed.', upload: existingUpload }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const { data: upload, error: upErr } = await admin
      .from('academic_upload_history')
      .upsert(
        {
          dataset_type,
          file_name,
          file_sha256,
          idempotency_key,
          duplicate_mode: duplicate_mode || 'reject',
          total_rows: rows.length,
          status: 'staged',
          uploaded_by: callerData.user.id,
        },
        { onConflict: 'idempotency_key' },
      )
      .select()
      .single();

    if (upErr || !upload) throw upErr;

    let validCount = 0;
    let invalidCount = 0;
    const errors: Array<{ upload_id: string; row_number: number; field_name: string; error_message: string; raw_value: string }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] as Record<string, string>;
      const rowNum = i + 2;
      const rowErrors: string[] = [];

      if (dataset_type === 'faculty') {
        if (!r.staff_id) rowErrors.push('staff_id required');
        if (!r.full_name) rowErrors.push('full_name required');
        if (!r.email || !r.email.includes('@')) rowErrors.push('valid email required');
        if (!r.department_code) rowErrors.push('department_code required');
      } else if (dataset_type === 'students') {
        if (!r.roll_no) rowErrors.push('roll_no required');
        if (!r.full_name) rowErrors.push('full_name required');
        if (!r.department_code) rowErrors.push('department_code required');
      } else if (dataset_type === 'subjects') {
        if (!r.subject_code) rowErrors.push('subject_code required');
        if (!r.subject_name) rowErrors.push('subject_name required');
      }

      if (rowErrors.length > 0) {
        invalidCount++;
        errors.push({
          upload_id: upload.id,
          row_number: rowNum,
          field_name: 'row',
          error_message: rowErrors.join('; '),
          raw_value: JSON.stringify(r),
        });
      } else {
        validCount++;
      }

      await admin.from('import_staging_records').insert({
        upload_id: upload.id,
        row_number: rowNum,
        raw_payload: r,
        normalized_payload: r,
        is_valid: rowErrors.length === 0,
        validation_errors: rowErrors,
      });
    }

    if (errors.length > 0) {
      await admin.from('academic_import_errors').insert(errors);
    }

    await admin
      .from('academic_upload_history')
      .update({
        valid_rows: validCount,
        invalid_rows: invalidCount,
        committed_rows: invalidCount === 0 ? validCount : 0,
        status: invalidCount === 0 ? 'committed' : 'validated',
        committed_at: invalidCount === 0 ? new Date().toISOString() : null,
      })
      .eq('id', upload.id);

    await admin.rpc('write_audit_log', {
      p_actor_id: callerData.user.id,
      p_actor_role: 'admin',
      p_action: 'bulk_import_stage',
      p_entity_type: 'academic_upload_history',
      p_entity_id: upload.id,
      p_before: null,
      p_after: { dataset_type, total: rows.length, validCount, invalidCount },
      p_reason: null,
    });

    return new Response(
      JSON.stringify({ upload_id: upload.id, total: rows.length, validCount, invalidCount, errors }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Bulk import error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
