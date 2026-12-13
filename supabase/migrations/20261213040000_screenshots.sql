create table slip.upload_attempts (
  owner_id uuid not null references auth.users(id),
  tried_at timestamptz not null default slip.policy_now()
);
create index uploads_by_owner on slip.upload_attempts(owner_id,tried_at);

create table slip.staged_uploads (
  owner_id uuid not null references auth.users(id),
  request_id uuid not null,
  file_id uuid not null,
  share_id uuid references slip.shares(id),
  base integer,
  check ((share_id is null)=(base is null)),
  object_key text not null unique,
  generation uuid not null,
  state text not null check (state in ('writing','ready')),
  lease_until timestamptz not null,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  width integer not null check(width>0),
  height integer not null check(height>0),
  bytes integer not null check(bytes between 1 and 5242880),
  mime text not null check(mime in ('image/png','image/jpeg','image/webp')),
  primary key(owner_id,request_id,file_id)
);
create index stage_lease on slip.staged_uploads(lease_until);
create index stage_share on slip.staged_uploads(share_id);

create table slip.screenshots (
  share_id uuid not null references slip.shares(id),
  id uuid not null default gen_random_uuid(),
  object_key text not null unique,
  digest text not null,
  width integer not null,
  height integer not null,
  bytes integer not null,
  mime text not null,
  primary key(share_id,id)
);
create table slip.version_images (
  share_id uuid not null,
  version integer not null,
  slot integer not null check(slot>0),
  image_id uuid not null,
  position integer not null check(position>=0),
  ending integer not null check(ending>position),
  alt text not null,
  primary key(share_id,version,slot),
  unique(share_id,version,position),
  foreign key(share_id,version) references slip.versions(share_id,number),
  foreign key(share_id,image_id) references slip.screenshots(share_id,id)
);
create table slip.object_deletions (
  object_key text primary key,
  claim uuid,
  lease_until timestamptz,
  attempts integer not null default 0
);
alter table slip.upload_attempts enable row level security;
alter table slip.staged_uploads enable row level security;
alter table slip.screenshots enable row level security;
alter table slip.version_images enable row level security;
alter table slip.object_deletions enable row level security;
revoke all on slip.upload_attempts,slip.staged_uploads,slip.screenshots,slip.version_images,slip.object_deletions from public,anon,authenticated;
