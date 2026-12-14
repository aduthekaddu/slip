create table slip.reports (
  share_id uuid not null,
  version integer not null,
  request_digest bytea not null check (octet_length(request_digest) = 32),
  accepted_at timestamptz not null default statement_timestamp(),
  primary key (share_id, version, request_digest),
  foreign key (share_id, version) references slip.versions (share_id, number) on delete cascade
);

alter table slip.reports enable row level security;
revoke all on slip.reports from public, anon, authenticated;
