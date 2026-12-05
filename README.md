# Campus Return

A student project PWA for a campus-wide lost-and-found pilot, initially scoped to TUT Soshanguve South.

> The interface is a prototype, not an official TUT service. Until a Supabase project is configured, its records and sign-in are demo-only. Use fictional sample data only.

## Current slice

- Responsive lost-and-found feed with search and Lost / Found filters.
- Post form with the “Handed to Security” confirmation and up to three optional image attachments.
- Email/password sign-up and sign-in when the Supabase project is configured; demo mode otherwise.
- Signup email confirmation accepts six- or eight-digit OTPs.
- Item photos open in a full-screen viewer; multiple photos can be browsed with controls or arrow keys.
- Supabase-backed public reports, image storage, private conversations, and a database notification record for each new message.
- A unified inbox with private admin support threads, display names, and unread-message counts.
- Post owners can ask an administrator to close their report; only database-authorized administrators can archive posts.
- Optional browser push subscriptions with a server-side Web Push function; live delivery needs VAPID keys and a configured database webhook.
- PWA manifest, return-arrow logo, animated hero cards, and a production service worker.

## Technology choices

- **React + TypeScript** render the interface and share typed data structures.
- **Vite** runs the local development server and prepares production assets.
- **Supabase Auth** handles accounts; **Postgres** stores relational records; **Storage** stores item photos; **Realtime** refreshes reports and private chats.
- A **Supabase Edge Function** sends Web Push. Push secrets remain server-side.

## Run locally

Install a current Node.js LTS release, then from this folder run:

```sh
npm install
npm run dev
```

Vite prints the local URL to open in a browser. For a production build, run `npm run build` and preview it with `npm run preview`.

## Connect an approved Supabase project

1. Create or select a Supabase project only after TUT approves the provider and data-processing arrangement for the pilot.
2. Apply `supabase/migrations/202612030001_campus_return_core.sql` using the Supabase CLI or SQL editor. Review the policies with the TUT technical contact before real records are added.
3. Apply `supabase/migrations/202612050001_admin_archive_requests.sql` after the core migration. This adds owner archive requests, admin-only archive actions, and role checks enforced in Postgres.
4. Apply `supabase/migrations/202612050002_inbox_display_names_support.sql` after the admin migration. This adds admin support conversations, shared inbox summaries, display-name lookups, and read-state operations.
5. Copy `.env.example` to `.env.local` and add the project URL and publishable/anon key. Never place a service-role key in a `VITE_*` variable or client file.
6. Configure email confirmation in Supabase Auth. In **Authentication → Email Templates → Confirm signup**, use the `{{ .Token }}` variable in the message so people receive an OTP. Configure recovery redirect URLs, including the app URL with `?resetPassword=true`. Set `VITE_REQUIRE_TUT_EMAIL=true` only after TUT confirms the allowed student and staff domains.
7. Start Vite again. The feed, account forms, photo upload, inbox, admin support, and unread counts will use Supabase.

### Admin role setup

The app never promotes accounts from the browser. After the schema migration, create the admin account through normal signup and email confirmation, then use Supabase SQL Editor as a project administrator to grant the role to that account by email:

```sql
update public.profiles p
set role = 'admin'
from auth.users u
where p.id = u.id
  and lower(u.email) = lower('admin-email@example.org');
```

Replace the example with the exact administrator account address. Only trusted project administrators should run this statement. Postgres also checks the role before every archive operation.

### Password recovery email

In **Authentication → URL Configuration → Redirect URLs**, allow the local and deployed app URLs (for local Vite: `http://localhost:5173/**`). In **Authentication → Email Templates → Reset Password**, use a template containing `{{ .ConfirmationURL }}`. Supabase verifies the recovery link and returns the user to the app's `/?resetPassword=true` route so they can choose a new password.

### Enable web push delivery

