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
npm run dev -- --host 127.0.0.1 --port 4321
```

Open the address in `SLIP_ORIGIN`. To test email sign-in, open the Mailpit inbox shown by `npx supabase status`. If you change the browser origin, update the Supabase Auth redirect allowlist to match.

Publishing allows 60 successful writes per account in a rolling 10-minute window by default. Set `SLIP_PUBLISH_LIMIT` and `SLIP_PUBLISH_WINDOW_SECONDS` to positive integers to override these values. Replaying a completed request does not consume quota. Keep `SLIP_SECRET` stable so the server can recover the original link for a retry or an edit.

## Check and build

```sh
npm run check
npm run build
npm start
```

`npm start` loads `.env` when it exists. Environment variables supplied by the host take precedence. Set `HOST` and `PORT` for the built server and set `SLIP_ORIGIN` to the address people open in their browser.

## Verify slice 01

The slice 01 checks need Node.js 24 or later, a running Docker engine, and free ports 25420 to 25429. Install the Playwright browser once.

```sh
npm ci
npx playwright install chromium
npm run verify:01
```

To run one case, name it. Repeat `--case` to run more. An unknown name exits with code 2 and lists the cases.

```sh
npm run verify:01 -- --case publish-link-only
```

`verify:01` builds the app and starts a local Supabase stack with Postgres, Auth, and a Mailpit test inbox. The stack uses `supabase/config.json` with the project ID `slip-verify` and the ports above. The runner then starts the built app on a free port and runs the browser cases in `tests/slice-01/`. Each run first stops any earlier `slip-verify` stack, so run one at a time. The first run pulls the Supabase Docker images.

Each run writes `report.json` and `app.log` to a new `slip-verify-01-*` directory in the system temporary directory and prints the report path. The report records the Git revision, the command, the checks that run before the cases, and each case's expected and observed results. When the run ends, fails, or is interrupted, the runner stops the app, removes the stack and its data, and deletes everything else it created. It exits 0 only when every check and case passes and neither file contains note text, tokens, sign-in links, cookies, or credentials.
