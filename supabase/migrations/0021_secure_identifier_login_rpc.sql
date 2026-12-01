-- Migration 0021: Secure Server-Side Identifier Verification RPC
-- Never exposes identifier->email mapping unless the caller supplies the valid password.
-- Enforces identical generic failure on unknown identifier or bad password, plus rate limiting.

create or replace function public.verify_identifier_for_login(
  p_identifier text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_norm text := lower(trim(coalesce(p_identifier, '')));
  v_user_id uuid;
  v_email text;
  v_enc_pw text;
  v_is_active boolean;
  v_must_change boolean;
  v_rl public.auth_rate_limits%rowtype;
begin
  if char_length(v_norm) = 0 or char_length(coalesce(p_password, '')) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Invalid credentials.');
  end if;

  -- Check rate limit (max 10 failures per 15 min per normalized identifier)
  select * into v_rl
  from public.auth_rate_limits
  where scope = 'login_rpc' and rate_key = v_norm;

  if found and v_rl.blocked_until is not null and v_rl.blocked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'Too many login attempts. Please wait 15 minutes and try again.');
  end if;

  select li.user_id into v_user_id
  from public.login_identifiers li
  where li.normalized_value = v_norm
  limit 1;

  if v_user_id is not null then
    select p.email, p.is_active, p.must_change_password, u.encrypted_password
    into v_email, v_is_active, v_must_change, v_enc_pw
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = v_user_id;
  end if;

  if v_user_id is null or v_enc_pw is null or extensions.crypt(p_password, v_enc_pw) <> v_enc_pw then
    insert into public.auth_rate_limits (scope, rate_key, attempt_count, window_started_at, blocked_until)
    values (
      'login_rpc',
      v_norm,
      1,
      now(),
      null
    )
    on conflict (scope, rate_key) do update set
      attempt_count = case
        when auth_rate_limits.window_started_at < now() - interval '15 minutes' then 1
        else auth_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when auth_rate_limits.window_started_at < now() - interval '15 minutes' then now()
        else auth_rate_limits.window_started_at
      end,
      blocked_until = case
        when auth_rate_limits.window_started_at >= now() - interval '15 minutes'
          and auth_rate_limits.attempt_count + 1 >= 10
        then now() + interval '15 minutes'
        else null
      end;

    return jsonb_build_object('ok', false, 'error', 'Invalid credentials.');
  end if;

  if not coalesce(v_is_active, false) then
    return jsonb_build_object('ok', false, 'error', 'Your account is deactivated. Contact the administrator.');
  end if;

  -- Clear rate limit on valid credential verification
  delete from public.auth_rate_limits where scope = 'login_rpc' and rate_key = v_norm;

  return jsonb_build_object(
    'ok', true,
    'email', v_email,
    'must_change_password', v_must_change
  );
end;
$$;

revoke all on function public.verify_identifier_for_login(text, text) from public;
grant execute on function public.verify_identifier_for_login(text, text) to anon, authenticated;
