import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

export type ItemStatus = 'lost' | 'found';
export type CampusItem = {
  id: string;
  owner_id: string;
  status: ItemStatus;
  title: string;
  category: string;
  location: string;
  occurred_at: string | null;
  description: string;
  handed_to_security: boolean;
  photo_paths: string[];
  created_at: string;
  item_state: 'active' | 'returned' | 'archived';
  archived_at?: string | null;
  archive_reason?: string | null;
};

export type ArchiveRequest = {
  id: string;
  item_id: string;
  requester_id: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  admin_note: string | null;
  created_at: string;
};

export type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_display_name: string;
  body: string;
  created_at: string;
};

export type InboxThread = {
  conversation_id: string;
  conversation_type: 'item' | 'support';
  item_id: string | null;
  item_title: string;
  other_user_id: string;
  other_display_name: string;
  last_message_body: string | null;
  last_message_at: string | null;
  unread_count: number;
};

export type ItemDraft = Omit<CampusItem, 'id' | 'owner_id' | 'created_at' | 'item_state' | 'photo_paths'> & {
  photos: File[];
};

function requireClient() {
  if (!supabase) throw new Error('Backend is not configured yet. Add the approved Supabase project values to .env.local.');
  return supabase;
}

export async function getSession(): Promise<Session | null> {
  const client = requireClient();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function signUp(email: string, password: string, displayName: string) {
  const client = requireClient();
  return client.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: { display_name: displayName.trim().slice(0, 60) || 'Campus member' } },
  });
}

export async function signIn(email: string, password: string) {
  const client = requireClient();
  return client.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
}

export async function verifySignUpOtp(email: string, token: string) {
  const client = requireClient();
  return client.auth.verifyOtp({ email: email.trim().toLowerCase(), token: token.trim(), type: 'email' });
}

export async function requestPasswordReset(email: string, redirectTo: string) {
  const client = requireClient();
  return client.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
}

export async function updatePassword(password: string) {
  const client = requireClient();
  return client.auth.updateUser({ password });
}

export async function getUserRole() {
  const client = requireClient();
  const { data, error } = await client.rpc('get_my_role');
  if (error) throw error;
  return (data as 'member' | 'admin') || 'member';
}

export async function signOut() {
  const client = requireClient();
  return client.auth.signOut();
}

