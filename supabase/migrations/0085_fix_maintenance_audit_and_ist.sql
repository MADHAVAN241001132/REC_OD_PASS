-- Migration 0085: Fix Maintenance Mode Activation (audit_logs schema, IST validation, auto-restoration)

create or replace function public.admin_set_maintenance_config(
  p_is_enabled boolean,
  p_mode text,
  p_title text,
  p_message text,
  p_start_at timestamptz default null,
  p_end_at timestamptz default null,
  p_auto_deactivate boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := case when p_mode in ('immediate', 'scheduled', 'emergency') then p_mode else 'immediate' end;
  v_start timestamptz := p_start_at;
  v_end timestamptz := p_end_at;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  if p_is_enabled then
    if v_start is not null and v_end is not null and v_end <= v_start then
      raise exception 'Expected restoration time must be after the maintenance start time (IST).';
    end if;
    if v_mode = 'scheduled' and v_start is null then
      raise exception 'Scheduled maintenance requires a start date and time (IST).';
    end if;
    if v_end is not null and v_end <= now() then
      raise exception 'Expected restoration time must be in the future (IST).';
    end if;
  end if;

  update public.maintenance_settings
  set
    is_enabled = coalesce(p_is_enabled, false),
    mode = v_mode,
    title = coalesce(nullif(trim(p_title), ''), 'Scheduled System Maintenance'),
    message = coalesce(nullif(trim(p_message), ''), 'REC PassProof is temporarily undergoing scheduled maintenance.'),
    start_at = case when p_is_enabled then v_start else null end,
    end_at = case when p_is_enabled then v_end else null end,
    auto_deactivate = coalesce(p_auto_deactivate, true),
    updated_by = auth.uid(),
    updated_at = now()
  where id = 1;

  insert into public.audit_logs (
    actor_id,
    actor_role,
    action,
    entity_type,
    after_state,
    human_message
  ) values (
    auth.uid(),
    'admin',
    case when p_is_enabled then 'maintenance_enabled' else 'maintenance_disabled' end,
    'maintenance_settings',
    jsonb_build_object(
      'is_enabled', p_is_enabled,
      'mode', v_mode,
      'title', p_title,
      'start_at', v_start,
      'end_at', v_end,
      'auto_deactivate', coalesce(p_auto_deactivate, true)
    ),
    case when p_is_enabled
      then format('Maintenance mode (%s) activated: %s', v_mode, coalesce(nullif(trim(p_title), ''), 'Scheduled System Maintenance'))
      else 'Maintenance mode deactivated and system access restored.'
    end
  );

  return public.get_maintenance_status();
end;
$$;

-- Automatically deactivate expired maintenance windows when queried or via cron
create or replace function public.restore_expired_maintenance()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.maintenance_settings
  set is_enabled = false,
      updated_at = now()
  where id = 1
    and is_enabled = true
    and auto_deactivate = true
    and end_at is not null
    and end_at <= now();
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('rec_passproof_maintenance_restore')
    where exists (select 1 from cron.job where jobname = 'rec_passproof_maintenance_restore');

    perform cron.schedule(
      'rec_passproof_maintenance_restore',
      '* * * * *',
      'select public.restore_expired_maintenance();'
    );
  end if;
exception when others then
  raise notice 'pg_cron maintenance restore skipped: %', sqlerrm;
end;
$$;
