alter table slip.shares
  add column public_editing boolean not null default false,
  add constraint public_editing_requires_public check (
    not public_editing or (visibility = 'public' and revoked_at is null and deleted_at is null)
  );
