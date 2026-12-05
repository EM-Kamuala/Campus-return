import { createClient } from '@supabase/supabase-js';

const projectUrl = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// The app remains a clearly labelled demo until both public project values exist.
export const isSupabaseConfigured = Boolean(projectUrl && publishableKey);

export const supabase = isSupabaseConfigured
  ? createClient(projectUrl, publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

export const webPushPublicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY as string | undefined;

export function isAllowedPilotEmail(email: string): boolean {
  if (import.meta.env.VITE_REQUIRE_TUT_EMAIL !== 'true') return true;
  const allowedDomains = ['tut4life.ac.za', 'tut.ac.za'];
  const domain = email.trim().toLowerCase().split('@').pop();
  return Boolean(domain && allowedDomains.includes(domain));
}
