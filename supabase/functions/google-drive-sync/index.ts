import { corsHeaders } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/supabaseAdmin.ts';

const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

function getRedirectUri(): string {
  const supaUrl = (Deno.env.get('SUPABASE_URL') || 'https://mkeeleuzvoylsauggdve.supabase.co').replace(/\/+$/, '');
  return `${supaUrl}/functions/v1/google-drive-sync`;
}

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

async function getServiceAccountToken(saJsonRaw: string): Promise<string> {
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
    throw new Error(tokenJson.error_description || tokenJson.error || 'Failed to obtain Service Account token.');
  }
  return tokenJson.access_token as string;
}

async function getOAuthAccessTokenForUser(
  admin: ReturnType<typeof getServiceClient>,
  ownerUserId: string,
): Promise<string> {
  const { data: tok, error } = await admin
    .from('google_drive_oauth_tokens')
    .select('*')
    .eq('owner_user_id', ownerUserId)
    .maybeSingle();

  if (error || !tok?.refresh_token) {
    throw new Error('Google Drive account is not connected. Please connect your Google account first.');
  }

  // Return cached access token if valid for at least 90 seconds
  if (
    tok.access_token &&
    tok.token_expires_at &&
    new Date(tok.token_expires_at).getTime() > Date.now() + 90_000
  ) {
    return tok.access_token as string;
  }

  const clientId = Deno.env.get('GOOGLE_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not configured in Supabase Edge Function Secrets.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tok.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    await admin
      .from('google_drive_configs')
      .update({
        last_error: json.error_description || 'Google OAuth token expired or revoked. Please reconnect.',
        is_verified: false,
      })
      .eq('owner_user_id', ownerUserId);
    throw new Error(json.error_description || 'Google OAuth token expired or revoked. Please reconnect your Google account.');
  }

  const expiresAt = new Date(Date.now() + Number(json.expires_in || 3600) * 1000).toISOString();
  await admin
    .from('google_drive_oauth_tokens')
    .update({
      access_token: json.access_token,
      token_expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    })
    .eq('owner_user_id', ownerUserId);

  return json.access_token as string;
}

async function resolveDriveToken(
  admin: ReturnType<typeof getServiceClient>,
  ownerUserId: string,
  authMode?: string,
): Promise<string> {
  if (authMode === 'service_account') {
    const saJsonRaw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
    if (saJsonRaw) return getServiceAccountToken(saJsonRaw);
  }
  return getOAuthAccessTokenForUser(admin, ownerUserId);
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
  const metadata = existingId ? { name: fileName } : { name: fileName, parents: [folderId] };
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
  return { id: data.id as string, webViewLink: data.webViewLink as string | undefined };
}

