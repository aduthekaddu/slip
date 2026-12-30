# Slip

*Paste it. Pass it on.*

## Quick sharing

Start on the home page or open an unused address such as `/share/10000` to fill in the short URL. Write a note or add a screenshot. The draft stays in this browser. Check who can read it in **Link settings**, then choose **Publish**. If the address is taken, enter another one or choose **Use a generated address** and publish again.

Choose **Copy share link** to share the confirmed URL or **Open** to visit it. If Slip loses the reply, **Retry** checks the exact submission. Later changes stay on this device.

Open your public link to keep editing. With **Autosave** on, new text edits go live after a pause. Each changed save creates a version. Reopening a recovered draft leaves it local until you edit or submit it. Use **Read** for the reader or open a numbered version to view that snapshot. If a save fails, keep the draft and retry. If another writer published first, review the latest version before combining changes.

By default, other people can read and copy. In **Manage**, choose **Allow anyone with this public link to edit** to let visitors choose **Edit** and change the text. Anyone who guesses the address can edit too. Only the author can change access, manage screenshots, or restore versions. **Stop shared editing**, revocation, and changing visibility turn off shared editing. Changing back to Public keeps it off.

Guests can add screenshots and use **My shares** in the same browser. A guest cookie lasts 90 days from first use. Clearing it or letting it expire removes management access. Published links keep working. Signing in shows a separate account library. Sign out to return to the browser library.

Apply `20261215010000_guest_writers.sql` and then `20261215020000_public_editing.sql` after earlier migrations with traffic stopped. These migrations keep existing accounts, links and receipts, add browser writers outside Auth and leave shared editing off. Keep `SLIP_SECRET` stable. Preserve request lengths at the proxy. Guest publish bodies allow 1 MiB and management requests allow 16 KiB. The screenshot limit below also applies to guests.

| Limit per ten minutes | Per guest | Across guests |
| --- | ---: | ---: |
| Publish, upload and management requests | 40 | 240 |
| Successful writes | 5 | 30 |
| Upload attempts | 8 | 24 |

Stricter configured write and upload limits still apply. Retries count toward traffic, and completed receipts cost no extra write. The cleanup job prunes old guest requests and unused browser records.

## Run locally

Use Node.js 24 or later and start Docker before starting Supabase.

```sh
npm ci
npx supabase start
cp -n .env.example .env
```

Fill in `.env` with the local settings below. Run `npx supabase status` to see the service values.

| Setting | Local value |
| --- | --- |
| `SLIP_ORIGIN` | The exact browser origin, including the scheme and port. The example matches the local Supabase sign-in settings. |
| `SUPABASE_URL` | The Supabase project URL. |
| `SUPABASE_PUBLISHABLE_KEY` | The Supabase publishable key. |
| `SLIP_STORAGE_KEY` | Supabase service role key. Restrict it to the server, bucket setup and private cleanup worker. |
| `DATABASE_URL` | The Postgres connection URL. |
| `SLIP_SECRET` | A value generated once for this app with `openssl rand -hex 32`. Keep the same value across restarts. |

```sh
npm run upgrade:02
npm run setup:storage
npm run dev -- --host 127.0.0.1 --port 4321
```

Open the address in `SLIP_ORIGIN`. To test email sign-in, open the Mailpit inbox shown by `npx supabase status`. If you change the browser origin, update the Supabase Auth redirect allowlist to match.

Publishing allows 60 successful writes per account in a rolling 10-minute window by default. Set `SLIP_PUBLISH_LIMIT` and `SLIP_PUBLISH_WINDOW_SECONDS` to positive integers to override these values. An unchanged public save creates only a receipt. Slip refuses a new unchanged save once the writer has that many receipts in the window, including receipts for new versions. Unchanged saves leave the full version quota available. Replaying a completed request does not consume quota. Keep `SLIP_SECRET` stable so the server can recover the original link for a retry or an edit.

### Share a screenshot

Paste a PNG, JPEG or WebP at the cursor or choose **Add screenshot** above the note. Enter alt text beside the preview. The numbered reference is part of the exact source. Each version can include eight files of up to 5 MiB and 20 million pixels each. The draft and files stay in this browser until publication is confirmed. After an interruption use **Retry** in the same browser with the same guest cookie or account.

Choose **Private** to start with just the owner. Use **Manage access in My shares** to invite a verified email address, then send the short URL yourself. Ask the recipient to follow the sign-in email in the browser that requested it. Removing an address stops subsequent reads. Changing visibility clears the invitation list.

For a link-only share, use **Set password** in history before sending the link. Passwords and grants require HTTPS. Configure a trusted HTTPS reverse proxy and matching `SLIP_ORIGIN` and Auth callback allowlist, or run the disposable HTTPS suite below. Replacing or reopening a protected link requires a fresh unlock. Changing visibility clears the password. The defaults allow 10 unlock attempts per link and 40 uploads per account every ten minutes. Set positive integers in `SLIP_UNLOCK_LIMIT` and `SLIP_UPLOAD_LIMIT` to change these limits.

