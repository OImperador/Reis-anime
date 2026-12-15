-- Read-only preflight. Run this in the Supabase SQL Editor to verify site setup.
with checks as (
    select
        'Catalog tables and row-level security' as check_name,
        count(*) = 5 as passed,
        'Expected five public tables with RLS enabled.' as details
    from pg_class as relation
    join pg_namespace as nsp on nsp.oid = relation.relnamespace
    where nsp.nspname = 'public'
      and relation.relname in ('site_admins', 'animes', 'anime_episodes', 'profiles', 'watch_history')
      and relation.relrowsecurity

    union all

    select
        'Season and provider fields' as check_name,
        count(*) = 2 as passed,
        'anime_episodes should include season_number and provider.' as details
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'anime_episodes'
      and column_name in ('season_number', 'provider')

    union all

    select
        'Admin and history functions' as check_name,
        to_regprocedure('public.is_site_admin()') is not null
            and to_regprocedure('public.record_episode_view(uuid)') is not null
            and to_regprocedure('public.get_my_watched_anime_count()') is not null as passed,
        'Expected admin verification and watch-history RPCs.' as details

    union all

    select
        'Admin account configured' as check_name,
        exists (select 1 from public.site_admins) as passed,
        'At least one administrator must be listed; no account details are displayed.' as details

    union all

    select
        'Catalog access policies' as check_name,
        count(*) = 8 as passed,
        'Expected public-read and admin-write policies for both catalog tables.' as details
    from pg_policies
    where schemaname = 'public'
      and tablename in ('animes', 'anime_episodes')
      and policyname in (
          'Public can read animes',
          'Admins can insert animes',
          'Admins can update animes',
          'Admins can delete animes',
          'Public can read episodes',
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
