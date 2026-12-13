-- A receipt and its version commit together. Only the issuing receipt carries
-- ciphertext. Later edits refer to the same active link.
create table slip.publish_receipts (
    owner_id uuid not null references auth.users (id),
    request_id uuid not null,
    payload_hash bytea not null,
    share_id uuid not null,
    version integer not null,
    link_id uuid references slip.links (id),
    sealed_token bytea,
    created_at timestamptz not null default clock_timestamp(),
    primary key (owner_id, request_id),
    foreign key (share_id, version) references slip.versions (share_id, number),
    check (sealed_token is null or link_id is not null)
);
create index publish_window on slip.publish_receipts (owner_id, created_at);
create unique index issued_link on slip.publish_receipts (link_id) where sealed_token is not null;
alter table slip.publish_receipts enable row level security;
