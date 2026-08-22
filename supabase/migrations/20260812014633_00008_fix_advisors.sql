-- Revoke execute on handle_new_user (trigger-only function, not RPC)
revoke execute on function public.handle_new_user from anon, authenticated;

-- Revoke execute on rls_auto_enable if exists
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on p.pronamespace = n.oid where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    revoke execute on function public.rls_auto_enable from anon, authenticated;
  end if;
end $$;

-- Add missing index for session_feedback participant_id FK
create index if not exists idx_session_feedback_participant on public.session_feedback(participant_id);

-- Fix RLS initplan: wrap auth.uid() in select for performance
drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
  on public.profiles for select
  using ((select auth.uid()) = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles for insert
  with check ((select auth.uid()) = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  using ((select auth.uid()) = id);

-- Fix master session RLS initplan
drop policy if exists "Master can read own sessions" on public.live_sessions;
create policy "Master can read own sessions"
  on public.live_sessions for select
  using (master_user_id = (select auth.uid()));

drop policy if exists "Master can insert sessions" on public.live_sessions;
create policy "Master can insert sessions"
  on public.live_sessions for insert
  with check (master_user_id = (select auth.uid()));

drop policy if exists "Master can update own sessions" on public.live_sessions;
create policy "Master can update own sessions"
  on public.live_sessions for update
  using (master_user_id = (select auth.uid()));

-- Fix participant/session RLS initplan
drop policy if exists "Authenticated users read own participant" on public.session_participants;
create policy "Authenticated users read own participant"
  on public.session_participants for select
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = (select auth.uid())
    )
  );

-- Fix master events RLS
drop policy if exists "Master reads session events" on public.session_events;
create policy "Master reads session events"
  on public.session_events for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = (select auth.uid())
    )
  );

-- Fix rewards master RLS
drop policy if exists "Master can read rewards from own sessions" on public.session_rewards;
create policy "Master can read rewards from own sessions"
  on public.session_rewards for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = (select auth.uid())
    )
  );

-- Fix rewards participant RLS
drop policy if exists "Participant can read own rewards" on public.session_rewards;
create policy "Participant can read own rewards"
  on public.session_rewards for select
  using (target_participant_id in (
    select sp.id from public.session_participants sp
    where sp.user_id = (select auth.uid())
  ));

-- Fix feedback master RLS
drop policy if exists "Master can read feedback from own sessions" on public.session_feedback;
create policy "Master can read feedback from own sessions"
  on public.session_feedback for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = (select auth.uid())
    )
  );

-- Fix feedback participant RLS
drop policy if exists "Participant can insert own feedback" on public.session_feedback;
create policy "Participant can insert own feedback"
  on public.session_feedback for insert
  with check (participant_id in (
    select sp.id from public.session_participants sp
    where sp.user_id = (select auth.uid())
  ));
