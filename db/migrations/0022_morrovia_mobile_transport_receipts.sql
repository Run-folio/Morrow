-- Private declaration receipts, never tickets, supplier confirmations or booking details.
create table if not exists morrovia_mobile_transport_receipts (
  owner_id text not null references easyt_users(id) on delete cascade,
  trip_id text not null references easyt_trips(id) on delete cascade,
  operation_id uuid not null,
  intent_digest text not null check (intent_digest ~ '^[0-9a-f]{64}$'),
  booking_id text not null check (length(booking_id) between 1 and 260),
  effect_digest text not null check (effect_digest ~ '^[0-9a-f]{64}$'),
  applied_revision timestamptz not null,
  primary key (owner_id, trip_id, operation_id)
);
