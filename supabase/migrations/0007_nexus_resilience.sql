-- Nexus call observability and per-room circuit breaker.

-- Request id propagated from the API request into every model turn row.
alter table turns add column if not exists request_id text;

create table if not exists room_circuits (
  room_id uuid primary key references rooms(id) on delete cascade,
  consecutive_failures int not null default 0,
  open_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table room_circuits enable row level security;
