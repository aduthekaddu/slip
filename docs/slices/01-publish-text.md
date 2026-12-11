# 01. Sign in and publish text

A visitor drafts a note, signs in by email, and publishes to a public or link-only URL. This slice owns [Write and publish](../../SPEC.md#write-and-publish), the first two modes in [Access settings](../../SPEC.md#access-settings), and the publish transaction in [Implementation](../../SPEC.md#implementation).

## Prove the assumptions first

- Use the local Supabase inbox to complete email sign-in in the same browser. Confirm that the callback establishes a server-readable session and restores the draft. Exercise the flow through the standalone Node build before adding more routes. [Supabase server-side auth](https://supabase.com/docs/guides/auth/server-side)
- Use real Postgres transactions to race two owners for a slug and two edits against one base version. Verify a retry after commit and before the response reaches the browser. If the first response carried a link token, verify that the authorized replay can recover the same active URL. Settle how the replay recovers that URL while the Link record stores a digest and logs omit the token. [Postgres constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS)

## Build

1. Add local Supabase migrations and test setup, with service addresses and the app origin supplied at runtime. Add email sign-in on publish or edit. Move the starter draft to IndexedDB, preserving a saved text draft from the starter. Save source text and settings before sign-in. Report storage failures in the editor.
2. Validate blank text, the 100,000 UTF-16 code-unit limit, and custom slug length and characters. Normalize accepted slugs. When the slug field is blank, generate a random slug and retry a collision. Show field errors and keep the draft.
3. Commit the slug claim, first Version, and current pointer together. Use the Share row lock for later versions. Save the pending publish ID with its draft snapshot so the browser can retry after refresh. Scope each request ID to the owner and check completed requests before checking the base version. Reject the same ID with a different payload. Clear only the draft snapshot the server confirms. Preserve later edits. Apply publish rate limits at the server.
4. Add the plain-text reader and the owner edit entry point. Default to link-only. Issue a separate random token with at least 128 bits of entropy. Check current access before serving the request. Give anonymous callers the same short-path response for a missing and a denied share, with no token redirect. Set the share route's cache, referrer, indexing, and log protections from the spec.

## Run and prove

```sh
npm run verify:01
```

- Sign in through a test email and publish. An independent browser reads the public and link-only URLs without signing in. The link-only short path reveals neither note nor token. The first HTML response includes the note and preserves line breaks in the reader.
- Open an unused short path and confirm it writes nothing. Race two owners for that slug. One publish creates version 1. The other sees a field error and keeps its draft. Force one random slug collision and observe a successful retry with a different slug.
- Drop the first successful publish response. Refresh and retry the same request. The retry returns the same share, version, and active URL with one completed write. Repeat for an edit with a stale base after commit. A changed payload with the same ID fails. Two different edits from the same base yield one success and one conflict.
- Submit whitespace, an oversized note including a surrogate-pair boundary case, and an invalid slug. Show field errors and retain input across refresh. Delay a successful publish while the user edits. The later edit remains after confirmation. When local storage fails, the editor displays the failure.
