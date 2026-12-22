-- Migration 0065: Universal Help & Support System (Req 6) & Staff Designations (Req 7)

-- ── 1. Staff Designations Configuration (Req 7) ──────────────────────────────
create table if not exists public.staff_designations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_staff_designations_updated_at on public.staff_designations;
create trigger trg_staff_designations_updated_at
before update on public.staff_designations
for each row execute function public.set_updated_at();

alter table public.staff_designations enable row level security;

drop policy if exists "staff_designations_read" on public.staff_designations;
create policy "staff_designations_read"
on public.staff_designations for select to authenticated
using (true);

drop policy if exists "staff_designations_admin_write" on public.staff_designations;
create policy "staff_designations_admin_write"
on public.staff_designations for all to authenticated
using (public.is_admin())
with check (public.is_admin());

insert into public.staff_designations (name, sort_order) values
  ('Professor', 10),
  ('Associate Professor', 20),
  ('Assistant Professor', 30),
  ('Assistant Professor (Senior Grade)', 40),
  ('Assistant Professor (Selection Grade)', 50),
  ('Assistant Professor (Ordinary Grade)', 60),
  ('Professor of Practice', 70),
  ('Visiting Faculty', 80),
  ('Lecturer', 90),
  ('Other', 999)
on conflict (name) do nothing;

-- Preserve all existing institutional designations from faculty table
insert into public.staff_designations (name, sort_order)
select distinct trim(designation), 100
from public.faculty
where designation is not null and trim(designation) <> ''
on conflict (name) do nothing;

create or replace function public.admin_upsert_staff_designation(
  p_id uuid default null,
  p_name text default null,
  p_is_active boolean default true,
  p_sort_order integer default 100
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_id uuid;
  v_old_name text;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;
  if char_length(v_name) < 2 then
    raise exception 'Designation name must be at least 2 characters.';
  end if;

  if p_id is not null then
    select name into v_old_name from public.staff_designations where id = p_id;
    if not found then
      raise exception 'Designation not found.';
    end if;
    update public.staff_designations
    set name = v_name,
        is_active = coalesce(p_is_active, true),
        sort_order = coalesce(p_sort_order, sort_order)
    where id = p_id
    returning id into v_id;

    if v_old_name is distinct from v_name then
      update public.faculty set designation = v_name where designation = v_old_name;
    end if;
  else
    insert into public.staff_designations (name, is_active, sort_order)
    values (v_name, coalesce(p_is_active, true), coalesce(p_sort_order, 100))
    on conflict (name) do update
      set is_active = excluded.is_active,
          sort_order = excluded.sort_order
    returning id into v_id;
  end if;

  perform public.write_audit_log(
    auth.uid(), 'admin', 'upsert_staff_designation', 'staff_designations', v_id,
    case when v_old_name is not null then jsonb_build_object('name', v_old_name) else null end,
    jsonb_build_object('name', v_name, 'is_active', p_is_active),
    null
  );

  return v_id;
end;
$$;

create or replace function public.admin_delete_staff_designation(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_in_use integer;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;
  select name into v_name from public.staff_designations where id = p_id;
  if not found then raise exception 'Designation not found.'; end if;

  select count(*) into v_in_use from public.faculty where designation = v_name;
  if v_in_use > 0 then
    raise exception 'Cannot delete designation "%" because % staff member(s) are currently assigned to it. Deactivate it instead.', v_name, v_in_use;
  end if;

  delete from public.staff_designations where id = p_id;
  perform public.write_audit_log(
    auth.uid(), 'admin', 'delete_staff_designation', 'staff_designations', p_id,
    jsonb_build_object('name', v_name), null, null
  );
end;
$$;

create or replace function public.admin_update_faculty_designation(
  p_user_id uuid,
  p_designation text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := trim(coalesce(p_designation, ''));
  v_old text;
  v_fac_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;
  if char_length(v_clean) < 2 then
    raise exception 'Designation must be at least 2 characters.';
  end if;

  select id, designation into v_fac_id, v_old from public.faculty where user_id = p_user_id limit 1;
  if not found then
    raise exception 'Faculty record not found for this user.';
  end if;

  update public.faculty
  set designation = v_clean, updated_at = now()
  where id = v_fac_id;

  insert into public.staff_designations (name, sort_order)
  values (v_clean, 100)
  on conflict (name) do nothing;

  perform public.write_audit_log(
    auth.uid(), 'admin', 'update_staff_designation', 'faculty', p_user_id,
    jsonb_build_object('designation', v_old),
    jsonb_build_object('designation', v_clean),
    'Updated staff designation'
  );
end;
$$;

-- ── 2. Universal Help & Support System (Req 6) ───────────────────────────────
create sequence if not exists public.support_ticket_seq start 1;

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_no text not null unique,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  requester_role text not null,
  requester_name text not null,
  requester_identifier text,
  requester_email text,
  department_id uuid references public.departments(id),
  category text not null,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  subject text not null,
  description text not null,
  related_od_id uuid references public.od_records(id) on delete set null,
  related_event_id uuid references public.events(id) on delete set null,
  status text not null default 'open' check (status in (
    'open', 'under_review', 'in_progress', 'awaiting_user_response', 'resolved', 'closed', 'reopened', 'rejected'
  )),
  resolution_notes text,
  rejection_reason text,
  resolved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_support_tickets_requester on public.support_tickets(requester_id, created_at desc);
create index if not exists idx_support_tickets_status on public.support_tickets(status, priority, created_at desc);

drop trigger if exists trg_support_tickets_updated_at on public.support_tickets;
create trigger trg_support_tickets_updated_at
before update on public.support_tickets
for each row execute function public.set_updated_at();

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  sender_id uuid not null references public.profiles(id),
  sender_role text not null,
  sender_name text not null,
  message text not null,
  is_system_event boolean not null default false,
  is_read_by_admin boolean not null default false,
  is_read_by_user boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_support_messages_ticket on public.support_messages(ticket_id, created_at asc);

create table if not exists public.support_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  message_id uuid references public.support_messages(id) on delete cascade,
  uploaded_by uuid not null references public.profiles(id),
  file_name text not null,
  file_path text not null,
  file_size bigint not null default 0,
  mime_type text,
  created_at timestamptz not null default now()
);

create table if not exists public.support_status_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  actor_id uuid not null references public.profiles(id),
  actor_role text not null,
  actor_name text not null,
  from_status text,
  to_status text not null,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.support_internal_notes (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  admin_id uuid not null references public.profiles(id),
  admin_name text not null,
  note text not null,
  created_at timestamptz not null default now()
);

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_attachments enable row level security;
alter table public.support_status_history enable row level security;
alter table public.support_internal_notes enable row level security;

drop policy if exists "support_tickets_read" on public.support_tickets;
create policy "support_tickets_read" on public.support_tickets for select to authenticated
using (requester_id = auth.uid() or public.is_admin());

drop policy if exists "support_messages_read" on public.support_messages;
create policy "support_messages_read" on public.support_messages for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.support_tickets t where t.id = support_messages.ticket_id and t.requester_id = auth.uid())
);

