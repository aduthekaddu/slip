alter table slip.versions add column format text not null default 'plain' check (format in ('plain','markdown'));
alter table slip.shares
  add column expires_at timestamptz,
  add column revoked_at timestamptz,
  add column deleted_at timestamptz,
  add column policy_revision integer not null default 0 check (policy_revision >= 0);
create index owner_library on slip.shares(owner_id,slug) where deleted_at is null;

create function slip.policy_now() returns timestamptz language sql stable as $$
  select statement_timestamp()
$$;
create function slip.enabled(s slip.shares) returns boolean language sql stable as $$
  select s.deleted_at is null and s.revoked_at is null and (s.expires_at is null or slip.policy_now() < s.expires_at)
$$;

alter table slip.links drop constraint links_share_id_key,
  add column retired_at timestamptz, add column sealed_token bytea;
create unique index current_link on slip.links(share_id) where retired_at is null;
update slip.links l set sealed_token = r.sealed_token
from slip.publish_receipts r join slip.shares s on s.id=r.share_id and s.owner_id=r.owner_id
where r.link_id=l.id and l.share_id=s.id and r.sealed_token is not null;

alter table slip.publish_receipts add column destination text;
update slip.publish_receipts set destination = case when link_id is null then 'public' else 'link' end;
alter table slip.publish_receipts alter column destination set not null,
  add check (destination in ('public','link','disabled') and (destination='link')=(link_id is not null));
create index receipts_by_share on slip.publish_receipts(share_id);

-- The server upgrade fills the keyed claims and makes them mandatory before traffic resumes.
create table slip.slug_reservations (
  slug text primary key,
  claim_key bytea unique check (octet_length(claim_key)=32)
);
insert into slip.slug_reservations(slug) select slug from slip.shares;
alter table slip.shares add constraint reserved_slug foreign key(slug) references slip.slug_reservations(slug);

create table slip.publish_events (
  owner_id uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp()
);
create index events_by_owner on slip.publish_events(owner_id,created_at);
create index events_by_time on slip.publish_events(created_at);
create table slip.upgrades (name text primary key);
alter table slip.slug_reservations enable row level security;
alter table slip.publish_events enable row level security;
alter table slip.upgrades enable row level security;
revoke all on all tables in schema slip from public, anon, authenticated;
revoke all on all functions in schema slip from public, anon, authenticated;
