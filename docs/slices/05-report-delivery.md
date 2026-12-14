# 05. Report delivery and staging

Proposed follow-up to [Slice 04](04-release-readiness.md) in [#6](https://github.com/aduthekaddu/slip/pull/6). Keep a public report and its receipt across Node restarts. Record the same confirmation once, even on retry. Prove this locally with synthetic records before requesting a staging rehearsal.

## Where a report goes

At [04e5ceb](https://github.com/aduthekaddu/slip/commit/04e5ceb973e1c765bcef86a9b7b3fb2ae31aae05), even [production startup](../../scripts/require-release.ts) requires a [loopback URL](../../src/lib/server/report-url.ts). The [test receiver](../../tests/support/receiver.ts) checks only the public slug and version in memory. [Slip](../../src/lib/server/reports.ts) waits for HTTP 204 and remembers success for five minutes in one Node process.

| Option | What it takes |
| --- | --- |
| Private queue in Slip's Postgres database (recommended) | Reuse the [share lock](../../src/pages/api/shares/access.ts) and [publish receipts](../../src/lib/server/publish.ts) as precedents. One transaction checks access and records the report. Slip must protect and clean up the rows. |
| Separately configured receiver | A second service could manage its own records. It would need an approved destination, credentials, a stable retry key, and proof that it stored the report before acknowledging it. Defer this path. |

In queue mode, **Report received** means the database committed the report. Forwarding, human review, a moderation interface, and live data stay out of scope.

## Prove the first change locally

- [ ] Before changing Slip, commit `tests/slice-04/report-restart.spec.ts` and restart support in the [release runner](../../scripts/verify.ts). Keep controls outside the app. Run `node scripts/verify.ts --slice 04 --case report-restart` against the unchanged #6 app with its disposable receiver.
- [ ] Publish two public versions. With JavaScript off, confirm version 1 by keyboard while signed out. Check the 303 redirect and **Report received**. Restart only Node. Keep the origin, database, secret, and browser session. Reload within five minutes. Expect the first failure on the receipt GET, with 404 instead of 200. Treat startup or cookie loss as a setup failure.
- [ ] Implement the queue and select it in the runner for this case. Rerun the same command with the test unchanged. Require 200 and the same receipt after restart. Record both revisions, modes, expected and observed results, and exit codes.

## Accept one report per confirmation

- [ ] Share one delivery configuration parser across the [reader](../../src/components/Reader.astro), [report route](../../src/pages/share/%5Bslug%5D/v/%5Bnumber%5D/report.astro), and startup check. Accept explicit queue mode without a URL or the existing loopback-only `SLIP_REPORT_URL`. Test production startup with each. Reject missing, mixed, unknown, or external settings before listening. Hide **Report** locally when unconfigured. Describe the destination in the confirmation.
- [ ] Add a server-only table in the private `slip` schema through a migration. Make the combination of share ID, displayed version, and a digest of the form request ID unique. Store only those fields and acceptance time. Exclude content, images, reporter details, and credentials.
- [ ] On confirmation, lock the share. In a fresh statement under that lock, require public visibility, `slip.enabled`, and membership of the displayed version. Insert or reuse the matching row before commit. Only then issue the existing path-scoped receipt cookie and redirect. On GET, check [current access](../../src/lib/server/read.ts) and the matching receipt without writing. Keep the five-minute browser window separate from retention.

Add each case before its fix. Use real browser requests and check committed rows through a separate database connection.

| Exercise | Required evidence |
| --- | --- |
| Latest and pinned readers | Reading alone writes nothing. Confirming after another publish still records the displayed version. Refresh adds nothing. A fresh form for the same version records a separate report. |
| Duplicate and concurrent submissions | Submit one form twice in sequence. Race two copies of a fresh form through separate Node processes sharing Postgres. Pause one request to prove overlap. For each pair, both callers see the same receipt. Require one new row and zero outbound reports. |
| Write failure and lost reply | Force a rollback in the disposable database. Expect 503, **Try again**, no receipt, and zero new rows. Retry with the same ID after recovery. Separately drop the response after commit and retry. Each scenario ends with one row. |
| Access changes | Repeat [report-access](../../tests/slice-04/report-access.spec.ts) for private, link-only, expired, revoked, deleted, and missing shares or versions. Require generic 404, no new row, and no visible old receipt. Race a policy change against confirmation in both lock orders. Only a confirmation that wins while eligible can commit. |
| Deletion | Delete a reported synthetic share and run [cleanup](../../scripts/cleanup-shares.ts) twice. Require only the [slug reservation](../../SPEC.md#my-shares) to remain. The report must neither block cleanup nor survive as an orphan. |

## Verify the candidate and rehearse rollback

- [ ] Run the queue cases separately within the full 04 suite. Keep all loopback cases. Update [Doctor](../../.agents/skills/verify-slip/doctor.mjs), the [verification map](../../.agents/skills/verify-slip/features/README.md), and the [runbook](../../README.md#check-a-standalone-release). Require clean log scans, unchanged privacy headers, and teardown of all processes and fixtures even on failure.
- [ ] Run `npm run check` and `npm run verify:release` on a clean implementation commit. Require complete reports for 01 through 04 without skips. Match the full head SHA to the [CI](../../.github/workflows/ci.yml) run and all four passing jobs, `verify (01)`, `verify (02)`, `verify (03)`, and `verify (release)`. Repeat after any change.
- [ ] With traffic off, test a restorable snapshot and apply the migration. Before writes, restore the matching build, settings, secret, and snapshot on failure. After acceptance, stop intake, preserve committed rows, and fix forward. Verify counts and a retry before reopening. Never fall back to the disposable receiver for live reports.

## Separate staging and launch decisions

- [ ] After separate approval, use an existing isolated staging app, database, private Storage, and test inbox. Use synthetic records and no real recipient. Stop if this requires account, hosting, DNS, or hosted settings changes.
- [ ] Verify both providers' regions directly. Build the exact green revision with the staging HTTPS origin. Use that origin at runtime through the trusted proxy. Start in queue mode with `NODE_ENV=production npm start`. Follow the runbook for Auth callbacks, migrations, and cleanup.
- [ ] Confirm a synthetic public pin, restart, retry, and verify one committed row independently. Revoke access and confirm denial. Rehearse rollback and remove the fixtures. Record a separate staging receipt with revision, time, mode, aggregate counts, responses, rollback, and cleanup. Keep identifiers, URLs, cookies, credentials, content, and raw logs out of proof.
- [ ] Before any live use, get approval for who handles reports, access and escalation, retention and deletion, the destination, and deployment. Verify receipt at that approved destination separately. Local CI and staging cannot establish live delivery or [production performance](04-release-readiness.md#decisions-before-launch).
