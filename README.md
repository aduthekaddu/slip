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
| `DATABASE_URL` | The Postgres connection URL. |
| `SLIP_SECRET` | A value generated once for this app with `openssl rand -hex 32`. Keep the same value across restarts. |

```sh
npm run upgrade:02
npm run dev -- --host 127.0.0.1 --port 4321
```

Open the address in `SLIP_ORIGIN`. To test email sign-in, open the Mailpit inbox shown by `npx supabase status`. If you change the browser origin, update the Supabase Auth redirect allowlist to match.

Publishing allows 60 successful writes per account in a rolling 10-minute window by default. Set `SLIP_PUBLISH_LIMIT` and `SLIP_PUBLISH_WINDOW_SECONDS` to positive integers to override these values. Replaying a completed request does not consume quota. Keep `SLIP_SECRET` stable so the server can recover the original link for a retry or an edit.

## Upgrade and cleanup

For fresh installs, apply all migrations and run `npm run upgrade:02` with the server environment before starting Slip, even on an empty database. The local commands above follow this order.

For an existing Slice 01 database, take a restorable snapshot, preserve the original `SLIP_SECRET`, stop traffic and drain all old servers and workers. Apply the pending SQL migrations in filename order (for local Supabase use `npx supabase migration up --local`). Run `npm run upgrade:02` against that same database with its original secret. This verifies the old encrypted links and receipt associations, completes permanent slug claims and seeds quota in a single transaction. A successful rerun is a no-op. Keep traffic stopped on failure. Verify the upgraded server before reopening writes. Before reopening, rollback requires restoring the snapshot together with the old code and key. After new writes begin, fix forward. An old reader ignores the new policy and must never serve an upgraded database.

Run `npm run cleanup:shares` periodically as a private job using the same database and publish window as the server. It processes committed deletions one transaction at a time, skips locked rows and prunes expired quota events. Repeat after interruption. Reader and management access stop at deletion commit, even before cleanup runs. A permanent reservation contains only the slug and opaque claim key. Unexpired quota events contain the owner and time without a share association. Neither operational command runs during HTTP startup.

## Check and build

```sh
npm run check
npm run build
npm start
```

`npm start` loads `.env` when it exists. Environment variables supplied by the host take precedence. Set `HOST` and `PORT` for the built server and set `SLIP_ORIGIN` to the address people open in their browser.

## Verify both slices

Both suites need Node.js 24 or later, a running Docker engine, and free ports 25420 to 25429. Install the Playwright browser once.

```sh
npm ci
npx playwright install chromium
npm run check
npm run verify:01
npm run verify:02
```

To run one case, name it. Repeat `--case` to run more. An unknown name exits with code 2 and lists the cases.

```sh
npm run verify:01 -- --case publish-link-only
npm run verify:02 -- --case pinned-raw
```

Each suite builds the app and starts a local Supabase stack with Postgres, Auth, and a Mailpit test inbox. The stack uses `supabase/config.json` with the project ID `slip-verify` and the ports above. The runner then starts the built app on a free port and runs the browser cases in `tests/slice-NN/`. Each run first stops any earlier `slip-verify` stack, so run one at a time. The first run pulls the Supabase Docker images.

Each run writes `report.json` and `app.log` to a new `slip-verify-NN-*` directory in the system temporary directory and prints the report path. The report records the Git revision, the command, the checks that run before the cases, and each case's expected and observed results. When the run ends, fails, or is interrupted, the runner stops the app, removes the stack and its data, and deletes everything else it created. It exits 0 only when every check and case passes and neither file contains note text, tokens, sign-in links, cookies, or credentials.

Slice 01 exercises a fresh install. The Slice 02 `upgrade-01` case starts with only the two original migrations, creates fixtures through local Auth and Postgres, then applies the pending migration and runs the offline command twice before app preflight. After each run, use `node .agents/skills/verify-slip/doctor.mjs "$REPORT"` with its printed report path. The [verification map](.agents/skills/verify-slip/features/README.md) lists the entry points and expected observations.
