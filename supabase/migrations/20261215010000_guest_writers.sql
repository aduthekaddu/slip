-- Keep existing IDs for account libraries, sealed links and publish receipts.
-- Only the server can create a browser writer, which has no Auth identity.
create table slip.writers (
  id uuid primary key,
  account_id uuid unique references auth.users(id) on delete cascade,
  check (account_id is null or account_id = id)
);
insert into slip.writers(id, account_id) select id, id from auth.users;

alter table slip.shares drop constraint shares_owner_id_fkey,
  add foreign key (owner_id) references slip.writers(id);
alter table slip.publish_receipts drop constraint publish_receipts_owner_id_fkey,
  add foreign key (owner_id) references slip.writers(id);
alter table slip.publish_events drop constraint publish_events_owner_id_fkey,
  add foreign key (owner_id) references slip.writers(id);
alter table slip.upload_attempts drop constraint upload_attempts_owner_id_fkey,
  add foreign key (owner_id) references slip.writers(id);
alter table slip.staged_uploads drop constraint staged_uploads_owner_id_fkey,
  add foreign key (owner_id) references slip.writers(id);

create table slip.guest_requests (
  owner_id uuid not null references slip.writers(id),
  tried_at timestamptz not null default clock_timestamp()
);
create index guest_requests_time on slip.guest_requests(tried_at);
create index uploads_by_time on slip.upload_attempts(tried_at);
alter table slip.writers enable row level security;
alter table slip.guest_requests enable row level security;
revoke all on slip.writers, slip.guest_requests from public, anon, authenticated;