function mapItem(row: CampusItem, displayName = 'Campus member') {
  const client = requireClient();
  const photos = (row.photo_paths ?? []).map((path) => client.storage.from('item-photos').getPublicUrl(path).data.publicUrl);
  return {
    id: row.id,
    owner_id: row.owner_id,
    display_name: displayName,
    item_state: row.item_state,
    archived_at: row.archived_at ?? null,
    archive_reason: row.archive_reason ?? null,
    status: row.status,
    title: row.title,
    category: row.category,
    location: row.location,
    date: row.occurred_at
      ? new Date(`${row.occurred_at}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      : new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    description: row.description,
    color: 'cream',
    symbol: row.status === 'lost' ? '⌕' : '✳',
    heldBySecurity: row.handed_to_security,
    photos,
  };
}

async function mapItemsWithDisplayNames(rows: CampusItem[]) {
  if (rows.length === 0) return [];
  const client = requireClient();
  const ownerIds = [...new Set(rows.map((row) => row.owner_id))];
  const { data, error } = await client.from('profiles').select('id,display_name').in('id', ownerIds);
  if (error) throw error;
  const names = new Map((data ?? []).map((profile) => [profile.id as string, profile.display_name as string]));
  return rows.map((row) => mapItem(row, names.get(row.owner_id) || 'Campus member'));
}

export async function listItems() {
  const client = requireClient();
  const { data, error } = await client.from('items').select('*').eq('item_state', 'active').order('created_at', { ascending: false }).limit(60);
  if (error) throw error;
  return mapItemsWithDisplayNames(data as CampusItem[]);
}

export async function listAdminItems() {
  const client = requireClient();
  const { data, error } = await client.from('items').select('*').order('created_at', { ascending: false }).limit(150);
  if (error) throw error;
  return mapItemsWithDisplayNames(data as CampusItem[]);
}

export async function listInboxThreads() {
  const client = requireClient();
  const { data, error } = await client.rpc('list_my_inbox');
  if (error) throw error;
  return data as InboxThread[];
}

export async function startAdminSupportConversation() {
  const client = requireClient();
  const { data, error } = await client.rpc('start_admin_support_conversation');
  if (error) throw error;
  return data as string;
}

export async function markConversationRead(conversationId: string) {
  const client = requireClient();
  const { error } = await client.rpc('mark_conversation_read', { p_conversation_id: conversationId });
  if (error) throw error;
}

export async function listMyArchiveRequests(userId: string) {
  const client = requireClient();
  const { data, error } = await client.from('archive_requests').select('*').eq('requester_id', userId).order('created_at', { ascending: false });
  if (error) throw error;
  return data as ArchiveRequest[];
}

export async function listPendingArchiveRequests() {
  const client = requireClient();
  const { data, error } = await client.from('archive_requests').select('*').eq('status', 'pending').order('created_at', { ascending: true });
  if (error) throw error;
  return data as ArchiveRequest[];
}

export async function requestItemArchive(itemId: string, reason: string) {
  const client = requireClient();
  const { data, error } = await client.rpc('request_item_archive', { p_item_id: itemId, p_reason: reason });
  if (error) throw error;
  return data as string;
}

export async function adminArchiveItem(itemId: string, reason: string) {
  const client = requireClient();
  const { error } = await client.rpc('admin_archive_item', { p_item_id: itemId, p_reason: reason });
  if (error) throw error;
}

export async function resolveArchiveRequest(requestId: string, approve: boolean, note: string) {
  const client = requireClient();
  const { error } = await client.rpc('resolve_archive_request', { p_request_id: requestId, p_approve: approve, p_admin_note: note || null });
  if (error) throw error;
}

export async function createItem(draft: ItemDraft, userId: string) {
  const client = requireClient();
  const itemId = crypto.randomUUID();
  const uploadedPaths: string[] = [];
  try {
    for (const file of draft.photos) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `${userId}/${itemId}/${crypto.randomUUID()}-${safeName}`;
      const { error: uploadError } = await client.storage.from('item-photos').upload(path, file, {
        cacheControl: '3600', upsert: false, contentType: file.type,
      });
      if (uploadError) throw uploadError;
      uploadedPaths.push(path);
    }
    const { data, error } = await client.from('items').insert({
      id: itemId,
      owner_id: userId,
      status: draft.status,
      title: draft.title,
      category: draft.category,
      location: draft.location,
      occurred_at: draft.occurred_at || null,
      description: draft.description,
      handed_to_security: draft.handed_to_security,
      photo_paths: uploadedPaths,
    }).select('*').single();
    if (error) throw error;
    return (await mapItemsWithDisplayNames([data as CampusItem]))[0];
  } catch (error) {
    if (uploadedPaths.length) await client.storage.from('item-photos').remove(uploadedPaths);
    throw error;
  }
}

export async function startConversation(itemId: string) {
  const client = requireClient();
  const { data, error } = await client.rpc('start_item_conversation', { p_item_id: itemId });
  if (error) throw error;
  return data as string;
}

export async function listMessages(conversationId: string) {
  const client = requireClient();
  const { data, error } = await client.rpc('get_conversation_messages', { p_conversation_id: conversationId });
  if (error) throw error;
  return data as ChatMessage[];
}

export async function sendMessage(conversationId: string, body: string) {
  const client = requireClient();
  const { data, error } = await client.from('messages').insert({ conversation_id: conversationId, body: body.trim() }).select('id').single();
  if (error) throw error;
  const messages = await listMessages(conversationId);
  const sent = messages.find((message) => message.id === data.id);
  if (!sent) throw new Error('The message was sent but could not be loaded into the inbox.');
  return sent;
}

export async function savePushSubscription(subscription: PushSubscriptionJSON) {
  const client = requireClient();
  const endpoint = subscription.endpoint;
  const p256dh = subscription.keys?.p256dh;
  const authKey = subscription.keys?.auth;
  if (!endpoint || !p256dh || !authKey) throw new Error('This browser did not provide a complete push subscription.');
  const { error } = await client.from('push_subscriptions').upsert({ endpoint, p256dh, auth_key: authKey, last_seen_at: new Date().toISOString() }, { onConflict: 'endpoint' });
  if (error) throw error;
}

export async function removePushSubscription(endpoint: string) {
  const client = requireClient();
  const { error } = await client.from('push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) throw error;
}

export function subscribeToItems(onChange: () => void) {
  const client = requireClient();
  const channel = client.channel('campus-items-feed')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, onChange)
    .subscribe();
  return () => { void client.removeChannel(channel); };
}

export function subscribeToMessages(conversationId: string, onMessage: (message: ChatMessage) => void) {
  const client = requireClient();
  const channel = client.channel(`conversation-${conversationId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` }, (payload) => {
      void listMessages(conversationId).then((messages) => {
        const freshMessage = messages.find((message) => message.id === (payload.new as { id: string }).id);
        if (freshMessage) onMessage(freshMessage);
      });
    })
    .subscribe();
  return () => { void client.removeChannel(channel); };
}

export function subscribeToInbox(onChange: () => void) {
  const client = requireClient();
  const channel = client.channel('campus-inbox-updates')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, onChange)
    .subscribe();
  return () => { void client.removeChannel(channel); };
}
