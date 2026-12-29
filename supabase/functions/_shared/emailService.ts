import nodemailer from 'npm:nodemailer@6.9.16';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

export const PRODUCTION_APP_URL = 'https://rec-od-pass.vercel.app';
export const DEFAULT_SENDER_EMAIL = 'recpassproof@gmail.com';
export const DEFAULT_SENDER_NAME = 'REC PassProof';

export type EmailCategory =
  | 'password_reset_received'
  | 'password_reset_approved'
  | 'password_reset_temp_password'
  | 'password_changed'
  | 'password_reset_rejected'
  | 'test_email'
  | 'general';

export interface SenderConfig {
  senderEmail: string;
  senderName: string;
  replyToEmail: string;
}

export interface SmtpStatusInfo {
  configured: boolean;
  host: string;
  port: number;
  security: string;
  username: string;
  hasPassword: boolean;
}

export function formatIST(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' IST'
  );
}

export function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSecureToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getAesKey(): Promise<CryptoKey> {
  const rawSecret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || 'rec-passproof-fallback-key';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawSecret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string): Promise<string> {
  const key = await getAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(encrypted), iv.length);
  return btoa(String.fromCharCode(...combined));
}

export async function decryptSecret(encoded: string): Promise<string> {
  const key = await getAesKey();
  const bin = atob(encoded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(decrypted);
}

export function getSmtpStatus(): SmtpStatusInfo {
  const host = (Deno.env.get('SMTP_HOST') || 'smtp.gmail.com').trim();
  const port = Number(Deno.env.get('SMTP_PORT') || 587);
  const username = (Deno.env.get('SMTP_USER') || DEFAULT_SENDER_EMAIL).trim();
  const pass = (Deno.env.get('SMTP_PASS') || '').trim();
  return {
    configured: Boolean(host && port && username && pass),
    host,
    port,
    security: port === 465 ? 'SSL/TLS' : 'STARTTLS/TLS',
    username,
    hasPassword: Boolean(pass),
  };
}

export async function getSenderConfig(admin: SupabaseClient): Promise<SenderConfig> {
  const { data } = await admin
    .from('system_settings')
    .select('key, value')
    .in('key', ['official_sender_email', 'official_sender_name', 'official_reply_to_email']);

  const map = new Map<string, string>();
  for (const row of data ?? []) {
    map.set(String(row.key), String(row.value ?? '').trim());
  }

  return {
    senderEmail: map.get('official_sender_email') || DEFAULT_SENDER_EMAIL,
    senderName: map.get('official_sender_name') || DEFAULT_SENDER_NAME,
    replyToEmail: map.get('official_reply_to_email') || DEFAULT_SENDER_EMAIL,
  };
}

function wrapEmailHtml(opts: {
  title: string;
  preheader: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const ctaBlock =
    opts.ctaLabel && opts.ctaUrl
      ? `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 24px 0;">
        <tr>
          <td align="center" style="border-radius: 8px; background: linear-gradient(135deg, #4A0072 0%, #6A1B9A 100%);">
            <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" rel="noopener noreferrer"
               style="display: inline-block; padding: 13px 26px; font-family: Arial, Helvetica, sans-serif; font-size: 14px; font-weight: bold; color: #FFFFFF; text-decoration: none; border-radius: 8px; border: 1px solid #D4AF37;">
              ${escapeHtml(opts.ctaLabel)}
            </a>
          </td>
        </tr>
      </table>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0; padding:0; background-color:#F6F4FA; font-family: Arial, Helvetica, sans-serif; color:#1F1630;">
  <div style="display:none; max-height:0; overflow:hidden; opacity:0; color:transparent;">
    ${escapeHtml(opts.preheader)}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F6F4FA; padding: 24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; background-color:#FFFFFF; border-radius: 12px; overflow: hidden; border: 1px solid #E5DDF0; box-shadow: 0 4px 16px rgba(74, 0, 114, 0.08);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #3A005C 0%, #5B1087 100%); padding: 20px 24px; border-bottom: 3px solid #D4AF37;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="48" valign="middle">
                    <img src="${PRODUCTION_APP_URL}/icons/icon-192.png" alt="REC Logo" width="40" height="40" style="display:block; border-radius:8px; background:#FFFFFF; padding:2px;" />
                  </td>
                  <td valign="middle" style="padding-left: 12px;">
                    <div style="font-size: 17px; font-weight: bold; color: #FFFFFF; letter-spacing: 0.3px;">REC PassProof</div>
                    <div style="font-size: 12px; color: #F3D97D; margin-top: 2px;">Rajalakshmi Engineering College • Official Security Notice</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Content -->
          <tr>
            <td style="padding: 28px 24px; font-size: 14px; line-height: 1.6; color: #2D2240;">
              ${opts.bodyHtml}
              ${ctaBlock}
              <p style="margin: 22px 0 0 0; font-size: 13px; color: #4A3D60;">
                Regards,<br />
                <strong>REC PassProof Administration</strong><br />
                Rajalakshmi Engineering College
              </p>
            </td>
          </tr>

          <!-- Footer (Text-only ZENTRO NETWORKS branding) -->
          <tr>
            <td style="background-color:#F9F7FC; padding: 16px 24px; border-top: 1px solid #EAE3F3; text-align:center;">
              <div style="font-size: 11px; color: #6E6280;">
                Official automated communication from <a href="${PRODUCTION_APP_URL}" style="color:#4A0072; text-decoration:none; font-weight:bold;">REC PassProof</a>
              </div>
              <div style="font-size: 11px; color: #6E6280; margin-top: 6px;">
                Powered by <strong style="color:#4A0072; letter-spacing:0.4px;">ZENTRO NETWORKS</strong>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildRequestReceivedEmail(params: {
  userName: string;
  requestCode: string;
  requestedAtIST: string;
}) {
  const subject = 'REC PassProof — Password Reset Request Received';
  const text = `Dear ${params.userName},

We have received your password reset request for REC PassProof.

Your request is currently awaiting Administrator approval.

You will receive another email once your request has been processed.

Request ID: ${params.requestCode}
Requested On: ${params.requestedAtIST}
Current Status: Pending Admin Approval

If you did not submit this request, please contact the Administrator.

Regards,
REC PassProof Administration
Rajalakshmi Engineering College

Powered by ZENTRO NETWORKS`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">Dear <strong>${escapeHtml(params.userName)}</strong>,</p>
    <p style="margin:0 0 12px 0;">We have received your password reset request for <strong>REC PassProof</strong>.</p>
    <p style="margin:0 0 12px 0;">Your request is currently awaiting Administrator approval. You will receive another email once your request has been processed.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F7F3FC; border:1px solid #E3D7F4; border-radius:8px; margin:16px 0;">
      <tr><td style="padding:12px 16px; font-size:13px;">
        <div><strong>Request ID:</strong> ${escapeHtml(params.requestCode)}</div>
        <div style="margin-top:4px;"><strong>Requested On:</strong> ${escapeHtml(params.requestedAtIST)}</div>
        <div style="margin-top:4px;"><strong>Current Status:</strong> <span style="color:#8A5A00; font-weight:bold;">Pending Admin Approval</span></div>
      </td></tr>
    </table>
    <p style="margin:12px 0 0 0; font-size:13px; color:#5D4E72;">If you did not submit this request, please contact the Administrator.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailHtml({
      title: subject,
      preheader: `Password reset request ${params.requestCode} received and awaiting Admin approval.`,
      bodyHtml,
    }),
  };
}

export function buildRequestApprovedEmail(params: {
  userName: string;
  requestCode: string;
  approvedAtIST: string;
  validityLabel: string;
  resetUrl: string;
}) {
  const subject = 'REC PassProof — Password Reset Approved';
  const text = `Dear ${params.userName},

Your password reset request for REC PassProof has been approved by the Administrator.

Please use the secure link below to create your new password:
${params.resetUrl}

Request ID: ${params.requestCode}
Approved On: ${params.approvedAtIST}
Link Validity: ${params.validityLabel}

For security reasons, this link can only be used once and will expire after the configured validity period.

If you did not request this password reset, please contact the Administrator immediately.

Regards,
REC PassProof Administration
Rajalakshmi Engineering College

Powered by ZENTRO NETWORKS`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">Dear <strong>${escapeHtml(params.userName)}</strong>,</p>
    <p style="margin:0 0 12px 0;">Your password reset request for <strong>REC PassProof</strong> has been approved by the Administrator.</p>
    <p style="margin:0 0 12px 0;">Please use the secure button below to create your new password.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F7F3FC; border:1px solid #E3D7F4; border-radius:8px; margin:16px 0;">
      <tr><td style="padding:12px 16px; font-size:13px;">
        <div><strong>Request ID:</strong> ${escapeHtml(params.requestCode)}</div>
        <div style="margin-top:4px;"><strong>Approved On:</strong> ${escapeHtml(params.approvedAtIST)}</div>
        <div style="margin-top:4px;"><strong>Link Validity:</strong> ${escapeHtml(params.validityLabel)}</div>
      </td></tr>
    </table>
    <p style="margin:12px 0 0 0; font-size:13px; color:#5D4E72;">For security reasons, this link can only be used once and will expire after the configured validity period.</p>
    <p style="margin:8px 0 0 0; font-size:13px; color:#B71C1C;">If you did not request this password reset, please contact the Administrator immediately.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailHtml({
      title: subject,
      preheader: `Your REC PassProof password reset request (${params.requestCode}) has been approved.`,
      bodyHtml,
      ctaLabel: 'Reset Password',
      ctaUrl: params.resetUrl,
    }),
  };
}

export function buildTempPasswordResetEmail(params: {
  userName: string;
  registeredEmail: string;
  retrievalUrl: string;
  resetAtIST: string;
  validityLabel: string;
}) {
  const subject = 'REC PassProof — Your Password Has Been Reset';
  const text = `Dear ${params.userName},

Your REC PassProof account password has been reset by the Administrator.

Registered Email: ${params.registeredEmail}

Your temporary login credential is available here:
${params.retrievalUrl}

Please use your temporary credential to log in and immediately create a new password.

Login URL:
${PRODUCTION_APP_URL}/

Password Reset Date: ${params.resetAtIST}
Credential Validity: ${params.validityLabel}

If you did not request this action, please contact the Administrator immediately.

Regards,
REC PassProof Administration
Rajalakshmi Engineering College

Powered by ZENTRO NETWORKS`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">Dear <strong>${escapeHtml(params.userName)}</strong>,</p>
    <p style="margin:0 0 12px 0;">Your <strong>REC PassProof</strong> account password has been reset by the Administrator.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F7F3FC; border:1px solid #E3D7F4; border-radius:8px; margin:16px 0;">
      <tr><td style="padding:12px 16px; font-size:13px;">
        <div><strong>Registered Email:</strong> ${escapeHtml(params.registeredEmail)}</div>
        <div style="margin-top:4px;"><strong>Password Reset Date:</strong> ${escapeHtml(params.resetAtIST)}</div>
        <div style="margin-top:4px;"><strong>Credential Validity:</strong> ${escapeHtml(params.validityLabel)}</div>
        <div style="margin-top:4px;"><strong>Login URL:</strong> <a href="${PRODUCTION_APP_URL}/" style="color:#4A0072;">${PRODUCTION_APP_URL}/</a></div>
      </td></tr>
    </table>
    <p style="margin:12px 0 0 0;">Click the secure button below to retrieve your one-time temporary login credential, then log in and immediately create a new password.</p>
    <p style="margin:10px 0 0 0; font-size:13px; color:#B71C1C;">If you did not request this action, please contact the Administrator immediately.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailHtml({
      title: subject,
      preheader: 'Your REC PassProof password has been reset by the Administrator.',
      bodyHtml,
      ctaLabel: 'Access Temporary Password',
      ctaUrl: params.retrievalUrl,
    }),
  };
}

export function buildPasswordChangedEmail(params: {
  userName: string;
  registeredEmail: string;
  changedAtIST: string;
}) {
  const loginUrl = `${PRODUCTION_APP_URL}/`;
  const subject = 'REC PassProof — Password Changed Successfully';
  const text = `Dear ${params.userName},

Your REC PassProof account password has been successfully changed.

Registered Email: ${params.registeredEmail}
Changed On: ${params.changedAtIST}

You can now log in using your newly configured password.

Login URL:
${loginUrl}

If you did not perform this action, please contact the Administrator immediately.

Regards,
REC PassProof Administration
Rajalakshmi Engineering College

Powered by ZENTRO NETWORKS`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">Dear <strong>${escapeHtml(params.userName)}</strong>,</p>
    <p style="margin:0 0 12px 0;">Your <strong>REC PassProof</strong> account password has been successfully changed.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#EDF7ED; border:1px solid #C8E6C9; border-radius:8px; margin:16px 0;">
      <tr><td style="padding:12px 16px; font-size:13px; color:#1E5E24;">
        <div><strong>Registered Email:</strong> ${escapeHtml(params.registeredEmail)}</div>
        <div style="margin-top:4px;"><strong>Changed On:</strong> ${escapeHtml(params.changedAtIST)}</div>
        <div style="margin-top:4px;"><strong>Login URL:</strong> <a href="${loginUrl}" style="color:#1E5E24;">${loginUrl}</a></div>
        <div style="margin-top:4px;">You can now log in using your newly configured password.</div>
      </td></tr>
    </table>
    <p style="margin:12px 0 0 0; font-size:13px; color:#B71C1C;">If you did not perform this action, please contact the Administrator immediately.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailHtml({
      title: subject,
      preheader: 'Your REC PassProof account password has been successfully changed.',
      bodyHtml,
      ctaLabel: 'Login to REC PassProof',
      ctaUrl: loginUrl,
    }),
  };
}

export function buildRequestRejectedEmail(params: {
  userName: string;
  remarks: string;
}) {
  const subject = 'REC PassProof — Password Reset Request Rejected';
  const text = `Dear ${params.userName},

Your password reset request has been reviewed by the Administrator.

Request Status: Rejected
Reason: ${params.remarks}

If you require further assistance, please contact the REC PassProof Administrator.

Regards,
REC PassProof Administration
Rajalakshmi Engineering College

Powered by ZENTRO NETWORKS`;

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">Dear <strong>${escapeHtml(params.userName)}</strong>,</p>
    <p style="margin:0 0 12px 0;">Your password reset request has been reviewed by the Administrator.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FFEBEE; border:1px solid #FFCDD2; border-radius:8px; margin:16px 0;">
      <tr><td style="padding:12px 16px; font-size:13px; color:#B71C1C;">
        <div><strong>Request Status:</strong> Rejected</div>
        <div style="margin-top:6px;"><strong>Reason:</strong> ${escapeHtml(params.remarks)}</div>
      </td></tr>
    </table>
    <p style="margin:12px 0 0 0; font-size:13px; color:#5D4E72;">If you require further assistance, please contact the REC PassProof Administrator.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailHtml({
      title: subject,
      preheader: 'Your REC PassProof password reset request has been reviewed.',
      bodyHtml,
    }),
  };
}

export function buildTestEmail(params: {
  senderEmail: string;
  sentAtIST: string;
}) {
  const subject = 'REC PassProof — Official Email Delivery Verification';
  const text = `This is an official test email from REC PassProof.

Sender: REC PassProof <${params.senderEmail}>
Sent On: ${params.sentAtIST}
Production URL: ${PRODUCTION_APP_URL}

If you received this email, your Gmail SMTP configuration for REC PassProof is working correctly.

Regards,
REC PassProof Administration
Rajalakshmi Engineering College

Powered by ZENTRO NETWORKS`;

  const bodyHtml = `
    <p style="margin:0 0 12px 0;">This is an official test email from <strong>REC PassProof</strong>.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F7F3FC; border:1px solid #E3D7F4; border-radius:8px; margin:16px 0;">
      <tr><td style="padding:12px 16px; font-size:13px;">
        <div><strong>Sender:</strong> REC PassProof &lt;${escapeHtml(params.senderEmail)}&gt;</div>
        <div style="margin-top:4px;"><strong>Sent On:</strong> ${escapeHtml(params.sentAtIST)}</div>
        <div style="margin-top:4px;"><strong>Production Portal:</strong> ${PRODUCTION_APP_URL}</div>
      </td></tr>
    </table>
    <p style="margin:12px 0 0 0;">If you received this email, your Gmail SMTP configuration for REC PassProof is active and functioning properly.</p>
  `;

  return {
    subject,
    text,
    html: wrapEmailHtml({
      title: subject,
      preheader: 'REC PassProof official Gmail SMTP delivery verification.',
      bodyHtml,
      ctaLabel: 'Open REC PassProof',
      ctaUrl: PRODUCTION_APP_URL,
    }),
  };
}

export async function sendOfficialEmail(
  admin: SupabaseClient,
  params: {
    to: string;
    recipientUserId?: string | null;
    requestId?: string | null;
    category: EmailCategory;
    subject: string;
    text: string;
    html: string;
    retryCount?: number;
    maxRetries?: number;
    createdBy?: string | null;
  },
): Promise<{ ok: boolean; logId: string | null; status: 'accepted_by_smtp' | 'failed'; error?: string; messageId?: string }> {
  const sender = await getSenderConfig(admin);
  const smtp = getSmtpStatus();

  const { data: logRow } = await admin
    .from('email_delivery_logs')
    .insert({
      request_id: params.requestId ?? null,
      recipient_user_id: params.recipientUserId ?? null,
      recipient_email: params.to,
      sender_email: sender.senderEmail,
      sender_name: sender.senderName,
      subject: params.subject,
      category: params.category,
      status: 'queued',
      retry_count: params.retryCount ?? 0,
      max_retries: params.maxRetries ?? 3,
      created_by: params.createdBy ?? null,
    })
    .select('id')
    .maybeSingle();

  const logId = logRow?.id ? String(logRow.id) : null;

  if (!smtp.configured) {
    const errMsg =
      'SMTP_NOT_CONFIGURED: Missing SMTP_PASS (Google App Password) in Supabase Edge Function Secrets.';
    if (logId) {
      await admin
        .from('email_delivery_logs')
        .update({
          status: 'failed',
          error_message: errMsg,
          completed_at: new Date().toISOString(),
        })
        .eq('id', logId);
    }
    return { ok: false, logId, status: 'failed', error: errMsg };
  }

  if (logId) {
    await admin.from('email_delivery_logs').update({ status: 'sending' }).eq('id', logId);
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.port === 465,
      requireTLS: smtp.port === 587,
      auth: {
        user: smtp.username,
        pass: Deno.env.get('SMTP_PASS') || '',
      },
    });

    const info = await transporter.sendMail({
      from: `"${sender.senderName}" <${sender.senderEmail}>`,
      to: params.to,
      replyTo: sender.replyToEmail,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    const messageId = info?.messageId ? String(info.messageId) : undefined;
    if (logId) {
      await admin
        .from('email_delivery_logs')
        .update({
          status: 'accepted_by_smtp',
          smtp_message_id: messageId ?? null,
          completed_at: new Date().toISOString(),
        })
        .eq('id', logId);
    }

    return { ok: true, logId, status: 'accepted_by_smtp', messageId };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'SMTP transmission error.';
    // Sanitize any accidental credential echoes
    const safeMsg = rawMsg.replace(/pass(word)?\s*[:=]\s*\S+/gi, 'pass=[REDACTED]').slice(0, 500);
    if (logId) {
      await admin
        .from('email_delivery_logs')
        .update({
          status: 'failed',
          error_message: safeMsg,
          completed_at: new Date().toISOString(),
        })
        .eq('id', logId);
    }
    return { ok: false, logId, status: 'failed', error: safeMsg };
  }
}

export async function enqueueAndSendEmail(
  admin: SupabaseClient,
  params: {
    idempotencyKey: string;
    to: string;
    recipientUserId?: string | null;
    requestId?: string | null;
    category: EmailCategory;
    subject: string;
    text: string;
    html: string;
    maxRetries?: number;
    createdBy?: string | null;
  },
): Promise<{ ok: boolean; logId: string | null; status: 'accepted_by_smtp' | 'failed'; error?: string; messageId?: string; duplicate?: boolean }> {
  const { data: existing } = await admin
    .from('email_outbox')
    .select('id, status')
    .eq('idempotency_key', params.idempotencyKey)
    .maybeSingle();

  if (existing && (existing.status === 'accepted_by_smtp' || existing.status === 'delivered')) {
    return { ok: true, logId: null, status: 'accepted_by_smtp', duplicate: true };
  }

  const { data: outboxRow } = await admin
    .from('email_outbox')
    .upsert(
      {
        idempotency_key: params.idempotencyKey,
        request_id: params.requestId ?? null,
        recipient_user_id: params.recipientUserId ?? null,
        recipient_email: params.to,
        category: params.category,
        subject: params.subject,
        text_body: params.text,
        html_body: params.html,
        status: 'sending',
        max_retries: params.maxRetries ?? 3,
        created_by: params.createdBy ?? null,
      },
      { onConflict: 'idempotency_key' },
    )
    .select('id, attempts')
    .maybeSingle();

  const res = await sendOfficialEmail(admin, {
    to: params.to,
    recipientUserId: params.recipientUserId,
    requestId: params.requestId,
    category: params.category,
    subject: params.subject,
    text: params.text,
    html: params.html,
    retryCount: outboxRow?.attempts ?? 0,
    maxRetries: params.maxRetries ?? 3,
    createdBy: params.createdBy,
  });

  if (outboxRow?.id) {
    await admin
      .from('email_outbox')
      .update({
        status: res.ok ? 'accepted_by_smtp' : 'failed',
        attempts: (outboxRow.attempts ?? 0) + 1,
        last_error: res.ok ? null : (res.error ?? 'SMTP send failed'),
        sent_at: res.ok ? new Date().toISOString() : null,
      })
      .eq('id', outboxRow.id);
  }

  return res;
}
