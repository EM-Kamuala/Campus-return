import { FormEvent, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { adminArchiveItem, createItem, getSession, getUserRole, listAdminItems, listInboxThreads, listItems, listMessages, listMyArchiveRequests, listPendingArchiveRequests, markConversationRead, removePushSubscription, requestItemArchive, requestPasswordReset, resolveArchiveRequest, savePushSubscription, sendMessage, signIn, signOut, signUp, startAdminSupportConversation, startConversation, subscribeToInbox, subscribeToItems, subscribeToMessages, updatePassword, verifySignUpOtp, type ArchiveRequest, type ChatMessage, type InboxThread } from './lib/backend';
import { isAllowedPilotEmail, isSupabaseConfigured, supabase, webPushPublicKey } from './lib/supabase';

type ItemStatus = 'lost' | 'found';
type Filter = 'all' | ItemStatus;

type Item = {
  id: number | string;
  status: ItemStatus;
  title: string;
  category: string;
  location: string;
  date: string;
  description: string;
  display_name?: string;
  color: string;
  symbol: string;
  heldBySecurity?: boolean;
  photos?: string[];
  owner_id?: string;
  item_state?: 'active' | 'returned' | 'archived';
  archive_reason?: string | null;
  archived_at?: string | null;
};

function LoopMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" role="img" aria-label="Circular return arrows">
      <path d="M15 20A22 22 0 0 1 49 24" fill="none" stroke="currentColor" strokeWidth="4.3" strokeLinecap="round" />
      <path d="m14 12 1 9 9-1" fill="none" stroke="currentColor" strokeWidth="4.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M49 44A22 22 0 0 1 15 40" fill="none" stroke="currentColor" strokeWidth="4.3" strokeLinecap="round" />
      <path d="m50 52-1-9-9 1" fill="none" stroke="currentColor" strokeWidth="4.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result)));
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

function decodeVapidKey(base64UrlKey: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64UrlKey.length % 4)) % 4);
  const base64 = `${base64UrlKey}${padding}`.replace(/-/g, '+').replace(/_/g, '/');
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// Sample records are fictional. The real app will load reports from an API.
const starterItems: Item[] = [
  {
    id: 1,
    status: 'found',
    title: 'Water bottle',
    category: 'Drinkware',
    location: 'Library study area',
    date: '03 Dec 2026',
    description: 'A green bottle was found near the shared study tables.',
    color: 'mint',
    symbol: '◒',
    heldBySecurity: true,
  },
  {
    id: 2,
    status: 'lost',
    title: 'Wireless headphones',
    category: 'Electronics',
    location: 'Computer laboratory',
    date: '02 Dec 2026',
    description: 'Small black headphones in a charging case. Please message with a distinguishing detail.',
    color: 'lavender',
    symbol: '◖',
  },
  {
    id: 3,
    status: 'found',
    title: 'Student card',
    category: 'Cards',
    location: 'Near the main entrance',
    date: '01 Dec 2026',
    description: 'A student card has been handed to the responsible Security office. Card details are not shown here.',
    color: 'peach',
    symbol: '▤',
    heldBySecurity: true,
  },
  {
    id: 4,
    status: 'lost',
    title: 'Blue backpack',
    category: 'Bags',
    location: 'Sports ground',
    date: '30 Nov 2026',
    description: 'Medium blue backpack, last seen after afternoon activities.',
    color: 'sky',
    symbol: '▱',
  },
];

const filters: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All posts' },
  { id: 'lost', label: 'Lost' },
  { id: 'found', label: 'Found' },
];

