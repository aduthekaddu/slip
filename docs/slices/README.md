# Slip first-release slices

Use one pull request per slice. Start the next slice after its dependencies pass their checks. The first two prove that retries preserve the draft and that cleanup can safely run while people publish screenshots.

| Slice | Depends on | Result |
| --- | --- | --- |
| [01. Sign in and publish text](01-publish-text.md) | Starter | Publish a public or link-only note, including after a lost response. |
| [02. Publish screenshots and pin versions](02-screenshots-and-versions.md) | 01 | Publish a draft with files, open its exact version, and prove that cleanup preserves readable images. |
| [03. Read Markdown and copy code](03-markdown-reader.md) | 02 | Read plain text or Markdown and copy code from the server-rendered reader. |
| [04. Find, edit, and restore shares](04-my-shares.md) | 02 | Find a share and restore an old version from **My shares**. |
| [05. Expire, revoke, and delete shares](05-share-lifecycle.md) | 04 | Close every read route with one owner action and keep deleted slugs reserved. |
| [06. Protect and rotate links](06-link-passwords.md) | 05 | Unlock a password-protected link and invalidate an unlock when access changes. |
| [07. Invite readers to private shares](07-private-invitations.md) | 05 | Grant access to a verified recipient and withdraw it on the next request. |
| [08. Verify the release](08-release.md) | 03, 06, 07 | Report an abusive public share and pass the release checks against the built app. |

## Run a slice

The numbered commands are deliverables of their slices. Slice 01 sets up the local test services and the shared runner. Each command must start from a clean fixture set, start the built Node app with test settings, and exit nonzero on any failed check. Use a local Supabase stack with a test inbox and private bucket. Run commands only against disposable test data. Stop the processes and remove the test data the run creates, including on failure.

Use the browser for user flows and real HTTP responses for route checks. Inspect Postgres and Storage when the claim is about a transaction or cleanup. Use two independent requests or browser sessions plus a controlled pause to prove a race. Record the observed result in the pull request. Keep credentials, live URLs with tokens, and note contents out of proof logs.

## Spec coverage

Use [SPEC.md](../../SPEC.md#release-checks) for acceptance. These checks have a first proof and run again in slice 08.

| Release check | First proof |
| --- | --- |
| Anonymous public and link-only reads | 01 |
| Password unlock and grant invalidation | 06 |
| Private reads and invitation removal | 07 |
| Unused path and concurrent slug claim | 01 |
| Screenshot upload failure, refresh, and retry | 02 |
| Pinned history, raw text, images, and restore | 02, 04 |
| Invalid text, invalid images, and duplicate requests | 01, 02 |
| Expiry, revocation, deletion, tighter access, and version-specific images | 02, 05, 06, 07 |
| Reader with JavaScript off and keyboard access on a narrow screen | 03 |
