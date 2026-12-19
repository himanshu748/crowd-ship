-- Realtime room state events for Server-Sent Events.
--
-- Every distinct room state snapshot (identified by its etag) is stored once
-- with a monotonically increasing bigserial id. Clients receive state diffs
-- with `id: <n>` and resume after a reconnect with `Last-Event-ID: <n>`.
create table if not exists room_events (
  id bigserial primary key,
  room_id uuid not null references rooms(id) on delete cascade,
  etag text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists room_events_room_id_idx
  on room_events (room_id, id);

alter table room_events enable row level security;

-- Atomically record a state change: if the latest event for the room already
-- has this etag, return its id; otherwise insert a new event. The advisory
-- transaction lock serialises concurrent SSE connections in the same room so
-- they cannot insert duplicate events for one state change.
create or replace function publish_room_event(
  p_room uuid,
  p_etag text,
  p_payload jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
  v_etag text;
begin
  perform pg_advisory_xact_lock(hashtext(p_room::text)::bigint);

  select id, etag
    into v_id, v_etag
    from room_events
   where room_id = p_room
   order by id desc
   limit 1;

  if v_id is not null and v_etag = p_etag then
    return v_id;
  end if;

  insert into room_events (room_id, etag, payload)
  values (p_room, p_etag, p_payload)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function publish_room_event(uuid, text, jsonb) from public;
grant execute on function publish_room_event(uuid, text, jsonb) to service_role;