## Upgrade and cleanup

For fresh installs, apply all migrations and run `npm run upgrade:02` with the server environment before starting Slip, even on an empty database. The local commands above follow this order.

For an existing Slice 01 database, take a restorable snapshot, preserve the original `SLIP_SECRET`, stop traffic and drain all old servers and workers. Apply the pending SQL migrations in filename order (for local Supabase use `npx supabase migration up --local`). Run `npm run upgrade:02` against that same database with its original secret. This verifies the old encrypted links and receipt associations, completes permanent slug claims and seeds quota in a single transaction. A successful rerun is a no-op. Keep traffic stopped on failure. Verify the upgraded server before reopening writes. Before reopening, rollback requires restoring the snapshot together with the old code and key. After new writes begin, fix forward. An old reader ignores the new policy and must never serve an upgraded database.

For an existing Slice 02 installation, back up the database, Storage and original secret together. Drain all readers, writers and cleanup jobs before applying pending SQL in order. Keep email confirmation enabled in Auth. Existing accounts must complete a fresh email sign-in before they can bind an invitation. Run `npm run upgrade:02` with the same secret and run `npm run setup:storage` twice to confirm the private bucket settings. This also applies to fresh installs. Check the local suites before resuming traffic. If verification fails before reopening, restore the matching snapshot, key and earlier server together. After reopening, fix forward.

Run `npm run cleanup:shares` periodically as a private job using the same database and publish window as the server. It processes committed deletions one transaction at a time, skips locked rows and prunes expired quota events. It also prunes expired grants and attempts, claims expired staging leases and drains a durable deletion queue through the private Storage API. Provide the same Storage settings as the server. On failure repeat the command. Interrupted claims become eligible after five minutes. Ready files idle for 24 hours before collection. A text-only installation with no queued objects needs only the database for cleanup. Reader and management access stop at deletion commit, even before cleanup runs. A permanent reservation contains only the slug and opaque claim key. Unexpired quota events contain the owner and time without a share association. Neither operational command runs during HTTP startup.

## Check and build

```sh
npm run check
npm run build
npm start
```

`npm start` loads `.env` when it exists. Environment variables supplied by the host take precedence. Set `HOST` and `PORT` for the built server and set `SLIP_ORIGIN` to the address people open in their browser.

## Check a standalone release

Keep traffic off during this check. Use the Node 24 runtime and the same dependency lock for build and startup.

