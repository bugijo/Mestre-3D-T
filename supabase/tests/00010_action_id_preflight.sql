-- Read-only production preflight. It returns aggregates only and does not
-- expose action IDs, session codes or event payloads.
select
  count(*) = 0 as ready,
  count(*) as duplicate_groups
from (
  select 1
  from public.session_events
  group by session_code, action_id
  having count(*) > 1
) duplicates;
