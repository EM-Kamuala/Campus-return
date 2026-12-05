-- Admin-controlled post archiving and owner archive requests.
-- Apply after 202612030001_campus_return_core.sql.

alter table public.profiles
  add column if not exists role text not null default 'member'
  check (role in ('member', 'admin'));

alter table public.items
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id) on delete set null,
  add column if not exists archive_reason text;

create table if not exists public.archive_requests (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (char_length(reason) between 5 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null
);

create index if not exists archive_requests_status_created_idx
  on public.archive_requests (status, created_at desc);
create unique index if not exists one_pending_archive_request_per_item
  on public.archive_requests (item_id) where status = 'pending';

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_admin() to anon;

-- A member can edit their display name, but cannot change their own role.
drop policy if exists "members update own profile" on public.profiles;
create policy "members update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;

-- Public members see active posts; owners can see their own closed posts; admins see all.
drop policy if exists "public browse active reports" on public.items;
create policy "browse active own or admin reports" on public.items for select to anon, authenticated
  using (item_state = 'active' or owner_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owners update their reports" on public.items;
drop policy if exists "owners remove their reports" on public.items;
revoke update, delete on public.items from authenticated;
revoke insert on public.items from authenticated;
grant insert (id, owner_id, status, title, category, location, occurred_at, description, handed_to_security, photo_paths)
  on public.items to authenticated;
drop policy if exists "signed in members create reports" on public.items;
create policy "members create active reports" on public.items for insert to authenticated
  with check (owner_id = (select auth.uid()) and item_state = 'active');

alter table public.archive_requests enable row level security;
drop policy if exists "requesters and admins read archive requests" on public.archive_requests;
create policy "requesters and admins read archive requests" on public.archive_requests for select to authenticated
  using (requester_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owners request archive of active posts" on public.archive_requests;
create policy "owners request archive of active posts" on public.archive_requests for insert to authenticated
  with check (
    requester_id = (select auth.uid()) and
    exists (select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid()) and i.item_state = 'active')
  );
grant select, insert on public.archive_requests to authenticated;
revoke insert on public.archive_requests from authenticated;
grant insert (item_id, requester_id, reason) on public.archive_requests to authenticated;
revoke update, delete on public.archive_requests from authenticated;

create or replace function public.request_item_archive(p_item_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  new_request_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in is required'; end if;
  if char_length(trim(p_reason)) < 5 or char_length(trim(p_reason)) > 500 then
    raise exception 'Please provide a reason between 5 and 500 characters';
  end if;
  if not exists (
    select 1 from public.items i
    where i.id = p_item_id and i.owner_id = current_user_id and i.item_state = 'active'
  ) then raise exception 'You can request closure only for your own active post'; end if;

  insert into public.archive_requests (item_id, requester_id, reason)
  values (p_item_id, current_user_id, trim(p_reason))
  returning id into new_request_id;
  return new_request_id;
end;
$$;

create or replace function public.admin_archive_item(p_item_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  item_owner uuid;
begin
  if not public.is_admin() then raise exception 'Administrator access is required'; end if;
  if char_length(trim(p_reason)) < 5 or char_length(trim(p_reason)) > 500 then
    raise exception 'Please provide an archive reason between 5 and 500 characters';
  end if;
  update public.items
  set item_state = 'archived', archived_at = now(), archived_by = auth.uid(), archive_reason = trim(p_reason)
  where id = p_item_id and item_state = 'active'
  returning owner_id into item_owner;
  if item_owner is null then raise exception 'This active post was not found'; end if;

  update public.archive_requests
  set status = 'approved', resolved_at = now(), resolved_by = auth.uid(), admin_note = 'Archived by an administrator.'
  where item_id = p_item_id and status = 'pending';

  insert into public.notifications (recipient_id, item_id, title, body, href)
  values (item_owner, p_item_id, 'Post archived', 'An administrator archived your campus report.', '/');
end;
$$;

create or replace function public.resolve_archive_request(p_request_id uuid, p_approve boolean, p_admin_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  archive_item_id uuid;
  item_owner uuid;
begin
  if not public.is_admin() then raise exception 'Administrator access is required'; end if;

  select ar.item_id, i.owner_id into archive_item_id, item_owner
  from public.archive_requests ar join public.items i on i.id = ar.item_id
  where ar.id = p_request_id and ar.status = 'pending'
  for update of ar;
  if archive_item_id is null then raise exception 'Pending archive request not found'; end if;

  if p_approve then
    update public.items
    set item_state = 'archived', archived_at = now(), archived_by = auth.uid(),
        archive_reason = coalesce(nullif(trim(p_admin_note), ''), 'Owner requested closure')
    where id = archive_item_id and item_state = 'active';
  end if;

  update public.archive_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      resolved_at = now(), resolved_by = auth.uid(), admin_note = nullif(trim(p_admin_note), '')
  where id = p_request_id;

  insert into public.notifications (recipient_id, item_id, title, body, href)
  values (
    item_owner, archive_item_id,
    case when p_approve then 'Archive request approved' else 'Archive request reviewed' end,
    case when p_approve then 'Your post has been closed by an administrator.' else 'An administrator reviewed your archive request.' end,
    '/'
  );
end;
$$;

revoke all on function public.request_item_archive(uuid, text) from public, anon;
revoke all on function public.admin_archive_item(uuid, text) from public, anon;
revoke all on function public.resolve_archive_request(uuid, boolean, text) from public, anon;
grant execute on function public.request_item_archive(uuid, text) to authenticated;
grant execute on function public.admin_archive_item(uuid, text) to authenticated;
grant execute on function public.resolve_archive_request(uuid, boolean, text) to authenticated;

