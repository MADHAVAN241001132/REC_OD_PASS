-- Migration 0012: Private Supabase Storage Buckets & Policies
-- Never expose proof documents or HOD letters publicly. Signed URLs only.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('od-proofs', 'od-proofs', false, 5242880, array['application/pdf', 'image/jpeg', 'image/png']),
  ('event-docs', 'event-docs', false, 5242880, array['application/pdf', 'image/jpeg', 'image/png']),
  ('hod-letters', 'hod-letters', false, 10485760, array['application/pdf']),
  ('academic-imports', 'academic-imports', false, 10485760, array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv']),
  ('generated-reports', 'generated-reports', false, 20971520, array['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage object RLS policies
create policy "storage_od_proofs_upload_student"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'od-proofs'
  and (
    public.is_admin()
    or (
      public.has_role('student')
      and (storage.foldername(name))[1] = auth.uid()::text
    )
  )
);

create policy "storage_od_proofs_read_authorized"
on storage.objects for select to authenticated
using (
  bucket_id = 'od-proofs'
  and (
    public.is_admin()
    or (storage.foldername(name))[1] = auth.uid()::text
    or exists (
      select 1
      from public.od_attachments a
      join public.od_records r on r.id = a.od_record_id
      where a.bucket_id = 'od-proofs'
        and a.storage_path = name
        and (
          public.has_role('hod')
          or (
            public.has_role('department_head')
            and exists (
              select 1 from public.department_authority_assignments daa
              where daa.user_id = auth.uid()
                and daa.department_id = r.department_id
                and daa.authority_role = 'department_head'
                and daa.is_active = true
            )
          )
        )
    )
  )
);

create policy "storage_event_docs_manage"
on storage.objects for all to authenticated
using (
  bucket_id = 'event-docs'
  and (
    public.is_admin()
    or public.has_role('hod')
    or public.has_role('department_head')
    or (public.has_role('event_head') and (storage.foldername(name))[1] = auth.uid()::text)
  )
)
with check (
  bucket_id = 'event-docs'
  and (
    public.is_admin()
    or (public.has_role('event_head') and (storage.foldername(name))[1] = auth.uid()::text)
  )
);

create policy "storage_hod_letters_manage"
on storage.objects for all to authenticated
using (
  bucket_id = 'hod-letters'
  and (public.is_admin() or public.has_role('hod'))
)
with check (
  bucket_id = 'hod-letters'
  and (public.is_admin() or public.has_role('hod'))
);

create policy "storage_admin_imports_reports"
on storage.objects for all to authenticated
using (
  bucket_id in ('academic-imports', 'generated-reports')
  and (public.is_admin() or (bucket_id = 'generated-reports' and public.has_role('hod')))
)
with check (
  bucket_id in ('academic-imports', 'generated-reports')
  and (public.is_admin() or (bucket_id = 'generated-reports' and public.has_role('hod')))
);
