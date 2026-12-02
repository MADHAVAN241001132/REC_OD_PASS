-- Remove the legacy 2-argument overload of acknowledge_proof_view so PostgREST
-- unambiguously resolves calls with or without p_viewer_role.
drop function if exists public.acknowledge_proof_view(uuid, uuid);

revoke all on function public.acknowledge_proof_view(uuid, uuid, text) from public;
grant execute on function public.acknowledge_proof_view(uuid, uuid, text) to authenticated;
