-- Owner-scoped plan-choice receipts contain digests/IDs, never property text or booking details.
create table if not exists morrovia_mobile_stay_receipts (
  owner_id text not null references easyt_users(id) on delete cascade,
  trip_id text not null references easyt_trips(id) on delete cascade,
  operation_id uuid not null,
  intent_digest text not null check (intent_digest ~ '^[0-9a-f]{64}$'),
  stop_id text not null check (length(stop_id) between 1 and 190),
  stay_id text not null check (length(stay_id) between 1 and 200),
  pin_id text not null check (length(pin_id) between 1 and 300),
  effect_digest text not null check (effect_digest ~ '^[0-9a-f]{64}$'),
  applied_revision timestamptz not null,
  primary key (owner_id, trip_id, operation_id)
);
create index if not exists morrovia_mobile_stay_receipts_by_stop
  on morrovia_mobile_stay_receipts (owner_id, trip_id, stop_id, applied_revision desc);