drop policy if exists "support_attachments_read" on public.support_attachments;
create policy "support_attachments_read" on public.support_attachments for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.support_tickets t where t.id = support_attachments.ticket_id and t.requester_id = auth.uid())
);

drop policy if exists "support_status_history_read" on public.support_status_history;
create policy "support_status_history_read" on public.support_status_history for select to authenticated
using (
  public.is_admin()
  or exists (select 1 from public.support_tickets t where t.id = support_status_history.ticket_id and t.requester_id = auth.uid())
);

drop policy if exists "support_internal_notes_admin_only" on public.support_internal_notes;
create policy "support_internal_notes_admin_only" on public.support_internal_notes for all to authenticated
using (public.is_admin())
with check (public.is_admin());

-- Private Storage Bucket for Support Attachments
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'support-attachments',
  'support-attachments',
  false,
  10485760,
  array[
    'image/png',
    'image/jpeg',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv'
  ]
)
on conflict (id) do nothing;

drop policy if exists "support_storage_insert" on storage.objects;
create policy "support_storage_insert" on storage.objects for insert to authenticated
with check (
  bucket_id = 'support-attachments'
  and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
);

drop policy if exists "support_storage_select" on storage.objects;
create policy "support_storage_select" on storage.objects for select to authenticated
using (
  bucket_id = 'support-attachments'
  and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
);

