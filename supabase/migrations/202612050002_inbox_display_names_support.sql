-- Display names, unified message inbox, unread counts, and admin support threads.
-- Apply after the core and admin archive migrations.

alter table public.conversations
  alter column item_id drop not null,
  add column if not exists conversation_type text not null default 'item'
    check (conversation_type in ('item', 'support'));

create unique index if not exists one_support_thread_per_user_admin
  on public.conversations (requester_id, item_owner_id)
  where conversation_type = 'support';
create index if not exists conversations_owner_created_idx
  on public.conversations (item_owner_id, created_at desc);

-- Display names are visible to signed-in campus users; email addresses and roles are not.
drop policy if exists "members read own profile" on public.profiles;
create policy "members read campus display names" on public.profiles for select to authenticated using (true);
revoke select on public.profiles from authenticated;
grant select (id, display_name) on public.profiles to authenticated;

create or replace function public.get_my_role()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role from public.profiles p where p.id = (select auth.uid())), 'member');
$$;
revoke all on function public.get_my_role() from public, anon;
grant execute on function public.get_my_role() to authenticated;

-- Support conversations share the existing private message model and unread state.
create or replace function public.start_admin_support_conversation()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  support_admin_id uuid;
  support_conversation_id uuid;
begin
  if current_user_id is null then raise exception 'Sign in is required to contact the admin'; end if;

  select p.id into support_admin_id
  from public.profiles p
  where p.role = 'admin' and p.id <> current_user_id
  order by p.created_at asc
  limit 1;
  if support_admin_id is null then raise exception 'No other administrator is configured yet'; end if;

  select c.id into support_conversation_id
  from public.conversations c
  where c.conversation_type = 'support'
    and c.requester_id = current_user_id
    and c.item_owner_id = support_admin_id
  limit 1;

  if support_conversation_id is null then
    insert into public.conversations (conversation_type, item_id, requester_id, item_owner_id)
    values ('support', null, current_user_id, support_admin_id)
    returning id into support_conversation_id;
  end if;
  return support_conversation_id;
end;
$$;

create or replace function public.list_my_inbox()
returns table (
  conversation_id uuid,
  conversation_type text,
  item_id uuid,
  item_title text,
  other_user_id uuid,
  other_display_name text,
  last_message_body text,
  last_message_at timestamptz,
  unread_count bigint
) language sql stable security definer set search_path = '' as $$
  select c.id,
    c.conversation_type,
    c.item_id,
    coalesce(i.title, 'Campus Return support'),
    case when c.requester_id = (select auth.uid()) then c.item_owner_id else c.requester_id end,
    coalesce(p.display_name, 'Campus member'),
    latest.body,
    latest.created_at,
    (select count(*) from public.messages unread
      where unread.conversation_id = c.id
        and unread.sender_id <> (select auth.uid())
        and unread.read_at is null)
  from public.conversations c
  left join public.items i on i.id = c.item_id
  left join public.profiles p on p.id = case when c.requester_id = (select auth.uid()) then c.item_owner_id else c.requester_id end
  left join lateral (
    select m.body, m.created_at from public.messages m
    where m.conversation_id = c.id order by m.created_at desc limit 1
  ) latest on true
  where c.requester_id = (select auth.uid())
    or c.item_owner_id = (select auth.uid())
    or (c.conversation_type = 'support' and public.is_admin())
  order by latest.created_at desc nulls last, c.created_at desc;
$$;

create or replace function public.get_conversation_messages(p_conversation_id uuid)
returns table (
  id uuid,
  conversation_id uuid,
  sender_id uuid,
  sender_display_name text,
  body text,
  created_at timestamptz,
  read_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.conversations c where c.id = p_conversation_id
      and ((select auth.uid()) in (c.requester_id, c.item_owner_id)
        or (c.conversation_type = 'support' and public.is_admin()))
  ) then raise exception 'You are not allowed to view this conversation'; end if;

  return query
  select m.id, m.conversation_id, m.sender_id,
    coalesce(p.display_name, 'Campus member'), m.body, m.created_at, m.read_at
  from public.messages m left join public.profiles p on p.id = m.sender_id
  where m.conversation_id = p_conversation_id
  order by m.created_at;
end;
$$;

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.conversations c where c.id = p_conversation_id
      and ((select auth.uid()) in (c.requester_id, c.item_owner_id)
        or (c.conversation_type = 'support' and public.is_admin()))
  ) then raise exception 'You are not allowed to update this conversation'; end if;

  update public.messages m set read_at = now()
  where m.conversation_id = p_conversation_id
    and m.sender_id <> (select auth.uid()) and m.read_at is null;
end;
$$;

-- Admins can read support requests. Normal item chats remain private to their participants.
drop policy if exists "participants read conversations" on public.conversations;
create policy "participants and support admins read conversations" on public.conversations for select to authenticated
  using ((select auth.uid()) in (requester_id, item_owner_id) or (conversation_type = 'support' and public.is_admin()));
drop policy if exists "participants read messages" on public.messages;
create policy "participants and support admins read messages" on public.messages for select to authenticated using (
  exists (select 1 from public.conversations c where c.id = conversation_id
    and ((select auth.uid()) in (c.requester_id, c.item_owner_id)
      or (c.conversation_type = 'support' and public.is_admin())))
);
drop policy if exists "participants send messages as themselves" on public.messages;
create policy "participants send messages as themselves" on public.messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and
  exists (select 1 from public.conversations c where c.id = conversation_id
    and ((select auth.uid()) in (c.requester_id, c.item_owner_id)
      or (c.conversation_type = 'support' and public.is_admin())))
);

revoke all on function public.start_admin_support_conversation() from public, anon;
revoke all on function public.list_my_inbox() from public, anon;
revoke all on function public.get_conversation_messages(uuid) from public, anon;
revoke all on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.start_admin_support_conversation() to authenticated;
grant execute on function public.list_my_inbox() to authenticated;
grant execute on function public.get_conversation_messages(uuid) to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