async function upsertDefaultDriveConfig(
  admin: ReturnType<typeof getServiceClient>,
  ownerUserId: string,
  fields: Record<string, unknown>,
) {
  const { data: existing } = await admin
    .from('google_drive_configs')
    .select('id')
    .eq('owner_user_id', ownerUserId)
    .is('event_id', null)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    const { data, error } = await admin
      .from('google_drive_configs')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select('*')
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await admin
    .from('google_drive_configs')
    .insert({ owner_user_id: ownerUserId, event_id: null, ...fields, updated_at: new Date().toISOString() })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

async function resolveActiveDriveConfig(
  admin: ReturnType<typeof getServiceClient>,
  preferredOwnerId?: string | null,
) {
  if (preferredOwnerId) {
    const { data: own } = await admin
      .from('google_drive_configs')
      .select('*')
      .eq('owner_user_id', preferredOwnerId)
      .eq('oauth_connected', true)
      .is('event_id', null)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (own) return own;
  }
  const { data: dept } = await admin
    .from('google_drive_configs')
    .select('*')
    .eq('oauth_connected', true)
    .is('event_id', null)
    .order('is_verified', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return dept;
}

function formatDateDMY(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return sanitizeName(String(isoDate || 'Date'));
}

async function ensureStudentFolderForConfig(
  admin: ReturnType<typeof getServiceClient>,
  token: string,
  configId: string,
  rootFolderId: string,
  student: { id: string; roll_no?: string | null; register_no?: string | null; full_name?: string | null },
): Promise<{ drive_folder_id: string; drive_folder_url: string }> {
  const { data: mapped } = await admin
    .from('google_drive_student_folders')
    .select('drive_folder_id, drive_folder_url')
    .eq('config_id', configId)
    .eq('student_id', student.id)
    .maybeSingle();

  if (mapped?.drive_folder_id) {
    // Verify folder still exists and is not trashed
    const checkRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${mapped.drive_folder_id}?fields=id,trashed&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (checkRes.ok) {
      const checkJson = await checkRes.json();
      if (!checkJson.trashed) {
        return {
          drive_folder_id: mapped.drive_folder_id,
          drive_folder_url: mapped.drive_folder_url || `https://drive.google.com/drive/folders/${mapped.drive_folder_id}`,
        };
      }
    }
  }

  const roll = String(student.roll_no || student.register_no || 'STUDENT').trim();
  const fullName = String(student.full_name || 'Student').trim();
  const folderName = `${roll} - ${fullName}`;
  const folderId = await ensureFolder(token, folderName, rootFolderId);
  const folderUrl = `https://drive.google.com/drive/folders/${folderId}`;

  await admin.from('google_drive_student_folders').upsert(
    {
      config_id: configId,
      student_id: student.id,
      roll_no: roll,
      student_name: fullName,
      drive_folder_id: folderId,
      drive_folder_url: folderUrl,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'config_id,student_id' },
  );

  return { drive_folder_id: folderId, drive_folder_url: folderUrl };
}

async function syncSingleSubmission(
  admin: ReturnType<typeof getServiceClient>,
  submissionId: string,
  fallbackOwnerId: string,
  forceManual = false,
) {
  const { data: sub, error: subErr } = await admin
    .from('event_certificate_submissions')
    .select('*, students(id, register_no, roll_no, full_name, academic_years(label), semesters(label))')
    .eq('id', submissionId)
    .single();
  if (subErr || !sub) throw new Error('Certificate submission not found.');

  // Q3: Never synchronize unsubmitted drafts
  if (['awaiting_upload', 'pending_upload', 'pending_submission'].includes(sub.status)) {
    return { ok: false, draft_excluded: true, error: 'Unsubmitted draft certificates cannot be synchronized.' };
  }

  const cfg = await resolveActiveDriveConfig(admin, sub.responsible_user_id || fallbackOwnerId);
  if (!cfg || !cfg.is_verified || !cfg.folder_id) {
    await admin
      .from('event_certificate_submissions')
      .update({ drive_sync_status: 'not_configured', drive_sync_error: 'No verified Google Drive folder configured.' })
      .eq('id', submissionId);
    return { ok: false, configured: false, error: 'No verified Google Drive folder configured.' };
  }

  if (!forceManual && cfg.auto_sync_enabled === false) {
    await admin
      .from('event_certificate_submissions')
      .update({ drive_sync_status: 'pending', drive_sync_error: null })
      .eq('id', submissionId);
    return { ok: true, configured: true, skipped_auto: true };
  }

  const token = await resolveDriveToken(admin, cfg.owner_user_id, cfg.auth_mode);
  await admin
    .from('event_certificate_submissions')
    .update({ drive_sync_status: 'uploading', drive_sync_error: null })
    .eq('id', submissionId);

  const stu = sub.students as {
    id: string;
    register_no?: string;
    roll_no?: string;
    full_name?: string;
  } | null;
  if (!stu?.id) throw new Error('Student record missing for submission.');

  // Q5: Destination Folder / <Roll Number - Student Name> / <Event Name - DD-MM-YYYY - Cert01.ext>
  const { drive_folder_id: studentFolder, drive_folder_url: studentFolderUrl } =
    await ensureStudentFolderForConfig(admin, token, cfg.id, cfg.folder_id, stu);

  const { data: files } = await admin
    .from('event_certificate_files')
    .select('*')
    .eq('submission_id', submissionId)
    .eq('is_draft', false)
    .order('file_slot', { ascending: true });

  if (!files || files.length === 0) {
    await admin
      .from('event_certificate_submissions')
      .update({ drive_sync_status: 'pending', drive_sync_error: 'No submitted certificate files found.' })
      .eq('id', submissionId);
    return { ok: false, error: 'No submitted certificate files found.' };
  }

  const eventDateFormatted = formatDateDMY(sub.event_date);
  const cleanEvent = sanitizeName(sub.event_name || 'Event');

  for (const f of files) {
    const { data: blob, error: dlErr } = await admin.storage.from('event-certificates').download(f.storage_path);
    if (dlErr || !blob) throw new Error(`Failed to read ${f.file_name} from Supabase Storage.`);
    const ext = f.file_name.split('.').pop()?.toLowerCase() || 'pdf';
    const slotTag = `Cert${String(f.file_slot).padStart(2, '0')}`;
    const targetName = `${cleanEvent} - ${eventDateFormatted} - ${slotTag}.${ext}`;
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
      drive_folder_url: studentFolderUrl,
    })
    .eq('id', submissionId);

  await admin
    .from('google_drive_configs')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('id', cfg.id);

  return { ok: true, configured: true, drive_folder_id: studentFolder, drive_folder_url: studentFolderUrl };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const admin = getServiceClient();

  // ── GET: Google OAuth 2.0 Authorization Callback ───────────────────────────
  if (req.method === 'GET') {
    const reqUrl = new URL(req.url);
    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state');
    const oauthErr = reqUrl.searchParams.get('error');
    const fallbackAppUrl = 'https://rec-od-pass.vercel.app/event-head/certificates';

    if (oauthErr) {
      return Response.redirect(`${fallbackAppUrl}?drive_oauth=error&msg=${encodeURIComponent(oauthErr)}`, 302);
    }
    if (!code || !state) {
      return Response.redirect(`${fallbackAppUrl}?drive_oauth=error&msg=${encodeURIComponent('Missing OAuth code or state')}`, 302);
    }

    const { data: stateRow } = await admin
      .from('google_drive_oauth_states')
      .select('*')
      .eq('state', state)
      .maybeSingle();

    if (!stateRow || new Date(stateRow.expires_at).getTime() < Date.now()) {
      return Response.redirect(`${fallbackAppUrl}?drive_oauth=error&msg=${encodeURIComponent('Invalid or expired OAuth state')}`, 302);
    }
    await admin.from('google_drive_oauth_states').delete().eq('state', state);

    const clientId = Deno.env.get('GOOGLE_CLIENT_ID');
    const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      return Response.redirect(`${stateRow.return_to}?drive_oauth=error&msg=${encodeURIComponent('OAuth client secrets missing')}`, 302);
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getRedirectUri(),
        grant_type: 'authorization_code',
      }),
    });
    const tokenJson = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.access_token) {
      const msg = tokenJson.error_description || tokenJson.error || 'OAuth token exchange failed';
      return Response.redirect(`${stateRow.return_to}?drive_oauth=error&msg=${encodeURIComponent(msg)}`, 302);
    }

    // Fetch Google user profile
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const userJson = await userRes.json();
    const expiresAt = new Date(Date.now() + Number(tokenJson.expires_in || 3600) * 1000).toISOString();

    // Preserve existing refresh_token if Google didn't re-issue one
    const { data: existingTok } = await admin
      .from('google_drive_oauth_tokens')
      .select('refresh_token')
      .eq('owner_user_id', stateRow.user_id)
      .maybeSingle();

    const refreshToken = tokenJson.refresh_token || existingTok?.refresh_token;
    if (!refreshToken) {
      return Response.redirect(
        `${stateRow.return_to}?drive_oauth=error&msg=${encodeURIComponent('Google did not return a refresh token. Revoke app access in Google Account and reconnect.')}`,
        302,
      );
    }

    await admin.from('google_drive_oauth_tokens').upsert({
      owner_user_id: stateRow.user_id,
      google_email: userJson.email || null,
      google_name: userJson.name || null,
      access_token: tokenJson.access_token,
      refresh_token: refreshToken,
      token_expires_at: expiresAt,
      scope: OAUTH_SCOPES,
      updated_at: new Date().toISOString(),
    });

    await upsertDefaultDriveConfig(admin, stateRow.user_id, {
      auth_mode: 'oauth',
      oauth_connected: true,
      google_email: userJson.email || null,
      google_name: userJson.name || null,
      google_picture: userJson.picture || null,
      last_error: null,
    });

    return Response.redirect(`${stateRow.return_to}?drive_oauth=connected`, 302);
  }

  // ── POST: Authenticated Drive Actions ─────────────────────────────────────
  try {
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
    const callerId = callerData.user.id;
    const body = await req.json();
    const action = String(body.action || '');

    // Check Admin or Event Head role for management actions
    const { data: roles } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', callerId)
      .eq('is_active', true);
    const isAdminOrEH = Boolean(roles?.some((r) => ['admin', 'event_head'].includes(r.role)));

    if (action === 'get_status') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const cfg = await resolveActiveDriveConfig(admin, callerId);
      const { count: totalActiveStudents } = await admin
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true);
      let createdFoldersCount = 0;
      if (cfg?.id) {
        const { count: fc } = await admin
          .from('google_drive_student_folders')
          .select('id', { count: 'exact', head: true })
          .eq('config_id', cfg.id);
        createdFoldersCount = fc || 0;
      }
      return new Response(
        JSON.stringify({
          ok: true,
          config: cfg || null,
          expected_student_folders: totalActiveStudents || 0,
          created_student_folders: createdFoldersCount,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (action === 'get_oauth_url') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const clientId = Deno.env.get('GOOGLE_CLIENT_ID');
      if (!clientId) {
        return new Response(
          JSON.stringify({ ok: false, error: 'GOOGLE_CLIENT_ID is not configured in Supabase Edge Function Secrets.' }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
      const state = crypto.randomUUID() + '-' + base64UrlEncode(crypto.getRandomValues(new Uint8Array(12)));
      const returnTo = String(body.return_to || 'https://rec-od-pass.vercel.app/event-head/certificates');
      await admin.from('google_drive_oauth_states').insert({
        state,
        user_id: callerId,
        return_to: returnTo,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', getRedirectUri());
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', OAUTH_SCOPES);
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent select_account');
      authUrl.searchParams.set('state', state);

      return new Response(
        JSON.stringify({ ok: true, auth_url: authUrl.toString(), redirect_uri: getRedirectUri() }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (action === 'disconnect_oauth') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      await admin.from('google_drive_oauth_tokens').delete().eq('owner_user_id', callerId);
      await admin
        .from('google_drive_configs')
        .update({
          oauth_connected: false,
          is_verified: false,
          google_email: null,
          google_name: null,
          google_picture: null,
          folder_id: null,
          folder_name: null,
          folder_url: null,
          auto_sync_enabled: false,
          updated_at: new Date().toISOString(),
        })
        .eq('owner_user_id', callerId);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'list_folders') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const cfg = await resolveActiveDriveConfig(admin, callerId);
      const tokenOwner = cfg?.owner_user_id || callerId;
      const token = await getOAuthAccessTokenForUser(admin, tokenOwner);
      const q = `mimeType='application/vnd.google-apps.folder' and trashed=false`;
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=50&orderBy=modifiedTime desc&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || 'Unable to list Google Drive folders.');
      return new Response(JSON.stringify({ ok: true, folders: json.files || [] }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'verify_folder') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const folderUrl = String(body.folder_url || '').trim();
      const folderId = extractFolderId(folderUrl);
      if (!folderId) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid Google Drive folder URL or ID.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const activeCfg = await resolveActiveDriveConfig(admin, callerId);
      const targetOwnerId = activeCfg?.owner_user_id || callerId;
      const token = await resolveDriveToken(admin, targetOwnerId, 'oauth');
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${folderId}?fields=id,name,mimeType,webViewLink,capabilities(canAddChildren)&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const meta = await metaRes.json();
      if (!metaRes.ok || meta.mimeType !== 'application/vnd.google-apps.folder') {
        return new Response(
          JSON.stringify({ ok: false, error: meta.error?.message || 'Folder not found or inaccessible to connected Google account.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
      if (meta.capabilities && meta.capabilities.canAddChildren === false) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Connected Google account lacks write permission to this folder.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      const canonicalUrl = meta.webViewLink || `https://drive.google.com/drive/folders/${folderId}`;
      const savedCfg = await upsertDefaultDriveConfig(admin, targetOwnerId, {
        folder_id: folderId,
        folder_url: canonicalUrl,
        folder_name: meta.name,
        auth_mode: 'oauth',
        oauth_connected: true,
        is_verified: true,
        last_verified_at: new Date().toISOString(),
        last_error: null,
      });

      return new Response(
        JSON.stringify({
          ok: true,
          configured: true,
          folder_id: folderId,
          folder_name: meta.name,
          folder_url: canonicalUrl,
          config: savedCfg,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (action === 'toggle_auto_sync') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const enabled = Boolean(body.enabled);
      const activeCfg = await resolveActiveDriveConfig(admin, callerId);
      if (activeCfg?.id) {
        await admin
          .from('google_drive_configs')
          .update({ auto_sync_enabled: enabled, updated_at: new Date().toISOString() })
          .eq('id', activeCfg.id);
      }
      return new Response(JSON.stringify({ ok: true, auto_sync_enabled: enabled }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'test_dummy_upload') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const cfg = await resolveActiveDriveConfig(admin, callerId);
      if (!cfg?.is_verified || !cfg?.folder_id) {
        return new Response(JSON.stringify({ ok: false, error: 'Select and verify a Drive folder first.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const token = await resolveDriveToken(admin, cfg.owner_user_id, 'oauth');
      const rootId = await ensureFolder(token, 'REC IT - Event Certificates', cfg.folder_id);
      const testFolder = await ensureFolder(token, '_OAuth_Verification_Test', rootId);
      const dummyBytes = new TextEncoder().encode(
        `REC PassProof OAuth 2.0 Verification Test\nTimestamp: ${new Date().toISOString()}\nAccount: ${cfg.google_email || 'Connected User'}\n`,
      );
      const uploaded = await uploadOrReplaceFile(
        token,
        testFolder,
        'Dummy_Certificate_Test.txt',
        'text/plain',
        dummyBytes,
      );
      return new Response(
        JSON.stringify({ ok: true, file_id: uploaded.id, web_view_link: uploaded.webViewLink }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (action === 'sync_submission') {
      const submissionId = String(body.submission_id || '').trim();
      const result = await syncSingleSubmission(admin, submissionId, callerId, Boolean(body.force_manual));
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'initialize_student_folders') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const cfg = await resolveActiveDriveConfig(admin, callerId);
      if (!cfg?.is_verified || !cfg?.folder_id) {
        return new Response(JSON.stringify({ ok: false, error: 'Verify a destination Google Drive folder first.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const token = await resolveDriveToken(admin, cfg.owner_user_id, 'oauth');
      const batchLimit = Math.min(80, Math.max(10, Number(body.limit || 40)));
      const { data: allStudents, error: stErr } = await admin
        .from('students')
        .select('id, roll_no, register_no, full_name')
        .eq('is_active', true)
        .order('roll_no', { ascending: true });
      if (stErr) throw stErr;

      const { data: existingMapped } = await admin
        .from('google_drive_student_folders')
        .select('student_id')
        .eq('config_id', cfg.id);
      const existingSet = new Set((existingMapped || []).map((r) => String(r.student_id)));
      const pendingStudents = (allStudents || []).filter((s) => !existingSet.has(String(s.id))).slice(0, batchLimit);

      let created = 0;
      let failed = 0;
      for (const s of pendingStudents) {
        try {
          await ensureStudentFolderForConfig(admin, token, cfg.id, cfg.folder_id, s);
          created++;
        } catch {
          failed++;
        }
      }

      const { count: totalCreated } = await admin
        .from('google_drive_student_folders')
        .select('id', { count: 'exact', head: true })
        .eq('config_id', cfg.id);

      return new Response(
        JSON.stringify({
          ok: true,
          expected: (allStudents || []).length,
          created_this_batch: created,
          failed_this_batch: failed,
          total_created: totalCreated || 0,
          remaining: Math.max(0, (allStudents || []).length - (totalCreated || 0)),
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (action === 'sync_all_pending' || action === 'retry_failed' || action === 'migrate_existing_to_student_folders') {
      if (!isAdminOrEH) {
        return new Response(JSON.stringify({ ok: false, error: 'Admin or Event Head role required.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const query = admin
        .from('event_certificate_submissions')
        .select('id, status, event_certificate_files(id, is_draft)')
        .not('status', 'in', '(awaiting_upload,pending_upload,pending_submission)');

      const { data: list } =
        action === 'migrate_existing_to_student_folders'
          ? await query.limit(100)
          : await query
              .in('drive_sync_status', action === 'retry_failed' ? ['failed'] : ['pending', 'failed', 'not_configured'])
              .limit(100);

      let synced = 0;
      let failed = 0;
      for (const item of list || []) {
        const submittedFiles = (item.event_certificate_files || []).filter((f: { is_draft?: boolean }) => !f.is_draft);
        if (submittedFiles.length === 0) continue;
        try {
          const r = await syncSingleSubmission(admin, item.id, callerId, true);
          if (r.ok) synced++;
          else failed++;
        } catch (e) {
          failed++;
          await admin
            .from('event_certificate_submissions')
            .update({ drive_sync_status: 'failed', drive_sync_error: e instanceof Error ? e.message : 'Sync failed' })
            .eq('id', item.id);
        }
      }
      return new Response(JSON.stringify({ ok: true, synced, failed }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Unsupported action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Google Drive sync error' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
