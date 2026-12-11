# 07. Invite readers to private shares

An owner can publish or switch a share to private, then add or remove invitations in **My shares**. See [Access settings](../../SPEC.md#access-settings).

## Build

1. Store invitations by verified email and bind accepted invitations to the recipient's account ID. Use the server identity checked in slice 02. Authorize invitation changes with the share's owner ID.
2. Send readers to `/share/<slug>`. Offer sign-in with a return to the same path from the generic missing page. Give the invited account reader access and keep owner controls limited to the owner.
3. Use current invitations for every version, raw response, and screenshot. Retire the link token when the owner switches a link-only share to private.

## Run and prove

```sh
npm run verify:07
```

- Invite one address. Across latest, pinned, raw, and screenshot routes, allow the owner and the recipient who verifies that address. Deny anonymous, unverified, and unrelated accounts. Verify that sign-in returns to the original path and private shares stay out of another account's library.
- Keep the recipient signed in and remove the invitation. The next request to every route returns the generic denied result. A different account cannot change invitations or use owner history.
- Move a link-only share with a live token to private. Both the old token URL and a short URL opened by an unrelated account deny reads immediately. The invited account can read the same pinned version at the short URL. Access changes leave the version count unchanged.
