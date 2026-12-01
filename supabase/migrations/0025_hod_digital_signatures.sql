-- Migration 0025: HOD Digital Signature Management & Removal of Mandatory HOD Letter

-- 1. Private storage bucket for HOD signature images
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'hod-signatures',
  'hod-signatures',
  false,
  2097152,
  array['image/png', 'image/jpeg', 'image/svg+xml']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/svg+xml'];

-- Strict storage RLS: only the owning HOD or Admin can upload/read/manage their signature assets
create policy "storage_hod_signatures_own_manage"
on storage.objects for all to authenticated
using (
  bucket_id = 'hod-signatures'
  and (
    public.is_admin()
    or (public.has_role('hod') and (storage.foldername(name))[1] = auth.uid()::text)
  )
)
with check (
  bucket_id = 'hod-signatures'
  and (
    public.is_admin()
    or (public.has_role('hod') and (storage.foldername(name))[1] = auth.uid()::text)
  )
);

-- 2. Versioned HOD Signatures table (immutable per version; updating creates a new version)
create table if not exists public.hod_signatures (
  id uuid primary key default gen_random_uuid(),
  hod_user_id uuid not null references public.profiles(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  version_number integer not null default 1,
  bucket_id text not null default 'hod-signatures',
  storage_path text not null,
  signature_method text not null check (signature_method in ('drawn', 'uploaded')),
  designation text not null default 'Head of Department',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(hod_user_id, version_number)
);

create unique index if not exists idx_hod_signatures_single_active
  on public.hod_signatures (hod_user_id) where is_active = true;

alter table public.hod_signatures enable row level security;

-- 3. RPC to save a new signature version atomically
create or replace function public.save_hod_signature(
  p_storage_path text,
  p_signature_method text,
  p_designation text default 'Head of Department',
  p_department_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next_ver integer;
  v_sig_id uuid;
begin
  if not (public.has_role('hod') or public.is_admin()) then
    raise exception 'HOD authorization required to configure digital signature';
  end if;

  if p_storage_path is null or char_length(trim(p_storage_path)) = 0 then
    raise exception 'Signature storage path is required';
  end if;

  select coalesce(max(version_number), 0) + 1
  into v_next_ver
  from public.hod_signatures
  where hod_user_id = auth.uid();

  update public.hod_signatures
  set is_active = false
  where hod_user_id = auth.uid() and is_active = true;

  insert into public.hod_signatures (
    hod_user_id, department_id, version_number, bucket_id, storage_path,
    signature_method, designation, is_active
  ) values (
    auth.uid(), p_department_id, v_next_ver, 'hod-signatures', trim(p_storage_path),
    p_signature_method, coalesce(nullif(trim(p_designation), ''), 'Head of Department'), true
  ) returning id into v_sig_id;

  perform public.write_audit_log(
    auth.uid(), 'hod', 'configure_digital_signature', 'hod_signatures', v_sig_id,
    null, jsonb_build_object('version', v_next_ver, 'method', p_signature_method), null
  );

  return v_sig_id;
end;
$$;

revoke all on function public.save_hod_signature(text, text, text, uuid) from public;
grant execute on function public.save_hod_signature(text, text, text, uuid) to authenticated;

-- 4. Disable mandatory HOD letter requirement in system_settings (preserve historical letters)
update public.system_settings
set value = 'false'::jsonb,
    description = 'Legacy HOD letter upload (superseded by mandatory HOD digital signature)'
where key = 'hod_require_approval_letter';

insert into public.system_settings (key, value, description) values
  ('hod_require_digital_signature', 'true'::jsonb, 'Require configured HOD digital signature for final approval'),
  ('enforce_separation_of_duties', 'false'::jsonb, 'Optional: block same user from approving multiple stages of the same OD')
on conflict (key) do nothing;