create or replace function public.create_support_ticket(
  p_active_role text,
  p_category text,
  p_priority text,
  p_subject text,
  p_description text,
  p_related_od_id uuid default null,
  p_related_event_id uuid default null,
  p_attachments jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prof public.profiles%rowtype;
  v_ident text;
  v_dept uuid;
  v_seq bigint;
  v_ticket_no text;
  v_ticket_id uuid;
  v_msg_id uuid;
  v_att jsonb;
  v_admin_id uuid;
  v_role text := lower(trim(coalesce(p_active_role, 'student')));
begin
  if v_uid is null then raise exception 'Authentication required.'; end if;
  if not public.has_role(v_role::public.app_role) then
    raise exception 'Unauthorized active role.';
  end if;
  if char_length(trim(coalesce(p_subject, ''))) < 4 then
    raise exception 'Subject must be at least 4 characters.';
  end if;
  if char_length(trim(coalesce(p_description, ''))) < 10 then
    raise exception 'Description must be at least 10 characters.';
  end if;

  select * into v_prof from public.profiles where id = v_uid;
  select roll_no, department_id into v_ident, v_dept from public.students where user_id = v_uid limit 1;
  if v_ident is null then
    select staff_id, department_id into v_ident, v_dept from public.faculty where user_id = v_uid limit 1;
  end if;
  if v_dept is null then
    select id into v_dept from public.departments where code = 'IT' limit 1;
  end if;

  v_seq := nextval('public.support_ticket_seq');
  v_ticket_no := format('REC-SUP-%s-%s', to_char(now() at time zone 'Asia/Kolkata', 'YYYY'), lpad(v_seq::text, 4, '0'));

  insert into public.support_tickets (
    ticket_no, requester_id, requester_role, requester_name, requester_identifier, requester_email,
    department_id, category, priority, subject, description, related_od_id, related_event_id, status
  ) values (
    v_ticket_no, v_uid, v_role, v_prof.full_name, v_ident, v_prof.email,
    v_dept, trim(p_category), coalesce(nullif(lower(trim(p_priority)), ''), 'normal'),
    trim(p_subject), trim(p_description), p_related_od_id, p_related_event_id, 'open'
  ) returning id into v_ticket_id;

  insert into public.support_messages (
    ticket_id, sender_id, sender_role, sender_name, message, is_read_by_user, is_read_by_admin
  ) values (
    v_ticket_id, v_uid, v_role, v_prof.full_name, trim(p_description), true, false
  ) returning id into v_msg_id;

  insert into public.support_status_history (
    ticket_id, actor_id, actor_role, actor_name, from_status, to_status, notes
  ) values (
    v_ticket_id, v_uid, v_role, v_prof.full_name, null, 'open', 'Ticket submitted'
  );

  if p_attachments is not null and jsonb_typeof(p_attachments) = 'array' then
    for v_att in select * from jsonb_array_elements(p_attachments) loop
      insert into public.support_attachments (
        ticket_id, message_id, uploaded_by, file_name, file_path, file_size, mime_type
      ) values (
        v_ticket_id, v_msg_id, v_uid,
        v_att->>'file_name', v_att->>'file_path', coalesce((v_att->>'file_size')::bigint, 0), v_att->>'mime_type'
      );
    end loop;
  end if;

  for v_admin_id in
    select ur.user_id from public.user_roles ur
    join public.profiles p on p.id = ur.user_id and p.is_active = true
    where ur.role = 'admin' and ur.is_active = true
  loop
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_admin_id, 'support_ticket', format('New Support Ticket %s', v_ticket_no),
      format('%s (%s) raised: %s', v_prof.full_name, upper(v_role), trim(p_subject)),
      '/admin/support', 'support_tickets', v_ticket_id
    );
  end loop;

  perform public.write_audit_log(
    v_uid, v_role, 'create_support_ticket', 'support_tickets', v_ticket_id,
    null, jsonb_build_object('ticket_no', v_ticket_no, 'category', p_category, 'priority', p_priority), trim(p_subject)
  );

  return jsonb_build_object('id', v_ticket_id, 'ticket_no', v_ticket_no, 'status', 'open');
end;
$$;

