# Slip

*Paste it. Pass it on.*

## Run locally

Use Node.js 24 or later.

```sh
npm ci
npm run dev
```

Open the address Astro prints. The starter page saves one plain-text draft in the current browser and can copy it to the clipboard.

## Check and build

```sh
npm run check
npm run build
npm start
```

The starter runs without service credentials. See [SPEC.md](SPEC.md) for the planned sharing, accounts, and storage features.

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
