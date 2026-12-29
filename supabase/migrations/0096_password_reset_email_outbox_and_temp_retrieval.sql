-- Migration 0096: Durable Email Outbox, Single-Use Temporary Credential Retrieval & Existing Request Sync

-- 1. Add single-use temporary credential retrieval columns to password_reset_requests
ALTER TABLE public.password_reset_requests
  ADD COLUMN IF NOT EXISTS temp_retrieval_token_hash text,
  ADD COLUMN IF NOT EXISTS temp_retrieval_encrypted text,
  ADD COLUMN IF NOT EXISTS temp_retrieval_used_at timestamptz,
  ADD COLUMN IF NOT EXISTS temp_retrieval_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_pwd_reset_temp_retrieval_hash
  ON public.password_reset_requests (temp_retrieval_token_hash)
  WHERE temp_retrieval_token_hash IS NOT NULL;

-- 2. Durable Email Outbox table (ensures server-side delivery & idempotency)
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text UNIQUE NOT NULL,
  request_id uuid REFERENCES public.password_reset_requests(id) ON DELETE SET NULL,
  recipient_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  recipient_email text NOT NULL,
  category text NOT NULL,
  subject text NOT NULL,
  text_body text NOT NULL,
  html_body text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'sending', 'accepted_by_smtp', 'failed', 'retry_scheduled', 'delivered')
  ),
  attempts integer NOT NULL DEFAULT 0,
  max_retries integer NOT NULL DEFAULT 3,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_pending
  ON public.email_outbox (status, next_retry_at)
  WHERE status IN ('queued', 'retry_scheduled');

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "email_outbox_admin_read" ON public.email_outbox;
CREATE POLICY "email_outbox_admin_read"
  ON public.email_outbox
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- 3. Update complete_first_login_password_change to wipe any remaining temporary retrieval secret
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
        temp_retrieval_token_hash = NULL,
        temp_retrieval_encrypted = NULL,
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

-- 4. Sync existing completed requests that already have a successful password_changed email log
UPDATE public.password_reset_requests prr
SET email_status = 'accepted_by_smtp'
WHERE prr.status = 'completed'
  AND prr.email_status = 'not_sent'
  AND EXISTS (
    SELECT 1
    FROM public.email_delivery_logs edl
    WHERE edl.recipient_user_id = prr.user_id
      AND edl.category = 'password_changed'
      AND edl.status IN ('accepted_by_smtp', 'delivered')
      AND edl.attempted_at >= prr.created_at
  );
