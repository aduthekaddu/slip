-- Shares, their numbered versions, and link-only tokens. The app reaches this schema
-- over a direct Postgres connection; the Data API never exposes it.
create schema slip;
revoke all on schema slip from public, anon, authenticated;

create table slip.shares (
	id uuid primary key default gen_random_uuid(),
	owner_id uuid not null references auth.users (id),
	slug text not null unique
		constraint slug_format check (slug ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
	visibility text not null constraint visibility_known check (visibility in ('public', 'link')),
	current_version integer not null,
	created_at timestamptz not null default now()
);

create table slip.versions (
	share_id uuid not null references slip.shares (id),
	number integer not null check (number >= 1),
	source text not null check (char_length(source) <= 100000),
	published_at timestamptz not null default now(),
	primary key (share_id, number)
);

-- A share can never point at a version that does not exist once the transaction commits.
alter table slip.shares add constraint current_version_exists
	foreign key (id, current_version) references slip.versions (share_id, number)
	deferrable initially deferred;

-- One active link per share. Only the SHA-256 digest of the token is stored.
create table slip.links (
	id uuid primary key default gen_random_uuid(),
	share_id uuid not null unique references slip.shares (id),
	token_digest bytea not null unique,
	created_at timestamptz not null default now()
);

alter table slip.shares enable row level security;
alter table slip.versions enable row level security;
alter table slip.links enable row level security;
