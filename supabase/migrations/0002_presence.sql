-- Viewer presence heartbeat: one row per (room, voter). The viewer page upserts
-- seen_at on every state poll; the stage counts rows seen in the last 60 s.
create table if not exists presence (
  room_id uuid not null references rooms(id) on delete cascade,
  voter_id text not null,
  seen_at timestamptz not null default now(),
  primary key (room_id, voter_id)
);

create index if not exists presence_room_seen_idx on presence (room_id, seen_at);

-- Service role only, like every other table.
alter table presence enable row level security;
