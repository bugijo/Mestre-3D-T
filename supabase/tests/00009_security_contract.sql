-- Catalog-only assertions. This script reads metadata and raises on drift; it
-- never reads application rows.
do $$
declare
  relation_name text;
  browser_role text;
  table_privilege text;
begin
  foreach relation_name in array array[
    'profiles',
    'live_sessions',
    'session_participants',
    'session_events',
    'session_rewards',
    'session_feedback'
  ] loop
    foreach browser_role in array array['anon', 'authenticated'] loop
      foreach table_privilege in array array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ] loop
        if has_table_privilege(
          browser_role,
          format('public.%I', relation_name),
          table_privilege
        ) then
          raise exception '% retains % on public.%', browser_role, table_privilege, relation_name;
        end if;
      end loop;

      if current_setting('server_version_num')::integer >= 170000
        and has_table_privilege(
          browser_role,
          format('public.%I', relation_name),
          'MAINTAIN'
        )
      then
        raise exception '% retains MAINTAIN on public.%', browser_role, relation_name;
      end if;
    end loop;

    foreach table_privilege in array array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'REFERENCES',
      'TRIGGER'
    ] loop
      if not has_table_privilege(
        'service_role',
        format('public.%I', relation_name),
        table_privilege
      ) then
        raise exception 'service_role lost % on public.%', table_privilege, relation_name;
      end if;
    end loop;

    if current_setting('server_version_num')::integer >= 170000
      and not has_table_privilege(
        'service_role',
        format('public.%I', relation_name),
        'MAINTAIN'
      )
    then
      raise exception 'service_role lost MAINTAIN on public.%', relation_name;
    end if;
  end loop;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = any (array[
        'profiles',
        'live_sessions',
        'session_participants',
        'session_events',
        'session_rewards',
        'session_feedback'
      ])
      and policyname like 'Service role manage %'
  ) then
    raise exception 'A permissive Service role manage policy still exists';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'session_events'
      and policyname = 'Master can read events from own sessions'
  ) then
    raise exception 'The duplicate legacy master event policy still exists';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'session_events'
      and policyname = 'Master reads session events'
  ) then
    raise exception 'The canonical master event policy is missing';
  end if;

  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any (array[
        'profiles',
        'live_sessions',
        'session_participants',
        'session_events',
        'session_rewards',
        'session_feedback'
      ])
      and not c.relrowsecurity
  ) then
    raise exception 'RLS is disabled on at least one runtime table';
  end if;

  if exists (
    select 1
    from pg_default_acl defaults
    join pg_namespace namespace on namespace.oid = defaults.defaclnamespace
    cross join lateral aclexplode(defaults.defaclacl) privilege
    join pg_roles grantee on grantee.oid = privilege.grantee
    where namespace.nspname = 'public'
      and defaults.defaclrole = any (
        array['postgres'::regrole, 'supabase_admin'::regrole]
      )
      and defaults.defaclobjtype = 'r'
      and grantee.rolname = any (array['anon', 'authenticated'])
      and privilege.privilege_type = any (array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'MAINTAIN',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ])
  ) then
    raise exception 'Browser-role default table privileges remain in public';
  end if;

  if exists (
    select 1
    from pg_default_acl defaults
    join pg_namespace namespace on namespace.oid = defaults.defaclnamespace
    cross join lateral aclexplode(defaults.defaclacl) privilege
    left join pg_roles grantee on grantee.oid = privilege.grantee
    where namespace.nspname = 'public'
      and defaults.defaclrole = 'supabase_admin'::regrole
      and defaults.defaclobjtype = 'S'
      and coalesce(grantee.rolname, 'PUBLIC') = any (
        array['PUBLIC', 'anon', 'authenticated']
      )
  ) then
    raise exception 'Browser-role default sequence privileges remain in public';
  end if;

  if exists (
    select 1
    from pg_default_acl defaults
    join pg_namespace namespace on namespace.oid = defaults.defaclnamespace
    cross join lateral aclexplode(defaults.defaclacl) privilege
    left join pg_roles grantee on grantee.oid = privilege.grantee
    where namespace.nspname = 'public'
      and defaults.defaclrole = 'supabase_admin'::regrole
      and defaults.defaclobjtype = 'f'
      and coalesce(grantee.rolname, 'PUBLIC') = any (
        array['PUBLIC', 'anon', 'authenticated']
      )
      and privilege.privilege_type = 'EXECUTE'
  ) then
    raise exception 'Browser-role default function EXECUTE remains in public';
  end if;

  if has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE') then
    raise exception 'Browser roles can execute public.handle_new_user()';
  end if;

  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join lateral unnest(coalesce(p.proconfig, array[]::text[])) setting
    where n.nspname = 'public'
      and p.proname = 'handle_new_user'
      and setting like 'search_path=%'
      and setting not like '%public%'
  ) then
    raise exception 'public.handle_new_user() does not pin a restricted search_path';
  end if;

  if to_regprocedure('public.rls_auto_enable()') is not null then
    if has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE')
      or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'EXECUTE') then
      raise exception 'Browser roles can execute public.rls_auto_enable()';
    end if;

    if not exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join lateral unnest(coalesce(p.proconfig, array[]::text[])) setting
      where n.nspname = 'public'
        and p.proname = 'rls_auto_enable'
        and setting like 'search_path=%'
        and setting not like '%public%'
    ) then
      raise exception 'public.rls_auto_enable() does not pin a restricted search_path';
    end if;

    if lower(pg_get_functiondef('public.rls_auto_enable()'::regprocedure)) like '%when others%' then
      raise exception 'public.rls_auto_enable() still swallows failures with WHEN OTHERS';
    end if;
  else
    raise exception 'public.rls_auto_enable() is missing';
  end if;

  if not exists (
    select 1
    from pg_event_trigger
    where evtname = 'ensure_rls'
      and evtevent = 'ddl_command_end'
      and evtenabled = 'O'
      and evttags = array['CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO']
  ) then
    raise exception 'ensure_rls event trigger is missing or has unexpected tags/state';
  end if;
end;
$$;
