-- Campus Return pilot schema for Supabase Postgres.
-- Apply only to an institution-approved Supabase project after review.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Campus member' check (char_length(display_name) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('lost', 'found')),
  title text not null check (char_length(title) between 2 and 80),
  category text not null check (char_length(category) between 2 and 50),
  location text not null check (char_length(location) between 2 and 120),
  occurred_at date,
  description text not null check (char_length(description) between 5 and 600),
  handed_to_security boolean not null default false,
  photo_paths text[] not null default '{}',
  item_state text not null default 'active' check (item_state in ('active', 'returned', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint found_handoff_only check (status = 'found' or handed_to_security = false),
  constraint maximum_three_photos check (cardinality(photo_paths) <= 3)
);

create index if not exists items_public_feed_idx on public.items (item_state, created_at desc);
create index if not exists items_owner_idx on public.items (owner_id, created_at desc);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  item_owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint distinct_conversation_members check (requester_id <> item_owner_id),
  constraint one_conversation_per_requester_item unique (item_id, requester_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid references public.items(id) on delete set null,
  title text not null,
  body text not null,
  href text not null default '/',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_idx on public.notifications (recipient_id, created_at desc);

-- Browser push subscriptions are private to the signed-in account.
-- The actual push sender is configured later with server-side VAPID secrets.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_key text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at before update on public.items
for each row execute function public.set_updated_at();

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.create_profile_for_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), 'Campus member'))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists auth_user_profile on auth.users;
create trigger auth_user_profile after insert on auth.users
for each row execute function public.create_profile_for_auth_user();

-- A conversation can only be opened with the owner of an active campus post.
create or replace function public.start_item_conversation(p_item_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := auth.uid();
  owner_user_id uuid;
  conversation_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in is required to contact a poster';
  end if;

  select owner_id into owner_user_id
  from public.items
  where id = p_item_id and item_state = 'active';

  if owner_user_id is null then
    raise exception 'This report is no longer available';
  end if;
  if owner_user_id = current_user_id then
    raise exception 'You cannot start a conversation with yourself';
  end if;

  insert into public.conversations (item_id, requester_id, item_owner_id)
  values (p_item_id, current_user_id, owner_user_id)
  on conflict (item_id, requester_id) do update set item_id = excluded.item_id
  returning id into conversation_id;

  return conversation_id;
end;
$$;
revoke all on function public.start_item_conversation(uuid) from public, anon;

create or replace function public.notify_message_recipient()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  target_user_id uuid;
  target_item_id uuid;
begin
  select
    case when new.sender_id = requester_id then item_owner_id else requester_id end,
    item_id
  into target_user_id, target_item_id
  from public.conversations
  where id = new.conversation_id;

  if target_user_id is not null then
    -- Do not copy message text into a push notification; it may contain private details.
    insert into public.notifications (recipient_id, item_id, title, body, href)
    select target_user_id, target_item_id, 'New message', 'Someone sent you a message about an item.', '/';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_create_notification on public.messages;
create trigger messages_create_notification after insert on public.messages
for each row execute function public.notify_message_recipient();

alter table public.profiles enable row level security;
alter table public.items enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "members read own profile" on public.profiles;
create policy "members read own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
drop policy if exists "members update own profile" on public.profiles;
create policy "members update own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "public browse active reports" on public.items;
create policy "public browse active reports" on public.items for select to anon, authenticated using (item_state = 'active');
drop policy if exists "signed in members create reports" on public.items;
create policy "signed in members create reports" on public.items for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "owners update their reports" on public.items;
create policy "owners update their reports" on public.items for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "owners remove their reports" on public.items;
create policy "owners remove their reports" on public.items for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "participants read conversations" on public.conversations;
create policy "participants read conversations" on public.conversations for select to authenticated using ((select auth.uid()) in (requester_id, item_owner_id));
drop policy if exists "participants read messages" on public.messages;
create policy "participants read messages" on public.messages for select to authenticated using (
  exists (select 1 from public.conversations c where c.id = conversation_id and (select auth.uid()) in (c.requester_id, c.item_owner_id))
);
drop policy if exists "participants send messages as themselves" on public.messages;
create policy "participants send messages as themselves" on public.messages for insert to authenticated with check (
  sender_id = (select auth.uid()) and
  exists (select 1 from public.conversations c where c.id = conversation_id and (select auth.uid()) in (c.requester_id, c.item_owner_id))
);
drop policy if exists "recipients read notifications" on public.notifications;
create policy "recipients read notifications" on public.notifications for select to authenticated using (recipient_id = (select auth.uid()));
drop policy if exists "recipients update notification read state" on public.notifications;
create policy "recipients update notification read state" on public.notifications for update to authenticated using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));
drop policy if exists "members manage own push subscriptions" on public.push_subscriptions;
create policy "members manage own push subscriptions" on public.push_subscriptions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select on public.items to anon, authenticated;
grant insert, update, delete on public.items to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.conversations, public.messages, public.notifications to authenticated;
grant insert on public.messages to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant execute on function public.start_item_conversation(uuid) to authenticated;

-- Public photos are deliberately limited to images, 5 MB each, and three per post.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-photos', 'item-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "public view item photos" on storage.objects;
create policy "public view item photos" on storage.objects for select to anon, authenticated using (bucket_id = 'item-photos');
drop policy if exists "members upload into own item folder" on storage.objects;
create policy "members upload into own item folder" on storage.objects for insert to authenticated with check (
  bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text
);
drop policy if exists "members delete their item photos" on storage.objects;
create policy "members delete their item photos" on storage.objects for delete to authenticated using (
  bucket_id = 'item-photos' and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Enable Realtime feeds and message updates. Apply once per Supabase project.
alter publication supabase_realtime add table public.items;
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.notifications;
