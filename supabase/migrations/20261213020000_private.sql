alter table slip.shares drop constraint visibility_known,
  add constraint visibility_known check (visibility in ('public','link','private'));
alter table slip.publish_receipts drop constraint publish_receipts_check1,
  add constraint receipt_destination check (destination in ('public','link','private','disabled') and (destination='link')=(link_id is not null));

-- A signed-in legacy user may have been auto-confirmed. Only an email callback
-- observed since installation is evidence for immediate invitation binding.
create table slip.verified_accounts (
  account_id uuid primary key references auth.users(id) on delete cascade,
  email text not null
);
create table slip.invitations (
  share_id uuid not null references slip.shares(id),
  email text not null check(email=lower(trim(email))),
  account_id uuid,
  primary key(share_id,email), unique(share_id,account_id)
);
create index pending_invitations on slip.invitations(email) where account_id is null;
alter table slip.invitations enable row level security;
alter table slip.verified_accounts enable row level security;
revoke all on slip.invitations,slip.verified_accounts from public,anon,authenticated;
