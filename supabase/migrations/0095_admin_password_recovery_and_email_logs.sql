-- Migration 0095: Admin-Controlled Password Recovery, Email Delivery Logs & Policy Settings

-- 1. Track temporary password expiry on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS temp_password_expires_at timestamptz;

-- 2. Sequence for human-readable Request IDs (e.g., PWR-2026-0001)
CREATE SEQUENCE IF NOT EXISTS public.pwd_reset_code_seq START WITH 1 INCREMENT BY 1;

-- 3. Password Reset Requests table
CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code text UNIQUE NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_email text NOT NULL,
  user_name text NOT NULL,
  identifier_snapshot text,
  department_name text,
  year_of_study integer,
  section text,
  roles_snapshot text[] NOT NULL DEFAULT '{}'::text[],
  status text NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN (
      'pending_approval',
      'approved',
      'email_queued',
      'email_sent',
      'awaiting_password_change',
      'completed',
      'rejected',
      'cancelled',
      'expired',
      'email_failed'
    )
  ),
  reset_method text CHECK (reset_method IN ('secure_link', 'temporary_password')),
  validity_minutes integer NOT NULL DEFAULT 60,
  admin_remarks text,
  processed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  processed_by_name text,
  processed_at timestamptz,
  token_hash text,
  token_expires_at timestamptz,
  token_used_at timestamptz,
  temp_password_expires_at timestamptz,
  email_status text NOT NULL DEFAULT 'not_sent' CHECK (
    email_status IN (
      'not_sent',
      'queued',
      'sending',
      'accepted_by_smtp',
      'failed',
      'retry_scheduled',
      'delivered'
    )
  ),
  last_email_error text,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  request_ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce at most ONE active password reset request per user at any time
CREATE UNIQUE INDEX IF NOT EXISTS idx_pwd_reset_one_active_per_user
  ON public.password_reset_requests (user_id)
  WHERE status IN (
    'pending_approval',
    'approved',
    'email_queued',
    'email_sent',
    'awaiting_password_change',
    'email_failed'
  );

CREATE INDEX IF NOT EXISTS idx_pwd_reset_requests_status_created
  ON public.password_reset_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_requests_token_hash
  ON public.password_reset_requests (token_hash)
  WHERE token_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.trg_set_pwd_reset_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_yr text := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY');
  v_seq bigint;
BEGIN
  IF NEW.request_code IS NULL OR btrim(NEW.request_code) = '' THEN
    v_seq := nextval('public.pwd_reset_code_seq');
    NEW.request_code := 'PWR-' || v_yr || '-' || lpad(v_seq::text, 4, '0');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pwd_reset_defaults ON public.password_reset_requests;
CREATE TRIGGER trg_pwd_reset_defaults
  BEFORE INSERT OR UPDATE ON public.password_reset_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_set_pwd_reset_defaults();

-- 4. Password Reset Audit Logs
CREATE TABLE IF NOT EXISTS public.password_reset_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.password_reset_requests(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text,
  event_type text NOT NULL CHECK (
    event_type IN (
      'requested',
      'approved',
      'email_queued',
      'email_sent',
      'email_failed',
      'email_retried',
      'rejected',
      'cancelled',
      'expired',
      'completed'
    )
  ),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_audit_req
  ON public.password_reset_audit_logs (request_id, created_at DESC);

-- 5. Official Email Delivery Logs (reusable across REC PassProof)
CREATE TABLE IF NOT EXISTS public.email_delivery_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid REFERENCES public.password_reset_requests(id) ON DELETE SET NULL,
  recipient_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  recipient_email text NOT NULL,
  sender_email text NOT NULL,
  sender_name text NOT NULL,
  subject text NOT NULL,
  category text NOT NULL CHECK (
    category IN (
      'password_reset_received',
      'password_reset_approved',
      'password_reset_temp_password',
      'password_changed',
      'password_reset_rejected',
      'test_email',
      'general'
    )
  ),
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'sending',
      'accepted_by_smtp',
      'failed',
      'retry_scheduled',
      'delivered'
    )
  ),
  retry_count integer NOT NULL DEFAULT 0,
  max_retries integer NOT NULL DEFAULT 3,
  smtp_message_id text,
  error_message text,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_delivery_logs_created
  ON public.email_delivery_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_delivery_logs_request
  ON public.email_delivery_logs (request_id)
  WHERE request_id IS NOT NULL;

