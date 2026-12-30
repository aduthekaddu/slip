# 03. Private invitations, link passwords and screenshots

Paste a screenshot between two lines, sign in and publish a private note. Invite a reader, then remove them while they have the note open. Their next request for the note, its source or its screenshot must fail. Switch to a password-protected link. A reader can unlock it in their browser without an account. Restore an earlier version and check that its original screenshot still opens under today's policy.

Follow [build step 3](../../SPEC.md#build-order) on top of [Slice 02](02-markdown-and-my-shares.md) at [d72b8ae](https://github.com/aduthekaddu/slip/commit/d72b8aeffb18f618693beda259bcccec0d092933). Keep the plan, failing cases, implementation and proof in one PR. The commands and outcomes below describe future work. Start with [the failing browser case](#write-the-first-failing-e2e-test), then work down the [case list](#repeat-red-and-green). Keep [release reporting and production measurements](08-release.md) separate.

## Scope and choices for review

Use the [screenshot and setup probes](02-screenshots-and-versions.md), [reader](03-markdown-reader.md), [restore](04-my-shares.md), [lifecycle](05-share-lifecycle.md), [password](06-link-passwords.md) and [invitation](07-private-invitations.md) checklists. The [current index](README.md) assigns these remaining checks to one suite. Review these product choices under [AGENTS.md](../../AGENTS.md) before implementing them.

- A private note starts with its owner. **Invite** adds an address in **My shares**. The owner shares the short URL. The recipient verifies their email through the existing sign-in flow. No separate invitation mailing service.
- Leaving private clears invitations. Revoking a private share suspends them until reopen. Replacing or reopening a protected link keeps its password and requires a fresh unlock. Leaving link-only clears password protection and retires the link. Say what will change before the owner confirms.
- Set the optional password in **My shares** before sending the link. Clearly label an ordinary link until protection is saved. Keep passwords out of drafts.
- Insert a short, editable image reference at the caret in the same textarea in either format. Raw text includes exactly the reference the author sees. Keep alt text with each version. No rich-text editor or new publishing screen.

## Check the starting point

1. [Auth](../../src/lib/server/auth.ts) calls `getUser()` but returns only ID and email. [safeNext](../../src/lib/server/http.ts) currently permits editor and library paths. [Access](../../src/pages/api/shares/access.ts) serializes owner actions by owner lock, share row and `policyRevision`. [readVersion](../../src/lib/server/read.ts) handles both reader families and raw. [Owner history](../../src/lib/server/ownership.ts) is a separate permission.
2. [Publish](../../src/lib/server/publish.ts) looks up completed requests before quota and base checks. [Link recovery](../../src/lib/server/links.ts) compares the original destination with current policy. [Cleanup](../../scripts/cleanup-shares.ts) removes rows for a deleted share in a transaction. It has no object worker yet.
3. [Drafts](../../src/scripts/drafts.ts) use IndexedDB database `slip`, version 1, store `drafts`. [Backup](../../src/scripts/backup.ts) serializes a draft to localStorage. [Markdown](../../src/components/Markdown.astro) currently renders image alt text only. Keep the [document-wide reference](../../tests/slice-02/markdown-references.spec.ts) and [manual clipboard](../../tests/slice-02/manual-version-link.spec.ts) fixes from 02.
4. [Local config](../../supabase/config.json) disables Storage and email confirmation. The [runner](../../scripts/verify.ts) excludes Storage and PostgREST, serves HTTP and upgrades the database before starting the built server. Extend this runner so the new suite proves the real dependencies first.

## Write the first failing E2E test

Add `verify:03` to [package.json](../../package.json) as `node scripts/verify.ts --slice 03`. Commit `tests/slice-03/private-return.spec.ts` and the runner setup before changing the product. Follow [verify-slip](../../.agents/skills/verify-slip/SKILL.md) on Node 24 with disposable local services only.

```sh
npm run verify:03 -- --case private-return
```

### Prove the dependencies

- In the runner's temporary project, enable Storage, its local dependencies and email confirmation for 03. Remove `storage-api` and `postgrest` from that suite’s exclusion list. Use the same private bucket setup as the app. Create a private `slip-screenshots` bucket through the server SDK. Test a small disposable upload, authenticated server download and removal. Compare bytes in memory. Confirm an ordinary anonymous client cannot fetch that fixture. Keep database, editor and Mailpit preflights. Never point setup or cleanup at a hosted project.
- Serve the built Node app on a free loopback port behind a test-only HTTPS listener. Generate a per-run certificate for the loopback host. Trust its CA only in the runner's isolated Chromium profile and Node clients. Use OpenSSL and a temporary Chromium trust store provisioned with `certutil`. Use the HTTPS origin for `SLIP_ORIGIN`, Auth callbacks, Playwright and same-origin requests. Forward host and cookies without logging URLs. Check an actual round trip and cookie flags. Close both listeners and remove credentials and trust files on exit, failure and interruption.
- In separate contexts sign in two disposable addresses through Mailpit. Check the distinct IDs and confirmed addresses returned by Auth on the server. Check a pending address before verification. A session without confirmed email cannot satisfy an invite. If Auth offers no such session, prove the pending state and denial before following the email, and report precisely which state ran. Keep these probes in the suite. Record booleans only. Resolve setup failures before calling a product test red.

### Drive the product

1. Start at `/`, type a note in **Your note** and expand **Link settings**. Require **Private** after **Public**. On 02 the first product failure should be the missing radio. Keep the actual failure, exit code and commit.
2. Choose **Private**, reload, complete email sign-in in the same browser and explicitly publish. Require the short URL and a private label. Publish a second version. Go through **Account → My shares → History**, add a fresh recipient and copy the version 1 link.
3. Open that pin signed out. Get the generic missing page with sign-in. Verify the invited email in that browser and return to version 1. Compare the first HTML and exact raw text. An unrelated account cannot read it. Remove the recipient, keep their browser signed in and repeat the requests. Require 404 immediately and two versions throughout the access changes.

## Make the same test pass

### Private shares and verified invitations

Extend [Visibility](../../src/lib/rules.ts), [Composer](../../src/components/Composer.astro), [composer.ts](../../src/scripts/composer.ts) and the [library labels](../../src/lib/server/ownership.ts) to distinguish all three settings. Keep link-only as the default. Preserve the selected setting through backup, pending payloads, retries and the published state. In [links.ts](../../src/lib/server/links.ts) issue short URLs for private and public. Never create a token for private. Preserve the `url: null` result on disabled or changed destinations, including old receipts. Expose **Manage access** after publishing.

Add forward SQL under [migrations](../../supabase/migrations). Extend the visibility and receipt destination checks to include `private`. Keep `link_id` required only for link destinations. Add `slip.invitations` keyed by share and normalized email, with a nullable bound Auth account ID and unique bound account per share. Keep new data in the restricted schema with row-level security, no direct browser grants and explicit deletion order.

- Extend [Access.astro](../../src/components/Access.astro) and [access.ts](../../src/scripts/access.ts) with **Make private**, **Invite** and **Remove**. List recipients only on the owning private share's history. Add `invite` and `remove-invite` actions to `POST /api/shares/access` with `shareId`, `policyRevision` and `email`. Reuse same-origin JSON, exact field checks, verified owner, live share lock and revision check. Trim and lowercase addresses consistently with Auth. Preserve dots and plus tags. Reject malformed addresses and self-invites beside the field. An existing invite never becomes a second row or changes its binding.
- Use the current account ID and only email confirmed by the Auth server. Check `email_confirmed_at` and the current address from `getUser()`. Do not trust submitted identity, user metadata or a session's cached email. [Supabase user fields](https://supabase.com/docs/guides/auth/users)
- On invite, bind an already verified matching account using trusted Auth records. Require email confirmation in local and hosted Auth configuration. Treat any legacy identity without reliable verification as pending until a fresh email sign-in. Otherwise leave it pending. Give the owner the same success state either way. After a successful [PKCE callback](../../src/pages/auth/callback.ts), bind matching pending rows to the confirmed account before returning the reader. Update only existing unbound invitations on still-private, undeleted shares. Serialize with removal under the share lock. Acceptance cannot recreate a removed row. Check bound ID and currently confirmed matching email on every read. A changed address or another account with that address needs a fresh invitation.
- Reuse the [email form](../../src/components/LibrarySignIn.astro) in [Missing](../../src/components/Missing.astro) for signed-out short HTML. Use identical markup for unknown and denied paths. Compute the return path from the current pathname in the browser. Allow only canonical short reader and short pin paths in addition to today's allowlist. Keep tokens, query strings, fragments and arbitrary destinations out of the email. Check the same allowlist on callback and run the normal reader check on return. GET and HEAD never accept invitations or change data.
- Every successful owner policy change advances the revision once without changing the version count or latest date. Use 401 for signed-out management, 404 for another owner or a missing/deleted share, 409 for stale or inapplicable changes and 422 for field errors. After an uncertain reply reload current settings. Keep disabled owner editing and restore separate from reader access.

Rebuild and repeat `private-return` unchanged. Preserve both reports. Add the remaining cases below one at a time before their implementation.

## Protect an ordinary link

Extend the same access form and endpoint with `set-password` (new password in the JSON body) and `remove-password` for link-only shares. Use a labeled password field, clear it after submission and show only whether protection is set. Reject empty input or more than 256 UTF-8 bytes before hashing. Preserve the entered characters. Use a maintained Argon2id library with fresh random salts and the encoded parameters in `slip.links.password_hash`. Use at least 19 MiB, two iterations and parallelism one. Limit concurrent hash work. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

1. Add a nonnegative `grant_revision` to links. Keep the active link digest and sealed token rules. On replacement carry the hash to the fresh link ID and clear it from the retired row. For revoke, retain the hash only for the last revoked link pending reopen. Transfer it once on reopen. Clear it on leaving link-only or deletion. Expiry does not retire the token. Invalidate grants on every password, token or lifecycle change, including removal and clearing expiry.
2. For a valid, enabled, protected token without a grant, render **Enter password** on latest and pinned HTML. Return 200 with only the unlock form and no note metadata. Never send an unlock form as raw text or an image. Submit same-origin JSON to `POST /l/<token>/unlock` in `src/pages/l/[token]/unlock.ts`. Take the existing path from the browser. Keep passwords out of URLs, HTML values, query strings, browser storage, logs and receipts. No account required.
3. Require HTTPS. Limit attempts in Postgres before invoking Argon2id. Start with 10 attempts per active link per 10 minutes across instances, two for the test case. Make the limit configurable. Return 429 with a retry delay. Return a generic wrong-password message for a failed attempt. Verify outside the write lock, then recheck the enabled share, live link ID, digest and revision under lock before granting access. If policy changed, issue no cookie. No grant for an invalid, disabled or retired link.
4. On success store only a digest of a random grant handle, share ID, link ID, grant revision and absolute expiry in `slip.link_grants`. Use a separate host-only `Secure`, `HttpOnly`, `SameSite=Lax` cookie per link, with a nonsecret name suffix, path `/` and `Max-Age=3600`. Reload the same selected reader. Enforce `slip.policy_now() < expires_at` on the server without sliding renewal. One browser can unlock two different links independently. [Cookie attributes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)
5. Check grant digest, link and revision together with current policy on **every** token read. A signed-in owner following the protected token also unlocks it. Their enabled short URL remains owner-only. After password removal an ordinary link works without a cookie. Setting a password again must require a new unlock. Prune expired grant and attempt rows with the private cleanup job.

## Publish and restore screenshots

### Keep the writing surface

- Keep the existing textarea, native text paste, desktop focus, touch behavior, theme, **Copy text** and two Tabs from the note to **Publish**. Place a keyboard-accessible **Add screenshot** picker beside **Copy text** above the note, visible with settings closed, available even without clipboard image support. Preserve the current selection before focus moves to the picker. Cancel changes nothing.
- Handle a paste only when it contains image files. Keep any plain text from the same paste exactly once. Replace the selection with that text followed by one marker per file in order, then place the caret after the insertion. Use a stable numbered slot such as `![Bridge at sunset](slip:1)`. Keep slots independent of storage keys and reader URLs. Offer a compact preview, labeled **Alt text**, **Remove** and inline errors for each item. Editing alt text updates the escaped marker and vice versa. Preserve surrounding text, focus and scroll.
- Use one parser for recognized slots and a version manifest in source order. In plain text expand only attached markers. In Markdown resolve actual image nodes through the existing parser, keeping code literals intact. Render ordinary external images as their alt text. Never fetch external images or treat hand-typed text as an upload. Reject a duplicate or broken attachment with a local correction or removal option. A text-only note containing marker-like text remains valid. Removing a marker updates the manifest without discarding a pending file.
- Keep the 100,000 UTF-16 unit limit on the visible source, including markers. A screenshot-only note is valid. Empty text without an attached file remains invalid. Preserve errors and the offending inputs. Use 375 px touch and keyboard layouts and the 1366 px desktop cases to protect the existing plain editor.

### Keep files with the right draft

Use immutable local UUIDs for files. Store structured-cloned Blobs under separate `file:<uuid>` records in the existing `drafts` object store. This keeps the [version 1 database used by upgrade tests](../../tests/slice-02/upgrade-01.spec.ts) readable. Store source, format, slots, alt text, file IDs, content digests and any base-version image IDs in the draft. Commit new files and references in the same IndexedDB transaction. Do not rewrite large Blobs on every keystroke.

- Keep JSON backups and tab notifications small. Include the manifest in the cross-tab fingerprint, pending snapshot, `samePayload` and `settlePublish`. Never serialize file contents, object URLs or secrets into localStorage. Announce a new file reference to other tabs only after its Blob commits. On recovery resolve all referenced files before enabling publish. If storage fails or a file is missing, show which item needs attention, preserve text and available files and offer reselect or remove. Never silently publish a partial note.
- Wait for saves before email sign-in or network writes. On explicit signed-in publish, freeze the exact snapshot with `expectedAccount`, UUID, base and file digests. Save it before the first upload. Keep subsequent typing, alt changes, removal and file replacement in a separate editable revision. Keep the original files until their request settles. Preserve the pending snapshot across reload, sign-in, account mismatch, network uncertainty and 5xx. Never automatically send after a sign-in callback.
- On exact confirmation clear only the matching request and snapshot. Keep later edits and other tabs' work, and rebase only an edit continuing the confirmed base. Reuse server image IDs for unchanged files in that edit. A continued **new** draft needs its own bytes and fresh upload scope. Remove local Blobs only when no saved draft, recovery copy or pending snapshot references them. Revoke temporary preview URLs when replaced. Keep the [restore slot](../../src/scripts/history.ts) independent.

### Stage bytes privately

Add `src/lib/server/screenshots.ts` and a server-only Storage client. Supply a dedicated runtime Storage credential through [Astro's server environment](../../astro.config.mjs). Never send a privileged key or storage key to the client. Use a private bucket with no browser read, write or list policies. Stream authorized downloads through Slip. Do not expose public or signed object URLs. [Supabase private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)

1. Send one file at a time to same-origin `POST /api/shares/uploads` as bounded multipart data. Include `expectedAccount`, `requestId`, `fileId`, SHA-256 and, for edits, `shareId` and `base`. Require the verified account and ownership of an undeleted edit target. Bind new-share uploads to the owner and publish request until the share exists. Never accept an object path from the browser.
2. Cap the body while reading. Verify actual PNG, JPEG or WebP data and claimed type, decode with a maintained image library and a pixel limit, and derive dimensions, byte count, MIME type and digest on the server. Accept at most 5 MiB and 20 million pixels per file, eight attachments per version. Check the count at staging and again in publish, including reused images. Count upload attempts across instances before expensive work. Start with a configurable 40 per account per 10 minutes and lower it for a dedicated test. Give the specific item a clear size, type, dimension, count or retry error. No invalid file reaches Storage. Keep the separate publish quota.
3. Add `slip.staged_uploads` with owner, request, file ID, optional edit target, verified metadata, unique random object key, attempt generation, state and lease deadline. Allow one current attempt per owner, request and file. An exact completed upload retry returns the ready result. Changed bytes or a changed target under that identity return 409. A live in-flight attempt asks the browser to wait. Use a five-minute renewable writing lease and a 24-hour idle timeout for ready files. Base both on the database clock. Validate the digest before reuse.
4. Commit a writing row **before** uploading to a fresh immutable key. Use the private Storage API without overwrite, outside the SQL transaction. Mark it ready only after confirmed storage and only if the generation still owns the live row. If a response is lost, reconcile the registered key and digest before retrying. A replaced or claimed writer cannot become ready. Preserve its key for cleanup. Keep the same object in place on publish. Promotion changes database ownership only.

### Commit one version

Add `slip.screenshots` for immutable share-owned images with UUID, object key, digest, dimensions, byte count and MIME type. Add `slip.version_images` for share, version, slot, image ID, position and alt text. Use composite foreign keys to the exact version and same-share image. Enforce unique slots per version. Old versions need no rows.

- Extend create and edit with an ordered `images` manifest. Each entry carries a slot, alt text and either a local file ID plus digest or an image ID from that editor's base version. Parse positions from source on the server. Require exact correspondence to the attached slots. Keep the current fingerprint tuple for empty or absent manifests. For images append the canonical ordered values, excluding transient upload attempts and keys. A changed digest, placement, alt or identity under a completed ID is 409 `request_reused`.
- Keep the owner advisory lock, completed receipt lookup, deleted-claim check, owner row lock, quota and base checks in [publish.ts](../../src/lib/server/publish.ts). For a fresh write, lock requested stages in stable ID order, after locking the edit share. Require the right owner, request, target and ready generation. Check all references before claiming a new slug or advancing the pointer. An old client omitting the manifest on an image-bearing edit must get the existing `refresh_required` error. An explicit empty list removes every attachment from the new version. A cleanup claim that wins must leave no share, slug claim, version, event or receipt. Roll back on any partial failure.
- In one transaction claim or update the share, insert the version and image references, promote ready rows to committed screenshots, write the receipt and charge quota once. Persist a phase change from uploading to awaiting confirmation before sending the publish. A lost publish response must retry **publish first** with the frozen request. Replay precedes stage, quota and base checks even if stage rows are gone. Only a definitive 409 `upload_required` with the missing slot numbers can request restaging the exact files under the same pending intent. Handle that code before the composer clears pending requests for other 4xx replies. Other confirmed validation or base conflicts preserve the editable draft for correction. Never replace an uncertain attempt with a new ID.
- For restore, accept only the existing `fromVersion` command. Copy source, format and that version's ordered references and alt text on the server. Restoring 1 over 2 appends 3. Do not upload, duplicate bytes or mutate versions 1 and 2. Removing an image from latest cannot remove the bytes of a pinned version.

### Coordinate cleanup and publication

Extend `npm run cleanup:shares` and [cleanup-shares.ts](../../scripts/cleanup-shares.ts). Use durable deletion jobs with a unique object key, a claim lease and retry status. Claim under SQL locks, commit, perform Storage I/O, then acknowledge. A confirmed missing object counts as removed. Transient failure leaves retryable work and a nonzero exit. Never delete bucket metadata directly or hold a database transaction across remote I/O.

1. For abandoned writes and aged ready uploads, claim the same stage row that publish locks. Skip live leases. Mark it unavailable and enqueue its key atomically. Check the key is uncommitted. If publish won, skip it. If cleanup won, restaging uses a fresh key and generation. Reconcile late completions by re-enqueuing their original key. Sweep old untracked objects only under the dedicated staging prefix, checking both stage and committed ownership again before removal. Cover the case where a process stops after writing bytes but before acknowledging them.
2. On confirmed deletion, close access at the existing `deleted_at` commit. For a deleted share lock its row before its uploads. Enqueue each distinct committed and staged key before removing references, receipts, invitations, grants, link data, versions and the share in one transaction. Preserve the permanent slug claim and independent quota window. Prevent new stages or commits for that share while cleanup is pending. Clean up orphaned new-share stages separately.
3. After a crash, retry only the outstanding work. A second worker skips claimed items. Remove successful job records after convergence. Require no leftover bytes or share-specific records beyond the slug reservation. Keep the existing text-only cleanup path working without a Storage job or credential when no objects need work.

## Apply one read policy

Extend [read.ts](../../src/lib/server/read.ts) to return an allowed selection, a locked HTML challenge or a missing result. Pass the verified viewer and grant context from [middleware](../../src/middleware.ts). Resolve address, `slip.enabled(s)`, current identity or grant, selected version and any requested image membership together before exposing content, metadata or redirects. Keep owner management queries separate.

Add `v/[number]/images/[imageId].ts` under both `src/pages/share/[slug]/` and `src/pages/l/[token]/`. Require canonical pins and exact membership. There is no unversioned image route. The latest HTML always uses the number it selected. On success stream the original bytes with verified MIME type, length and `nosniff`. HEAD returns the same status and headers without bytes. If authorized storage is temporarily unavailable, fail closed with a generic retryable error and no redirect.

Use a shared screenshot component in [Reader](../../src/components/Reader.astro) and [Markdown](../../src/components/Markdown.astro). Render accessible alt text, stored width and height, responsive sizing and lazy loading for later images. The first HTML must work without scripts. Use only same-family pinned sources. A token reader may reference its own authorized token only in the same-origin image path when needed for script-free rendering. Never add a token to short pages, owner previews, text-only markup or denial responses. Preserve the [existing clipboard paths](../../src/scripts/reader.ts) and exact UTF-8 raw source.

For an owner preview or editor, use a separate `/my-shares/<slug>/v/<number>/images/<imageId>` route. Require the verified owner, a live undeleted share and exact membership even when readers are disabled. No reader uses this route. Keep it out of copied URLs.

### Browser matrix

Use independent owner, verified invited, pending or unverified, unrelated signed-in and anonymous contexts. Include separate fresh and unlocked browsers. For each row, request **GET and HEAD** on the base, `/v/N`, `/raw`, `/v/N/raw` and `/v/N/images/<id>` under both prefixes. Include current and earlier pins, original and replacement tokens, a second link and absent addresses. Repeat after each transition in the same contexts without clearing cookies.

| Current state | Short path | Token path |
| --- | --- | --- |
| Public, enabled | All readers | Missing, including old tokens |
| Private, enabled | Owner and currently bound, verified recipient only | Missing |
| Ordinary link-only, enabled | Owner only | Anyone with the active token |
| Protected link, enabled | Owner only | Current unexpired grant for that link, otherwise HTML challenge and empty raw/image denial |
| Password changed or link replaced | Owner only | Earlier grant fails. Replaced token is missing. Current protected link requires fresh unlock. |
| Invitation removed or address no longer confirmed | Owner and remaining eligible recipients only | Missing for private |
| Expired, revoked or deleted | Missing for everyone, including owner | Missing for everyone, even with a grant |
| Unknown share, retired token, absent version or image outside the selected version | Missing for that selection | Missing for that selection |

Compare denied HTML with the same session's generic 404. Raw and image denials are empty 404s. No denial, challenge or HEAD leaks source, alt text, dimensions, image bytes, link values or a redirect. Compare allowed HTML, raw buffers and image digests in memory. Keep `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow` on all responses including failures, uploads, policy actions and unlocks. Assert no shared cache, 304 or redirect substitutes for a new decision. Recheck open-page **Copy text** and a deferred image after access changes.

For each identity, also check search, library pagination, history, preview bytes, edit, restore, upload to an existing share, link recovery, invitation, password and lifecycle actions. Only the owner can manage an undeleted share. Expiry and revocation still allow owner management while withholding reader URLs. Once deleted, no owner path can serve it or recreate it on replay.

## Repeat red and green

Each name is a file stem under `tests/slice-03/`. Run `npm run verify:03 -- --case <name>` before implementing the missing behavior. Commit the failing test, record the first product assertion and exit code, fix the cause and run it unchanged. Add each migration only after its dependent case. If a case already passes, record the observation. Use the [browser helpers](../../tests/support/composer.ts), [inbox](../../tests/support/inbox.ts) and [real response capture](../../tests/support/shares.ts). Keep the original 01 and 02 assertions.

| Case after `private-return` | Product entry point and required result |
| --- | --- |
| `private-policy` | Invite an existing verified account and a pending address. Verify binding, removal before sign-in completes, same-session removal after acceptance and re-inviting. Switch an active link to private and back. Check both URLs and owner-only actions. |
| `link-password` | From history set a password. Open latest and a pin in a fresh browser. Check challenge, wrong input, low fixture limit and 429. Use a separate fixture to unlock without signing in. Verify cookie flags, same selected path, no grant on a different link and independent simultaneous unlocks. |
| `grant-lifecycle` | Repeat the matrix at one hour minus 1 ms, at one hour and after. Change, remove and set a password again. Replace, expire, clear, revoke, reopen, switch away and return. Check original and new tokens, old grants, receipt replay and unchanged version counts. |
| `screenshot-draft` | Paste a generated PNG at a selection. Exercise mixed text and file paste, edit alt, reload, follow Mailpit and reopen. Use the picker without clipboard image support, cancel and remove. Test a blocked or failed IndexedDB save, concurrent tabs and immediate text recovery. |
| `screenshot-upload` | Start from a signed-out draft. Interrupt the first upload, refresh and retry through **Publish**. Drop a successful upload reply separately. Require the original file and settings, one committed object and one version. Repeat for a picker-only screenshot with no prose. |
| `screenshot-limits` | Use local PNG, JPEG and WebP fixtures at and above 5 MiB and 20 million pixels, a mismatched type, eight and nine items, and blank and overlong text. Check client and server errors, retained inputs, no invalid object, upload quota and normal retry. |
| `screenshot-receipts` | Hold or drop a committed reply for create and edit. Change text, alt or file while pending. Reload and reauthenticate. Verify original manifest replay, one receipt, account mismatch handling and **Continue draft**. A changed manifest under the completed ID returns 409. |
| `screenshot-versions` | Publish plain 1 with image A and Markdown 2 with B. Restore 1 from history as 3. Compare raw and image bytes for all three, placement, alt and dates. Versions 1 and 3 share bytes. A under 2 and B under 1 are missing. Repeat for public and link-only, including a stale edit. |
| `screenshot-reader` | Read with scripts off, then use keyboard, clipboard denial and mobile picker. Check dimensions before bytes arrive, scrolling, alt text and focus. Confirm external image references stay text, code stays literal, reference links still work and version links still copy. |
| `stage-cleanup` | Use two independent requests and the worker. Order cleanup before publish, then publish before cleanup. Lose an upload acknowledgement and finish a delayed upload after its lease is claimed. Require no partial publish, no deleted committed object and eventual cleanup of abandoned bytes. |
| `delete-images` | Cancel, then confirm deletion. Check pending denial. Order deletion against edit, restore and upload. Stop the worker after queuing and again after object removal but before acknowledgement. Retry twice. Inspect Postgres and private Storage for no leftover content and the permanent slug claim. |
| `access-matrix` | Drive the complete table above with screenshot versions, including private removal, protected and ordinary links, tighter visibility, expiry, revoke, reopen, delete and disabled owner previews. Check bytes, headers, no redirects and no unauthorized writes on new requests. |
| `upgrade-02` | Start from the pre-03 schema, migrated 02 receipts, links, Markdown versions, old browser records and a pending edit. Upgrade, replay and compare original URLs, raw bytes, quota and claims. Then attach, invite, protect, restore and delete through the app. |

Use a real clipboard PNG and a system paste shortcut in Chromium, and the native file input with Playwright. Keep any synthetic mixed-clipboard fallback separate from the real paste proof. Split long scenarios into isolated accounts so the runner’s five-write publish cap still exercises its original behavior.

Use the [SQL clock pattern](../../tests/slice-02/expiry-revoke.spec.ts) only in the disposable database and restore it in `finally`. Keep the real browser cookie alive while advancing server time so the boundary proves server enforcement. Use [controlled locks](../../tests/support/race.ts), independent observers as in [delete-cleanup](../../tests/slice-02/delete-cleanup.spec.ts) and a runner-local Storage relay to pause real requests and acknowledgements. Observe the writer or worker waiting before releasing it. Avoid sleeps, simulated successful writes or test controls in the shipped app. Register fixture values before assertions. Never include note or image contents, alt text, email addresses, passwords, grants, keys or token paths in evidence.

## Upgrade and produce the proof

- Keep the original three SQL migrations and [offline 02 upgrade](../../scripts/upgrade-02.ts) intact. New SQL must also run on a fresh text-only verification stack with no Storage schema. Provision the private bucket separately using a repeatable server-side command, `npm run setup:storage`. Fail closed if it is public or misconfigured. Use the generated local Storage credential only in the runner, server and private worker. Preserve existing hashes, timestamps, claims, quota, receipts, active and retired link IDs, and the same server secret. Default to empty image and invitation sets, no password and no grants.
- In the 03 upgrade case, apply only the three original migrations, complete `upgrade:02` and seed disposable 02 data before applying pending SQL. Run bucket setup twice. Keep the 01 fresh install and 02 upgrade-from-01 paths. Document the offline order, configuration, backup and rollback in [README](../../README.md). Drain incompatible readers and cleanup workers before an upgrade. No deployment is part of this slice.
- Update [verify-slip](../../.agents/skills/verify-slip/SKILL.md), its [feature map](../../.agents/skills/verify-slip/features/README.md), [Playwright guidance](../../playwright.config.ts) and [doctor](../../.agents/skills/verify-slip/doctor.mjs). Accept 03, enumerate actual case counts and require the HTTPS, verified identity, bucket and selected upgrade checks. Verify revision, full selection in CI, unique tests, expected and observed actions, clean scan, no errors or skips, exit 0 and full cleanup including proxy and workers.
- Extend `recordSensitive` and [report handling](../../tests/support/report.ts) to cover new credentials and fixture markers, including encoded forms. Use safe counts, status codes and equality flags. Keep each run's report outside Git. Stop children and remove disposable data even on failure and interrupt. Record the commands, revision, red and green observations, teardown and any blocked checks in the PR.

From a clean checkout run each suite separately on the same Docker host. Use the printed report path from each run for its corresponding shell variable. Repeat the full verification with fresh fixtures.

```sh
npm ci
npm run check
npx playwright install chromium
npm run verify:01
node .agents/skills/verify-slip/doctor.mjs "$REPORT_01" 01
npm run verify:02
node .agents/skills/verify-slip/doctor.mjs "$REPORT_02" 02
npm run verify:03
node .agents/skills/verify-slip/doctor.mjs "$REPORT_03" 03
```

In [hosted CI](../../.github/workflows/ci.yml) extend the existing fail-fast-disabled matrix to `['01', '02', '03']`. Keep isolated Ubuntu 24.04 runners, Node 24, read-only permissions, checkout of the PR head SHA, `npm ci`, `npm run check` and `npx playwright install --with-deps chromium`. Install OpenSSL and `libnss3-tools` for 03. Document equivalent local prerequisites. Keep `TMPDIR` set to the runner temp directory. The new job must run these two commands.

```sh
npm run verify:03
node .agents/skills/verify-slip/doctor.mjs "$RUNNER_TEMP"/slip-verify-03-*/report.json 03
```

Keep the filtered seven-day failure summary only. No app logs, raw reports, certificates, traces, images or browser state in artifacts. Require successful `verify (01)`, `verify (02)` and `verify (03)` on the same implementation head. Green checks on the plan alone do not establish Slice 3 coverage.
