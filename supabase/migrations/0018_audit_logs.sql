-- Migration 0018: Append-Only Audit Logs & System Settings

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id),
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before_state jsonb,
  after_state jsonb,
  reason text,
  ip_address text,
  created_at timestamptz not null default now()
);

create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

create trigger trg_system_settings_updated_at
before update on public.system_settings
for each row execute function public.set_updated_at();

-- Prevent modification or deletion of audit logs (append-only)
create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Audit logs are append-only and cannot be modified or deleted';
end;
$$;

create trigger trg_audit_logs_no_update
before update or delete on public.audit_logs
for each row execute function public.prevent_audit_mutation();

create or replace function public.write_audit_log(
  p_actor_id uuid,
  p_actor_role text,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_before jsonb default null,
  p_after jsonb default null,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, reason
  ) values (
    p_actor_id, p_actor_role, p_action, p_entity_type, p_entity_id, p_before, p_after, p_reason
  ) returning id into v_id;
  return v_id;
end;
$$;

alter table public.audit_logs enable row level security;
alter table public.system_settings enable row level security;

create policy "audit_logs_read_admin_hod"
on public.audit_logs for select to authenticated
using (public.is_admin() or public.has_role('hod'));

create policy "system_settings_read" on public.system_settings for select to authenticated using (true);
create policy "system_settings_admin_write" on public.system_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.system_settings (key, value, description) values
  ('institutional_timezone', '"Asia/Kolkata"', 'Authoritative timezone for PassProof'),
  ('max_reapply_attempts', '2', 'Maximum reapplications allowed after original rejection'),
  ('allow_past_date_od', 'false', 'Whether students can submit OD for past dates'),
  ('hod_require_proof_view', 'true', 'Require HOD to view supporting proof before final approval'),
  ('hod_require_approval_letter', 'true', 'Require HOD to upload signed approval letter PDF')
on conflict (key) do nothing;
