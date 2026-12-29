import { supabase } from '@/integrations/supabase/client';

function getEndpoint() {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '');
  const pubKey = (
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
    ''
  ).trim();
  if (!url || !pubKey) {
    throw new Error('Supabase configuration is missing.');
  }
  return { url: `${url}/functions/v1/password-recovery`, pubKey };
}

async function callPublic<T>(payload: Record<string, unknown>): Promise<T> {
  const { url, pubKey } = getEndpoint();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: pubKey,
      Authorization: `Bearer ${pubKey}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Request failed. Please try again.');
  }
  return data;
}

async function callAuthenticated<T>(payload: Record<string, unknown>): Promise<T> {
  const { url, pubKey } = getEndpoint();
  const { data: sessData } = await supabase.auth.getSession();
  const token = sessData.session?.access_token;
  if (!token) {
    throw new Error('Authentication session required. Please sign in again.');
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: pubKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Operation failed. Please try again.');
  }
  return data;
}

export async function requestPasswordReset(email: string): Promise<{ ok: boolean; message: string }> {
  return callPublic({ action: 'request_reset', email });
}

export interface ValidateTokenResponse {
  valid: boolean;
  reason?: string;
  request_code?: string;
  user_name?: string;
  masked_email?: string;
  expires_at?: string;
  policy?: {
    minLength: number;
    requireUpper: boolean;
    requireLower: boolean;
    requireNumber: boolean;
    requireSpecial: boolean;
  };
}

export async function validateResetToken(token: string): Promise<ValidateTokenResponse> {
  return callPublic({ action: 'validate_token', token });
}

export interface RetrieveTempPasswordResponse {
  valid: boolean;
  reason?: string;
  error?: string;
  request_code?: string;
  user_name?: string;
  user_email?: string;
  temporary_password?: string;
  expires_at?: string;
}

export async function retrieveTempPassword(tempToken: string): Promise<RetrieveTempPasswordResponse> {
  return callPublic({ action: 'retrieve_temp_password', token: tempToken });
}

export async function completeResetWithToken(
  token: string,
  newPassword: string,
): Promise<{ ok: boolean; message: string }> {
  return callPublic({
    action: 'complete_reset_with_token',
    token,
    new_password: newPassword,
  });
}

export async function notifyPasswordChanged(): Promise<void> {
  try {
    await callAuthenticated({ action: 'notify_password_changed' });
  } catch {
    // Non-blocking notification
  }
}

export async function adminApproveReset(params: {
  requestId: string;
  resetMethod: 'secure_link' | 'temporary_password';
  validityMinutes: number;
  adminRemarks?: string;
  customTempPassword?: string;
}): Promise<{
  ok: boolean;
  status: string;
  email_sent?: boolean;
  email_error?: string;
  temporary_password?: string;
  expires_at?: string;
}> {
  return callAuthenticated({
    action: 'admin_approve',
    request_id: params.requestId,
    reset_method: params.resetMethod,
    validity_minutes: params.validityMinutes,
    admin_remarks: params.adminRemarks,
    custom_temp_password: params.customTempPassword,
  });
}

export async function adminRejectReset(requestId: string, adminRemarks: string): Promise<{ ok: boolean }> {
  return callAuthenticated({
    action: 'admin_reject',
    request_id: requestId,
    admin_remarks: adminRemarks,
  });
}

export async function adminCancelReset(requestId: string): Promise<{ ok: boolean }> {
  return callAuthenticated({
    action: 'admin_cancel',
    request_id: requestId,
  });
}

export async function adminResendResetEmail(requestId: string): Promise<{ ok: boolean }> {
  return callAuthenticated({
    action: 'admin_resend_email',
    request_id: requestId,
  });
}

export async function adminResendConfirmationEmail(requestId: string): Promise<{ ok: boolean }> {
  return callAuthenticated({
    action: 'admin_resend_confirmation',
    request_id: requestId,
  });
}

export interface AdminSmtpStatusResponse {
  smtp: {
    configured: boolean;
    host: string;
    port: number;
    security: string;
    username: string;
    hasPassword: boolean;
  };
  sender: {
    senderEmail: string;
    senderName: string;
    replyToEmail: string;
  };
  metrics: {
    totalSent: number;
    pending: number;
    failed: number;
    lastSuccessAt: string | null;
    lastError: string | null;
  };
}

export async function adminGetSmtpStatus(): Promise<AdminSmtpStatusResponse> {
  return callAuthenticated({ action: 'admin_smtp_status' });
}

export async function adminSendTestEmail(toEmail: string): Promise<{
  ok: boolean;
  messageId?: string;
  logId?: string;
}> {
  return callAuthenticated({ action: 'admin_send_test_email', to_email: toEmail });
}
