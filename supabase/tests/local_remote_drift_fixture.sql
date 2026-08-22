-- Local-only fixture reproducing the audited grants/policy drift that is not
-- encoded in 00001..00008. Never apply this file to a remote database.
grant truncate, references, trigger
  on table
    public.profiles,
    public.live_sessions,
    public.session_participants,
    public.session_events,
    public.session_rewards,
    public.session_feedback
  to anon, authenticated;

grant all privileges
  on table
    public.profiles,
    public.live_sessions,
    public.session_participants,
    public.session_events,
    public.session_rewards,
    public.session_feedback
  to service_role;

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
