import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

function extractFolderId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  const match = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
  return null;
}

function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getGoogleAccessToken(saJsonRaw: string): Promise<string> {
  const sa = JSON.parse(saJsonRaw) as { client_email: string; private_key: string; token_uri?: string };
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    }),
  );

  const pem = sa.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const keyBuf = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBuf,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(`${header}.${claimSet}`),
  );
  const assertion = `${header}.${claimSet}.${base64UrlEncode(new Uint8Array(sigBuf))}`;

  const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error_description || tokenJson.error || 'Failed to obtain Google Drive OAuth token.');
  }
  return tokenJson.access_token as string;
}

async function ensureFolder(token: string, name: string, parentId: string): Promise<string> {
  const safe = sanitizeName(name);
  const q = `name='${safe.replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const listData = await listRes.json();
  if (listData.files?.[0]?.id) return listData.files[0].id as string;

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safe,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  const created = await createRes.json();
  if (!createRes.ok || !created.id) {
    throw new Error(created.error?.message || `Failed to create Drive folder ${safe}`);
  }
  return created.id as string;
}

async function uploadOrReplaceFile(
  token: string,
  folderId: string,
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
): Promise<{ id: string; webViewLink?: string }> {
  const q = `name='${fileName.replace(/'/g, "\\'")}' and '${folderId}' in parents and trashed=false`;
  const existingRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const existingData = await existingRes.json();
  const existingId = existingData.files?.[0]?.id as string | undefined;

  const boundary = `recpassproof_${crypto.randomUUID()}`;
  const metadata = existingId
    ? { name: fileName }
    : { name: fileName, parents: [folderId] };
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`;
  const fileHeader = `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;

  const enc = new TextEncoder();
  const body = new Uint8Array(
    enc.encode(metaPart).length + enc.encode(fileHeader).length + bytes.length + enc.encode(closing).length,
  );
  let offset = 0;
  for (const part of [enc.encode(metaPart), enc.encode(fileHeader), bytes, enc.encode(closing)]) {
    body.set(part, offset);
    offset += part.length;
  }

  const url = existingId
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true';
  const res = await fetch(url, {
    method: existingId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  const data = await res.json();
  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || `Failed to upload ${fileName} to Google Drive.`);
  }

  // Verify file actually exists in destination folder
  const verifyRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${data.id}?fields=id,parents,trashed&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const verifyJson = await verifyRes.json();
  if (!verifyRes.ok || verifyJson.trashed) {
    throw new Error(`Uploaded file ${fileName} could not be verified in Google Drive.`);
  }

  return { id: data.id as string, webViewLink: data.webViewLink as string | undefined };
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

    const body = await req.json();
    const action = String(body.action || '');
    const saJsonRaw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');

    if (!saJsonRaw) {
      return new Response(
        JSON.stringify({
          ok: false,
          configured: false,
          error:
            'Google Drive backend credentials (GOOGLE_SERVICE_ACCOUNT_JSON) are not configured. Certificates remain safely stored in Supabase Storage.',
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const token = await getGoogleAccessToken(saJsonRaw);

    if (action === 'verify_folder') {
      const folderUrl = String(body.folder_url || '').trim();
      const folderId = extractFolderId(folderUrl);
      if (!folderId) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid Google Drive folder URL or ID.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${folderId}?fields=id,name,mimeType,capabilities(canAddChildren)&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const meta = await metaRes.json();
      if (!metaRes.ok || meta.mimeType !== 'application/vnd.google-apps.folder') {
        return new Response(
          JSON.stringify({ ok: false, error: meta.error?.message || 'Folder not found or inaccessible to service account.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
      if (meta.capabilities && meta.capabilities.canAddChildren === false) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Service account lacks write permission to this Google Drive folder.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      await admin.from('google_drive_configs').upsert(
        {
          owner_user_id: callerData.user.id,
          event_id: body.event_id || null,
          folder_id: folderId,
          folder_url: folderUrl,
          folder_name: meta.name,
          auth_mode: 'service_account',
          is_verified: true,
          last_verified_at: new Date().toISOString(),
          last_error: null,
        },
        { onConflict: 'owner_user_id,event_id' },
      );

      return new Response(
        JSON.stringify({ ok: true, configured: true, folder_id: folderId, folder_name: meta.name }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (action === 'sync_submission') {
      const submissionId = String(body.submission_id || '').trim();
      const { data: sub, error: subErr } = await admin
        .from('event_certificate_submissions')
        .select('*, students(register_no, roll_no, full_name, academic_years(label), semesters(label))')
        .eq('id', submissionId)
        .single();

      if (subErr || !sub) {
        return new Response(JSON.stringify({ ok: false, error: 'Certificate submission not found.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // Resolve Drive config for responsible_user_id (or caller)
      const { data: cfg } = await admin
        .from('google_drive_configs')
        .select('*')
        .eq('owner_user_id', sub.responsible_user_id || callerData.user.id)
        .eq('is_verified', true)
        .order('event_id', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

      if (!cfg) {
        await admin
          .from('event_certificate_submissions')
          .update({ drive_sync_status: 'not_configured', drive_sync_error: 'No verified Google Drive folder configured.' })
          .eq('id', submissionId);
        return new Response(
          JSON.stringify({ ok: false, configured: false, error: 'No verified Google Drive folder configured.' }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      await admin
        .from('event_certificate_submissions')
        .update({ drive_sync_status: 'uploading', drive_sync_error: null })
        .eq('id', submissionId);

      const stu = sub.students as {
        register_no?: string;
        roll_no?: string;
        full_name?: string;
        academic_years?: { label?: string };
        semesters?: { label?: string };
      } | null;

      const rootId = await ensureFolder(token, 'REC IT – Event Certificates', cfg.folder_id);
      const ayFolder = await ensureFolder(token, stu?.academic_years?.label || '2026-27', rootId);
      const semFolder = await ensureFolder(token, stu?.semesters?.label || 'Semester 6', ayFolder);
      const eventSuffix = sub.event_id ? ` (${String(sub.event_id).slice(0, 6)})` : ` (${String(sub.id).slice(0, 6)})`;
      const eventFolder = await ensureFolder(token, `${sub.event_name} – ${sub.event_date}${eventSuffix}`, semFolder);
      const studentFolder = await ensureFolder(
        token,
        `${stu?.register_no || stu?.roll_no || 'STUDENT'} – ${stu?.full_name || 'Student'}`,
        eventFolder,
      );

      const { data: files } = await admin
        .from('event_certificate_files')
        .select('*')
        .eq('submission_id', submissionId)
        .order('file_slot', { ascending: true });

      for (const f of files || []) {
        const { data: blob, error: dlErr } = await admin.storage.from('event-certificates').download(f.storage_path);
        if (dlErr || !blob) throw new Error(`Failed to read ${f.file_name} from Supabase Storage.`);
        const ext = f.file_name.split('.').pop() || 'pdf';
        const targetName = `Certificate_${String(f.file_slot).padStart(2, '0')}.${ext}`;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const uploaded = await uploadOrReplaceFile(token, studentFolder, targetName, f.mime_type, bytes);
        await admin
          .from('event_certificate_files')
          .update({
            drive_file_id: uploaded.id,
            drive_web_view_link: uploaded.webViewLink || null,
            drive_sync_status: 'synced',
            drive_sync_error: null,
          })
          .eq('id', f.id);
      }

      await admin
        .from('event_certificate_submissions')
        .update({
          drive_sync_status: 'synced',
          drive_sync_error: null,
          drive_folder_id: studentFolder,
          drive_folder_url: `https://drive.google.com/drive/folders/${studentFolder}`,
        })
        .eq('id', submissionId);

      return new Response(
        JSON.stringify({ ok: true, configured: true, drive_folder_id: studentFolder }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ error: 'Unsupported action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Google Drive sync error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
