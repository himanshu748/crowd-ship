-- Data hygiene: delete rooms older than 7 days (and all their data), plus
-- indexes covering every query in the hot paths.

-- Hot-path indexes ---------------------------------------------------------

-- Room lookup by code uses the unique constraint on rooms(code).
-- purge_old_rooms scans rooms by created_at.
create index if not exists rooms_created_at_idx on rooms (created_at);

-- Queue / top-voted feature pick: room + status, votes desc, oldest first.
create index if not exists features_room_status_votes_idx
  on features (room_id, status, votes desc, created_at asc);

-- Recent ship log: room + status, newest first.
create index if not exists features_room_status_created_idx
  on features (room_id, status, created_at desc);

-- Suggestions per voter (fallback rate-limit audit).
create index if not exists features_voter_created_idx
  on features (voter_id, created_at desc);

-- Time Machine version list (room + n desc); unique(room_id, n) already
-- covers lookups by (room_id, n) and reverse scans, this keeps the ordering
-- explicit.
create index if not exists versions_room_n_desc_idx
  on versions (room_id, n desc);

-- Turns: Nexus Receipt query by version_n, repair count by feature+kind,
-- gate/build turns by feature, hourly token budget by room+created_at.
create index if not exists turns_room_version_created_idx
  on turns (room_id, version_n, created_at);

create index if not exists turns_room_feature_kind_idx
  on turns (room_id, feature_id, kind);

create index if not exists turns_room_feature_created_idx
  on turns (room_id, feature_id, created_at);

create index if not exists votes_voter_idx on votes (voter_id);

-- Cleanup function ---------------------------------------------------------

-- Delete rooms older than p_max_age (default 7 days). Child rows in features,
-- votes, versions, turns, presence, room_events and room_circuits go with them
-- via ON DELETE CASCADE. Also prunes expired idempotency keys and rate-limit
-- buckets. Returns the number of rooms deleted.
create or replace function purge_old_rooms(
  p_max_age interval default interval '7 days'
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted int;
begin
  delete from rooms where created_at < now() - p_max_age;
  get diagnostics deleted = row_count;

  delete from idempotency_keys
   where created_at < now() - interval '1 day';

  delete from rate_limits
   where window_start < now() - interval '1 day';

  return deleted;
end;
$$;

revoke all on function purge_old_rooms(interval) from public;
grant execute on function purge_old_rooms(interval) to service_role;