-- 6. Strict RLS: Admin read/manage only; service role handles public/user flows
ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_reset_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_delivery_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pwd_reset_requests_admin_select" ON public.password_reset_requests;
CREATE POLICY "pwd_reset_requests_admin_select"
  ON public.password_reset_requests
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "pwd_reset_audit_admin_select" ON public.password_reset_audit_logs;
CREATE POLICY "pwd_reset_audit_admin_select"
  ON public.password_reset_audit_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "email_delivery_logs_admin_select" ON public.email_delivery_logs;
CREATE POLICY "email_delivery_logs_admin_select"
  ON public.email_delivery_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- 7. Expire stale links & temporary credentials cleanly
CREATE OR REPLACE FUNCTION public.expire_stale_password_reset_requests()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT id, user_id
    FROM public.password_reset_requests
    WHERE status IN ('approved', 'email_queued', 'email_sent', 'awaiting_password_change')
      AND (
        (reset_method = 'secure_link' AND token_expires_at IS NOT NULL AND token_expires_at < now())
        OR (reset_method = 'temporary_password' AND temp_password_expires_at IS NOT NULL AND temp_password_expires_at < now())
      )
  LOOP
    UPDATE public.password_reset_requests
    SET status = 'expired',
        token_hash = NULL,
        updated_at = now()
    WHERE id = v_rec.id;

    INSERT INTO public.password_reset_audit_logs (request_id, actor_name, event_type, details)
    VALUES (
      v_rec.id,
      'System',
      'expired',
      jsonb_build_object('expired_at', now())
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_stale_password_reset_requests() FROM public;
GRANT EXECUTE ON FUNCTION public.expire_stale_password_reset_requests() TO authenticated;

-- 8. Update complete_first_login_password_change to finalize any temporary password reset request
CREATE OR REPLACE FUNCTION public.complete_first_login_password_change()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req record;
  v_user_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT full_name INTO v_user_name
  FROM public.profiles
  WHERE id = v_uid;

  UPDATE public.profiles
  SET must_change_password = false,
      temp_password_expires_at = NULL,
      activated_at = coalesce(activated_at, now()),
      updated_at = now()
  WHERE id = v_uid;

  FOR v_req IN
    SELECT id
    FROM public.password_reset_requests
    WHERE user_id = v_uid
      AND reset_method = 'temporary_password'
      AND status IN ('approved', 'awaiting_password_change')
  LOOP
    UPDATE public.password_reset_requests
    SET status = 'completed',
        completed_at = now(),
        updated_at = now()
    WHERE id = v_req.id;

    INSERT INTO public.password_reset_audit_logs (request_id, actor_user_id, actor_name, event_type, details)
    VALUES (
      v_req.id,
      v_uid,
      coalesce(v_user_name, 'User'),
      'completed',
      jsonb_build_object('method', 'temporary_password', 'completed_at', now())
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_first_login_password_change() FROM public;
GRANT EXECUTE ON FUNCTION public.complete_first_login_password_change() TO authenticated;

-- 9. Seed default Password Recovery & Official Email settings (idempotent)
INSERT INTO public.system_settings (key, value) VALUES
  ('pwd_recovery_enabled', 'true'::jsonb),
  ('pwd_ack_email_enabled', 'true'::jsonb),
  ('pwd_auto_email_enabled', 'true'::jsonb),
  ('pwd_admin_inapp_notif_enabled', 'true'::jsonb),
  ('pwd_admin_push_notif_enabled', 'true'::jsonb),
  ('pwd_reset_link_validity_minutes', '60'::jsonb),
  ('pwd_temp_cred_validity_hours', '24'::jsonb),
  ('pwd_max_requests_per_window', '3'::jsonb),
  ('pwd_request_window_hours', '24'::jsonb),
  ('pwd_request_cooldown_minutes', '15'::jsonb),
  ('pwd_duplicate_prevention_enabled', 'true'::jsonb),
  ('pwd_max_email_retries', '3'::jsonb),
  ('pwd_min_length', '8'::jsonb),
  ('pwd_require_uppercase', 'true'::jsonb),
  ('pwd_require_lowercase', 'true'::jsonb),
  ('pwd_require_number', 'true'::jsonb),
  ('pwd_require_special', 'true'::jsonb),
  ('pwd_mandatory_change_on_temp', 'true'::jsonb),
  ('official_sender_email', '"recpassproof@gmail.com"'::jsonb),
  ('official_sender_name', '"REC PassProof"'::jsonb),
  ('official_reply_to_email', '"recpassproof@gmail.com"'::jsonb)
ON CONFLICT (key) DO NOTHING;
