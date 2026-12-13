# Slip

*Paste it. Pass it on.*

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

Publishing allows 60 successful writes per account in a rolling 10-minute window by default. Set `SLIP_PUBLISH_LIMIT` and `SLIP_PUBLISH_WINDOW_SECONDS` to positive integers to override these values. Replaying a completed request does not consume quota. Keep `SLIP_SECRET` stable so the server can recover the original link for a retry or an edit.

### Share a screenshot

Paste a PNG, JPEG or WebP at the cursor or open **Link settings → Add screenshot**. Enter alt text beside the preview. The numbered reference is part of the exact source. Each version can include eight files of up to 5 MiB and 20 million pixels each. The draft and files stay in this browser until publication is confirmed. After an interruption use **Publish** again in the same browser and account.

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
5. Supply all six runtime settings from [Run locally](#run-locally), both region declarations and the disposable receiver URL. Use `NODE_ENV=production npm start`. This loads `scripts/require-release.ts` before the standalone listener. Include that file and `src/lib/server/report-url.ts` with the build. Running the bare entry without the preload skips these checks.
6. Check email sign-in, upload, publish, unlock and removal of reader access. Keep traffic off on failure. Use the matching snapshot and rollback procedure above. Schedule the private cleanup worker separately.

### Report a public share

With the test receiver configured, open **Report** beside the version and select **Confirm report**. This also works without JavaScript. The server checks public access again, then sends just the slug and version. It shows a receipt after acknowledgment or offers **Try again**. Refreshing a receipt reads it without another submission.

The verification runner creates `SLIP_REPORT_URL` for one local HTTP receiver on `127.0.0.1` with an explicit port and path `/report`. It refuses redirects. The receiver compares requests in memory and discards them on teardown. No live delivery is configured. Without this setting the local reader omits the action. Production-mode startup requires this test setting. The server coalesces submissions of the same form for five minutes in one process. It keeps up to 1,024 pending or recent requests and uses a short-lived HTTP-only cookie scoped to that receipt. A restart clears this state.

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
```

Each suite builds the app and starts a local Supabase stack with Postgres, Auth, and a Mailpit test inbox. The stack uses `supabase/config.json` with the project ID `slip-verify` and the ports above. The runner then starts the built app on a free port and runs the browser cases in `tests/slice-NN/`. Each run first stops any earlier `slip-verify` stack, so run one at a time. The first run pulls the Supabase Docker images.

Each run writes `report.json` and `app.log`, plus `proxy.log` for HTTPS, to a new `slip-verify-NN-*` directory in the system temporary directory and prints the report path. The report records the Git revision, the command, the checks that run before the cases, and each case's expected and observed results. When the run ends, fails, or is interrupted, the runner stops the app, removes the stack and its data, and deletes everything else it created. It exits 0 only when every check and case passes and none of these files contains note text, tokens, sign-in links, cookies, or credentials.

Slice 01 exercises a fresh install. The Slice 02 `upgrade-01` case starts with only the two original migrations, creates fixtures through local Auth and Postgres, then applies the pending migration and runs the offline command twice before app preflight. After each run, use `node .agents/skills/verify-slip/doctor.mjs "$REPORT"` with its printed report path. The [verification map](.agents/skills/verify-slip/features/README.md) lists the entry points and expected observations.
