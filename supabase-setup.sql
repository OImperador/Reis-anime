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
    publication_status text not null default 'draft',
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
    alternate_sources jsonb not null default '[]'::jsonb,
    publication_status text not null default 'draft',
    created_at timestamptz not null default now(),
    unique (anime_id, season_number, episode_number)
);

create table if not exists public.anime_season_embeds (
    id uuid primary key default gen_random_uuid(),
    anime_id uuid not null references public.animes(id) on delete cascade,
    season_number integer not null check (season_number > 0),
    iframe_url text not null check (iframe_url ~* '^https://([a-z0-9-]+\.)*(embedmovies\.org|myembed\.biz)(/|[?#]|$)'),
    publication_status text not null default 'draft',
    created_at timestamptz not null default now(),
    unique (anime_id, season_number),
    check (publication_status in ('draft', 'published'))
);

alter table public.anime_season_embeds drop constraint if exists anime_season_embeds_iframe_url_check;
alter table public.anime_season_embeds add constraint anime_season_embeds_iframe_url_check
    check (iframe_url ~* '^https://([a-z0-9-]+\.)*(embedmovies\.org|myembed\.biz)(/|[?#]|$)');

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
    position_seconds numeric(10, 3) not null default 0,
    duration_seconds numeric(10, 3),
    completed boolean not null default false,
    primary key (user_id, episode_id)
);

