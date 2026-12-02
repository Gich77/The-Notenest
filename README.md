# Good Things event guestbook

The site is hosted on GitHub Pages and uses Supabase for host authentication, event data, guest codes, notes, and private photo storage. Visitors first choose an event, then enter the shared code issued by the host for that event.

## Set up Supabase

1. In Cloudflare Turnstile, create a managed widget for `gich77.github.io` and set its public site key in `TURNSTILE_SITE_KEY` in `index.html`.
2. In Supabase Dashboard → Edge Functions → Secrets, configure:
   - `TURNSTILE_SECRET_KEY` — the Turnstile secret.
   - `EVENT_CODE_SECRET` — a random secret of at least 32 bytes, used to HMAC guest codes before storage.
   - `EVENT_ACCESS_TOKEN_SECRET` — a separate random secret of at least 32 bytes, used to sign short-lived event access tokens.

   Never put these secrets or the Supabase service-role key in the repository, browser code, or chat.
3. In the Supabase SQL Editor, run [`supabase-setup.sql`](./supabase-setup.sql). It creates the multi-event schema, migrates the existing event and its notes, removes anonymous database reads, and makes the photo bucket private. Existing guestbook photos remain associated with the migrated event. If the multi-event setup is already installed, run the updated SQL again to add event appearance settings.
   For an existing installation moving from individual guest codes to one shared code, run this once to invalidate all previously issued codes:

   ```sql
   update public.event_guest_codes
   set revoked_at = now()
   where revoked_at is null;
   ```

   After deployment, create a new shared code from Host tools when you are ready to invite guests.
4. Deploy the Edge Functions from the repository root:

   ```sh
   supabase login
   supabase functions deploy list-events --project-ref xzwrvhatxxdnjodnlgsb
   supabase functions deploy verify-event-code --project-ref xzwrvhatxxdnjodnlgsb
   supabase functions deploy get-event-content --project-ref xzwrvhatxxdnjodnlgsb
   supabase functions deploy manage-guest-codes --project-ref xzwrvhatxxdnjodnlgsb
   supabase functions deploy manage-event-poster --project-ref xzwrvhatxxdnjodnlgsb
   supabase functions deploy submit-guestbook-note --project-ref xzwrvhatxxdnjodnlgsb
   ```

   These functions verify access on the server. The shared code in `supabase/functions/_shared/` is bundled with each function. The Supabase service-role key is provided to Edge Functions by Supabase and must never be copied into the page.
5. Ensure the host has an account in Supabase Authentication, then authorize that account:

   ```sql
   insert into public.event_admins (user_id)
   select id from auth.users
   where lower(email) = lower('host@example.com')
   on conflict (user_id) do nothing;
   ```

   Replace the example email with the host’s address. The site has no public sign-up form.
6. Open [`host.html`](./host.html) (the **Host tools** link on the visitor page opens it) and sign in with the authorized host account. Create an event from scratch or select an existing event to edit its honouree/name, headline, welcome message, occasion, date and time, location, WhatsApp recipient, and published status. Enter the WhatsApp recipient in international format; private congratulations open a prefilled WhatsApp message to this number, and the sender must tap **Send**.
7. For a selected event, customize its guest page with a curated colour palette and font, or enable custom colours with the required readable contrast. Optionally upload a JPG, PNG, WebP, or GIF poster (up to 2 MB); it replaces the illustration and remains in private storage. The appearance controls are saved with the event. Guests see the settings and a short-lived poster URL only after their event code is verified.
8. For a selected event, create one shared access code and give that same code to all guests. The plain code is shown only once, so copy it when created. Creating a replacement invalidates the previous code; the active code can also be revoked.
9. The project URL and public Supabase publishable key are configured in the pages. The publishable key is safe for browser use only because the SQL row-level security rules and Edge Functions enforce access.

The SQL update disables the old public-read setup. Apply the migration, deploy the Edge Functions, and publish the updated page in one planned cutover; the old page will not work correctly after the database lockdown.

## Access and privacy

The event selector publicly displays only each published event’s name and date. Event details, guestbook notes, and photos are returned only after the server verifies the event’s shared guest code. The code is reusable until it is revoked or replaced; access tokens are stored in the current browser tab and expire after 12 hours. Revoked codes stop authorizing further requests.

Code verification is rate-limited to 8 attempts per event and source IP per 10 minutes. Guestbook submissions also require Turnstile and are validated for content, timing, file type, and size; a further best-effort limit of 20 submissions per source IP per 10 minutes applies. Rate-limit records store HMACs rather than raw IP addresses and are purged after one day.

Visitors may send notes publicly or privately. Public notes and photos are stored for their selected event. Private notes are not stored; the site opens a prefilled WhatsApp message to that event’s configured host number, and the sender must tap **Send**. Photos for private messages must be attached in WhatsApp.

Visitors can choose to send a note publicly or privately. Public notes (and any attached photo) are added to the guestbook. Private notes pass through the same submission checks, then open a prefilled WhatsApp chat to the host's configured number; the visitor must review the message and tap **Send** in WhatsApp. Private message text and photos are not saved to Supabase or the guestbook. Photos can be attached directly in WhatsApp. Configure the host number with its country code in the event editor.

## Publish with GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the repository when changes are pushed to `main`.

1. In GitHub, open **Settings → Pages** and select **GitHub Actions** as the deployment source.
2. Push the site to `main` and wait for the Pages workflow to complete.
3. The public site URL is `https://gich77.github.io/The-Notenest/`. Add it to Supabase’s allowed redirect URLs.

GitHub Pages sites are public. The HTML and publishable Supabase key are visible to visitors; never commit passwords, service-role keys, or other secrets.
