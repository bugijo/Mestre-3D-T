-- Refine RLS: drop problematic policies and use proper service-role approach

-- Drop the reconnect_token policy (not practical for anonymous)
drop policy if exists "Participant can read own record" on public.session_participants;
drop policy if exists "Service role full access" on public.session_participants;

-- Recreate: only authenticated users can read their own participant records
create policy "Authenticated users read own participant"
  on public.session_participants for select
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = auth.uid()
    )
  );

-- Service role bypasses RLS entirely via supabase_service_role key
-- But we still need a "service role" policy for the server
create policy "Service role manage participants"
  on public.session_participants
  for all
  using (true)
  with check (true);

-- Drop problematic participant events policy and recreate
drop policy if exists "Participant can read relevant events" on public.session_events;
drop policy if exists "Service role full access" on public.session_events;

-- Master reads events from own sessions
create policy "Master reads session events"
  on public.session_events for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = auth.uid()
    )
  );

-- Service role manages events
create policy "Service role manage events"
  on public.session_events
  for all
  using (true)
  with check (true);

-- Rewards: drop and recreate
drop policy if exists "Service role full access" on public.session_rewards;

create policy "Service role manage rewards"
  on public.session_rewards
  for all
  using (true)
  with check (true);

-- Feedback: drop and recreate  
drop policy if exists "Service role full access" on public.session_feedback;

create policy "Service role manage feedback"
  on public.session_feedback
  for all
  using (true)
  with check (true);

-- Live sessions: drop and recreate service role policy
drop policy if exists "Service role full access" on public.live_sessions;

create policy "Service role manage sessions"
  on public.live_sessions
  for all
  using (true)
  with check (true);
