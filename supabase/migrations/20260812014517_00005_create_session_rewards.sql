-- Create session_rewards table
create table if not exists public.session_rewards (
  id text primary key,
  session_code text not null references public.live_sessions(code) on delete cascade,
  target_participant_id text references public.session_participants(id) on delete cascade,
  kind text not null check (kind in ('xp', 'item', 'currency', 'achievement', 'resource')),
  label text not null,
  value jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Enable RLS
alter table public.session_rewards enable row level security;

-- Master can read rewards from own sessions
create policy "Master can read rewards from own sessions"
  on public.session_rewards for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = auth.uid()
    )
  );

-- Participant can read own rewards
create policy "Participant can read own rewards"
  on public.session_rewards for select
  using (target_participant_id in (
    select id from public.session_participants
    where user_id = auth.uid()
  ));

-- Service role full access
create policy "Service role full access"
  on public.session_rewards
  for all using (true) with check (true);

create index if not exists idx_session_rewards_session on public.session_rewards(session_code);
create index if not exists idx_session_rewards_participant on public.session_rewards(target_participant_id);
