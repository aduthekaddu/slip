# Slip first-release slices

Follow the [spec's build order](../../SPEC.md#build-order). Use one pull request per slice. Start the next slice after its dependencies pass their checks.

| Build step | Depends on | Proof |
| --- | --- | --- |
| [01. Sign in and publish text](01-publish-text.md) | Starter | `npm run verify:01` covers plain text, sign-in, publishing and retries. |
| [02. Markdown, versions and My shares](02-markdown-and-my-shares.md) | 01 | `npm run verify:02` covers text readers, raw source, owner history, restore and access changes. Keep 01 passing. |
| [03. Private invitations, link passwords and screenshots](03-private-links-and-screenshots.md) | 02 | `npm run verify:03` covers verified recipients, browser unlocks, screenshot recovery, cleanup and the full read matrix. Keep 01 and 02 passing. |
| [04. Release readiness](04-release-readiness.md) | 03 | `npm run verify:release` runs 01 through 03, then checks public share reporting, the standalone build, request limits, headers, logs and local performance. |
| [05. Report delivery and staging](05-report-delivery.md) (proposed) | 04 | Extend the release suite to prove one durable receipt across retries and restarts. Rehearse with synthetic reports in staging only after approval. |
| [06. Staging rehearsal and launch preflight](06-staging-rehearsal.md) | 05 | `node scripts/verify.ts --slice 04 --case ingress` checks draft recovery after two refusals and compares the pinned 5 MiB screenshot through local HTTPS. Hosted staging and launch need separate approval. |

## Earlier release checklists

The original eight checklists below split the work differently. Their numbers, dependencies and commands describe that earlier breakdown. Use the table above for the current PR and command. Step 02 takes the text work from checklists 02–05. Step 03 covers the screenshot, Storage, HTTPS and identity probes in the original 02, the image cases throughout and the remaining access checks. Step 04 covers checklist 08.

| Checklist | Original dependency | Result |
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

Slice 01 sets up the local test services and the shared runner. Each command must start from a clean fixture set, start the built Node app with test settings, and exit nonzero on any failed check. Use a local Supabase stack with a test inbox. Add the private bucket for screenshot checks. Run commands only against disposable test data. Stop the processes and remove the test data the run creates, including on failure.

Use the browser for user flows and real HTTP responses for route checks. Inspect Postgres and Storage when the claim is about a transaction or cleanup. Use two independent requests or browser sessions plus a controlled pause to prove a race. Record the observed result in the pull request. Keep credentials, live URLs with tokens, and note contents out of proof logs.

## Spec coverage

Use [SPEC.md](../../SPEC.md#release-checks) for acceptance. The table identifies the first build step for each proof. Repeat them for [release](04-release-readiness.md).

| Release check | First proof |
| --- | --- |
| Anonymous public and link-only reads | 01 |
| Password unlock and grant invalidation | 03 |
| Private reads and invitation removal | 03 |
| Unused path and concurrent slug claim | 01 |
| Screenshot upload failure, refresh, and retry | 03 |
| Pinned history, raw text, images, and restore | 02 for text, 03 for images |
| Invalid text, invalid images, and duplicate requests | 01 for text, 02 for restores, 03 for images |
| Expiry, revocation, deletion, tighter access, and version-specific images | 02 for public and link-only text, 03 for grants and images |
| Reader with JavaScript off and keyboard access on a narrow screen | 02 for text, 03 for images |
| Public share reports, standalone configuration, request limits, headers, logs and local performance together | 04 |
