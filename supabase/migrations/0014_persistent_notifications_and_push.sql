-- Migration 0014: Persistent Notifications, Web Push & Server-Enforced Workflow RPCs

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null default 'general' check (category in (
    'submission', 'dept_approval', 'dept_rejection', 'hod_approval',
    'hod_rejection', 'pass_issued', 'pass_revoked', 'event_status',
    'faculty_od', 'admin_validation', 'account', 'general'
  )),
  title text not null,
  message text not null,
  action_url text default '',
  related_entity_type text,
  related_entity_id uuid,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth_secret text not null,
  user_agent text,
  is_active boolean not null default true,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  unique(user_id, endpoint)
);

create table if not exists public.notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid references public.notifications(id) on delete set null,
  push_subscription_id uuid references public.push_subscriptions(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null check (channel in ('in_app', 'web_push')),
  delivery_status text not null check (delivery_status in ('queued', 'sent', 'failed', 'expired')),
  http_status integer,
  error_message text,
  created_at timestamptz not null default now()
);

alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_delivery_logs enable row level security;
