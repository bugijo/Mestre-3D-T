-- BREAK-GLASS ONLY.
-- This rollback deliberately restores the insecure pre-00009 grants and
-- permissive TO PUBLIC policies. Prefer rolling the application forward.

grant truncate, references, trigger
  on table
    public.profiles,
    public.live_sessions,
    public.session_participants,
    public.session_events,
    public.session_rewards,
    public.session_feedback
  to anon, authenticated;

alter default privileges for role postgres in schema public
  grant truncate, references, trigger on tables to anon, authenticated;

do $$
begin
  if current_setting('server_version_num')::integer >= 170000 then
    execute $grant$
      grant maintain
        on table
          public.profiles,
          public.live_sessions,
          public.session_participants,
          public.session_events,
          public.session_rewards,
          public.session_feedback
        to anon, authenticated
    $grant$;

    execute $grant$
      alter default privileges for role postgres in schema public
        grant maintain on tables to anon, authenticated
    $grant$;
  end if;
end;
$$;

alter default privileges for role supabase_admin in schema public
  grant all on tables to anon, authenticated;
alter default privileges for role supabase_admin in schema public
  grant all on sequences to anon, authenticated;
alter default privileges for role supabase_admin in schema public
  grant execute on functions to public, anon, authenticated;

create policy "Service role manage profiles"
  on public.profiles for all using (true) with check (true);
create policy "Service role manage sessions"
  on public.live_sessions for all using (true) with check (true);
create policy "Service role manage participants"
  on public.session_participants for all using (true) with check (true);
create policy "Service role manage events"
  on public.session_events for all using (true) with check (true);
create policy "Service role manage rewards"
  on public.session_rewards for all using (true) with check (true);
create policy "Service role manage feedback"
  on public.session_feedback for all using (true) with check (true);

create policy "Master can read events from own sessions"
  on public.session_events for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = auth.uid()
    )
  );

-- Restore the exact 00001 function behavior and the effective privilege state
-- left by 00008 (PUBLIC can execute; direct anon/auth grants are revoked).
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', new.email));
  return new;
end;
$$ language plpgsql security definer;

alter function public.handle_new_user() reset search_path;
grant execute on function public.handle_new_user() to public;
revoke execute on function public.handle_new_user() from anon, authenticated;

-- Restore the audited pre-00009 fail-open helper exactly.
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
      begin
        execute format(
          'alter table if exists %s enable row level security',
          cmd.object_identity
        );
        raise log 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      exception
        when others then
          raise log 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      end;
    else
      raise log 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)',
        cmd.object_identity,
        cmd.schema_name;
    end if;
  end loop;
end;
$$;

grant execute on function public.rls_auto_enable() to public;
revoke execute on function public.rls_auto_enable() from anon, authenticated;

drop event trigger if exists ensure_rls;
create event trigger ensure_rls
  on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();
