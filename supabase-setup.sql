create table if not exists public.event_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.event_settings (
  id smallint primary key default 1 check (id = 1),
  honouree_name text not null check (char_length(btrim(honouree_name)) between 1 and 60),
  headline text not null check (char_length(btrim(headline)) between 1 and 100),
  welcome_message text not null check (char_length(btrim(welcome_message)) between 1 and 240),
  occasion text not null check (char_length(btrim(occasion)) between 1 and 80),
  event_date text not null check (char_length(btrim(event_date)) between 1 and 80),
  location text not null check (char_length(btrim(location)) between 1 and 100),
  whatsapp_number text not null default '' check (char_length(whatsapp_number) <= 20),
  updated_at timestamptz not null default now()
);

create table if not exists public.guestbook_events (
  id uuid primary key default gen_random_uuid(),
  legacy_event_id smallint unique,
  honouree_name text not null check (char_length(btrim(honouree_name)) between 1 and 60),
  headline text not null check (char_length(btrim(headline)) between 1 and 100),
  welcome_message text not null check (char_length(btrim(welcome_message)) between 1 and 240),
  occasion text not null check (char_length(btrim(occasion)) between 1 and 80),
  event_date text not null check (char_length(btrim(event_date)) between 1 and 80),
  location text not null check (char_length(btrim(location)) between 1 and 100),
  whatsapp_number text not null default '' check (char_length(whatsapp_number) <= 20),
  is_published boolean not null default true,
  theme_preset text not null default 'rose' check (theme_preset in ('rose', 'garden', 'ocean', 'sunset', 'lavender')),
  font_theme text not null default 'classic' check (font_theme in ('classic', 'modern', 'elegant', 'rounded')),
  custom_colors_enabled boolean not null default false,
  custom_background_color text check (custom_background_color is null or custom_background_color ~ '^#[0-9A-Fa-f]{6}$'),
  custom_surface_color text check (custom_surface_color is null or custom_surface_color ~ '^#[0-9A-Fa-f]{6}$'),
  custom_text_color text check (custom_text_color is null or custom_text_color ~ '^#[0-9A-Fa-f]{6}$'),
  custom_accent_color text check (custom_accent_color is null or custom_accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  poster_path text check (poster_path is null or (char_length(poster_path) <= 200 and poster_path like 'posters/%')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.guestbook_events
  add column if not exists theme_preset text not null default 'rose'
    check (theme_preset in ('rose', 'garden', 'ocean', 'sunset', 'lavender')),
  add column if not exists font_theme text not null default 'classic'
    check (font_theme in ('classic', 'modern', 'elegant', 'rounded')),
  add column if not exists custom_colors_enabled boolean not null default false,
  add column if not exists custom_background_color text
    check (custom_background_color is null or custom_background_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists custom_surface_color text
    check (custom_surface_color is null or custom_surface_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists custom_text_color text
    check (custom_text_color is null or custom_text_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists custom_accent_color text
    check (custom_accent_color is null or custom_accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column if not exists poster_path text
    check (poster_path is null or (char_length(poster_path) <= 200 and poster_path like 'posters/%'));

insert into public.guestbook_events (
  legacy_event_id, honouree_name, headline, welcome_message, occasion,
  event_date, location, whatsapp_number
)
select id, honouree_name, headline, welcome_message, occasion,
       event_date, location, whatsapp_number
from public.event_settings
where id = 1
on conflict (legacy_event_id) do nothing;

create table if not exists public.guestbook_messages (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.guestbook_events (id) on delete cascade,
  author_name text not null check (char_length(btrim(author_name)) between 1 and 50),
  author_relation text not null default '' check (char_length(author_relation) <= 50),
  message_text text not null check (char_length(btrim(message_text)) between 1 and 600),
  photo_path text check (photo_path is null or (char_length(photo_path) <= 200 and photo_path like 'guestbook/%')),
  created_at timestamptz not null default now()
);

alter table public.guestbook_messages
  add column if not exists event_id uuid references public.guestbook_events (id) on delete cascade;

update public.guestbook_messages
set event_id = (
  select id from public.guestbook_events where legacy_event_id = 1
)
where event_id is null;

do $$
begin
  if exists (select 1 from public.guestbook_messages where event_id is null) then
    raise exception 'Cannot migrate guestbook notes: create or configure the legacy event first.';
  end if;
end;
$$;

alter table public.guestbook_messages alter column event_id set not null;

create table if not exists public.event_guest_codes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.guestbook_events (id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 40),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (event_id, code_hash)
);

with active_codes as (
  select
    id,
    row_number() over (partition by event_id order by created_at desc, id desc) as active_rank
  from public.event_guest_codes
  where revoked_at is null
)
update public.event_guest_codes as codes
set revoked_at = now()
from active_codes
where codes.id = active_codes.id
  and active_codes.active_rank > 1;

create unique index if not exists event_guest_codes_one_active_per_event_idx
  on public.event_guest_codes (event_id)
  where revoked_at is null;

create or replace function public.rotate_event_guest_code(p_event_id uuid, p_code_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_code_id uuid;
begin
  if p_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid guest-code hash';
  end if;

  update public.event_guest_codes
  set revoked_at = now()
  where event_id = p_event_id
    and revoked_at is null;

  insert into public.event_guest_codes (event_id, label, code_hash)
  values (p_event_id, 'Shared event code', p_code_hash)
  returning id into new_code_id;

  return new_code_id;
end;
$$;

revoke all on function public.rotate_event_guest_code(uuid, text) from public, anon, authenticated;
grant execute on function public.rotate_event_guest_code(uuid, text) to service_role;

create or replace function public.is_event_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.event_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_event_admin() from public;
grant execute on function public.is_event_admin() to authenticated;

alter table public.event_admins enable row level security;
alter table public.event_settings enable row level security;
alter table public.guestbook_events enable row level security;
alter table public.guestbook_messages enable row level security;
alter table public.event_guest_codes enable row level security;

drop policy if exists "Hosts can read their own admin record" on public.event_admins;
create policy "Hosts can read their own admin record"
  on public.event_admins for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Anyone can read the event" on public.event_settings;
drop policy if exists "Hosts can read the legacy event" on public.event_settings;
create policy "Hosts can read the legacy event"
  on public.event_settings for select to authenticated
  using (public.is_event_admin());

drop policy if exists "Hosts can create the event" on public.event_settings;
create policy "Hosts can create the event"
  on public.event_settings for insert to authenticated
  with check (public.is_event_admin());

drop policy if exists "Hosts can update the event" on public.event_settings;
create policy "Hosts can update the event"
  on public.event_settings for update to authenticated
  using (public.is_event_admin())
  with check (public.is_event_admin());

drop policy if exists "Hosts can read events" on public.guestbook_events;
create policy "Hosts can read events"
  on public.guestbook_events for select to authenticated
  using (public.is_event_admin());

drop policy if exists "Hosts can create events" on public.guestbook_events;
create policy "Hosts can create events"
  on public.guestbook_events for insert to authenticated
  with check (public.is_event_admin());

drop policy if exists "Hosts can update events" on public.guestbook_events;
create policy "Hosts can update events"
  on public.guestbook_events for update to authenticated
  using (public.is_event_admin())
  with check (public.is_event_admin());

drop policy if exists "Hosts can delete events" on public.guestbook_events;
create policy "Hosts can delete events"
  on public.guestbook_events for delete to authenticated
  using (public.is_event_admin());

drop policy if exists "Anyone can read guestbook messages" on public.guestbook_messages;
drop policy if exists "Hosts can read guestbook messages" on public.guestbook_messages;
create policy "Hosts can read guestbook messages"
  on public.guestbook_messages for select to authenticated
  using (public.is_event_admin());

revoke all on table public.event_guest_codes from public, anon, authenticated;
grant all on table public.event_guest_codes to service_role;

create table if not exists public.event_access_rate_limits (
  event_id uuid not null references public.guestbook_events (id) on delete cascade,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null default now(),
  request_count integer not null check (request_count > 0),
  primary key (event_id, ip_hash)
);

alter table public.event_access_rate_limits enable row level security;
revoke all on table public.event_access_rate_limits from public, anon, authenticated;
grant all on table public.event_access_rate_limits to service_role;

create or replace function public.consume_event_access_attempt(p_event_id uuid, p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  current_count integer;
begin
  if p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid access-rate key';
  end if;

  delete from public.event_access_rate_limits
  where window_started_at < v_now - interval '1 day';

  insert into public.event_access_rate_limits as current_limit (
    event_id, ip_hash, window_started_at, request_count
  )
  values (p_event_id, p_ip_hash, v_now, 1)
  on conflict (event_id, ip_hash) do update
  set window_started_at = case
        when current_limit.window_started_at <= v_now - interval '10 minutes' then v_now
        else current_limit.window_started_at
      end,
      request_count = case
        when current_limit.window_started_at <= v_now - interval '10 minutes' then 1
        else current_limit.request_count + 1
      end
  returning request_count into current_count;

  return current_count <= 8;
end;
$$;

revoke all on function public.consume_event_access_attempt(uuid, text) from public, anon, authenticated;
grant execute on function public.consume_event_access_attempt(uuid, text) to service_role;

drop policy if exists "Visitors can add validated guestbook messages" on public.guestbook_messages;
revoke all on public.event_settings from public, anon;
revoke all on public.guestbook_messages from public, anon;

create table if not exists public.guestbook_rate_limits (
  ip_hash text primary key check (ip_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null default now(),
  request_count integer not null check (request_count > 0)
);

alter table public.guestbook_rate_limits enable row level security;
revoke all on table public.guestbook_rate_limits from public, anon, authenticated;
grant all on table public.guestbook_rate_limits to service_role;

create or replace function public.consume_guestbook_rate_limit(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  current_count integer;
begin
  if p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rate-limit key';
  end if;

  delete from public.guestbook_rate_limits
  where window_started_at < v_now - interval '1 day';

  insert into public.guestbook_rate_limits as current_limit (ip_hash, window_started_at, request_count)
  values (p_ip_hash, v_now, 1)
  on conflict (ip_hash) do update
  set window_started_at = case
        when current_limit.window_started_at <= v_now - interval '10 minutes' then v_now
        else current_limit.window_started_at
      end,
      request_count = case
        when current_limit.window_started_at <= v_now - interval '10 minutes' then 1
        else current_limit.request_count + 1
      end
  returning request_count into current_count;

  return current_count <= 20;
end;
$$;

revoke all on function public.consume_guestbook_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_guestbook_rate_limit(text) to service_role;

grant select on public.event_admins to authenticated;
grant select on public.event_settings to authenticated;
grant insert, update on public.event_settings to authenticated;
grant select, insert, update, delete on public.guestbook_events to authenticated;
grant select on public.guestbook_messages to authenticated;
grant all on public.guestbook_events, public.guestbook_messages to service_role;
revoke all on public.guestbook_events from public, anon;
revoke insert, update, delete on public.guestbook_messages from authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'guestbook-photos',
  'guestbook-photos',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone can view guestbook photos" on storage.objects;

drop policy if exists "Visitors can upload guestbook photos" on storage.objects;
