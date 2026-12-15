create extension if not exists pgcrypto;

create table if not exists public.site_admins (
    user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.animes (
    id uuid primary key default gen_random_uuid(),
    title text not null check (char_length(title) between 1 and 100),
    score numeric(3, 1) not null default 0 check (score between 0 and 10),
    year integer check (year between 1900 and 2200),
    genres text[] not null default '{}',
    synopsis text not null default '',
    image_url text not null check (image_url ~* '^https?://'),
    banner_url text check (banner_url is null or banner_url ~* '^https?://'),
    status text not null default 'completed',
    format text not null default 'TV',
    age_rating text not null default '',
    created_at timestamptz not null default now()
);

create table if not exists public.anime_episodes (
    id uuid primary key default gen_random_uuid(),
    anime_id uuid not null references public.animes(id) on delete cascade,
    season_number integer not null default 1,
    episode_number integer not null check (episode_number > 0),
    title text not null default '',
    video_url text not null check (video_url ~* '^https?://'),
    provider text not null default 'direct',
    created_at timestamptz not null default now(),
    unique (anime_id, season_number, episode_number)
);

create table if not exists public.profiles (
    user_id uuid primary key references auth.users(id) on delete cascade,
    display_name text not null default '' check (char_length(display_name) <= 40),
    avatar_path text,
    updated_at timestamptz not null default now(),
    check (avatar_path is null or avatar_path = user_id::text || '/avatar')
);

create table if not exists public.watch_history (
    user_id uuid not null references auth.users(id) on delete cascade,
    episode_id uuid not null references public.anime_episodes(id) on delete cascade,
    last_watched_at timestamptz not null default now(),
    primary key (user_id, episode_id)
);

create index if not exists watch_history_user_last_watched_idx
    on public.watch_history (user_id, last_watched_at desc);

alter table public.animes add column if not exists status text not null default 'completed';
alter table public.animes add column if not exists format text not null default 'TV';
alter table public.animes add column if not exists age_rating text not null default '';
alter table public.anime_episodes add column if not exists season_number integer not null default 1;
alter table public.anime_episodes add column if not exists provider text not null default 'direct';

alter table public.anime_episodes drop constraint if exists anime_episodes_anime_id_episode_number_key;
alter table public.anime_episodes drop constraint if exists anime_episodes_anime_id_season_number_episode_number_key;
alter table public.anime_episodes add constraint anime_episodes_anime_id_season_number_episode_number_key
    unique (anime_id, season_number, episode_number);
alter table public.anime_episodes drop constraint if exists anime_episodes_season_number_check;
alter table public.anime_episodes add constraint anime_episodes_season_number_check
    check (season_number > 0);
alter table public.anime_episodes drop constraint if exists anime_episodes_provider_check;
alter table public.anime_episodes add constraint anime_episodes_provider_check
    check (provider in ('direct', 'google_drive', 'embed'));

alter table public.site_admins enable row level security;
alter table public.animes enable row level security;
alter table public.anime_episodes enable row level security;
alter table public.profiles enable row level security;
alter table public.watch_history enable row level security;

revoke all on public.site_admins from public, anon, authenticated;
grant select on public.animes, public.anime_episodes to anon, authenticated;
grant insert, update, delete on public.animes, public.anime_episodes to authenticated;
revoke all on public.profiles, public.watch_history from public, anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.watch_history to authenticated;

create or replace function public.is_site_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.site_admins
        where user_id = auth.uid()
    );
$$;

revoke all on function public.is_site_admin() from public, anon;
grant execute on function public.is_site_admin() to authenticated;