The browser stores its push subscription in `public.push_subscriptions`. Generate a VAPID key pair locally with `npx --yes web-push generate-vapid-keys --json`. Put only the public key in `.env.local` as `VITE_WEB_PUSH_PUBLIC_KEY`. In **Supabase → Edge Functions → Secrets**, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (for example, a project contact `mailto:` address); the Edge Function also uses Supabase's server-injected `SUPABASE_SERVICE_ROLE_KEY`. Deploy `supabase/functions/send-web-push` and create a database webhook for inserts into `public.notifications`, authorized with the project service-role key. Never commit or share the private VAPID key or service-role key.

For signup testing, nicknames are fine as display names, but OTP confirmation requires access to the registered email inbox. Use test-only accounts and fictional item reports; do not use student numbers, real card details, or personal documents.

Push requires HTTPS (or localhost during development), an installed service worker, browser permission, and an explicit user opt-in. The notification payload intentionally excludes message text.

## Deploy on Render with a Namecheap domain

The repository includes `render.yaml` for a Render Static Site. Connect the GitHub repository to Render and create the service from the Blueprint. Render builds with `npm ci && npm run build` and publishes `dist/`.

Add these values in the Render service's environment settings before the first build. Vite embeds `VITE_*` values in the public frontend bundle, so they must contain only browser-safe values:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (the publishable/anon key only)
- `VITE_WEB_PUSH_PUBLIC_KEY`
- `VITE_REQUIRE_TUT_EMAIL` (set to `true` only if the pilot should enforce the approved TUT domains)

Never set the Supabase service-role key or VAPID private key as a `VITE_*` variable. Keep those server-side as Supabase Edge Function secrets.

After Render creates the static site, add `campusreturn.ctrl-sarl.me` under **Settings → Custom Domains** and copy the exact DNS target Render displays. In Namecheap's **Advanced DNS**, create a CNAME record with host `campusreturn` and that Render `onrender.com` target. Remove any conflicting A, AAAA, or CNAME record for the `campusreturn` host. Wait for DNS to propagate, then verify the domain in Render; Render provisions HTTPS for the custom domain.

After HTTPS works, update Supabase **Authentication → URL Configuration**:

- Set **Site URL** to `https://campusreturn.ctrl-sarl.me`.
- Add `https://campusreturn.ctrl-sarl.me/?resetPassword=true` and `https://campusreturn.ctrl-sarl.me/` to **Redirect URLs**.
- Keep `http://localhost:5173/**` in the redirect allow list for local development.

The password recovery code uses the current browser origin when it requests a reset link, so it will return users to the deployed host after deployment. For web push, set the Supabase Edge Function secret `VAPID_SUBJECT` to `https://campusreturn.ctrl-sarl.me` (or a real monitored `mailto:` contact). The same key pair must be used in Render's public `VITE_WEB_PUSH_PUBLIC_KEY` and Supabase's `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` secrets. After changing a Render environment variable, trigger a new deploy because Vite reads these values at build time.

## Suggested learning path

1. Explore `src/App.tsx`: React state and event handlers connect user actions to the screens.
2. Explore `src/lib/backend.ts`: each function is a small API operation and maps database rows into UI data.
3. Review the SQL migration: tables represent reports, conversations, messages, and notification subscriptions; row-level security controls access.
4. Follow an image upload from the form to Supabase Storage and back to a report card.
5. Review the Edge Function to see how server-side push delivery avoids exposing private keys.

## Privacy and pilot boundaries

- Do not use real student cards, identity documents, or personal data as sample content.
- Keep distinguishing ownership details out of public reports.
- Photos are publicly viewable in this initial schema. Do not upload sensitive documents or faces; TUT should review this choice before a live pilot.
- Do not deploy this prototype as an operational service or imply TUT endorsement without the required institutional approvals.
- Security retains responsibility for physical custody and verifying claimants unless TUT formally changes that process.

## License

Campus Return is released under the MIT License. See [LICENSE](LICENSE).
