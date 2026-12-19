-- Postgres-backed rate limits and idempotency keys.

create table if not exists rate_limits (
  scope text not null,
  subject text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (scope, subject, window_start)
);

alter table rate_limits enable row level security;

-- Fixed-window rate limit counter. Returns one row: allowed + retry_after
-- seconds (0 when allowed). Denied calls do not increment the counter.
create or replace function consume_rate_limit(
  p_scope text,
  p_subject text,
  p_limit int,
  p_window_seconds int
)
returns table (allowed boolean, retry_after int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz;
  v_count int;
  v_retry int;
begin
  if p_limit <= 0 or p_window_seconds <= 0 then
    return query select false, greatest(1, p_window_seconds);
    return;
  end if;

  v_window := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into rate_limits (scope, subject, window_start, count)
  values (p_scope, p_subject, v_window, 1)
  on conflict (scope, subject, window_start)
  do update set count = rate_limits.count + 1
  where rate_limits.count < p_limit
  returning count into v_count;

  if v_count is null then
    v_retry := greatest(
      1,
      ceil(extract(epoch from (
        v_window + make_interval(secs => p_window_seconds) - now()
      )))::int
    );
    return query select false, v_retry;
  else
    return query select true, 0;
  end if;
end;
$$;

revoke all on function consume_rate_limit(text, text, int, int) from public;
grant execute on function consume_rate_limit(text, text, int, int) to service_role;

-- Idempotency keys for POST /features and POST /ship (10 minute window).
create table if not exists idempotency_keys (
  scope text not null,
  idem_key text not null,
  status text not null default 'pending'
    check (status in ('pending', 'done')),
  response_status int,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (scope, idem_key)
);

create index if not exists idempotency_keys_created_idx
  on idempotency_keys (created_at);

alter table idempotency_keys enable row level security;
