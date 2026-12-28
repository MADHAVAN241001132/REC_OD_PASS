-- Migration 0092: Google Drive OAuth 2.0 integration tables & columns

alter table public.google_drive_configs
  add column if not exists google_email text,
  add column if not exists google_name text,
  add column if not exists google_picture text,
  add column if not exists oauth_connected boolean not null default false,
  add column if not exists auto_sync_enabled boolean not null default false;

-- Allow nullable folder_id/folder_url while OAuth is connected before folder selection
alter table public.google_drive_configs
  alter column folder_id drop not null,
  alter column folder_url drop not null;

-- Private OAuth token storage: NO client/authenticated select policies (service_role only)
create table if not exists public.google_drive_oauth_tokens (
  owner_user_id uuid primary key references public.profiles(id) on delete cascade,
  google_email text,
  google_name text,
  access_token text,
  refresh_token text not null,
  token_expires_at timestamptz,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.google_drive_oauth_tokens enable row level security;

-- CSRF OAuth state store (service_role only)
create table if not exists public.google_drive_oauth_states (
  state text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  return_to text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.google_drive_oauth_states enable row level security;

-- Ensure owner can update/delete their own google_drive_configs row
drop policy if exists gdc_owner_all on public.google_drive_configs;
create policy gdc_owner_all on public.google_drive_configs
  for all to authenticated
  using (owner_user_id = auth.uid() or public.has_role('admin'))
  with check (owner_user_id = auth.uid() or public.has_role('admin'));