create or replace function public.reply_support_ticket(
  p_ticket_id uuid,
  p_active_role text,
  p_message text,
  p_attachments jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket public.support_tickets%rowtype;
  v_prof public.profiles%rowtype;
  v_is_admin boolean := public.is_admin();
  v_msg_id uuid;
  v_att jsonb;
  v_admin_id uuid;
  v_role text := lower(trim(coalesce(p_active_role, 'user')));
begin
  if v_uid is null then raise exception 'Authentication required.'; end if;
  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then raise exception 'Support ticket not found.'; end if;

  if not v_is_admin and v_ticket.requester_id <> v_uid then
    raise exception 'Unauthorized access to support ticket.';
  end if;
  if char_length(trim(coalesce(p_message, ''))) < 2 then
    raise exception 'Reply message cannot be empty.';
  end if;

  select * into v_prof from public.profiles where id = v_uid;

  insert into public.support_messages (
    ticket_id, sender_id, sender_role, sender_name, message, is_read_by_admin, is_read_by_user
  ) values (
    p_ticket_id, v_uid, case when v_is_admin then 'admin' else v_role end, v_prof.full_name, trim(p_message),
    v_is_admin, not v_is_admin
  ) returning id into v_msg_id;

  if p_attachments is not null and jsonb_typeof(p_attachments) = 'array' then
    for v_att in select * from jsonb_array_elements(p_attachments) loop
      insert into public.support_attachments (
        ticket_id, message_id, uploaded_by, file_name, file_path, file_size, mime_type
      ) values (
        p_ticket_id, v_msg_id, v_uid,
        v_att->>'file_name', v_att->>'file_path', coalesce((v_att->>'file_size')::bigint, 0), v_att->>'mime_type'
      );
    end loop;
  end if;

  if v_is_admin then
    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_ticket.requester_id, 'support_ticket', format('Admin Replied to %s', v_ticket.ticket_no),
      left(trim(p_message), 140), '/support', 'support_tickets', p_ticket_id
    );
  else
    if v_ticket.status = 'awaiting_user_response' then
      update public.support_tickets set status = 'in_progress' where id = p_ticket_id;
    end if;
    for v_admin_id in
      select ur.user_id from public.user_roles ur
      join public.profiles p on p.id = ur.user_id and p.is_active = true
      where ur.role = 'admin' and ur.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_admin_id, 'support_ticket', format('User Reply on %s', v_ticket.ticket_no),
        format('%s replied: %s', v_prof.full_name, left(trim(p_message), 120)),
        '/admin/support', 'support_tickets', p_ticket_id
      );
    end loop;
  end if;

  perform public.write_audit_log(
    v_uid, case when v_is_admin then 'admin' else v_role end, 'reply_support_ticket', 'support_tickets', p_ticket_id,
    null, jsonb_build_object('ticket_no', v_ticket.ticket_no), left(trim(p_message), 120)
  );

  return v_msg_id;
end;
$$;

