-- Migration 0002: Authentication Profiles, Roles, Login Identifiers & Security Settings

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) >= 2),
  email text not null unique,
  phone_number text,
  phone_verified boolean not null default false,
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  legacy_source_id text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  is_primary boolean not null default true,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(user_id, role)
);

-- Server-only identifier mapping (never publicly readable via anon/authenticated RLS)
create table if not exists public.login_identifiers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  identifier_type text not null check (identifier_type in ('email', 'roll_no', 'staff_id')),
  identifier_value text not null,
  normalized_value text generated always as (lower(trim(identifier_value))) stored,
  created_at timestamptz not null default now(),
  unique(identifier_type, normalized_value)
);

create table if not exists public.account_security_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_password_changed_at timestamptz,
  failed_login_attempts integer not null default 0,
  locked_until timestamptz,
  otp_recovery_enabled boolean not null default false,
  push_notifications_enabled boolean not null default true,
  email_notifications_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create trigger trg_account_security_updated_at
before update on public.account_security_settings
for each row execute function public.set_updated_at();

create table if not exists public.auth_rate_limits (
  id uuid primary key default gen_random_uuid(),
  scope text not null,
  rate_key text not null,
  attempt_count integer not null default 1,
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  unique(scope, rate_key)
);

-- Enable RLS immediately on all auth/security tables
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.login_identifiers enable row level security;
alter table public.account_security_settings enable row level security;
alter table public.auth_rate_limits enable row level security;

-- Trusted role helper functions
create or replace function public.current_user_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select ur.role
  from public.user_roles ur
  join public.profiles p on p.id = ur.user_id
  where ur.user_id = auth.uid()
    and p.is_active = true
  order by ur.is_primary desc, ur.created_at asc
  limit 1;
$$;

create or replace function public.has_role(p_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = auth.uid()
      and p.is_active = true
      and ur.role = p_role
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_role('admin');
$$;

-- Guard against removing or deactivating the last active administrator
create or replace function public.guard_last_active_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remaining integer;
begin
  if tg_table_name = 'profiles' then
    if old.is_active = true and new.is_active = false then
      if exists (select 1 from public.user_roles where user_id = old.id and role = 'admin') then
        select count(*) into v_remaining
        from public.user_roles ur
        join public.profiles p on p.id = ur.user_id
        where ur.role = 'admin' and p.is_active = true and p.id <> old.id;
        if v_remaining = 0 then
          raise exception 'Cannot deactivate the last active administrator';
        end if;
      end if;
    end if;
    return new;
  elsif tg_table_name = 'user_roles' then
    if old.role = 'admin' and (tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.role <> 'admin')) then
      select count(*) into v_remaining
      from public.user_roles ur
      join public.profiles p on p.id = ur.user_id
      where ur.role = 'admin' and p.is_active = true and ur.user_id <> old.user_id;
      if v_remaining = 0 then
        raise exception 'Cannot remove the last active administrator role';
      end if;
    end if;
    return coalesce(new, old);
  end if;
  return coalesce(new, old);
end;
$$;

create trigger trg_guard_last_admin_profile
before update of is_active on public.profiles
for each row execute function public.guard_last_active_admin();

create trigger trg_guard_last_admin_role
before delete or update of role on public.user_roles
for each row execute function public.guard_last_active_admin();
