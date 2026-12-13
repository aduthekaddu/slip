alter table slip.links add column password_hash text,
  add column grant_revision integer not null default 0 check (grant_revision >= 0),
  add unique(share_id,id);
create table slip.link_grants (
  digest bytea primary key check(octet_length(digest)=32),
  share_id uuid not null,
  link_id uuid not null,
  grant_revision integer not null,
  expires_at timestamptz not null,
  foreign key(share_id,link_id) references slip.links(share_id,id) on delete cascade
);
create index grants_by_share on slip.link_grants(share_id);
create index grants_by_expiry on slip.link_grants(expires_at);
create table slip.unlock_attempts (
  link_id uuid not null references slip.links(id) on delete cascade,
  tried_at timestamptz not null default slip.policy_now()
);
create index attempts_by_link on slip.unlock_attempts(link_id,tried_at);
alter table slip.link_grants enable row level security;
alter table slip.unlock_attempts enable row level security;
revoke all on slip.link_grants,slip.unlock_attempts from public, anon, authenticated;