create table if not exists public.user_favorites (
    user_id uuid not null references auth.users(id) on delete cascade,
    anime_id uuid not null references public.animes(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (user_id, anime_id)
);

create table if not exists public.anime_change_log (
    id bigint generated always as identity primary key,
    actor_user_id uuid references auth.users(id) on delete set null,
    anime_id uuid not null,
    entity_type text not null check (entity_type in ('anime', 'episode', 'season')),
    entity_id uuid not null,
    operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
    old_data jsonb,
    new_data jsonb,
    created_at timestamptz not null default now()
);

create index if not exists watch_history_user_last_watched_idx
    on public.watch_history (user_id, last_watched_at desc);
create index if not exists user_favorites_user_created_idx
    on public.user_favorites (user_id, created_at desc);
create index if not exists anime_change_log_anime_created_idx
    on public.anime_change_log (anime_id, created_at desc);

alter table public.anime_change_log drop constraint if exists anime_change_log_entity_type_check;
alter table public.anime_change_log add constraint anime_change_log_entity_type_check
    check (entity_type in ('anime', 'episode', 'season'));

alter table public.animes add column if not exists status text not null default 'completed';
alter table public.animes add column if not exists format text not null default 'TV';
alter table public.animes add column if not exists age_rating text not null default '';
alter table public.animes add column if not exists publication_status text;
alter table public.anime_episodes add column if not exists season_number integer not null default 1;
alter table public.anime_episodes add column if not exists provider text not null default 'direct';
alter table public.anime_episodes add column if not exists alternate_sources jsonb not null default '[]'::jsonb;
alter table public.anime_episodes add column if not exists publication_status text;
alter table public.watch_history add column if not exists position_seconds numeric(10, 3) not null default 0;
alter table public.watch_history add column if not exists duration_seconds numeric(10, 3);
alter table public.watch_history add column if not exists completed boolean not null default false;

update public.animes set publication_status = 'published' where publication_status is null;
update public.anime_episodes set publication_status = 'published' where publication_status is null;
alter table public.animes alter column publication_status set default 'draft';
alter table public.animes alter column publication_status set not null;
alter table public.anime_episodes alter column publication_status set default 'draft';
alter table public.anime_episodes alter column publication_status set not null;

alter table public.anime_episodes drop constraint if exists anime_episodes_anime_id_episode_number_key;
alter table public.anime_episodes drop constraint if exists anime_episodes_anime_id_season_number_episode_number_key;
alter table public.anime_episodes add constraint anime_episodes_anime_id_season_number_episode_number_key
    unique (anime_id, season_number, episode_number);
alter table public.anime_episodes drop constraint if exists anime_episodes_season_number_check;
alter table public.anime_episodes add constraint anime_episodes_season_number_check
    check (season_number > 0);

create or replace function public.valid_episode_alternate_sources(source_list jsonb)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
    source_item jsonb;
    source_provider text;
    source_url text;
begin
    if jsonb_typeof(source_list) is distinct from 'array' then
        return false;
    end if;

    for source_item in
        select item.value from jsonb_array_elements(source_list) as item(value)
    loop
        if jsonb_typeof(source_item) is distinct from 'object' then
            return false;
        end if;
        source_provider := source_item ->> 'provider';
        source_url := source_item ->> 'video_url';
        if source_provider is null
            or source_provider not in ('direct', 'google_drive', 'vimeo', 'embedmovies')
            or source_url is null
            or source_url !~* '^https://'
        then
            return false;
        end if;
        if source_provider = 'google_drive'
            and source_url !~* '^https://drive\.google\.com/'
        then
            return false;
        end if;
        if source_provider = 'vimeo'
            and source_url !~* '^https://(www\.)?vimeo\.com/[0-9]+(/|[?#]|$)|^https://player\.vimeo\.com/video/[0-9]+(/|[?#]|$)'
        then
            return false;
        end if;
        if source_provider = 'embedmovies'
            and source_url !~* '^https://([a-z0-9-]+\.)*(embedmovies\.org|myembed\.biz)(/|[?#]|$)'
        then
            return false;
        end if;
    end loop;

    return true;
end;
$$;

alter table public.anime_episodes drop constraint if exists anime_episodes_alternate_sources_check;
alter table public.anime_episodes add constraint anime_episodes_alternate_sources_check
    check (public.valid_episode_alternate_sources(alternate_sources));

alter table public.anime_episodes drop constraint if exists anime_episodes_provider_check;
alter table public.anime_episodes add constraint anime_episodes_provider_check
    check (provider in ('direct', 'google_drive', 'embed', 'telegram', 'embedmovies', 'vimeo'));
alter table public.anime_episodes drop constraint if exists anime_episodes_embedmovies_url_check;
alter table public.anime_episodes add constraint anime_episodes_embedmovies_url_check
    check (
        provider <> 'embedmovies'
        or video_url ~* '^https://([a-z0-9-]+\.)*(embedmovies\.org|myembed\.biz)(/|[?#]|$)'
    );
alter table public.anime_episodes drop constraint if exists anime_episodes_vimeo_url_check;
alter table public.anime_episodes add constraint anime_episodes_vimeo_url_check
    check (
        provider <> 'vimeo'
        or video_url ~* '^https://(www\.)?vimeo\.com/[0-9]+(/|[?#]|$)|^https://player\.vimeo\.com/video/[0-9]+(/|[?#]|$)'
    );
alter table public.animes drop constraint if exists animes_publication_status_check;
alter table public.animes add constraint animes_publication_status_check
    check (publication_status in ('draft', 'published'));
alter table public.anime_episodes drop constraint if exists anime_episodes_publication_status_check;
alter table public.anime_episodes add constraint anime_episodes_publication_status_check
    check (publication_status in ('draft', 'published'));
alter table public.watch_history drop constraint if exists watch_history_position_seconds_check;
alter table public.watch_history add constraint watch_history_position_seconds_check
    check (position_seconds >= 0);
alter table public.watch_history drop constraint if exists watch_history_duration_seconds_check;
alter table public.watch_history add constraint watch_history_duration_seconds_check
    check (duration_seconds is null or duration_seconds >= 0);

alter table public.site_admins enable row level security;
alter table public.animes enable row level security;
alter table public.anime_episodes enable row level security;
alter table public.anime_season_embeds enable row level security;
alter table public.profiles enable row level security;
alter table public.watch_history enable row level security;
alter table public.user_favorites enable row level security;
alter table public.anime_change_log enable row level security;

revoke all on public.site_admins from public, anon, authenticated;
revoke all on public.anime_season_embeds from public, anon, authenticated;
grant select on public.animes, public.anime_episodes, public.anime_season_embeds to anon, authenticated;
grant insert, update, delete on public.animes, public.anime_episodes, public.anime_season_embeds to authenticated;
revoke all on public.profiles, public.watch_history from public, anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.watch_history to authenticated;
revoke all on public.user_favorites, public.anime_change_log from public, anon, authenticated;
grant select, insert, delete on public.user_favorites to authenticated;
grant select on public.anime_change_log to authenticated;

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
    join public.animes as anime on anime.id = episode.anime_id
    where episode.id = p_episode_id
      and (
          (episode.publication_status = 'published' and anime.publication_status = 'published')
          or public.is_site_admin()
      )
    on conflict (user_id, episode_id)
    do update set last_watched_at = excluded.last_watched_at;

    if not found then
        raise exception 'Episode not found';
    end if;
end;
$$;

revoke all on function public.record_episode_view(uuid) from public, anon;
grant execute on function public.record_episode_view(uuid) to authenticated;

create or replace function public.record_episode_progress(
    p_episode_id uuid,
    p_position_seconds numeric,
    p_duration_seconds numeric
)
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
    if p_position_seconds is null or p_position_seconds < 0
        or (p_duration_seconds is not null and p_duration_seconds < 0) then
        raise exception 'Invalid playback progress';
    end if;

    insert into public.watch_history (
        user_id, episode_id, last_watched_at, position_seconds, duration_seconds, completed
    )
    select
        viewer_id,
        episode.id,
        now(),
        case
            when p_duration_seconds > 0 then least(p_position_seconds, p_duration_seconds)
            else p_position_seconds
        end,
        nullif(p_duration_seconds, 0),
        coalesce(p_duration_seconds > 0 and p_position_seconds >= p_duration_seconds - 5, false)
    from public.anime_episodes as episode
    join public.animes as anime on anime.id = episode.anime_id
    where episode.id = p_episode_id
      and (
          (episode.publication_status = 'published' and anime.publication_status = 'published')
          or public.is_site_admin()
      )
    on conflict (user_id, episode_id)
    do update set
        last_watched_at = excluded.last_watched_at,
        position_seconds = excluded.position_seconds,
        duration_seconds = excluded.duration_seconds,
        completed = excluded.completed;

    if not found then
        raise exception 'Episode not found or unavailable';
    end if;
end;
$$;

revoke all on function public.record_episode_progress(uuid, numeric, numeric) from public, anon;
grant execute on function public.record_episode_progress(uuid, numeric, numeric) to authenticated;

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

create or replace function public.log_anime_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    changed_anime_id uuid;
    changed_entity_id uuid;
begin
    if tg_table_name = 'animes' then
        changed_anime_id := case when tg_op = 'DELETE' then old.id else new.id end;
        changed_entity_id := changed_anime_id;
    else
        changed_anime_id := case when tg_op = 'DELETE' then old.anime_id else new.anime_id end;
        changed_entity_id := case when tg_op = 'DELETE' then old.id else new.id end;
    end if;

    insert into public.anime_change_log (
        actor_user_id, anime_id, entity_type, entity_id, operation, old_data, new_data
    )
    values (
        auth.uid(),
        changed_anime_id,
        case
            when tg_table_name = 'animes' then 'anime'
            when tg_table_name = 'anime_episodes' then 'episode'
            else 'season'
        end,
        changed_entity_id,
        tg_op,
        case when tg_op = 'INSERT' then null else to_jsonb(old) end,
        case when tg_op = 'DELETE' then null else to_jsonb(new) end
    );

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

revoke all on function public.log_anime_change() from public, anon, authenticated;

drop trigger if exists animes_change_log on public.animes;
create trigger animes_change_log
    after insert or update or delete on public.animes
    for each row execute function public.log_anime_change();

drop trigger if exists anime_episodes_change_log on public.anime_episodes;
create trigger anime_episodes_change_log
    after insert or update or delete on public.anime_episodes
    for each row execute function public.log_anime_change();

drop trigger if exists anime_season_embeds_change_log on public.anime_season_embeds;
create trigger anime_season_embeds_change_log
    after insert or update or delete on public.anime_season_embeds
    for each row execute function public.log_anime_change();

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
drop policy if exists "Public can read published animes" on public.animes;
create policy "Public can read published animes"
    on public.animes for select
    to anon, authenticated
    using (publication_status = 'published');

drop policy if exists "Admins can read all animes" on public.animes;
create policy "Admins can read all animes"
    on public.animes for select
    to authenticated
    using (public.is_site_admin());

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
drop policy if exists "Public can read published episodes" on public.anime_episodes;
create policy "Public can read published episodes"
    on public.anime_episodes for select
    to anon, authenticated
    using (
        publication_status = 'published'
        and exists (
            select 1
            from public.animes as anime
            where anime.id = public.anime_episodes.anime_id
              and anime.publication_status = 'published'
        )
    );

drop policy if exists "Admins can read all episodes" on public.anime_episodes;
create policy "Admins can read all episodes"
    on public.anime_episodes for select
    to authenticated
    using (public.is_site_admin());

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

drop policy if exists "Public can read published season embeds" on public.anime_season_embeds;
create policy "Public can read published season embeds"
    on public.anime_season_embeds for select
    to anon, authenticated
    using (
        publication_status = 'published'
        and exists (
            select 1
            from public.animes as anime
            where anime.id = public.anime_season_embeds.anime_id
              and anime.publication_status = 'published'
        )
    );

drop policy if exists "Admins can read all season embeds" on public.anime_season_embeds;
create policy "Admins can read all season embeds"
    on public.anime_season_embeds for select
    to authenticated
    using (public.is_site_admin());

drop policy if exists "Admins can insert season embeds" on public.anime_season_embeds;
create policy "Admins can insert season embeds"
    on public.anime_season_embeds for insert
    to authenticated
    with check (public.is_site_admin());

drop policy if exists "Admins can update season embeds" on public.anime_season_embeds;
create policy "Admins can update season embeds"
    on public.anime_season_embeds for update
    to authenticated
    using (public.is_site_admin())
    with check (public.is_site_admin());

drop policy if exists "Admins can delete season embeds" on public.anime_season_embeds;
create policy "Admins can delete season embeds"
    on public.anime_season_embeds for delete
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

drop policy if exists "Users can read their own favorites" on public.user_favorites;
create policy "Users can read their own favorites"
    on public.user_favorites for select
    to authenticated
    using (user_id = auth.uid());

drop policy if exists "Users can add their own favorites" on public.user_favorites;
create policy "Users can add their own favorites"
    on public.user_favorites for insert
    to authenticated
    with check (
        user_id = auth.uid()
        and exists (
            select 1
            from public.animes as anime
            where anime.id = public.user_favorites.anime_id
              and (
                  anime.publication_status = 'published'
                  or public.is_site_admin()
              )
        )
    );

drop policy if exists "Users can remove their own favorites" on public.user_favorites;
create policy "Users can remove their own favorites"
    on public.user_favorites for delete
    to authenticated
    using (user_id = auth.uid());

drop policy if exists "Admins can read anime change log" on public.anime_change_log;
create policy "Admins can read anime change log"
    on public.anime_change_log for select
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
