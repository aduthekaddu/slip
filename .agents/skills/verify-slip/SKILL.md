---
name: verify-slip
description: Verify Slip’s browser editor, email sign-in, publishing, readers and owner edits with Chromium and disposable local Supabase. Use for slices 01 through 04 including Markdown, owner history, access, upgrade, cleanup, private invitations, password grants, screenshots, public reports, standalone release checks and CI failures.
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
npm run verify:release
```

Use a clean checkout for release verification. The command runs `npm run verify:01`,
`npm run verify:02`, `npm run verify:03` and `node scripts/verify.ts --slice 04` in order.
It prints a private report directory. Doctor checks each full run on that Git revision.
A nonzero exit stops the sequence. Run each command separately for diagnosis.

On fresh Ubuntu runners use `npx playwright install --with-deps chromium`.
Each verification command builds the server, migrates a disposable stack,
sets up Auth and Mailpit, generates local settings and starts Slip on a free
loopback port. No .env or manual seed is needed. Cases create their own data.
Require all three preflight checks for text runs. For 03 and 04 install OpenSSL and
certutil (Ubuntu package `libnss3-tools`). The two additional checks require a
private Storage round trip with anonymous denial and confirmed email sessions
over loopback HTTPS. Use the temporary browser trust store. Never disable TLS checks.

## Doctor

If anything looks wrong, set `REPORT` to the absolute path printed after
`Report:` and run this read-only check from the same checkout.

```sh
node .agents/skills/verify-slip/doctor.mjs "$REPORT"
```

Check each printed path separately. Add the expected slice number as a second argument to require its entire suite, as in CI. Doctor compares the command, selected cases, test counts, checks, upgrade steps, observations, cleanup and revision. Update its counts when adding tests to a case. The runner itself probes the editor, database
and test inbox before Playwright starts. The email round trip proves sign-in.
Disclose local edits if dirty. Rerun after fixing the first failed step.

## Drive

Read the [feature map](features/README.md). Each focused command replaces
the last launch command and starts from scratch. For the full suite omit
all case flags. Start at `/`, type in **Your note**, choose **Publish**,
and open the public URL in a fresh browser. For the account path, choose **Sign in** in **Link settings** before publishing and follow the email through Mailpit.
Use the existing specs for fresh reader contexts and database assertions.

## Evidence

Keep the printed `slip-verify-NN-*/report.json` under the system temp directory.
Record command, revision, exit status and each test’s expected and observed
actions and results, including persisted versions and reader responses.
Require exit 0, all selected tests passed, clean scan and complete cleanup.
Report missing or skipped paths explicitly. Use real UI actions and services.
Keep app.log and proxy.log local. Never share fixtures, screenshots, note text, credentials or links.
For 04 verify receiver, relay and HTTPS teardown. Check the local metrics in the
layout observations. Never use them as production Core Web Vitals.

## Cleanup

Let the runner finish or interrupt it once with Ctrl-C and wait for the report.
Check that the app stopped and the stack and work directory were removed.
If interrupted before cleanup, confirm ownership before stopping only the
recorded server PID and running `npx supabase stop --project-id slip-verify --no-backup`.
Preserve the report and check that it still opens after teardown.

## Helpers

All four slice commands call `scripts/verify.ts`. It supplies the settings required
by `playwright.config.ts`. Run every case through its slice command. The runner invokes the offline upgrade with its own temporary database and secret.
