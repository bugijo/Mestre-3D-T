-- Removing this constraint reopens the cross-process replay race. Deploy the
-- server fallback/rollback before applying this file.
alter table public.session_events
  drop constraint if exists session_events_session_code_action_id_key;