function App() {
  const [items, setItems] = useState(starterItems);
  const [activeFilter, setActiveFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [demoSignedIn, setDemoSignedIn] = useState(false);
  const [authMode, setAuthMode] = useState<'sign-in' | 'sign-up' | 'verify-sign-up' | 'forgot-password' | 'reset-password'>('sign-in');
  const [pendingEmail, setPendingEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpEditable, setOtpEditable] = useState(false);
  const [lightbox, setLightbox] = useState<{ photos: string[]; index: number; title: string } | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [messageDraft, setMessageDraft] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const signedIn = isSupabaseConfigured ? Boolean(session) : demoSignedIn;
  const [photos, setPhotos] = useState<File[]>([]);
  const [reportStatus, setReportStatus] = useState<ItemStatus>('lost');
  const [userRole, setUserRole] = useState<'member' | 'admin'>('member');
  const [myArchiveRequests, setMyArchiveRequests] = useState<ArchiveRequest[]>([]);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminItems, setAdminItems] = useState<Item[]>([]);
  const [pendingArchiveRequests, setPendingArchiveRequests] = useState<ArchiveRequest[]>([]);
  const [archiveRequestItem, setArchiveRequestItem] = useState<Item | null>(null);
  const [inboxThreads, setInboxThreads] = useState<InboxThread[]>([]);

  function sortInbox(threads: InboxThread[]) {
    return [...threads].sort((a, b) => {
      const unreadPriority = Number(b.unread_count > 0) - Number(a.unread_count > 0);
      if (unreadPriority) return unreadPriority;
      return new Date(b.last_message_at || 0).getTime() - new Date(a.last_message_at || 0).getTime();
    });
  }

  // Create temporary local previews and release their object URLs when files change.
  const photoPreviews = useMemo(() => photos.map((file) => ({ file, url: URL.createObjectURL(file) })), [photos]);
  useEffect(() => () => photoPreviews.forEach((photo) => URL.revokeObjectURL(photo.url)), [photoPreviews]);

  useEffect(() => {
    if (!supabase) return;
    let mounted = true;
    void getSession().then((current) => { if (mounted) setSession(current); }).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : 'Could not load your account session.');
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!session) {
      setUserRole('member');
      setMyArchiveRequests([]);
      return;
    }
    let mounted = true;
    void Promise.all([getUserRole(), listMyArchiveRequests(session.user.id)])
      .then(([role, requests]) => {
        if (!mounted) return;
        setUserRole(role);
        setMyArchiveRequests(requests);
      })
      .catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'Could not load your account permissions.'));
    return () => { mounted = false; };
  }, [session]);

  useEffect(() => {
    if (!session || !isSupabaseConfigured) {
      setInboxThreads([]);
      return;
    }
    let mounted = true;
    const refresh = () => {
      void listInboxThreads().then((threads) => { if (mounted) setInboxThreads(sortInbox(threads)); })
        .catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'Could not refresh your inbox.'));
    };
    refresh();
    const unsubscribe = subscribeToInbox(refresh);
    return () => { mounted = false; unsubscribe(); };
  }, [session]);

  useEffect(() => {
    if (!session || new URLSearchParams(window.location.search).get('resetPassword') !== 'true') return;
    setAuthMode('reset-password');
    setAccountOpen(true);
  }, [session]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let mounted = true;
    const refresh = () => { void listItems().then((rows) => { if (mounted) setItems(rows as Item[]); }).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : 'Could not load campus reports.');
    }); };
    refresh();
    const unsubscribe = subscribeToItems(refresh);
    return () => { mounted = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!activeConversation || !isSupabaseConfigured) return;
    let mounted = true;
    void listMessages(activeConversation).then((rows) => {
      if (mounted) setChatMessages(rows);
      return markConversationRead(activeConversation);
    }).then(() => refreshInbox()).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : 'Could not load this conversation.');
    });
    const unsubscribe = subscribeToMessages(activeConversation, (message) => {
      setChatMessages((current) => current.some((row) => row.id === message.id) ? current : [...current, message]);
      void markConversationRead(activeConversation).then(() => refreshInbox());
    });
    return () => { mounted = false; unsubscribe(); };
  }, [activeConversation, chatOpen]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightbox(null);
      if (event.key === 'ArrowRight') setLightbox((current) => current ? { ...current, index: (current.index + 1) % current.photos.length } : null);
      if (event.key === 'ArrowLeft') setLightbox((current) => current ? { ...current, index: (current.index - 1 + current.photos.length) % current.photos.length } : null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  useEffect(() => {
    if (!session || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.ready.then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => setPushEnabled(Boolean(subscription)))
      .catch(() => setPushEnabled(false));
  }, [session]);

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter((item) => {
      const matchesFilter = activeFilter === 'all' || item.status === activeFilter;
      const matchesSearch = !query || [item.title, item.category, item.location, item.description]
        .some((value) => value.toLowerCase().includes(query));
      return matchesFilter && matchesSearch;
    });
  }, [activeFilter, items, search]);
  const unreadMessageCount = inboxThreads.reduce((total, thread) => total + Number(thread.unread_count || 0), 0);

  async function handleCreateReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const status = form.get('status') as ItemStatus;
    const title = String(form.get('title') || '').trim();
    const description = String(form.get('description') || '').trim();
    const location = String(form.get('location') || '').trim();
    const category = String(form.get('category') || 'Other');
    const date = String(form.get('date') || '');
    const handedToSecurity = status === 'found' && form.get('handedToSecurity') === 'on';
    try {
      let created: Item;
      if (isSupabaseConfigured) {
        if (!session) throw new Error('Please sign in before posting a report.');
        created = await createItem({
          status, title, category, location, occurred_at: date || null, description,
          handed_to_security: handedToSecurity, photos,
        }, session.user.id) as Item;
      } else {
        const photoData = await Promise.all(photos.map(fileToDataUrl));
        created = {
          id: Date.now(), status, title, category, location,
          date: date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Date not provided',
          description, color: 'cream', symbol: status === 'lost' ? '⌕' : '✳',
          heldBySecurity: handedToSecurity, photos: photoData,
        };
        setItems((current) => [created, ...current]);
      }
      setActiveFilter('all');
      setSearch('');
      setReportOpen(false);
      setPhotos([]);
      setReportStatus('lost');
      setNotice(isSupabaseConfigured ? 'Your report is now on the campus board.' : 'Report added to this demo view. It is not yet stored or visible to other people.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The report could not be saved.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  function openReportForm() {
    if (isSupabaseConfigured && !session) {
      setAuthMode('sign-in');
      setAccountOpen(true);
      return;
    }
    setReportStatus('lost');
    setPhotos([]);
    setReportOpen(true);
  }

  async function handleMessage(item: Item) {
    if (!signedIn) {
      setAuthMode('sign-in');
      setAccountOpen(true);
      return;
    }
    if (!isSupabaseConfigured) {
      setNotice('Messaging is available after the Supabase project is configured.');
      window.setTimeout(() => setNotice(''), 4000);
      return;
    }
    setBusy(true);
    try {
      const conversationId = await startConversation(String(item.id));
      setActiveConversation(conversationId);
      setChatOpen(true);
      await refreshInbox();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not start a conversation.');
      window.setTimeout(() => setNotice(''), 5000);
    } finally {
      setBusy(false);
    }
  }

  async function refreshInbox() {
    if (!isSupabaseConfigured || !session) return;
    try { setInboxThreads(sortInbox(await listInboxThreads())); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not refresh your inbox.'); }
  }

  async function openInbox() {
    if (!signedIn) {
      setAuthMode('sign-in');
      setAccountOpen(true);
      return;
    }
    setActiveConversation(null);
    setChatMessages([]);
    setChatOpen(true);
    await refreshInbox();
  }

  async function openHelp() {
    if (!signedIn || !isSupabaseConfigured) {
      setAuthMode('sign-in');
      setAccountOpen(true);
      if (!isSupabaseConfigured) setNotice('Sign in with the connected demo account to contact the administrator.');
      return;
    }
    if (userRole === 'admin') {
      await openInbox();
      return;
    }
    setBusy(true);
    try {
      const conversationId = await startAdminSupportConversation();
      setActiveConversation(conversationId);
      setChatOpen(true);
      await refreshInbox();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not open administrator support.');
    } finally {
      setBusy(false);
    }
  }

  async function selectInboxThread(thread: InboxThread) {
    setActiveConversation(thread.conversation_id);
    setChatMessages([]);
    setMessageDraft('');
    try {
      await markConversationRead(thread.conversation_id);
      await refreshInbox();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not mark messages as read.');
    }
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') || '').trim();
    const password = String(form.get('password') || '');
    setBusy(true);
    try {
      if (isSupabaseConfigured) {
        if (!isAllowedPilotEmail(email)) throw new Error('Use an approved TUT email address for this pilot.');
        if (authMode === 'sign-up') {
          const { data, error } = await signUp(email, password, String(form.get('display_name') || ''));
          if (error) throw error;
          if (data.session) {
            setAccountOpen(false);
            setNotice('Account created and signed in.');
          } else {
            setPendingEmail(email.toLowerCase());
            setOtpCode('');
            setOtpEditable(false);
            setAuthMode('verify-sign-up');
            setNotice('We sent a confirmation code to your email.');
          }
        } else {
          const { error } = await signIn(email, password);
          if (error) throw error;
          setAccountOpen(false);
          setNotice('You are signed in.');
        }
      } else {
        setDemoSignedIn(true);
        setAccountOpen(false);
        setNotice('Demo sign-in complete. No account was created.');
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'We could not complete sign-in.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  async function handleVerifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = otpCode.trim();
    setBusy(true);
    try {
      const { error } = await verifySignUpOtp(pendingEmail, token);
      if (error) throw error;
      setAccountOpen(false);
      setAuthMode('sign-in');
      setPendingEmail('');
      setOtpCode('');
      setNotice('Email confirmed. Your account is ready.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'That confirmation code could not be verified.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  async function handlePasswordRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') || '').trim();
    setBusy(true);
    try {
      if (!isSupabaseConfigured) throw new Error('Password recovery is available after Supabase is configured.');
      if (!isAllowedPilotEmail(email)) throw new Error('Use the email address registered for this pilot.');
      const { error } = await requestPasswordReset(email, `${window.location.origin}/?resetPassword=true`);
      if (error) throw error;
      setAuthMode('sign-in');
      setNotice('If an account uses that address, a password reset link has been sent.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not send a password reset link.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 6000);
    }
  }

  async function handlePasswordUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get('new_password') || '');
    const confirmation = String(form.get('confirm_password') || '');
    if (password !== confirmation) {
      setNotice('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const { error } = await updatePassword(password);
      if (error) throw error;
      window.history.replaceState({}, '', window.location.pathname);
      setAccountOpen(false);
      setAuthMode('sign-in');
      setNotice('Your password has been updated. You are signed in.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update your password.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  async function refreshAdminData() {
    const [rows, requests] = await Promise.all([listAdminItems(), listPendingArchiveRequests()]);
    setAdminItems(rows as Item[]);
    setPendingArchiveRequests(requests);
  }

  async function openAdminPage() {
    setAdminOpen(true);
    setBusy(true);
    try {
      await refreshAdminData();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load the admin page.');
    } finally {
      setBusy(false);
    }
  }

  async function submitArchiveRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!archiveRequestItem) return;
    const reason = String(new FormData(event.currentTarget).get('archive_reason') || '').trim();
    setBusy(true);
    try {
      await requestItemArchive(String(archiveRequestItem.id), reason);
      const requests = session ? await listMyArchiveRequests(session.user.id) : [];
      setMyArchiveRequests(requests);
      setArchiveRequestItem(null);
      setNotice('Your archive request has been sent to an administrator.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not send the archive request.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  async function handleAdminArchive(item: Item) {
    const reason = window.prompt(`Why should “${item.title}” be archived? (5–500 characters)`);
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await adminArchiveItem(String(item.id), reason.trim());
      await refreshAdminData();
      setNotice('Post archived.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not archive this post.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  async function handleArchiveDecision(request: ArchiveRequest, approve: boolean) {
    const note = approve ? 'Owner request approved' : (window.prompt('Optional note for the poster:') || 'Request declined');
    setBusy(true);
    try {
      await resolveArchiveRequest(request.id, approve, note);
      await refreshAdminData();
      setNotice(approve ? 'Request approved and post archived.' : 'Archive request declined.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update the archive request.');
    } finally {
      setBusy(false);
      window.setTimeout(() => setNotice(''), 5000);
    }
  }

  async function handleSignOut() {
    if (isSupabaseConfigured) {
      const { error } = await signOut();
      if (error) setNotice(error.message);
    } else {
      setDemoSignedIn(false);
      setNotice('Demo session ended.');
    }
    window.setTimeout(() => setNotice(''), 4000);
  }

  async function handleSendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeConversation || !messageDraft.trim()) return;
    setBusy(true);
    try {
      const sent = await sendMessage(activeConversation, messageDraft);
      setChatMessages((current) => current.some((message) => message.id === sent.id) ? current : [...current, sent]);
      setMessageDraft('');
      await refreshInbox();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Message could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePushToggle() {
    if (!session) return;
    if (!isSupabaseConfigured || !webPushPublicKey) {
      setNotice('Push notifications need the Supabase project and VAPID public key configured first.');
      window.setTimeout(() => setNotice(''), 5000);
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setNotice('This browser does not support web push notifications.');
      window.setTimeout(() => setNotice(''), 5000);
      return;
    }
    const localDevelopmentOrigin = import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(window.location.hostname);
    if (!window.isSecureContext || (!import.meta.env.PROD && !localDevelopmentOrigin)) {
      setNotice('Push notifications need HTTPS, or localhost during development, with the app service worker installed.');
      window.setTimeout(() => setNotice(''), 5000);
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted.');
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeVapidKey(webPushPublicKey) });
      await savePushSubscription(subscription.toJSON());
      setPushEnabled(true);
      setNotice('Push notifications are enabled on this device.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not enable push notifications.');
    }
    window.setTimeout(() => setNotice(''), 5000);
  }

  async function handleDisablePush() {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await removePushSubscription(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setPushEnabled(false);
      setNotice('Push notifications are disabled on this device.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not disable push notifications.');
    }
    window.setTimeout(() => setNotice(''), 4000);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Campus Return home">
          <span className="brand-mark" aria-hidden="true"><LoopMark /></span>
          <span className="brand-copy"><strong>Campus Return</strong><small>Lost and found</small></span>
        </a>
        <div className="topbar-right">
          <span className="campus-label"><span className="campus-dot" /> Soshanguve South</span>
          {signedIn && isSupabaseConfigured && <button className="account-button inbox-button" onClick={() => void openInbox()}>Inbox{unreadMessageCount > 0 && <span className="unread-badge">{unreadMessageCount > 99 ? '99+' : unreadMessageCount}</span>}</button>}
          <button className="account-button help-button" onClick={() => void openHelp()}>{signedIn && userRole === 'admin' ? 'Support inbox' : 'Help'}</button>
          {signedIn && isSupabaseConfigured && userRole === 'admin' && <button className="account-button" onClick={() => void openAdminPage()}>Admin</button>}
          {signedIn && isSupabaseConfigured && <button className="account-button notification-button" onClick={() => void (pushEnabled ? handleDisablePush() : handlePushToggle())} title="Manage push notifications"><span className="account-icon">{pushEnabled ? '●' : '♧'}</span>{pushEnabled ? 'Alerts on' : 'Enable alerts'}</button>}
          {signedIn ? <button className="account-button" onClick={() => void handleSignOut()}><span className="account-icon">✓</span> Sign out</button> : <button className="account-button" onClick={() => { setAuthMode('sign-in'); setAccountOpen(true); }}><span className="account-icon">↗</span> Sign in</button>}
        </div>
      </header>

      {adminOpen && <section className="admin-panel" aria-labelledby="admin-title">
        <div className="admin-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> PLATFORM MANAGEMENT</div><h2 id="admin-title">Administrator page</h2><p>Review closure requests or archive any active post. Every archive action records a reason.</p></div><button className="button button-outline" onClick={() => setAdminOpen(false)}>Close admin</button></div>
        {busy && <p className="admin-empty">Loading administration records…</p>}
        {!busy && <>
          <h3>Pending archive requests <span className="admin-count">{pendingArchiveRequests.length}</span></h3>
          {pendingArchiveRequests.length ? <div className="admin-list">{pendingArchiveRequests.map((request) => {
            const requestedItem = adminItems.find((item) => String(item.id) === request.item_id);
            return <article className="admin-record" key={request.id}><div><strong>{requestedItem?.title ?? 'Post no longer available'}</strong><p>{request.reason}</p><small>Requested {new Date(request.created_at).toLocaleString()}</small></div><div className="admin-actions"><button className="button button-primary" disabled={busy} onClick={() => void handleArchiveDecision(request, true)}>Approve and archive</button><button className="button button-outline" disabled={busy} onClick={() => void handleArchiveDecision(request, false)}>Decline</button></div></article>;
          })}</div> : <p className="admin-empty">No pending owner requests.</p>}
          <h3>Active posts <span className="admin-count">{adminItems.filter((item) => item.item_state === 'active').length}</span></h3>
          <div className="admin-list">{adminItems.filter((item) => item.item_state === 'active').map((item) => <article className="admin-record" key={item.id}><div><strong>{item.title} <span className={`admin-status ${item.status}`}>{item.status}</span></strong><p>{item.location} · Posted {item.date}</p></div><button className="button button-outline" disabled={busy} onClick={() => void handleAdminArchive(item)}>Archive post</button></article>)}</div>
          <h3>Recently archived</h3>
          <div className="admin-list">{adminItems.filter((item) => item.item_state === 'archived').slice(0, 10).map((item) => <article className="admin-record" key={item.id}><div><strong>{item.title}</strong><p>{item.archive_reason || 'No reason recorded'}</p><small>{item.archived_at ? new Date(item.archived_at).toLocaleString() : 'Archived'}</small></div></article>)}</div>
        </>}
      </section>}

      <main id="top">
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-line" /> COMMUNITY LOST AND FOUND</div>
            <h1>Lost something?<br /><em>Let’s bring it back.</em></h1>
            <p className="hero-text">A shared place for our campus community to report, search, and help return belongings.</p>
            <div className="hero-actions">
              <button className="button button-primary" onClick={openReportForm}><span>＋</span> Report an item</button>
              <a className="text-link" href="#latest">Browse recent posts <span>↓</span></a>
            </div>
            <div className="hero-meta"><span className="people-icon">◎</span> For students and staff <span className="meta-divider">·</span> One campus community</div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="art-sun" />
            <div className="art-orbit orbit-one" />
            <div className="art-orbit orbit-two" />
            <div className="art-card card-back"><span className="tiny-card-line" /><span className="tiny-card-line short" /><span className="tiny-card-dot" /></div>
            <div className="art-card card-front"><span className="card-topline" /><LoopMark className="card-symbol" /><span className="card-caption">FOUND<br />TOGETHER</span></div>
            <div className="art-star star-one">✳</div><div className="art-star star-two">✦</div>
            <div className="art-caption">Small acts.<br /><strong>Big reunions.</strong></div>
          </div>
          <div className="hero-bottom-rule" />
        </section>

        <section className="how-strip" aria-label="How it works">
          <div className="how-item"><span className="how-number">01</span><div><strong>Post a report</strong><small>Share a few useful details</small></div></div>
          <span className="how-arrow">→</span>
          <div className="how-item"><span className="how-number">02</span><div><strong>Find a match</strong><small>Search campus-wide posts</small></div></div>
          <span className="how-arrow">→</span>
          <div className="how-item"><span className="how-number">03</span><div><strong>Return it safely</strong><small>Follow the approved hand-in process</small></div></div>
        </section>

        <section id="latest" className="feed-section">
          <div className="section-heading">
            <div><div className="eyebrow"><span className="eyebrow-line" /> THE CAMPUS BOARD</div><h2>Recent reports</h2></div>
            <span className="post-count">{visibleItems.length.toString().padStart(2, '0')} <span>posts</span></span>
          </div>
          <div className="feed-controls">
            <div className="filter-tabs" role="tablist" aria-label="Filter reports">
              {filters.map((filter) => <button key={filter.id} role="tab" aria-selected={activeFilter === filter.id} className={activeFilter === filter.id ? 'filter-tab active' : 'filter-tab'} onClick={() => setActiveFilter(filter.id)}>{filter.label}</button>)}
            </div>
            <label className="search-box"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search item or place" aria-label="Search item or place" /><kbd>/</kbd></label>
          </div>

          {visibleItems.length ? <div className="item-grid">
            {visibleItems.map((item) => <article className="item-card" key={item.id}>
              <div className={`item-visual ${item.color}`}>
                {item.photos?.length ? <button type="button" className="item-photo-trigger" onClick={() => setLightbox({ photos: item.photos!, index: 0, title: item.title })} aria-label={`View ${item.photos.length} photo${item.photos.length === 1 ? '' : 's'} of ${item.title}`}><img className="item-photo" src={item.photos[0]} alt={`Photo of ${item.title}`} />{item.photos.length > 1 && <span className="photo-count">{item.photos.length} photos</span>}</button> : <span className="item-symbol" aria-hidden="true">{item.symbol}</span>}
                <span className={`status-pill ${item.status}`}>{item.status === 'lost' ? 'Lost' : 'Found'}</span>
              </div>
              <div className="item-content">
                <div className="item-category">{item.category}</div>
                <h3>{item.title}</h3>
                <p className="item-poster">Posted by <strong>{item.display_name || 'Campus member'}</strong></p>
                <p className="item-description">{item.description}</p>
                <div className="item-details"><span><b>⌖</b> {item.location}</span><span><b>◷</b> {item.date}</span></div>
                {item.heldBySecurity && <div className="security-note"><span>✓</span> Finder says it was handed to Security <small>· Ask the office to verify</small></div>}
                {!(session && item.owner_id === session.user.id) && <button className="message-link" onClick={() => void handleMessage(item)}>{item.status === 'found' ? 'I think this is mine' : 'I think I can help'} <span>↗</span></button>}
                {signedIn && session && item.owner_id === session.user.id && item.item_state === 'active' && (() => {
                  const requestPending = myArchiveRequests.some((request) => request.item_id === String(item.id) && request.status === 'pending');
                  return requestPending ? <p className="request-pending">Archive request pending admin review</p> : <button className="request-archive-button" onClick={() => setArchiveRequestItem(item)}>Request post closure</button>;
                })()}
              </div>
            </article>)}
          </div> : <div className="empty-state"><span>⌕</span><h3>No reports found</h3><p>Try another search or choose a different filter.</p><button className="button button-outline" onClick={() => { setSearch(''); setActiveFilter('all'); }}>Clear filters</button></div>}
          <div className="feed-footer"><span>Showing reports for <strong>Soshanguve South</strong></span><button className="text-link" onClick={openReportForm}>Have you found something? <span>＋</span></button></div>
        </section>

        <section className="safety-band">
          <div className="safety-icon">✳</div><div><h2>A thoughtful handover matters.</h2><p>Found items should be taken to the responsible Security office. The owner will be asked to describe the item before it is returned.</p></div><span className="safety-arrow">↗</span>
        </section>
      </main>

      <footer className="site-footer"><a className="brand footer-brand" href="#top"><span className="brand-mark"><LoopMark /></span><span className="brand-copy"><strong>Campus Return</strong><small>Lost and found</small></span></a><span className="prototype-label">Student project prototype · Not an official TUT service</span><span className="footer-campus">Soshanguve South · 2026</span></footer>

      {notice && <div className="toast" role="status">{notice}</div>}

      {reportOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportOpen(false); }}>
        <section className="modal" role="dialog" aria-modal="true" aria-labelledby="report-title">
          <button className="modal-close" onClick={() => setReportOpen(false)} aria-label="Close">×</button>
          <div className="eyebrow"><span className="eyebrow-line" /> SHARE WITH CAMPUS</div><h2 id="report-title">Report an item</h2><p className="modal-intro">Add enough detail for someone to recognise it. Keep unique proof of ownership private.</p>
          <form onSubmit={handleCreateReport} className="report-form">
            <fieldset className="segmented"><legend>What happened?</legend><label><input type="radio" name="status" value="lost" checked={reportStatus === 'lost'} onChange={() => { setReportStatus('lost'); setPhotos([]); }} /><span>I lost something</span></label><label><input type="radio" name="status" value="found" checked={reportStatus === 'found'} onChange={() => setReportStatus('found')} /><span>I found something</span></label></fieldset>
            {reportStatus === 'found' && <label className="security-toggle"><input name="handedToSecurity" type="checkbox" /><span className="toggle-copy"><strong>Handed to the Security office</strong><small>Check this if you have already handed in the found item.</small></span><span className="toggle-control" aria-hidden="true" /></label>}
            <label className="field-label">Item name<input name="title" required maxLength={60} placeholder="e.g. Black headphones" /></label>
            <div className="field-row"><label className="field-label">Category<select name="category" defaultValue="Personal items"><option>Personal items</option><option>Cards</option><option>Electronics</option><option>Bags</option><option>Clothing</option><option>Books and stationery</option><option>Drinkware</option><option>Other</option></select></label><label className="field-label">Date<input name="date" type="date" /></label></div>
            <label className="field-label">Where was it lost or found?<input name="location" required maxLength={80} placeholder="A general campus area or residence" /></label>
            <label className="field-label">Description<textarea name="description" required maxLength={350} rows={3} placeholder="Describe visible features. Leave out card numbers, IDs, and private contact details." /></label>
            <div className="field-label photo-field"><span>Item photos <span className="optional-label">Optional · up to 3 images</span></span>
              <label className="photo-picker"><input type="file" accept="image/*" multiple onChange={(event) => {
                const selected = Array.from(event.currentTarget.files ?? []);
                if (selected.some((file) => !file.type.startsWith('image/'))) {
                  setNotice('Please select image files only.');
                  window.setTimeout(() => setNotice(''), 4000);
                  return;
                }
                if (selected.some((file) => file.size > 5 * 1024 * 1024)) {
                  setNotice('Each image must be 5 MB or smaller.');
                  window.setTimeout(() => setNotice(''), 4000);
                  return;
                }
                setPhotos((current) => {
                  const combined = [...current, ...selected];
                  if (combined.length > 3) {
                    setNotice('You can attach up to 3 images.');
                    window.setTimeout(() => setNotice(''), 4000);
                  }
                  return combined.slice(0, 3);
                });
                event.currentTarget.value = '';
              }} /><span className="photo-picker-icon">＋</span><span>Add photos</span></label>
              {photoPreviews.length > 0 && <div className="photo-preview-grid">{photoPreviews.map(({ file, url }, index) => <div className="photo-preview" key={`${file.name}-${index}`}><img src={url} alt={`Selected item photo ${index + 1}`} /><button type="button" onClick={() => setPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index))} aria-label={`Remove photo ${index + 1}`}>×</button></div>)}</div>}
              <small className="photo-guidance">Avoid showing names, card numbers, or other identifying details.</small>
            </div>
            <div className="form-reminder"><span>ⓘ</span> This demo does not save reports to a server. Found items should still be handed to Security.</div>
            <button className="button button-primary submit-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Add report'} <span>→</span></button>
          </form>
        </section>
      </div>}

      {accountOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAccountOpen(false); }}>
        <section className="modal account-modal" role="dialog" aria-modal="true" aria-labelledby="account-title">
          <button className="modal-close" onClick={() => setAccountOpen(false)} aria-label="Close">×</button>
          <div className="eyebrow"><span className="eyebrow-line" /> CAMPUS COMMUNITY</div><h2 id="account-title">{authMode === 'verify-sign-up' ? 'Confirm your email' : authMode === 'forgot-password' ? 'Reset your password' : authMode === 'reset-password' ? 'Choose a new password' : authMode === 'sign-up' ? 'Create your account' : 'Sign in to connect'}</h2><p className="modal-intro">{authMode === 'verify-sign-up' ? `Enter the one-time code sent to ${pendingEmail}.` : authMode === 'forgot-password' ? 'Enter the email address for your account. We’ll send a secure reset link if it is registered.' : authMode === 'reset-password' ? 'Choose a new password for your Campus Return account.' : isSupabaseConfigured ? 'Use your campus email to create an account or sign in.' : 'Backend setup is not connected yet. Demo mode does not create a real account.'}</p>
          {authMode === 'verify-sign-up' ? <form autoComplete="off" onSubmit={handleVerifyOtp} className="report-form"><label className="field-label">Email confirmation code<input name="signup_verification_pin" type="text" inputMode="numeric" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} readOnly={!otpEditable} onFocus={() => setOtpEditable(true)} value={otpCode} onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, '').slice(0, 8))} pattern="([0-9]{6}|[0-9]{8})" maxLength={8} required placeholder="Enter the 6- or 8-digit code from your email" data-1p-ignore="true" data-lpignore="true" /></label><button className="button button-primary submit-button" type="submit" disabled={busy || (otpCode.length !== 6 && otpCode.length !== 8)}>{busy ? 'Verifying…' : 'Confirm email'} <span>→</span></button></form>
          : authMode === 'forgot-password' ? <form onSubmit={handlePasswordRecovery} className="report-form"><label className="field-label">Email address<input name="email" type="email" autoComplete="email" required placeholder="you@tut4life.ac.za" /></label><button className="button button-primary submit-button" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'} <span>→</span></button></form>
          : authMode === 'reset-password' ? <form onSubmit={handlePasswordUpdate} className="report-form"><label className="field-label">New password<input name="new_password" type="password" autoComplete="new-password" minLength={8} required placeholder="At least 8 characters" /></label><label className="field-label">Confirm new password<input name="confirm_password" type="password" autoComplete="new-password" minLength={8} required placeholder="Enter it again" /></label><button className="button button-primary submit-button" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'} <span>→</span></button></form>
          : <form onSubmit={handleAuthSubmit} className="report-form">
            {authMode === 'sign-up' && <label className="field-label">Display name<input name="display_name" autoComplete="nickname" maxLength={60} placeholder="Nickname or name shown to campus members" /></label>}
            <label className="field-label">Email address<input name="email" type="email" autoComplete="email" required placeholder="you@tut4life.ac.za" /></label>
            <label className="field-label">Password<input name="password" type="password" autoComplete={authMode === 'sign-up' ? 'new-password' : 'current-password'} required minLength={8} placeholder="At least 8 characters" /></label>
            <button className="button button-primary submit-button" type="submit" disabled={busy}>{busy ? 'Please wait…' : authMode === 'sign-up' ? 'Create account' : isSupabaseConfigured ? 'Sign in' : 'Continue in demo'} <span>→</span></button>
          </form>}
          {isSupabaseConfigured && authMode === 'sign-in' && <button className="auth-switch" onClick={() => setAuthMode('forgot-password')}>Forgot your password?</button>}
          {isSupabaseConfigured && authMode !== 'verify-sign-up' && authMode !== 'forgot-password' && authMode !== 'reset-password' && <button className="auth-switch" onClick={() => setAuthMode(authMode === 'sign-up' ? 'sign-in' : 'sign-up')}>{authMode === 'sign-up' ? 'Already have an account? Sign in' : 'New here? Create an account'}</button>}
          {authMode === 'verify-sign-up' && <button className="auth-switch" onClick={() => { setAuthMode('sign-up'); setPendingEmail(''); setOtpCode(''); setOtpEditable(false); }}>Back to account creation</button>}
          {authMode === 'forgot-password' && <button className="auth-switch" onClick={() => setAuthMode('sign-in')}>Back to sign in</button>}
          <p className="account-footnote">Microsoft sign-in is not active; TUT approval and configuration are still required.</p>
        </section>
      </div>}

      {archiveRequestItem && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setArchiveRequestItem(null); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="archive-request-title"><button className="modal-close" onClick={() => setArchiveRequestItem(null)} aria-label="Close">×</button><div className="eyebrow"><span className="eyebrow-line" /> POST CLOSURE</div><h2 id="archive-request-title">Request closure</h2><p className="modal-intro">Tell an administrator why “{archiveRequestItem.title}” should be removed from the active campus board. It stays visible until an administrator reviews the request.</p><form className="report-form" onSubmit={(event) => void submitArchiveRequest(event)}><label className="field-label">Reason<textarea name="archive_reason" minLength={5} maxLength={500} required placeholder="For example, the item has been returned to its owner." /></label><button className="button button-primary submit-button" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send to administrator'} <span>→</span></button></form></section></div>}

      {lightbox && <div className="lightbox-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setLightbox(null); }}><section className="lightbox-dialog" role="dialog" aria-modal="true" aria-label={`Photos of ${lightbox.title}`}><button type="button" className="lightbox-close" onClick={() => setLightbox(null)} aria-label="Close photo viewer">×</button><img src={lightbox.photos[lightbox.index]} alt={`${lightbox.title}, photo ${lightbox.index + 1} of ${lightbox.photos.length}`} /><div className="lightbox-caption"><span>{lightbox.title}</span><small>{lightbox.index + 1} / {lightbox.photos.length}</small></div>{lightbox.photos.length > 1 && <><button type="button" className="lightbox-nav previous" aria-label="Previous photo" onClick={() => setLightbox((current) => current ? { ...current, index: (current.index - 1 + current.photos.length) % current.photos.length } : null)}>‹</button><button type="button" className="lightbox-nav next" aria-label="Next photo" onClick={() => setLightbox((current) => current ? { ...current, index: (current.index + 1) % current.photos.length } : null)}>›</button></>}</section></div>}

      {chatOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setChatOpen(false); }}><section className="modal chat-modal inbox-modal" role="dialog" aria-modal="true" aria-labelledby="chat-title"><button className="modal-close" onClick={() => setChatOpen(false)} aria-label="Close">×</button><div className="eyebrow"><span className="eyebrow-line" /> CAMPUS MESSAGES</div><h2 id="chat-title">Your inbox</h2><div className="inbox-layout"><aside className="inbox-thread-list" aria-label="Conversations">{inboxThreads.length ? inboxThreads.map((thread) => <button type="button" className={`inbox-thread ${activeConversation === thread.conversation_id ? 'selected' : ''}`} key={thread.conversation_id} onClick={() => void selectInboxThread(thread)}><strong>{thread.conversation_type === 'support' ? 'Help · Campus Return' : thread.item_title}</strong><span>{thread.other_display_name}</span><small>{thread.last_message_body || 'No messages yet'}</small>{thread.unread_count > 0 && <b className="thread-unread">{thread.unread_count}</b>}</button>) : <p className="inbox-empty">No conversations yet. Use Help to contact the administrator, or contact someone about another person’s post.</p>}</aside><div className="inbox-conversation">{activeConversation ? <><div className="inbox-conversation-heading"><strong>{inboxThreads.find((thread) => thread.conversation_id === activeConversation)?.conversation_type === 'support' ? 'Campus Return support' : inboxThreads.find((thread) => thread.conversation_id === activeConversation)?.item_title || 'Conversation'}</strong><small>{inboxThreads.find((thread) => thread.conversation_id === activeConversation)?.other_display_name}</small></div><p className="modal-intro">Keep identifying ownership details private. Do not share passwords, student card numbers, or one-time codes.</p><div className="chat-history">{chatMessages.length ? chatMessages.map((message) => <div className={`chat-bubble ${message.sender_id === session?.user.id ? 'mine' : ''}`} key={message.id}><strong className="message-sender">{message.sender_display_name || 'Campus member'}</strong><p>{message.body}</p><small>{new Date(message.created_at).toLocaleString()}</small></div>) : <p className="chat-empty">No messages yet. Start with a short, respectful message.</p>}</div><form className="chat-compose" onSubmit={(event) => void handleSendMessage(event)}><textarea value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} maxLength={2000} required rows={2} placeholder="Write a message…" /><button className="button button-primary" disabled={busy || !messageDraft.trim()} type="submit">Send <span>→</span></button></form></> : <div className="inbox-prompt"><span>✉</span><strong>Select a conversation</strong><p>New messages and replies will appear here.</p></div>}</div></div></section></div>}
    </div>
  );
}

export default App;