1. Declare the app region in `SLIP_APP_REGION` and the Supabase region in `SLIP_SUPABASE_REGION`. Use the same nonempty region name. Check both providers separately before launch. Matching declarations cannot verify placement.
2. Set `SLIP_ORIGIN` to the exact external HTTPS origin without a path or trailing slash **before** `npm run build`. Astro adds its hostname to the trusted list. Use that same origin at runtime. Rebuild after a host change.
3. Follow [Upgrade and cleanup](#upgrade-and-cleanup) with traffic stopped. Keep the bucket private. Keep service credentials, the database URL and the stable secret on the server. Set the Supabase Auth site URL and allow the exact `/auth/callback` URL on this origin. Enable email confirmation.
4. Bind `HOST` and `PORT` on a private interface. Terminate TLS at a trusted proxy. Restrict the host, replace forwarded headers and set `X-Forwarded-Proto` to `https`. Disable shared caching. Log only status and timing. Exclude paths, queries, cookies, bodies and headers from proxy and app diagnostics.
5. Supply all six runtime settings from [Run locally](#run-locally), both region declarations and exactly one [report destination](#report-a-public-share). Use `NODE_ENV=production npm start`. This loads `scripts/require-release.ts` before the standalone listener. Include that file and `src/lib/server/report-url.ts` with the build. Running the bare entry without the preload skips these checks.
6. Check email sign-in, upload, publish, unlock and removal of reader access. Keep traffic off on failure. Use the matching snapshot and rollback procedure above. Schedule the private cleanup worker separately.

### Rehearse screenshot uploads locally

Run `node scripts/verify.ts --slice 04 --case ingress` with the [release prerequisites](#verify-all-four-slices). The command creates a disposable HTTPS origin, test inbox, database and private bucket. It uses queue mode and synthetic files. Never point it at hosted services.

Allow **5,259,264 bytes** on the proxy for `POST /api/shares/uploads`. A 5 MiB file takes 5,242,880 bytes. The remaining 16 KiB covers multipart fields and boundaries. Slip still rejects a file one byte too large with 422. The editor catches that mistake before sending a request. The proxy returns 413 for a body over its cap before Slip counts an attempt.

The browser case lowers the cap to 5 MiB for one request. It checks that a reload keeps the draft, then retries with the normal cap. A signed-out reader with scripts disabled checks the original text, alt text, raw source and image digest on version 1 after a text-only edit.

Run `npm run verify:release` to include the receiver control, queue retries, restart, rollback and revocation. Compare the receiver counts before and after queue mode. Keep reports and logs private. Check teardown and the sensitive-data scan before sharing aggregate results.

Local checks cannot confirm a hosted proxy or a snapshot restore. Follow the [staging and rollback gates](docs/slices/06-staging-rehearsal.md#stop-before-hosted-staging-or-launch) before any hosted run. Keep traffic off until deployment has separate approval.

### Report a public share

On a public reader, open **Report** beside the displayed version. Check the destination and select **Confirm report**. This works without JavaScript. Refreshing the receipt only reads it. A failed write offers **Try again** with the same request ID.

Choose one setting for production-mode startup. Missing, mixed, unknown or external destinations stop startup. With neither setting, local development hides **Report**.

- Set `SLIP_REPORT_MODE=queue` and leave `SLIP_REPORT_URL` unset for the private Postgres queue. **Report received** means the transaction committed. Slip locks the share and checks current public access and version membership again. It stores only the share ID, version, SHA-256 digest of the form request ID and acceptance time. Retrying the form reuses that row across servers and restarts. A new form creates a separate report. Nothing forwards these records.
- For a disposable test only, leave `SLIP_REPORT_MODE` unset. The runner sets `SLIP_REPORT_URL` to a local HTTP receiver on `127.0.0.1` with an explicit port and path `/report`. Slip sends only the slug and version and refuses redirects. The receiver checks requests in memory. Node keeps up to 1,024 pending or recent confirmations. A restart loses those receipts.

The receipt cookie lasts five minutes and applies only to that version's report path. The server checks current public access before showing a receipt. The cookie does not set database retention. Deleting a share hides its receipts immediately. The cleanup worker removes its reports with the versions.

### Rehearse the queue migration

Keep traffic off and drain all servers and workers. Save the current build, settings and stable secret together with a restorable database and Storage snapshot. Verify a restore in isolation. Apply pending migrations in order, including `20261214010000_reports.sql`. Check the private table before starting the matching build with queue mode and the same HTTPS origin. Use synthetic data only.

Before accepting writes, restore the matching snapshot, build, settings and secret together if a check fails. After any acceptance, stop intake and preserve committed rows. Fix forward. Compare committed counts, retry the same form and verify one row and a readable receipt before reopening. Never switch live traffic to the test receiver. [Staging](docs/slices/05-report-delivery.md#separate-staging-and-launch-decisions) needs separate approval.

**Launch remains blocked.** Approve the recipient, handling process and retention first. Verify delivery and provider regions only after deployment approval. Measure real mobile and desktop Core Web Vitals separately when traffic exists. Compare the 75th percentile against the [spec](SPEC.md#implementation).

## Verify all four slices

Slices 03 and 04 require OpenSSL and certutil (Ubuntu package `libnss3-tools`) for temporary loopback HTTPS and browser trust. All suites need Node.js 24 or later, a running Docker engine, and free ports 25420 to 25429. Install the Playwright browser once.

```sh
npm ci
npx playwright install chromium
npm run check
npm run verify:release
```

Use a clean checkout. This runs `npm run verify:01`, `npm run verify:02`, `npm run verify:03` and `node scripts/verify.ts --slice 04` in sequence. Each run uses its own stack. Doctor checks each full report against the same revision. The command prints the report directory and stops on failure.

To run one case, name it. Repeat `--case` to run more. An unknown name exits with code 2 and lists the cases.

```sh
npm run verify:01 -- --case publish-link-only
npm run verify:02 -- --case pinned-raw
npm run verify:03 -- --case private-return --case screenshot-draft
node scripts/verify.ts --slice 04 --case public-report
node scripts/verify.ts --slice 04 --case report-restart
node scripts/verify.ts --slice 04 --case report-queue --case report-queue-access
```

Each suite builds the app and starts a local Supabase stack with Postgres, Auth, and a Mailpit test inbox. The stack uses `supabase/config.json` with the project ID `slip-verify` and the ports above. The runner then starts the built app on a free port and runs the browser cases in `tests/slice-NN/`. Each run first stops any earlier `slip-verify` stack, so run one at a time. The first run pulls the Supabase Docker images.

Each run writes `report.json` and `app.log`, plus `proxy.log` for HTTPS, to a new `slip-verify-NN-*` directory in the system temporary directory and prints the report path. The report records the Git revision, the command, the checks that run before the cases, and each case's expected and observed results. When the run ends, fails, or is interrupted, the runner stops the app, removes the stack and its data, and deletes everything else it created. It exits 0 only when every check and case passes and none of these files contains note text, tokens, sign-in links, cookies, or credentials.

Slice 01 exercises a fresh install. The Slice 02 `upgrade-01` case starts with only the two original migrations, creates fixtures through local Auth and Postgres, then applies the pending migration and runs the offline command twice before app preflight. After each run, use `node .agents/skills/verify-slip/doctor.mjs "$REPORT"` with its printed report path. The [verification map](.agents/skills/verify-slip/features/README.md) lists the entry points and expected observations.
