# 02. Markdown, versions and My shares

Write a note, publish it twice and restore version 1 from **My shares**. The latest link should now show version 3. A reader who saved the link to version 1 should still see its original formatting and exact raw text. When the owner turns off access, both links must stop working on the next request.

This is the plan for [build step 2](../../SPEC.md#build-order). Start from [01](01-publish-text.md) on main at `537d3fc`. Keep the plan, failing cases, implementation and proof in one PR. The commands and results below are acceptance criteria for the implementation.

## Scope and decisions for review

Follow [Write and publish](../../SPEC.md#write-and-publish), [Versions and routes](../../SPEC.md#versions-and-routes) and [My shares](../../SPEC.md#my-shares). Take the text paths from the earlier [versions](02-screenshots-and-versions.md), [Markdown](03-markdown-reader.md), [library](04-my-shares.md) and [lifecycle](05-share-lifecycle.md) checklists. Keep the [shared runner rules](README.md#run-a-slice). Defer screenshots, image routes, Storage races, private invitations, passwords, grants and their HTTPS and identity probes to build step 3. Keep reporting and release measurements in the [release checklist](08-release.md).

These are the proposed defaults for maintainer review under [AGENTS.md](../../AGENTS.md) before coding the affected behavior.

- **Format** defaults to plain text. The writer explicitly selects Markdown per version. Never infer it from punctuation.
- **Disabled shares** stay editable and restorable from owner history. Show that access is off. Publishing never reopens a share. Only enabled shares offer reader links.
- **Replace link** belongs in My shares for ordinary link-only notes, as specified in [Access settings](../../SPEC.md#access-settings). Password controls and grant invalidation follow in step 3.
- **Deleted slugs** keep one permanent claim. Include an opaque claim key to recognize a retry of a deleted first publish, including a generated slug. The cleanup section describes exactly what remains.

## Trace the starting point

1. Follow [Your note](../../src/components/Composer.astro) through [the browser submit handler](../../src/scripts/composer.ts), [email sign-in](../../src/pages/auth/email.ts), [the callback](../../src/pages/auth/callback.ts) and [POST /api/publish](../../src/pages/api/publish.ts). The server gets the account from [middleware](../../src/middleware.ts) and [Auth](../../src/lib/server/auth.ts). The current request kinds are create and edit.
2. Trace [publish and replay](../../src/lib/server/publish.ts) through [the share schema](../../supabase/migrations/20261211164142_publish_text.sql) and [receipts](../../supabase/migrations/20261212120000_publish_receipts.sql). A share points to its current version through a deferred foreign key. The issuing receipt holds the encrypted token. Edit receipts refer to the same link. Counting receipts currently enforces the rolling publish limit.
3. Follow the [short reader](../../src/pages/share/%5Bslug%5D/index.astro), [token reader](../../src/pages/l/%5Btoken%5D.astro) and [editor](../../src/pages/share/%5Bslug%5D/edit.astro) into [read.ts](../../src/lib/server/read.ts). Both reads select only the current version. The editor uses the short reader's edit flag. [Reader.astro](../../src/components/Reader.astro) copies the displayed text. That would lose Markdown syntax after rendering.

## Write the first failing E2E test

Add `verify:02` to [package.json](../../package.json) as `node scripts/verify.ts --slice 02`. The [runner](../../scripts/verify.ts) already discovers `tests/slice-NN/*.spec.ts`. Commit `tests/slice-02/pinned-raw.spec.ts` with that script before changing product code. Keep the initial test on the 01 schema. Use the [launch instructions](../../.agents/skills/verify-slip/SKILL.md) and run from the repository root.

```sh
npm run verify:02 -- --case pinned-raw
```

1. Start at `/`. Type a plain note with a leading blank line, Markdown punctuation, non-ASCII text, a tab and a final newline. Choose a public short URL, publish, follow the Mailpit link in the same context, then publish explicitly. Use **Open**, **Edit** and **Publish** to write different text for version 2.
2. In a fresh signed-out context require latest HTML to contain version 2. Request `/share/<slug>/v/1` without following redirects. The first missing behavior on 01 should be HTTP 404 where 200 is required. Record the actual assertion, revision and exit code. A failed build, stack, preflight or sign-in is a setup failure. Fix it and rerun to reach the assertion.
3. Keep the remaining assertions in that same test. Check the first HTML, displayed version and publish date for each selection. Compare the bytes of `/raw` and `/v/1/raw` with the respective submitted sources. Open the exact link copied from version 1 after the edit. Repeat through the issued link-only URL.

## Make the same test pass

### Select and authorize one version

Keep the latest routes. Under both `src/pages/share/[slug]/` and `src/pages/l/[token]/`, add `v/[number].astro`, `raw.ts` and `v/[number]/raw.ts`. Keep `src/pages/l/[token].astro` for the latest token view. Route the four forms under each prefix through one server function in `read.ts`. Use `readVersion(address, number, viewerId)` with a tagged slug or token address, an optional version number and the verified account ID or null.

Resolve the share, current policy and version in one database statement. Join on share ID and the requested number, defaulting to `current_version` only when the number is absent. Accept canonical positive decimal integers up to 2147483647. A bad number, zero, a missing version or an invalid token gets the same denial as an unknown address. Never fall back to latest. Return only the selected source, format, number, publish time and needed owner controls. Apply the same decision to GET and HEAD before rendering, sending bytes or setting a redirect.

| Current state | Short path, including pins and raw | Token path, including pins and raw | My shares, history, editor and mutations |
| --- | --- | --- | --- |
| Public and enabled | Anyone | Deny even a former token | Owner only |
| Link-only and enabled | Verified owner only | Anyone presenting the current token | Owner only |
| Expired or revoked | Deny everyone, including owner | Deny everyone | Owner only, with access state shown |
| Deleted, even before cleanup | Deny everyone | Deny everyone | Omit from list and deny all detail and write paths |

Use separate owner queries for management. A public URL or possession of a token grants no management rights. Match the existing 32-character token form and [digest](../../src/lib/server/crypto.ts) against the active link for that share. Never accept a retired token, even from its owner. Share the same enabled-state predicate with URL issuance and receipt replay as the lifecycle fields land. A pin fixes content only.

- Return the same [generic 404](../../src/components/Missing.astro) for missing and denied HTML under the same session. Use an empty 404 for raw and no body for HEAD. Denials have no source, share metadata, token, redirect or `Location`. On internal failure send a generic 500 and log only a safe [error code](../../src/lib/server/log.ts).
- Extend [markShareResponse](../../src/lib/server/share-response.ts) to cover successes, denials and errors on reader, raw, edit, library and share API responses. Apply it in middleware to the final responses under `/share/`, `/l/`, `/my-shares`, `/api/shares/` and `/api/publish`, including unmatched subpaths. Require `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`. Avoid cached responses, conditional 304s and pre-authorization redirects. Keep [Page](../../src/layouts/Page.astro) in share mode. On a persisted browser back navigation revalidate the page before displaying stale owner controls.
- Return stored source directly as `text/plain; charset=utf-8` with `X-Content-Type-Options: nosniff`. Preserve whitespace, Unicode and Markdown syntax byte for byte. No wrapper or added newline. Keep **Copy text** exact by fetching the displayed version's pinned raw response, even on a latest page. Refuse to copy a failed response.
- Place **Raw** and **Copy version link** beside the version metadata. **Raw** appends `/raw` to the current reader path. Copy pins the number actually displayed. Preserve the route family and discard query and fragment. On token pages derive URLs in the browser from the existing path without embedding the token in page markup. Explain the raw suffix when scripts are off. On an owner-only link short path use the owner link action below for a shareable pin. Never redirect a short URL to a token.

Rebuild and rerun `pinned-raw` unchanged. Keep the failing and passing reports.

## Build the remaining features

Follow the [case order below](#repeat-red-and-green-for-each-remaining-behavior). Start each feature with its failing case. Add the upgrade proof incrementally before each schema change.

### Keep format with the source

Use a new migration under [supabase/migrations](../../supabase/migrations) for `slip.versions.format`, non-null with default `plain` and a check for `plain` or `markdown`. Leave existing source and publish times untouched. Use the selected version's format in HTML, in history and when opening the latest editor. Apply the existing blank and 100,000 UTF-16 unit checks to source in both formats.

Add **Render as Markdown** after **Short URL** inside expanded **Link settings**, outside the disabled access fieldset on edit. Indicate Markdown on the collapsed control when selected. Keep the single native textarea, selection, paste, early typing, autosave, **Copy text**, desktop focus, touch behavior and two Tabs from note to **Publish**. Keep the [single column and themes](../../src/styles/site.css). Avoid adding controls to the crowded reader masthead.

Parse on the server in `src/lib/server/markdown.ts` with a pinned direct dependency on `mdast-util-from-markdown` and update the lockfile. Render a small allowlist of parsed nodes in `src/components/Markdown.astro` using escaped text and attributes. Support headings, paragraphs, emphasis, strong text, lists, quotes, breaks, inline code, fenced code and links. Treat raw HTML as literal text. Allow only parsed absolute HTTP and HTTPS links. Show other labels and image alt text as text. No user HTML injection, image elements or remote resource loads. Plain notes still use escaped pre-wrapped text.

Make the first response readable with JavaScript off. With JavaScript on, give each code block its own keyboard **Copy** using [clipboard feedback](../../src/scripts/clipboard.ts). Copy that block's literal code including its whitespace, excluding fences and controls. Keep long lines scrollable inside the code block. On clipboard denial offer manual selection and announce the failure. Keep version dates local with the existing UTC fallback.

### Preserve the draft and the receipt

Extend [rules.ts](../../src/lib/rules.ts), the parser, [drafts.ts](../../src/scripts/drafts.ts), [backup.ts](../../src/scripts/backup.ts) and the composer together. Add format to create and edit payloads, `samePayload`, backup snapshots, cross-tab fingerprints, adoption, recovery and `settlePublish`. Read old IndexedDB v1 records, starter `slip:new-draft` and `slip:unsaved:*` copies as plain without resetting the store. Preserve pending wire payloads exactly. Treat absent format as plain when comparing. A legacy edit must never silently convert a Markdown base to plain. Require the editor to refresh in that case.

Keep the original SHA-256 inputs for plain writes, JSON arrays in the order `[kind, rawSlug, visibility, source]` and `[kind, shareId, base, source]`. Append the format discriminator for Markdown. Reject unknown formats. A format-only change under a completed ID is a different payload. Save the immutable request snapshot and UUID before sending. Store the signed-in account ID alongside new pending attempts. Send it as an expected-account precondition, never as authority. On mismatch return 409 `account_changed` without settling the attempt. Ask the user to confirm the original account before retrying an unbound legacy attempt.

Retry that snapshot on explicit submission after a lost reply, 5xx, reload or 401 and same-owner sign-in. Sign-in alone sends no publish. A definitive validation or conflict response allows correction with a new ID. Persist the losing draft, including its stale base, before showing the error. Only settle the matching request ID and exact saved snapshot. Keep later typing, format changes and other tabs' saves. Rebase only the continuation of a confirmed edit to its returned number. On edit, take slug and current access from the server even when restoring a local draft.

### Find and restore a share

- Link **My shares** from [Account](../../src/components/Masthead.astro). Give signed-out visitors a quiet **My shares** link to the same `/my-shares` page. Show only email sign-in there until authenticated. Reuse the [sign-in helper](../../src/scripts/sign-in.ts), same-browser callback and safe local return path. No draft or publish is required to sign in.
- Add `src/pages/my-shares/index.astro` and `src/lib/server/ownership.ts`. Filter by verified owner and exclude deleted rows **before** search, ordering, counts or pagination. Use `?q=` for a literal lowercase slug substring and `?page=` for 20 rows, newest current version's publish time first, slug as tie-breaker. Show slug, date, visibility, expiry and revocation, with distinct empty and no-match states. Omit bodies and tokens. Link **Edit** to the existing editor and **History** to `/my-shares/<slug>`.
- Use `src/pages/my-shares/[slug].astro` for history and access controls. List versions newest first with dates and formats. Select `?version=N` for the owner preview, defaulting to latest. Scope the version to this owner's share. Reuse the renderer with management controls. Omit raw and reader-link controls while disabled. For disabled shares, **Cancel** and conflict review return to history. A missing, foreign or deleted detail or editor gets the generic 404.
- For history and the owner's link-only short reader, add same-origin JSON `POST /api/shares/link` with `shareId` and an optional `number`. Verify ownership, selected version and enabled state again. Return the absolute public or current link URL under the configured app origin. Include `/v/N` for the selected number. Omit the number only to recover the latest URL from settings. This action only copies an existing link. It cannot issue one. Keep tokens out of list results, browser storage and sign-in return paths.
- Add `kind: "restore"` to `POST /api/publish` with `requestId`, `shareId`, `base` (latest when history loaded) and `fromVersion` (selected earlier number). Reject client source, format or policy for restore. Show **Restore version N** with the resulting new number. Save an unresolved restore separately in IndexedDB under `restore:<owner>:<share>` before sending. Retry the exact operation through history, including after sign-in. Never replace, clear or silently rebase a local edit. Settle only the matching restore ID. On conflict show the new latest and let the owner review before starting another restore. On storage failure keep the preview, explain the failure and do not submit.

Follow [the transaction rules](../../SPEC.md#implementation) for every write.

1. Keep [same-origin JSON checks](../../src/lib/server/http.ts) and server-verified owner identity. Return 415 for unsupported media, 403 for foreign origin, 401 for no session, 400 for malformed commands and 422 for field errors. Focus and explain the failing field. A changed account must sign back in to resume.
2. For publish, take the existing owner advisory transaction lock. Look up the owner's completed request **before** quota or base checks. Lock the matching share and check live ownership and deletion. Reject different payloads with 409 `request_reused`. Return the recorded share and version on every exact retry, with `replayed: true` and the URL rules below. Charge no quota for replay.
3. For fresh writes, charge against the same rolling owner quota only if the transaction commits. For edits and restores, lock the owner's undeleted share `FOR UPDATE`. Missing or foreign shares and unknown source versions return 404. Return 429 at the quota limit. Require current version equal to base (409 `conflict` with the current number). Select restore source and format from that same share. Return 422 for a target at or above the matching base. Insert the next immutable version with a fresh publish time, advance the pointer and record the receipt in one transaction. Fingerprint restore as the ordered tuple of kind, share ID, base and source number.
4. A successful restore of 1 over 2 creates 3. Version 1 retains its source, format, date and pinned raw bytes. Version 2 remains independently readable. The latest page and library use 3. Autosave, search, preview, copy and policy changes create no versions.

### Change access without changing history

Add `expires_at`, `revoked_at`, `deleted_at` as nullable `timestamptz` and `policy_revision` starting at zero on shares. Index owner and slug for active library records. Centralize the time decision in SQL using `slip.policy_now()` backed by `statement_timestamp()`. Require `deleted_at IS NULL`, `revoked_at IS NULL` and either no expiry or `slip.policy_now() < expires_at`. The owner chooses local date and time with a visible zone. Send a validated UTC instant. Reject an invalid or already elapsed new expiry beside its field.

Use `POST /api/shares/access` with `shareId`, expected `policyRevision` and one `action` from the table. Supply `expiresAt` for set-expiry, `visibility` for a switch, or `confirmSlug` and `base` for delete. Reject irrelevant fields. Reuse the JSON and owner checks. Serialize with publish in the same lock order, then check revision under the share lock. Increment it once per change. On a stale revision or inapplicable action return 409 and reload current state. A missing, deleted or foreign share still gives 404. After an uncertain reply, refresh history to see which change took effect. On deletion return to the list. Announce changes, keep focus visible and restore it to **Delete** on cancel.

| Action | Committed change and next request |
| --- | --- |
| `set-expiry` or `clear-expiry` | Set or clear only the expiry. Deny at equality. Preserve the token and any revocation. Clearing expiry restores the same link only if otherwise enabled. |
| `revoke` | Set revocation and retire the active token immediately. Keep expiry. |
| `reopen` | Clear only revocation. Issue a fresh token for link-only. An elapsed expiry still blocks access. |
| `visibility` | Switch between public and link-only. Retire the token when leaving link-only. On entry issue a fresh one, or defer until reopen if revoked. Keep expiry and revocation. |
| `replace-link` | Require enabled link-only access. Retire the old token and issue a new one atomically. |
| `delete` | Require a separate confirmation naming the slug and current version. Recheck that version under lock. Cancel sends no write. Confirm marks deletion and retires any link in the same commit. |

Use a new link ID per issuance. Add `retired_at` and encrypted `sealed_token` to `slip.links`. Replace the unique share constraint with a unique index on share ID for unretired rows. Keep the digest unique. Retain retired IDs while receipts reference them, clear their ciphertext and exclude them from active lookups. Use the current 192-bit generator, key derivation, owner and link ID binding and digest verification. Policy changes can now issue a link without fabricating a publish receipt. Show the active URL on issuance when enabled and allow recovery through My shares.

Record `destination` on receipts as `public`, `link` or `disabled`. Backfill 01 receipts from the absence or presence of a link ID. Extend the success type and both API and browser checks for `url: null`. Return a URL only when enabled and the recorded destination still matches (still public, or the same active link ID and verified digest). A completed request whose link was retired must never return either token. Acknowledge its original version and direct the owner to My shares. Disabled edits and restores likewise show no **Open** or **Copy link**. Deleted shares give 404 even on replay.

### Delete once and preserve the claim

Use `slip.slug_reservations` with primary key `slug` and a unique opaque `claim_key`. Claim it inside the first publish transaction before inserting the share. Keep the existing normalized slug rules, explicit 409 `slug_taken` and deterministic next candidate for a generated collision. A failure after claiming must roll back the claim too. Visiting a URL writes nothing. Backfill reservations for every slug and reference them from shares. Update the [slug fixture](../../tests/support/db.ts) to reserve its candidate in the same transaction.

Use a keyed digest of owner and first request ID under a separate derived key for the claim. Backfill old claim keys from version 1 receipts in the server migration step. For a legacy row without a receipt reserve its slug with a random key. After live receipt lookup, recognize an existing claim for the same create attempt **before** trying another generated candidate. Return the same unavailable 404 for a deleted result and retain the draft for explicit recovery. Never recreate a share on a lost first response.

Keep rolling quota in `slip.publish_events(owner_id, created_at)` with no share association. Seed it from existing receipt times, charge successful writes only and expire entries outside the configured window. Deletion must not reset the limit.

Treat `deleted_at` as the durable cleanup queue. Exclude those rows from every read and write immediately. Add `npm run cleanup:shares` backed by `scripts/cleanup-shares.ts` for repeated scheduled runs. Take one pending row at a time with `FOR UPDATE SKIP LOCKED`, verify deletion and remove receipts, links, versions and the share in one transaction with the current pointer constraint deferred. A crash rolls back the entire item. A second run can complete it. Leave only the slug claim, with no source, owner ID, request ID, token, timestamp or link back to a share. Log counts and safe errors only. No public cleanup endpoint.

### Upgrade an existing database

Use forward migrations. Keep both 01 migrations, the private `slip` schema, restricted grants, row-level security on new tables and the deferred current-version constraint. Use the same `SLIP_SECRET` across the upgrade. Drain old server processes before changing link or slug writes. Never run an old reader that ignores lifecycle state against the upgraded database.

1. Add columns and tables, backfill plain versions and copy encrypted issuing receipts to the corresponding link by owner, share and link ID. Check counts, active link recovery and digest matches without printing values. Preserve the original hash and link associations of all receipts.
2. Run `npm run upgrade:02` (new `scripts/upgrade-02.ts`) with the configured database and server secret to fill missing claim keys, verify links and seed quota before serving requests. Make reruns a no-op with a migration completion marker in the same transaction. Run this even on an empty database. Validate every reservation and foreign key, then require complete claims. Stop on inconsistent rows. Clear legacy receipt ciphertext only after verification. Have new publishes seal on the link row.
3. Document the exact order in the [project README](../../README.md), including fresh installs, the cleanup command and rollback. Use a pre-upgrade snapshot for rollback before reopening writes. Once serving new writes, fix forward. Keep migrations and cleanup out of HTTP startup.

## Repeat red and green for each remaining behavior

Work down the table. Each name is a file stem in `tests/slice-02/` and an argument to `npm run verify:02 -- --case <name>`. Add and commit each failing case before its implementation, including migrations. Record the first product assertion and exit code, make the smallest change, then run the unchanged case again. Split large rows into separate Playwright tests and repeat that cycle for each. Record a behavior that already passes as observed. Never loosen the 01 assertions to obtain green.

Use [composer](../../tests/support/composer.ts), [session](../../tests/support/session.ts) and [inbox](../../tests/support/inbox.ts) helpers with separate anonymous, owner and second-account contexts. Give every case its own freshly published fixtures and accounts. Use the UI for user journeys, real HTTP for status, headers, bytes and rejected commands, and [Postgres](../../tests/support/db.ts) to check committed state. On every pass through the matrix, request latest HTML, pinned HTML, latest raw and pinned raw under **both** prefixes in the same contexts with redirects disabled. Include HEAD. Compare missing and denied results and require the headers above for successes and failures.

| Case | Drive the built app and observe |
| --- | --- |
| `reader-access` | Publish public and link-only notes as in the first scenario. Exercise every enabled matrix cell, an unused slug, an unknown token, an absent pin, zero, leading zeros and an out-of-range number. Require no fallback, redirect or write. Edit while a latest reader stays open. Its copy actions must still select the displayed version. |
| `format-recovery` | Select Markdown by keyboard, refresh, complete email sign-in, edit and publish. Hold IndexedDB and close a tab after a format change. Exercise a failed save and a second tab. In separate runs drop a committed create or edit reply, change only format, then reload, get a real 401 and sign back in. Require the original wire payload, one receipt per write, the same URL and the newer draft via **Continue draft**. Reuse the ID with a changed format and require 409. Submit an unknown format and require a field error. A different account cannot resume the attempt. Verify 401, 403 and 415 on harmless rejected requests without changing stored state. |
| `markdown-reader` | Publish identical syntax as plain and Markdown. Read both with scripts off, then compare whole-source and per-block clipboard values for two fenced blocks. Use inert HTML text, an unsupported link scheme and a placeholder image with network requests intercepted locally. Require literal text, only approved links and zero image requests. Test manual copy, keyboard focus, errors, themes, narrow code and the unchanged editor at 375 and 1366 px. |
| `my-shares` | Sign in directly from My shares. Search as two owners whose slugs have a common prefix. Compare date, sort, access, empty state, history and editor. Check a second page with disposable fixture rows beyond the first 20. Check other-owner and signed-out requests for detail, edit, link copy, edit POST and each management action as it lands. Require no foreign data or mutation. Copy a selected pin and open it signed out. |
| `restore-version` | Publish Markdown 1 and plain 2. Leave an unsent edit. Restore 1 through history. Assert three rows, current 3, original source, format and dates on 1 and 2, byte equality for 1 and 3, and unchanged local edit with a stale-base warning. Repeat the matrix for public and link-only. Reject an unknown source and a foreign share. |
| `restore-retries` | Drop the real committed restore response, reload and retry after reauthentication. Send identical requests concurrently and change the source number under the same ID. Require one new version per logical restore, the same result on each replay and 409 on changed input. Race edit and restore from one base. Expect one success, one 409 and a recoverable losing draft or restore choice. At the configured limit a replay succeeds and a fresh restore gets 429. |
| `access-changes` | Open all routes before changing visibility in both directions, replacing a link and submitting stale settings from another tab. Repeat the matrix after each commit with old and new URLs. Compare URLs in memory. Replaying a prior create, edit or restore cannot disclose retired or replacement tokens. Require unchanged version count and latest date. |
| `expiry-revoke` | Drive expiry from history. Check one millisecond before, exactly at and after the boundary. Test revoke alone, expiry alone and both together. Clear and reopen independently in both orders. Repeat reads, owner preview, edit and restore while disabled. Require no unintended reopen and a fresh link after revocation. |
| `delete-cleanup` | Cancel, then confirm deletion. Before cleanup repeat the matrix, list, detail, edit, restore, replay and settings checks. Race delete against edit and restore in both commit orders. Interrupt the cleanup command before commit, rerun twice and inspect the remaining claim. Retry a lost generated create, claim a deleted slug as a second owner and force a generated collision. Require no resurrection, one permanent claim per slug, correct retry of a different request and no quota reset. |
| `upgrade-01` | Extend this case alongside each schema change. Start a disposable stack with just the two original migrations, seed old public and link-only rows, sealed issuing and edit receipts, and old browser records including a pending retry. Apply pending migrations once and run the upgrade command twice before starting the new app. Sign in through Mailpit, open both original URLs, recover the draft and replay the original ID. Compare versions, exact source, active URL and quota. Then edit, restore, change access and delete. |

Use [controlled locks](../../tests/support/race.ts) and independent requests. For ordered races, hold the share row, wait for the first writer to hold the owner advisory lock and block on the row, start the second writer and observe it waiting on the advisory lock. Release the row and reverse the order on a fresh fixture. If publish wins first, stale delete confirmation must be refreshed. If deletion wins, the write must fail. Pause cleanup with a disposable database lock, verify it is waiting and stop its process before commit. Wait for rollback before retrying. Drop replies only after `route.fetch()` returns success, as in [publish recovery](../../tests/slice-01/publish-recovery.spec.ts).

For boundary checks, replace only the disposable database's `slip.policy_now()` with a fixed instant, advance it explicitly and restore it in `finally`. Never rely on browser time or sleeps for server expiry. For upgrade coverage, stage the original files in the runner's temporary stack directory. Create the fixture identity with local Auth, reuse one ephemeral secret for the fixture and server, apply pending migrations locally and run the upgrade before app preflight. Keep a fresh install path through 01. No hosted data or production test controls.

## Produce the proof

Update [the runner](../../scripts/verify.ts), [Playwright guidance](../../playwright.config.ts), [README](../../README.md) and [verify-slip](../../.agents/skills/verify-slip/SKILL.md) in the implementation. Extend its [feature map](../../.agents/skills/verify-slip/features/README.md) with the entry points, case names, prerequisites and expected observations above. Include 01's [shared draft and receipt cases](../../tests/slice-01/publish-recovery.spec.ts). Teach [doctor](../../.agents/skills/verify-slip/doctor.mjs) to validate the expected slice and selected cases, reject missing or skipped tests and require successful upgrade checks where selected. Keep its single-report invocation working.

```sh
npm ci
npm run check
npx playwright install chromium
npm run verify:01
npm run verify:02
```

Run sequentially on Node 24 with Docker and the `slip-verify` stack and ports reserved. Run doctor on each printed report path with `node .agents/skills/verify-slip/doctor.mjs "$REPORT"`. Repeat the full proof with fresh fixtures from a clean checkout. Keep the built Node app, editor, Postgres and Mailpit preflights, real browser flows, scan, exit status and teardown checks on every run, including failures and interrupts.

Use [report helpers](../../tests/support/report.ts) before assertions to register source and code markers, tokens, token URLs, sign-in links, cookies and credentials for scanning. Use `expectation` and `observe` for each test. Report only safe observations such as response codes, counts and equality flags. Keep reports and logs outside Git. Record revision, command, red and green outcomes, cleanup, skips and rerun instructions in the PR.

In [hosted CI](../../.github/workflows/ci.yml), keep the existing PR and main triggers, read-only permissions, Node 24, `npm ci`, `npm run check`, Chromium with dependencies, 01 and its doctor. Add 02 and its doctor using `slip-verify-02-*/report.json` and a separate `slice-02-failure` summary. Use a second job on an isolated hosted runner with the same prerequisites so a failure in 01 cannot skip 02. Retain only the allowlisted failure summaries for seven days. No raw logs, reports, traces, screenshots or browser data in CI artifacts. Require both suites on the current PR revision before calling the slice verified.
