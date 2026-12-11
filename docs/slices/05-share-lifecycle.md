# 05. Expire, revoke, and delete shares

An owner can change visibility, set or clear expiry, revoke or reopen a share, and confirm deletion in **My shares**. Apply changes to the next read of every version. See [Access settings](../../SPEC.md#access-settings) and [My shares](../../SPEC.md#my-shares).

## Build

1. Add controls and show current expiry or revocation in the list. Use the common access check for all reader routes. Keep owner history available while reader access is disabled.
2. Retire the active token when switching away from link-only. Issue a fresh token when switching back or reopening a revoked link-only share. Keep access-only changes separate from version creation.
3. Ask for confirmation before deletion. In the delete transaction, disable reads and record durable cleanup work. Clean up version data and screenshot objects with retries. Preserve the slug reservation after cleanup. Coordinate cleanup with publish so a deleted share cannot gain a new readable version or strand newly uploaded objects.

## Run and prove

```sh
npm run verify:05
```

- Open the latest HTML, pinned HTML, latest raw, pinned raw, and a screenshot. For each access change, repeat those requests without clearing browser state. Expiry at the boundary, revocation, deletion, and a move from public to link-only deny old reader URLs on the next request. The owner can still browse history after expiry or revocation.
- Clear expiry and reopen revoked access separately. Verify that reopening a link-only share yields a new reader URL. Moving away from link-only and back also yields a new URL. Retired URLs remain denied, and access changes leave the version count unchanged.
- Cancel deletion and read the original URL. Then confirm deletion and retry after an interrupted cleanup. Reads stay denied while cleanup is pending. Verify that only the slug reservation remains when cleanup finishes and that another owner cannot claim it.
