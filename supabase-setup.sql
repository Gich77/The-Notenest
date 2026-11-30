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

create table if not exists public.guestbook_messages (
  id uuid primary key default gen_random_uuid(),
  author_name text not null check (char_length(btrim(author_name)) between 1 and 50),
  author_relation text not null default '' check (char_length(author_relation) <= 50),
  message_text text not null check (char_length(btrim(message_text)) between 1 and 600),
  photo_path text check (photo_path is null or (char_length(photo_path) <= 200 and photo_path like 'guestbook/%')),
  created_at timestamptz not null default now()
);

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
alter table public.guestbook_messages enable row level security;

drop policy if exists "Hosts can read their own admin record" on public.event_admins;
create policy "Hosts can read their own admin record"
  on public.event_admins for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Anyone can read the event" on public.event_settings;
create policy "Anyone can read the event"
  on public.event_settings for select to anon, authenticated
  using (true);

drop policy if exists "Hosts can create the event" on public.event_settings;
create policy "Hosts can create the event"
  on public.event_settings for insert to authenticated
  with check (public.is_event_admin());

drop policy if exists "Hosts can update the event" on public.event_settings;
create policy "Hosts can update the event"
  on public.event_settings for update to authenticated
  using (public.is_event_admin())
  with check (public.is_event_admin());

drop policy if exists "Anyone can read guestbook messages" on public.guestbook_messages;
create policy "Anyone can read guestbook messages"
  on public.guestbook_messages for select to anon, authenticated
  using (true);

drop policy if exists "Visitors can add validated guestbook messages" on public.guestbook_messages;
revoke insert on public.guestbook_messages from public, anon, authenticated;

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
grant select on public.event_settings to anon, authenticated;
grant insert, update on public.event_settings to authenticated;
grant select on public.guestbook_messages to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'guestbook-photos',
  'guestbook-photos',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone can view guestbook photos" on storage.objects;
create policy "Anyone can view guestbook photos"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'guestbook-photos');

drop policy if exists "Visitors can upload guestbook photos" on storage.objects;
