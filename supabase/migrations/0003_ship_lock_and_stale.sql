-- One ship per room at a time. The ship route moves a feature from queued to
-- shipping with a conditional update; this partial unique index is the DB-level
-- status lock that makes a second concurrent Ship press fail with 23505
-- instead of starting a parallel ship.
create unique index if not exists features_one_shipping_per_room_idx
  on features (room_id)
  where status = 'shipping';

-- When the current ship started, so the state poll can reset a feature whose
-- ship function crashed mid-flight (status still 'shipping' after 3 minutes).
alter table features add column if not exists shipping_at timestamptz;
