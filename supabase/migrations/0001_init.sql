-- Crowd Ship initial schema

create table rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  title text not null,
  seed text not null,
  host_key_hash text not null,
  auto_ship boolean not null default false,
  live_version int not null default 0,
  created_at timestamptz not null default now()
);

create table features (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  title text not null,
  raw_text text not null,
  author text,
  voter_id text,
  status text not null default 'pending'
    check (status in ('pending','queued','shipping','shipped','failed','rejected','merged')),
  reason text,
  votes int not null default 1,
  version_n int,
  created_at timestamptz not null default now()
);

create table votes (
  feature_id uuid not null references features(id) on delete cascade,
  voter_id text not null,
  primary key (feature_id, voter_id)
);

create table versions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  n int not null,
  html text not null,
  feature_id uuid references features(id) on delete set null,
  status text not null default 'candidate'
    check (status in ('live','candidate','failed','retired')),
  created_at timestamptz not null default now(),
  unique (room_id, n)
);

create table turns (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  version_n int,
  feature_id uuid references features(id) on delete set null,
  kind text not null,
  model text,
  latency_ms int,
  output_tokens int,
  tps numeric,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);

create index features_room_status_idx on features (room_id, status);
create index versions_room_n_idx on versions (room_id, n);
create index turns_room_created_idx on turns (room_id, created_at);

-- Server-only access: RLS on, no policies.
alter table rooms enable row level security;
alter table features enable row level security;
alter table votes enable row level security;
alter table versions enable row level security;
alter table turns enable row level security;

-- Atomically record a vote and bump the feature's vote count, ignoring duplicates.
create or replace function vote(p_feature uuid, p_voter text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted int;
begin
  insert into votes (feature_id, voter_id)
  values (p_feature, p_voter)
  on conflict (feature_id, voter_id) do nothing;
  get diagnostics inserted = row_count;
  if inserted > 0 then
    update features set votes = votes + 1 where id = p_feature;
    return true;
  end if;
  return false;
end;
$$;

revoke all on function vote(uuid, text) from public;
grant execute on function vote(uuid, text) to service_role;
