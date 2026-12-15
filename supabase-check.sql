-- Read-only preflight. Run this in the Supabase SQL Editor to verify site setup.
with checks as (
    select
        'Catalog tables and row-level security' as check_name,
        count(*) = 7 as passed,
        'Expected seven public tables with RLS enabled.' as details
    from pg_class as relation
    join pg_namespace as nsp on nsp.oid = relation.relnamespace
    where nsp.nspname = 'public'
      and relation.relname in (
          'site_admins', 'animes', 'anime_episodes', 'profiles', 'watch_history',
          'user_favorites', 'anime_change_log'
      )
      and relation.relrowsecurity

    union all

    select
        'Publishing and playback progress fields' as check_name,
        count(*) = 5 as passed,
        'Animes and episodes should have publication status; watch_history should store position, duration, and completion.' as details
    from information_schema.columns
    where table_schema = 'public'
      and (
          (table_name in ('animes', 'anime_episodes') and column_name = 'publication_status')
          or (table_name = 'watch_history' and column_name in ('position_seconds', 'duration_seconds', 'completed'))
      )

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
        count(*) = 10 as passed,
        'Expected published-read, admin-read, and admin-write policies for both catalog tables.' as details
    from pg_policies
    where schemaname = 'public'
      and tablename in ('animes', 'anime_episodes')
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
          'Admins can delete episodes'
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
        'Anime and episode audit triggers' as check_name,
        count(*) = 2 as passed,
        'Both catalog tables should write changes to the admin audit log.' as details
    from pg_trigger
    where not tgisinternal
      and tgname in ('animes_change_log', 'anime_episodes_change_log')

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