create or replace function public.admin_update_support_ticket(
  p_ticket_id uuid,
  p_status text,
  p_priority text default null,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket public.support_tickets%rowtype;
  v_prof public.profiles%rowtype;
  v_status text := lower(trim(coalesce(p_status, '')));
  v_notes text := trim(coalesce(p_notes, ''));
begin
  if not public.is_admin() then
    raise exception 'Admin authorization required.';
  end if;

  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then raise exception 'Support ticket not found.'; end if;
  select * into v_prof from public.profiles where id = v_uid;

  if v_status = 'resolved' and char_length(v_notes) < 5 then
    raise exception 'Resolution description must be at least 5 characters.';
  end if;
  if v_status = 'rejected' and char_length(v_notes) < 5 then
    raise exception 'Rejection reason must be at least 5 characters.';
  end if;

  update public.support_tickets
  set status = coalesce(nullif(v_status, ''), status),
      priority = coalesce(nullif(lower(trim(p_priority)), ''), priority),
      resolution_notes = case when v_status = 'resolved' then v_notes else resolution_notes end,
      rejection_reason = case when v_status = 'rejected' then v_notes else rejection_reason end,
      resolved_at = case when v_status = 'resolved' then now() else resolved_at end,
      closed_at = case when v_status = 'closed' then now() else closed_at end
  where id = p_ticket_id;

  if v_status <> '' and v_status is distinct from v_ticket.status then
    insert into public.support_status_history (
      ticket_id, actor_id, actor_role, actor_name, from_status, to_status, notes
    ) values (
      p_ticket_id, v_uid, 'admin', v_prof.full_name, v_ticket.status, v_status, nullif(v_notes, '')
    );

    insert into public.support_messages (
      ticket_id, sender_id, sender_role, sender_name, message, is_system_event, is_read_by_admin
    ) values (
      p_ticket_id, v_uid, 'admin', v_prof.full_name,
      format('Status updated from %s to %s%s', upper(replace(v_ticket.status, '_', ' ')), upper(replace(v_status, '_', ' ')),
        case when v_notes <> '' then ': ' || v_notes else '' end),
      true, true
    );

    insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
    values (
      v_ticket.requester_id, 'support_ticket',
      format('Ticket %s: %s', v_ticket.ticket_no, upper(replace(v_status, '_', ' '))),
      coalesce(nullif(v_notes, ''), format('Your support ticket status is now %s.', replace(v_status, '_', ' '))),
      '/support', 'support_tickets', p_ticket_id
    );
  end if;

  perform public.write_audit_log(
    v_uid, 'admin', 'update_support_ticket', 'support_tickets', p_ticket_id,
    jsonb_build_object('status', v_ticket.status, 'priority', v_ticket.priority),
    jsonb_build_object('status', v_status, 'priority', coalesce(p_priority, v_ticket.priority)),
    nullif(v_notes, '')
  );
end;
$$;

create or replace function public.user_confirm_or_reopen_ticket(
  p_ticket_id uuid,
  p_action text,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket public.support_tickets%rowtype;
  v_prof public.profiles%rowtype;
  v_next_status text;
  v_notes text := trim(coalesce(p_notes, ''));
  v_admin_id uuid;
begin
  if v_uid is null then raise exception 'Authentication required.'; end if;
  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then raise exception 'Support ticket not found.'; end if;
  if v_ticket.requester_id <> v_uid then
    raise exception 'Only the ticket requester can perform this action.';
  end if;

  select * into v_prof from public.profiles where id = v_uid;

  if p_action = 'confirm_close' then
    if v_ticket.status <> 'resolved' then
      raise exception 'Only resolved tickets can be confirmed and closed.';
    end if;
    v_next_status := 'closed';
  elsif p_action = 'reopen' then
    if v_ticket.status not in ('resolved', 'closed') then
      raise exception 'Only resolved or closed tickets can be reopened.';
    end if;
    if char_length(v_notes) < 5 then
      raise exception 'Please provide at least 5 characters explaining why you are reopening this ticket.';
    end if;
    v_next_status := 'reopened';
  else
    raise exception 'Invalid ticket action.';
  end if;

  update public.support_tickets
  set status = v_next_status,
      closed_at = case when v_next_status = 'closed' then now() else closed_at end
  where id = p_ticket_id;

  insert into public.support_status_history (
    ticket_id, actor_id, actor_role, actor_name, from_status, to_status, notes
  ) values (
    p_ticket_id, v_uid, v_ticket.requester_role, v_prof.full_name, v_ticket.status, v_next_status, nullif(v_notes, '')
  );

  insert into public.support_messages (
    ticket_id, sender_id, sender_role, sender_name, message, is_system_event, is_read_by_user
  ) values (
    p_ticket_id, v_uid, v_ticket.requester_role, v_prof.full_name,
    case when v_next_status = 'closed' then 'Requester confirmed resolution and closed the ticket.'
         else format('Requester reopened the ticket: %s', v_notes) end,
    true, true
  );

  if v_next_status = 'reopened' then
    for v_admin_id in
      select ur.user_id from public.user_roles ur
      join public.profiles p on p.id = ur.user_id and p.is_active = true
      where ur.role = 'admin' and ur.is_active = true
    loop
      insert into public.notifications (user_id, category, title, message, action_url, related_entity_type, related_entity_id)
      values (
        v_admin_id, 'support_ticket', format('Ticket Reopened: %s', v_ticket.ticket_no),
        format('%s reopened ticket: %s', v_prof.full_name, v_notes),
        '/admin/support', 'support_tickets', p_ticket_id
      );
    end loop;
  end if;

  perform public.write_audit_log(
    v_uid, v_ticket.requester_role, 'user_' || p_action || '_ticket', 'support_tickets', p_ticket_id,
    jsonb_build_object('status', v_ticket.status), jsonb_build_object('status', v_next_status), nullif(v_notes, '')
  );
end;
$$;

grant execute on function public.admin_upsert_staff_designation(uuid, text, boolean, integer) to authenticated;
grant execute on function public.admin_delete_staff_designation(uuid) to authenticated;
grant execute on function public.admin_update_faculty_designation(uuid, text) to authenticated;
grant execute on function public.create_support_ticket(text, text, text, text, text, uuid, uuid, jsonb) to authenticated;
grant execute on function public.reply_support_ticket(uuid, text, text, jsonb) to authenticated;
grant execute on function public.admin_update_support_ticket(uuid, text, text, text) to authenticated;
grant execute on function public.user_confirm_or_reopen_ticket(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
