# Good Things event guestbook

This is a static GitHub Pages site backed by Supabase. Event details and guestbook notes are shared with all visitors. Host edits require a Supabase account that is explicitly authorized in `event_admins`.

## Configure Supabase

1. In Cloudflare Turnstile, create a managed widget for the hostname `gich77.github.io`. Put its site key in the `TURNSTILE_SITE_KEY` constant in `index.html`.
2. In Supabase Dashboard → Edge Functions → Secrets, add the widget's secret as `TURNSTILE_SECRET_KEY`. Do not put the secret in the repository, browser code, or chat.
3. From the repository root, deploy `supabase/functions/submit-guestbook-note/index.ts` with the Supabase CLI:

   ```sh
   supabase login
   supabase functions deploy submit-guestbook-note --project-ref xzwrvhatxxdnjodnlgsb
   ```

   The accompanying [`config.toml`](./supabase/config.toml) disables JWT verification for this public function; it validates the site origin, Turnstile token, and input itself. Supabase supplies the service-role key to Edge Functions. Never copy that key into this repository or the browser.
4. In the Supabase SQL Editor, run [`supabase-setup.sql`](./supabase-setup.sql). This removes direct anonymous note inserts and photo uploads; the Edge Function must be deployed first or visitors will not be able to submit notes.
5. Ensure the host has an account in Supabase Authentication. The site exposes sign-in only; it has no public sign-up form. Disable project-wide sign-ups only if this Supabase project is dedicated to this site.
6. Authorize the host by email, replacing the placeholder with the host's email address:

   ```sql
   insert into public.event_admins (user_id)
   select id from auth.users
   where lower(email) = lower('host@example.com')
   on conflict (user_id) do nothing;
   ```

7. The Supabase project URL and publishable key are configured in `index.html`. The publishable key is intended for browser use; never use a service-role key in the page. The row-level security policies in the SQL script are required for safety.

The event page, notes, names, and uploaded photos are public. Note submissions pass through the Edge Function, which verifies Cloudflare Turnstile tokens and enforces field and image checks, a hidden honeypot, a 2.5-second minimum form time, and a best-effort limit of 20 notes per source IP per 10 minutes. Only an HMAC hash of the source IP is stored, and expired rate-limit rows are purged after one day. Turnstile adds bot protection, but no CAPTCHA can prevent all abuse.

Visitors can choose to send a note publicly or privately. Public notes (and any attached photo) are added to the guestbook. Private notes pass through the same submission checks, then open a prefilled WhatsApp chat to the host's configured number; the visitor must review the message and tap **Send** in WhatsApp. Private message text and photos are not saved to Supabase or the guestbook. Photos can be attached directly in WhatsApp. Configure the host number with its country code in the event editor.

## Publish with GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the repository when changes are pushed to `main`.

1. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
2. Push the site to the `main` branch and wait for the Pages workflow to complete.
3. The project site URL will be `https://gich77.github.io/The-Notenest/`. Add that URL to Supabase's allowed redirect URLs.

GitHub Pages sites are public. This project is intended to use a public repository, so the HTML source and publishable Supabase key will also be visible. Never commit passwords, service-role keys, or other secrets. Private-repository Pages availability depends on the GitHub plan.
