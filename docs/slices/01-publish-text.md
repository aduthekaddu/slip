# 01. Sign in and publish text

A visitor can publish a public or link-only note as a guest or sign in by email. The original account checks below still apply. A second browser can read it without an account. Deliver this slice in one implementation PR against the starter. Slices 02 and 03 add screenshots, pinned and raw routes, and Markdown. See the [slice dependencies](README.md), [publishing rules](../../SPEC.md#write-and-publish), [access settings](../../SPEC.md#access-settings), and [transaction requirements](../../SPEC.md#implementation).

## Reproduce and research

1. Use Node.js 24 or later. Run `npm ci`, `npm run build`, and `npm start`. In a fresh browser, open the address the server prints. Type two lines in **Your note**, wait for the saved status, and refresh. The starter restores both lines and offers **Copy text**. Try to publish. There is no **Publish** button.
2. Read [the editor](../../src/pages/index.astro) for the existing `localStorage` key, `slip:new-draft`. Check [the Astro config](../../astro.config.mjs) and [the npm scripts](../../package.json). The starter has a standalone Node build. This slice adds `verify:01`, local Supabase migrations, and the browser tests. Document the test prerequisites and runtime settings in the [project README](../../README.md).
3. Trace how an email callback establishes a session the server can verify. Identify where the editor can save its draft before leaving the page. Check how a unique slug constraint and a Share row lock handle two simultaneous writes. Use a disposable local Supabase stack and test inbox for the E2E runs. Supply the app origin and service addresses at runtime. [Supabase server-side auth](https://supabase.com/docs/guides/auth/server-side) · [Postgres unique constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS) · [Postgres row locks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS)

## Write the first failing E2E test

Add the runner and a browser case named `publish-link-only` before changing the app. Follow the [shared runner rules](README.md#run-a-slice). Start the built app with clean fixtures. Check that the editor loads, Postgres answers, and the test inbox is reachable.

1. Seed a two-line draft in the starter's `slip:new-draft` format. Open the editor signed out and check both lines. Edit the note, refresh, and check the edit. Find **Publish**, check that the imported draft kept Link-only, and choose Sign in under Link settings.
2. Open the test email in the same browser session. Complete sign-in and publish the saved draft. Check that the owner receives a link under `/l/`.
3. Open that link in a fresh, signed-out browser. Check that the first HTML response contains the note and that the reader preserves both lines. Confirm that Postgres holds one Share pointing to version 1.

Commit the runner and test so a reviewer can check out the red revision. Run `npm run verify:01 -- --case publish-link-only` against the starter. The expected first failure is the missing **Publish** button after the draft survives refresh. Save the failing assertion and exit code. Fix any setup failure and run again until the test reaches the product assertion.

## Make the same test pass

Move the editor draft to IndexedDB. Import `slip:new-draft` on first use and keep the old copy until the new write succeeds. Save the source, slug, and access setting before email sign-in. Resume the draft after the callback and use the server-verified account as the owner.

On first publish, claim the unique slug, insert Version 1, and set the Share's current version in one transaction. Default new drafts to Public. For Link-only, issue a separate link token with at least 128 bits of cryptographically secure randomness. Store its digest in Link. Render the latest plain text on the server after checking current access.

Rebuild and run the same command with the same fixture and assertions. Keep the red result and save the green result alongside it. A passing test must reach the signed-out reader and the version check.

## Repeat red and green for each remaining behavior

Before implementing each missing behavior below, write its E2E case, run it, and record the failing assertion. Make the smallest change that satisfies it. Rerun that case unchanged and keep earlier cases passing. If a case already passes, record the observed result and continue.

| Case | Drive the running app | Passing result and implementation constraint |
| --- | --- | --- |
| Draft recovery | Start with a starter-format draft. Choose a slug and access setting, refresh, and complete email sign-in. Make an IndexedDB write fail in a separate run. | The editor recovers the original text and settings. A failed save shows a visible error and preserves the input. **Copy text** still works. |
| Validation | Submit empty and whitespace-only text. Try 100,000 and 100,001 UTF-16 code units, including a two-unit character at the boundary. Try a one-character slug, 64 and 65 characters, uppercase letters, an invalid character, and a leading or trailing hyphen. | Valid notes publish. Slugs accept ASCII letters, digits, and interior hyphens, and normalize to lowercase. Invalid input produces a field error, survives refresh, and creates no version. Enforce the same limits on the server. |
| Readers and owner edits | Publish a public note and a link-only note. Read each allowed URL signed out. Compare the anonymous link-only short path with an unused short path. Open the link-only short path as its owner. Try to edit from a second account. | The public short path and active link return the note in the first HTML response. The owner can open the short path and edit. The second account cannot edit. Missing and denied short paths give the same status and generic page, with no note, token, or token redirect. Check `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and indexing protection on share responses. |
| Slug claims | Visit an unused short path. Verify that typing and refresh leave it unclaimed. Race two guest publishes, change the refused address and check the copied replacement link in a third browser. Compare both URLs. Have two signed-in owners publish to it concurrently. For a blank slug, arrange for the first generated candidate to be taken. | The visit writes nothing. One owner creates version 1. The other sees a slug error and keeps the draft. A collision on a generated slug retries with a different slug. Use independent requests and a controlled pause to make the race repeatable. |
| Lost response and double submit | Intercept the link-only publish response after the server commits. Keep the result in test memory and drop the response before the browser receives it. Refresh and retry. Repeat for an edit whose base version is now stale. Also double-submit one draft, then try a changed payload with the original request ID. | An exact retry returns the original Share, version, and active URL. Compare the URLs in memory. Count one committed version per logical publish. A changed payload fails and adds no version. |
| Concurrent edits and drafts | Open the same base version in two owner tabs and submit different edits together. In a separate run, hold a successful reply, type more text in the publishing tab, then release the reply and refresh. | One edit advances the current version and the other reports a conflict with its draft intact. Acknowledging a publish clears only the draft snapshot that succeeded. Later typing survives refresh. |
| Publish rate limit | Use a low limit in the test configuration. Publish through the signed-in flow until the next request exceeds it. | The server rejects that request, creates no version, and leaves the editor draft available for retry. |

For retries, save the pending request ID with its exact draft snapshot before sending. Commit the completed request with the version, keyed by owner and request ID. Compare the saved payload before returning a completed result. Check for that result before checking the base version. For a new edit, lock the Share row before checking the base and assigning the next version.

For a lost link-only response, keep the issued token encrypted in the owner's publish receipt, using a server key from runtime configuration. Have later edit receipts refer to that same Link. Check the authenticated owner and the active Link digest before returning the original URL. Exercise this path through the real publish transaction and browser retry.

## Produce the proof

Run the full suite from a clean checkout with the documented test services. Run it again with fresh fixtures.

```sh
npm ci
npm run check
npm run verify:01
```

Have `verify:01` build and start the app, run the cases, and exit nonzero on failure. On every run, write a JSON report to a fresh directory outside the checkout and print its path. Include the Git revision, command, exit code, and each case's name, expected result, observed result, and pass or fail. Record safe observations such as version counts and whether URLs matched. Check that reports and app logs omit note text, tokens, sign-in links, passwords, cookies, and credentials.

Preserve the report when cleanup runs. Stop the processes and remove the disposable data the run created, including after failure. Post the red and green evidence and rerun command in the implementation PR comment. Keep generated proof out of Git.
