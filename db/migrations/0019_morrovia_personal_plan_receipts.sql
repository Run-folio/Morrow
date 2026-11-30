-- Private receipts; payload text remains only on the owner's current trip.
create table if not exists morrovia_personal_plan_receipts (
  owner_id text not null references easyt_users(id) on delete cascade,
  trip_id text not null references easyt_trips(id) on delete cascade,
  command_kind text not null check (command_kind in ('creation', 'edit')),
  operation_id uuid not null,
  plan_id uuid not null,
  intent_digest text not null check (intent_digest ~ '^[0-9a-f]{64}$'),
  applied_revision timestamptz not null,
  primary key (owner_id, trip_id, command_kind, operation_id),
  check (command_kind <> 'creation' or operation_id = plan_id)
);

create index if not exists morrovia_personal_plan_edits_by_revision
  on morrovia_personal_plan_receipts (owner_id, trip_id, plan_id, applied_revision desc)
  where command_kind = 'edit';
