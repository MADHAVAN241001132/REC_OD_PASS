-- Fix acknowledge_proof_view: proof_view_logs.viewer_role is of enum type public.app_role
create or replace function public.acknowledge_proof_view(
  p_od_record_id uuid,
  p_attachment_id uuid,
  p_viewer_role text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_rev integer := 1;
  v_role public.app_role;
begin
  select revision_number into v_rev
  from public.od_attachments
  where id = p_attachment_id and od_record_id = p_od_record_id;

  if p_viewer_role is not null and nullif(trim(p_viewer_role), '') is not null then
    begin
      v_role := trim(p_viewer_role)::public.app_role;
    exception when invalid_text_representation then
      v_role := null;
    end;
  end if;

  if v_role is null then
    select ur.role into v_role
    from public.user_roles ur
    where ur.user_id = auth.uid() and ur.is_active = true
    order by ur.is_primary desc, ur.assigned_at asc
    limit 1;
  end if;

  v_role := coalesce(v_role, 'faculty'::public.app_role);

  insert into public.proof_view_logs (
    od_record_id, attachment_id, viewer_id, viewer_role, document_version
  ) values (
    p_od_record_id, p_attachment_id, auth.uid(), v_role, coalesce(v_rev, 1)
  )
  on conflict (od_record_id, attachment_id, viewer_id) do update
  set viewed_at = now(),
      viewer_role = coalesce(excluded.viewer_role, public.proof_view_logs.viewer_role),
      document_version = excluded.document_version
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.acknowledge_proof_view(uuid, uuid, text) from public;
grant execute on function public.acknowledge_proof_view(uuid, uuid, text) to authenticated;
