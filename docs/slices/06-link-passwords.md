# 06. Protect and rotate links

An owner can set, change, or remove a link password and replace the link URL. A reader can unlock a password-protected link without signing in. See [Access settings](../../SPEC.md#access-settings).

## Build

1. Store password hashes with Argon2id. Limit attempts on the server. Keep passwords out of URLs and logs. [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
2. Issue a one-hour `Secure`, `HttpOnly` cookie after successful unlock. Bind the grant to the current share, token, and grant revision. Check all three on every read. Use the HTTPS setup proved in slice 02.
3. Add password and token controls to **My shares**. Invalidate old grants when the token or password changes, including password removal. Keep the version count stable.

## Run and prove

```sh
npm run verify:06
```

- Enter a protected link in a fresh browser. Before unlock, check that latest and pinned HTML expose no note and that raw and screenshot requests return no content. Enter a wrong password until the rate limiter rejects further attempts. In a fresh test case, unlock with the right password and read every route without signing in.
- Inspect the cookie flags and verify that a grant from one link gives no access to another. Check access just before and at the one-hour expiry.
- With a granted browser, change the password, remove it, and replace the token in separate cases. Verify that the prior grant fails each time. After password removal, the ordinary link works without a grant. After token replacement, the previous URL fails and the new URL follows the current password setting.
