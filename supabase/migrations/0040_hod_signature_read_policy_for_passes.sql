-- Allow authenticated users (Students, Faculty, Class Incharge, Mentor, AHOD, Event Head, HOD, Admin)
-- to read ONLY the exact versioned HOD signature referenced by an issued OD pass.

drop policy if exists "hod_signatures_read_via_issued_pass" on public.hod_signatures;
create policy "hod_signatures_read_via_issued_pass"
on public.hod_signatures for select to authenticated
using (
  exists (
    select 1 from public.od_passes p
    where p.hod_signature_id = hod_signatures.id
  )
);

drop policy if exists "storage_hod_signatures_read_via_issued_pass" on storage.objects;
create policy "storage_hod_signatures_read_via_issued_pass"
on storage.objects for select to authenticated
using (
  bucket_id = 'hod-signatures'
  and exists (
    select 1
    from public.od_passes p
    join public.hod_signatures hs on hs.id = p.hod_signature_id
    where hs.storage_path = storage.objects.name
  )
);
