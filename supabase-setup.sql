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

revoke all on public.site_admins from public, anon, authenticated;
grant select on public.animes, public.anime_episodes to anon, authenticated;
grant insert, update, delete on public.animes, public.anime_episodes to authenticated;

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
