---
name: verify-slip
description: Verify Slip’s browser editor, email sign-in, publishing, readers and owner edits with Chromium and disposable local Supabase. Use for slice 01 changes and CI failures.
---

# Verify Slip

## Launch

From the Slip root, use Node 24, a writable home and a running Docker engine.
Reserve ports 25420–25429 and the Docker project `slip-verify` exclusively.
The runner deletes any previous stack with that ID. Never overlap runs or
use a Docker host where that name belongs to someone else.

```sh
npm ci
npx playwright install chromium
npm run check
npm run verify:01
```

On fresh Ubuntu runners use `npx playwright install --with-deps chromium`.
The last command builds the server, applies migrations to an empty stack,
sets up Auth and Mailpit, generates local settings and starts Slip on a free
loopback port. No .env or manual seed is needed. Cases create their own data.
Require all three preflight checks before trusting browser results.

## Doctor

If anything looks wrong, set `REPORT` to the absolute path printed after
`Report:` and run this read-only check from the same checkout.

```sh
node -e '
const r = require(process.env.REPORT)
const head = require("node:child_process").execSync("git rev-parse HEAD").toString().trim()
const checks = [...r.steps, ...r.preflight]
for (const name of ["build", "stack", "app", "editor loads", "Postgres answers", "test inbox answers"]) {
  if (!checks.some(c => c.name === name && c.ok)) throw Error(name)
}
if (head !== r.revision) throw Error("Different revision")
console.log(head, {dirty: r.dirty}, r.outcome, r.cleanup, r.scan.ok)
'
```

This checks the completed run. The runner itself probes the editor, database
and test inbox before Playwright starts. The email round trip proves sign-in.
Disclose local edits if dirty. Rerun after fixing the first failed step.

## Drive

Read the [feature map](features/README.md). Each focused command replaces
the last launch command and starts from scratch. For the full suite omit
all case flags. Start at `/`, type in **Your note**, choose **Publish**,
then follow **Send sign-in link** through Mailpit in the same browser.
Use the existing specs for fresh reader contexts and database assertions.

## Evidence

Keep the printed `slip-verify-01-*/report.json` under the system temp directory.
Record command, revision, exit status and each test’s expected and observed
actions and results, including persisted versions and reader responses.
Require exit 0, all selected tests passed, clean scan and complete cleanup.
Report missing or skipped paths explicitly. Use real UI actions and services.
Keep app.log local and never share note text, credentials or links.

## Cleanup

Let the runner finish or interrupt it once with Ctrl-C and wait for the report.
Check that the app stopped and the stack and work directory were removed.
If interrupted before cleanup, confirm ownership before stopping only the
recorded server PID and running `npx supabase stop --project-id slip-verify --no-backup`.
Preserve the report and check that it still opens after teardown.

## Helpers

`npm run verify:01` calls `scripts/verify.ts`. It supplies the settings required
by `playwright.config.ts`. Run every case through this command.
