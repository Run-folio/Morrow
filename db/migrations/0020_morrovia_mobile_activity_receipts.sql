-- Private exact command receipts. Keep no provider title, price, URL or ticket.
create table if not exists morrovia_mobile_activity_receipts (
  owner_id text not null references easyt_users(id) on delete cascade,
  trip_id text not null references easyt_trips(id) on delete cascade,
  operation_id uuid not null,
  intent_digest text not null check (intent_digest ~ '^[0-9a-f]{64}$'),
  idea_id text not null check (length(idea_id) between 1 and 600),
  product_id text not null check (product_id ~ '^[A-Za-z0-9_-]{1,80}$'),
  applied_revision timestamptz not null,
  primary key (owner_id, trip_id, operation_id)
);
