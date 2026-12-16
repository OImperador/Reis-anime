-- Read-only preflight. Run this in the Supabase SQL Editor to verify site setup.
with checks as (
    select
        'Catalog tables and row-level security' as check_name,
        count(*) = 8 as passed,
        'Expected eight public tables with RLS enabled.' as details
    from pg_class as relation
    join pg_namespace as nsp on nsp.oid = relation.relnamespace
    where nsp.nspname = 'public'
      and relation.relname in (
          'site_admins', 'animes', 'anime_episodes', 'anime_season_embeds', 'profiles', 'watch_history',
          'user_favorites', 'anime_change_log'
      )
      and relation.relrowsecurity

    union all

    select
        'Publishing and playback progress fields' as check_name,
        count(*) = 6 as passed,
        'Catalog content should have publication status; watch_history should store position, duration, and completion.' as details
    from information_schema.columns
    where table_schema = 'public'
      and (
          (table_name in ('animes', 'anime_episodes', 'anime_season_embeds') and column_name = 'publication_status')
          or (table_name = 'watch_history' and column_name in ('position_seconds', 'duration_seconds', 'completed'))
      )

    union all

    select
        'EmbedMovies provider constraints' as check_name,
        count(*) = 2
            and bool_and(pg_get_constraintdef(con.oid) ilike '%embedmovies%')
            and bool_or(con.conname = 'anime_episodes_embedmovies_url_check'
                and pg_get_constraintdef(con.oid) ilike '%myembed.biz%') as passed,
        'Episode EmbedMovies links must use an approved provider domain over HTTPS.' as details
    from pg_constraint as con
    join pg_class as relation on relation.oid = con.conrelid
    join pg_namespace as nsp on nsp.oid = relation.relnamespace
    where nsp.nspname = 'public'
      and relation.relname = 'anime_episodes'
      and con.conname in (
          'anime_episodes_provider_check',
          'anime_episodes_embedmovies_url_check'
      )

    union all

    select
        'Multiple episode playback sources' as check_name,
        exists (
            select 1
            from information_schema.columns
            where table_schema = 'public'
              and table_name = 'anime_episodes'
              and column_name = 'alternate_sources'
              and is_nullable = 'NO'
        )
        and exists (
            select 1
            from pg_constraint as con
            join pg_class as relation on relation.oid = con.conrelid
            join pg_namespace as nsp on nsp.oid = relation.relnamespace
            where nsp.nspname = 'public'
              and relation.relname = 'anime_episodes'
              and con.conname = 'anime_episodes_alternate_sources_check'
              and pg_get_constraintdef(con.oid) ilike '%valid_episode_alternate_sources%'
        )
        and to_regprocedure('public.valid_episode_alternate_sources(jsonb)') is not null as passed,
        'Episodes need a validated alternate source list so viewers can select a player.' as details

    union all

    select
        'Vimeo provider constraint' as check_name,
        exists (
            select 1
            from pg_constraint as con
            join pg_class as relation on relation.oid = con.conrelid
            join pg_namespace as nsp on nsp.oid = relation.relnamespace
            where nsp.nspname = 'public'
              and relation.relname = 'anime_episodes'
              and con.conname = 'anime_episodes_vimeo_url_check'
              and pg_get_constraintdef(con.oid) ilike '%vimeo.com%'
        ) as passed,
        'Vimeo sources must reference a Vimeo video URL over HTTPS.' as details

    union all

    select
        'Season embed URL constraint' as check_name,
        exists (
            select 1
            from pg_constraint as con
            join pg_class as relation on relation.oid = con.conrelid
            join pg_namespace as nsp on nsp.oid = relation.relnamespace
            where nsp.nspname = 'public'
              and relation.relname = 'anime_season_embeds'
              and con.conname = 'anime_season_embeds_iframe_url_check'
              and pg_get_constraintdef(con.oid) ilike '%embedmovies.org%'
              and pg_get_constraintdef(con.oid) ilike '%myembed.biz%'
        ) as passed,
        'Season iframe URLs must allow both approved HTTPS domains.' as details

    union all

    select
        'Admin and history functions' as check_name,
        to_regprocedure('public.is_site_admin()') is not null
            and to_regprocedure('public.record_episode_view(uuid)') is not null
            and to_regprocedure('public.record_episode_progress(uuid,numeric,numeric)') is not null
            and to_regprocedure('public.get_my_watched_anime_count()') is not null as passed,
        'Expected admin verification, watch-history, and playback-progress RPCs.' as details

    union all

    select
        'Admin account configured' as check_name,
        exists (select 1 from public.site_admins) as passed,
        'At least one administrator must be listed; no account details are displayed.' as details

    union all

    select
        'Catalog access policies' as check_name,
        count(*) = 15 as passed,
        'Expected published-read, admin-read, and admin-write policies for the catalog, episodes, and season embeds.' as details
    from pg_policies
    where schemaname = 'public'
      and tablename in ('animes', 'anime_episodes', 'anime_season_embeds')
      and policyname in (
          'Public can read published animes',
          'Admins can read all animes',
          'Admins can insert animes',
          'Admins can update animes',
          'Admins can delete animes',
          'Public can read published episodes',
          'Admins can read all episodes',
          'Admins can insert episodes',
          'Admins can update episodes',
          'Admins can delete episodes',
          'Public can read published season embeds',
          'Admins can read all season embeds',
          'Admins can insert season embeds',
          'Admins can update season embeds',
          'Admins can delete season embeds'
      )

    union all

    select
        'Profile and history access policies' as check_name,
        count(*) = 4 as passed,
        'Expected owner-scoped profile read/write and watch-history read policies.' as details
    from pg_policies
    where schemaname = 'public'
      and policyname in (
          'Users can read their own profile',
          'Users can create their own profile',
          'Users can update their own profile',
          'Users can read their own watch history'
      )

    union all

    select
        'Favorite and audit access policies' as check_name,
        count(*) = 4 as passed,
        'Favorites must be user-scoped and the change log administrator-only.' as details
    from pg_policies
    where schemaname = 'public'
      and policyname in (
          'Users can read their own favorites',
          'Users can add their own favorites',
          'Users can remove their own favorites',
          'Admins can read anime change log'
      )

    union all

    select
        'Anime, episode, and season embed audit triggers' as check_name,
        count(*) = 3 as passed,
        'All catalog content tables should write changes to the admin audit log.' as details
    from pg_trigger
    where not tgisinternal
      and tgname in ('animes_change_log', 'anime_episodes_change_log', 'anime_season_embeds_change_log')

    union all

    select
        'Audit log schema and write restrictions' as check_name,
        (
            select count(*) = 8
            from information_schema.columns
            where table_schema = 'public'
              and table_name = 'anime_change_log'
              and column_name in (
                  'actor_user_id', 'anime_id', 'entity_type', 'entity_id',
                  'operation', 'old_data', 'new_data', 'created_at'
              )
        )
        and not has_table_privilege('anon', 'public.anime_change_log', 'SELECT')
        and not has_table_privilege('authenticated', 'public.anime_change_log', 'INSERT')
        and not has_table_privilege('authenticated', 'public.anime_change_log', 'UPDATE')
        and not has_table_privilege('authenticated', 'public.anime_change_log', 'DELETE')
        and not has_table_privilege('anon', 'public.user_favorites', 'SELECT') as passed,
        'Audit snapshots are complete, readable only through admin RLS, and not directly writable by users.' as details

    union all

    select
        'Private avatar bucket' as check_name,
        exists (
            select 1
            from storage.buckets
            where id = 'reis-anime-avatars'
              and public = false
              and file_size_limit = 3145728
              and array['image/jpeg', 'image/png', 'image/webp']::text[] <@ allowed_mime_types
        ) as passed,
        'Expected a private 3 MB bucket limited to JPG, PNG, and WebP.' as details

    union all

    select
        'Avatar access policies' as check_name,
        count(*) = 4 as passed,
        'Expected user-scoped read, insert, update, and delete policies for avatars.' as details
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname in (
          'Users read their own profile avatar',
          'Users upload their own profile avatar',
          'Users update their own profile avatar',
          'Users delete their own profile avatar'
      )
)
select check_name, passed, details
from checks
order by check_name;
