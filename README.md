# Good Things event guestbook

This is a static GitHub Pages site backed by Supabase. Event details and guestbook notes are shared with all visitors. Host edits require a Supabase account that is explicitly authorized in `event_admins`.

## Configure Supabase

1. In the Supabase SQL Editor, run [`supabase-setup.sql`](./supabase-setup.sql).
2. Ensure the host has an account in Supabase Authentication. The site exposes sign-in only; it has no public sign-up form. Disable project-wide sign-ups only if this Supabase project is dedicated to this site.
3. Authorize the host by email, replacing the placeholder with the host's email address:

   ```sql
   insert into public.event_admins (user_id)
   select id from auth.users
   where lower(email) = lower('host@example.com')
   on conflict (user_id) do nothing;
   ```

4. In Authentication URL settings, add the deployed site URL to the allowed redirect URLs.
5. The Supabase project URL and publishable key are configured in `index.html`. The publishable key is intended for browser use; never use a service-role key in the page. The row-level security policies in the SQL script are required for safety.

The event page, notes, names, and uploaded photos are public. Anonymous visitors can add notes and upload images up to 2 MB. This setup validates fields and restricts host edits, but does not include CAPTCHA or rate limiting; add those before sharing the link widely if spam is a concern.

## Publish with GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the repository when changes are pushed to `main`.

1. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
2. Push the site to the `main` branch and wait for the Pages workflow to complete.
3. The project site URL will be `https://gich77.github.io/The-Notenest/`. Add that URL to Supabase's allowed redirect URLs.

GitHub Pages sites are public. This project is intended to use a public repository, so the HTML source and publishable Supabase key will also be visible. Never commit passwords, service-role keys, or other secrets. Private-repository Pages availability depends on the GitHub plan.
