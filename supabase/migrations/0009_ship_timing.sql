-- P8: record when a candidate was promoted so Ship -> live survives reloads.
alter table versions add column if not exists promoted_at timestamptz;
