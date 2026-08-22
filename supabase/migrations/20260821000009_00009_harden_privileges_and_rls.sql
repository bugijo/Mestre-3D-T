-- Harden the server-only Supabase boundary.
-- Browser roles do not access these tables directly; the authoritative server
-- uses service_role and performs authorization before persistence.

-- RLS never protects TRUNCATE, and browser roles do not need schema-building
-- privileges on runtime tables.
revoke truncate, references, trigger
  on table
    public.profiles,
    public.live_sessions,
    public.session_participants,
    public.session_events,
    public.session_rewards,
    public.session_feedback
  from anon, authenticated;

-- Prevent future postgres-owned tables in public from inheriting the same
-- dangerous privileges. Existing SELECT/INSERT/UPDATE/DELETE posture is left
-- unchanged deliberately.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;

-- MAINTAIN was added in PostgreSQL 17. The audited remote exposes it, while
-- the credential-free offline harness currently runs PostgreSQL 16. Dynamic
-- SQL keeps the migration portable and still makes the remote revocation
-- mandatory whenever that privilege exists.
do $$
begin
  if current_setting('server_version_num')::integer >= 170000 then
    execute $revoke$
      revoke maintain
        on table
          public.profiles,
          public.live_sessions,
          public.session_participants,
          public.session_events,
          public.session_rewards,
          public.session_feedback
        from anon, authenticated
    $revoke$;

    execute $revoke$
      alter default privileges for role postgres in schema public
        revoke maintain on tables from anon, authenticated
    $revoke$;
  end if;
end;
$$;

-- The audited Supabase defaults also grant browser roles ALL on future
-- supabase_admin-owned objects in public. Remove those public-schema defaults
-- without changing service_role or any platform schema outside public.
alter default privileges for role supabase_admin in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke execute on functions from public, anon, authenticated;

-- These policies were created without a TO clause, which means TO PUBLIC.
-- Permissive policies combine with OR and therefore bypass every owner/audience
-- restriction as soon as a browser role receives a table CRUD grant.
drop policy if exists "Service role manage profiles" on public.profiles;
drop policy if exists "Service role manage sessions" on public.live_sessions;
drop policy if exists "Service role manage participants" on public.session_participants;
drop policy if exists "Service role manage events" on public.session_events;
drop policy if exists "Service role manage rewards" on public.session_rewards;
drop policy if exists "Service role manage feedback" on public.session_feedback;

-- Defensive cleanup for a partially applied historical baseline.
drop policy if exists "Service role full access" on public.live_sessions;
drop policy if exists "Service role full access" on public.session_participants;
drop policy if exists "Service role full access" on public.session_events;
drop policy if exists "Service role full access" on public.session_rewards;
drop policy if exists "Service role full access" on public.session_feedback;

-- 00004 and 00007 left two equivalent master SELECT policies. Keep the
-- initplan-optimized policy created by 00008.
drop policy if exists "Master can read events from own sessions" on public.session_events;

-- Trigger-only function: qualify every relation, pin an empty search_path and
-- make repeated trigger execution safe without overwriting an existing profile.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', new.email, '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Function EXECUTE is granted to PUBLIC by default. Revoking only anon and
-- authenticated is ineffective while that PUBLIC grant remains.
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Reproduce the audited installation helper with its pg_catalog-only
-- search_path, but fail closed: inability to enable RLS aborts the CREATE TABLE
-- instead of being swallowed by WHEN OTHERS.
create or replace function public.rls_auto_enable()
returns event_trigger
language plpgsql
security definer
set search_path to 'pg_catalog'
as $$
declare
  cmd record;
begin
  for cmd in
    select *
    from pg_event_trigger_ddl_commands()
    where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      and object_type in ('table', 'partitioned table')
  loop
    if cmd.schema_name is not null
      and cmd.schema_name in ('public')
      and cmd.schema_name not in ('pg_catalog', 'information_schema')
      and cmd.schema_name not like 'pg_toast%'
      and cmd.schema_name not like 'pg_temp%'
    then
      execute format(
        'alter table if exists %s enable row level security',
        cmd.object_identity
      );
      raise log 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
    else
      raise log 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)',
        cmd.object_identity,
        cmd.schema_name;
    end if;
  end loop;
end;
$$;

revoke all on function public.rls_auto_enable() from public, anon, authenticated;

-- The audited remote event trigger uses these exact tags. Recreate it so a
-- clean local reset and the remote schema converge on the same fail-closed body.
drop event trigger if exists ensure_rls;
create event trigger ensure_rls
  on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();
