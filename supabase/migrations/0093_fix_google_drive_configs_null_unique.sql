-- Migration 0093: Fix duplicate google_drive_configs rows when event_id IS NULL
-- and allow authorized Admin / Event Head accounts to view department Drive connection status.

-- 1. Deduplicate existing rows where event_id IS NULL (keep most recently verified/updated per owner_user_id)
delete from public.google_drive_configs a
using public.google_drive_configs b
where a.event_id is null
  and b.event_id is null
  and a.owner_user_id = b.owner_user_id
  and a.id <> b.id
  and (
    (b.is_verified = true and a.is_verified = false)
    or (b.is_verified = a.is_verified and b.updated_at > a.updated_at)
    or (b.is_verified = a.is_verified and b.updated_at = a.updated_at and b.ctid > a.ctid)
  );

-- 2. Enforce uniqueness when event_id IS NULL
create unique index if not exists idx_gdc_owner_default_unique
  on public.google_drive_configs (owner_user_id)
  where event_id is null;

-- 3. Allow Admin & Event Head to view active department Drive config
drop policy if exists gdc_admin_eh_select on public.google_drive_configs;
create policy gdc_admin_eh_select on public.google_drive_configs
  for select to authenticated
  using (public.has_role('admin') or public.has_role('event_head'));
