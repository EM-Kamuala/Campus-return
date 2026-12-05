// Supabase Database Webhook -> this Edge Function -> browser Web Push.
// Configure VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY as Supabase Function secrets.
// The function is intentionally server-side: the VAPID private key must never
// appear in the Vite client bundle or in a VITE_* environment variable.
import webpush from 'npm:web-push@3.6.7';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });

  const authorization = request.headers.get('authorization');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey || authorization !== `Bearer ${serviceKey}`) {
    return new Response('Unauthorized', { status: 401, headers: corsHeaders });
  }

  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT') || 'mailto:campus-return-admin@example.invalid';
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  if (!publicKey || !privateKey || !supabaseUrl) {
    return new Response('Push sender is not configured', { status: 500, headers: corsHeaders });
  }

  try {
    const webhook = await request.json();
    const notification = webhook.record;
    if (!notification?.recipient_id) return new Response('Missing notification record', { status: 400, headers: corsHeaders });

    webpush.setVapidDetails(subject, publicKey, privateKey);
    const response = await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?user_id=eq.${notification.recipient_id}&select=id,endpoint,p256dh,auth_key`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (!response.ok) throw new Error(`Could not load subscriptions (${response.status})`);
    const subscriptions = await response.json();
    const payload = JSON.stringify({
      title: notification.title,
      body: notification.body,
      href: notification.href,
      tag: notification.id,
    });

    const outcomes = await Promise.allSettled(subscriptions.map(async (row: { endpoint: string; p256dh: string; auth_key: string }) => {
      const subscription = { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth_key } };
      await webpush.sendNotification(subscription, payload);
    }));

    const staleIds = outcomes.flatMap((outcome, index) => {
      if (outcome.status === 'fulfilled') return [];
      const statusCode = (outcome.reason as { statusCode?: number }).statusCode;
      return statusCode === 404 || statusCode === 410 ? [subscriptions[index].id] : [];
    });
    if (staleIds.length) {
      await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?id=in.(${staleIds.join(',')})`, {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
    }

    return new Response(JSON.stringify({ sent: outcomes.filter((outcome) => outcome.status === 'fulfilled').length }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown push error';
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