create or replace function public.record_episode_view(p_episode_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    viewer_id uuid := auth.uid();
begin
    if viewer_id is null then
        raise exception 'Authentication required';
    end if;

    insert into public.watch_history (user_id, episode_id, last_watched_at)
    select viewer_id, episode.id, now()
    from public.anime_episodes as episode
    where episode.id = p_episode_id
    on conflict (user_id, episode_id)
    do update set last_watched_at = excluded.last_watched_at;

    if not found then
        raise exception 'Episode not found';
    end if;
end;
$$;

revoke all on function public.record_episode_view(uuid) from public, anon;
grant execute on function public.record_episode_view(uuid) to authenticated;

create or replace function public.get_my_watched_anime_count()
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
    select count(distinct episode.anime_id)::integer
    from public.watch_history as history
    join public.anime_episodes as episode on episode.id = history.episode_id
    where history.user_id = auth.uid();
$$;

revoke all on function public.get_my_watched_anime_count() from public, anon;
grant execute on function public.get_my_watched_anime_count() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'reis-anime-avatars',
    'reis-anime-avatars',
    false,
    3145728,
    array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users read their own profile avatar" on storage.objects;
create policy "Users read their own profile avatar"
    on storage.objects for select
    to authenticated
    using (
        bucket_id = 'reis-anime-avatars'
        and name = auth.uid()::text || '/avatar'
    );

drop policy if exists "Users upload their own profile avatar" on storage.objects;
create policy "Users upload their own profile avatar"
    on storage.objects for insert
    to authenticated
    with check (
        bucket_id = 'reis-anime-avatars'
        and name = auth.uid()::text || '/avatar'
    );

drop policy if exists "Users update their own profile avatar" on storage.objects;
create policy "Users update their own profile avatar"
    on storage.objects for update
    to authenticated
    using (
        bucket_id = 'reis-anime-avatars'
        and name = auth.uid()::text || '/avatar'
    )
    with check (
        bucket_id = 'reis-anime-avatars'
        and name = auth.uid()::text || '/avatar'
    );

drop policy if exists "Users delete their own profile avatar" on storage.objects;
create policy "Users delete their own profile avatar"
    on storage.objects for delete
    to authenticated
    using (
        bucket_id = 'reis-anime-avatars'
        and name = auth.uid()::text || '/avatar'
    );

drop policy if exists "Public can read animes" on public.animes;
create policy "Public can read animes"
    on public.animes for select
    to anon, authenticated
    using (true);

drop policy if exists "Admins can insert animes" on public.animes;
create policy "Admins can insert animes"
    on public.animes for insert
    to authenticated
    with check (public.is_site_admin());

drop policy if exists "Admins can update animes" on public.animes;
create policy "Admins can update animes"
    on public.animes for update
    to authenticated
    using (public.is_site_admin())
    with check (public.is_site_admin());

drop policy if exists "Admins can delete animes" on public.animes;
create policy "Admins can delete animes"
    on public.animes for delete
    to authenticated
    using (public.is_site_admin());

drop policy if exists "Public can read episodes" on public.anime_episodes;
create policy "Public can read episodes"
    on public.anime_episodes for select
    to anon, authenticated
    using (true);

drop policy if exists "Admins can insert episodes" on public.anime_episodes;
create policy "Admins can insert episodes"
    on public.anime_episodes for insert
    to authenticated
    with check (public.is_site_admin());

drop policy if exists "Admins can update episodes" on public.anime_episodes;
create policy "Admins can update episodes"
    on public.anime_episodes for update
    to authenticated
    using (public.is_site_admin())
    with check (public.is_site_admin());

drop policy if exists "Admins can delete episodes" on public.anime_episodes;
create policy "Admins can delete episodes"
    on public.anime_episodes for delete
    to authenticated
    using (public.is_site_admin());

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
    on public.profiles for select
    to authenticated
    using (user_id = auth.uid());

drop policy if exists "Users can create their own profile" on public.profiles;
create policy "Users can create their own profile"
    on public.profiles for insert
    to authenticated
    with check (user_id = auth.uid());

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
    on public.profiles for update
    to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());

drop policy if exists "Users can read their own watch history" on public.watch_history;
create policy "Users can read their own watch history"
    on public.watch_history for select
    to authenticated
    using (user_id = auth.uid());

-- PASSO FINAL: substitua o valor entre aspas no WHERE pelo e-mail criado em Authentication > Users.
-- Execute o arquivo completo no SQL Editor depois de substituir o valor.
do $$
declare
    admin_user_id uuid;
begin
    select id
    into admin_user_id
    from auth.users
    where lower(email) = lower('andrereisaraujo85@gmail.com');

    if admin_user_id is null then
        raise exception 'Conta administradora nao encontrada. Crie o usuario no Supabase e confira o e-mail no SQL.';
    end if;

    insert into public.site_admins (user_id)
    values (admin_user_id)
    on conflict (user_id) do nothing;
end;
$$;
