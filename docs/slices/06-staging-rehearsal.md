# 06. Staging rehearsal and launch preflight

Proposed after [Slice 05](05-report-delivery.md) merged in [#7](https://github.com/aduthekaddu/slip/pull/7). Prove that a browser can publish a [5 MiB screenshot](../../SPEC.md#write-and-publish) through a local HTTPS proxy. A reader should get those exact bytes from the pinned version. A refused upload must leave the draft usable.

## Reuse the release suite

At [c59c8c9](https://github.com/aduthekaddu/slip/commit/c59c8c93d8ccca2074dea284fe855f55c49a4692), [the runner](../../scripts/verify.ts) already puts slices 03 and 04 behind [trusted loopback HTTPS](../../scripts/loopback.ts). The proxy streams requests to Node without a body limit.

| Existing proof | What it covers |
| --- | --- |
| [Screenshot limits](../../tests/slice-03/screenshot-limits.spec.ts) | The picker flags a file one byte over. The [request helper](../../tests/support/screens.ts) posts multipart uploads through HTTPS. It expects 200 at 5 MiB and 422 one byte over. |
| [Standalone](../../tests/slice-04/standalone.spec.ts) and [versions](../../tests/slice-03/screenshot-versions.spec.ts) | The browser publishes small screenshots. A guest reads matching bytes. The versions case compares pinned source and images after edits and restore. |
| [Upload recovery](../../tests/slice-03/screenshot-upload.spec.ts) | The browser retries an interrupted upload or lost reply. One version and one object remain. |

## Prove the missing proxy limit first

The [file limit](../../src/lib/images.ts) is 5,242,880 bytes. The [upload route](../../src/pages/api/shares/uploads.ts) allows another 16,384 bytes for multipart fields and boundaries. Use 5,259,264 bytes as the local proxy's upload body limit. A cap of exactly 5 MiB would reject a valid file.

- [ ] Commit `tests/slice-04/ingress.spec.ts` first. Include `ingress` in the runner's queue group with `SLIP_REPORT_MODE=queue` and no `SLIP_REPORT_URL`. Run `node scripts/verify.ts --slice 04 --case ingress` against the unchanged proxy and app.
- [ ] Sign in through Mailpit. Use the upload helper to post a synthetic PNG padded to 5,259,265 bytes to `/api/shares/uploads`. Expect HTTP 413 at the proxy and no new `slip.upload_attempts` row for that account. Check counts through a separate database connection.
- [ ] The current proxy should pass the request to Node, which counts the attempt and returns 422. Record the actual first failure. A missing case, failed startup, or lost session does not count. If the check passes, record that result and investigate before changing anything.
- [ ] Enforce the upload body limit in the disposable proxy before forwarding to Node. Keep Slip's file limit and 422 response unchanged. Return 413 with the same [privacy headers](../../tests/support/shares.ts) and no redirect. Rerun the same command and test unchanged. Require zero new staged rows, objects, or versions on refusal. Record both revisions and exit codes.

## Publish and recover through the browser

- [ ] Extend `ingress` with the existing production preload, disposable Supabase, private bucket, Mailpit, and temporary browser trust. Build and run with one `SLIP_ORIGIN`. Bind Node privately. Restrict the proxy to that host, replace forwarded headers, set `X-Forwarded-Proto` to `https`, and disable shared caching. Keep test controls outside Slip.
- [ ] Reuse the padded PNG fixture. In Chromium, sign in, enter a note, choose **Public**, and use **Add screenshot** with 5,242,881 bytes. Enter alt text, wait for autosave, and try **Publish**. Check the size error beside the file. Expect no upload or publish request. Reload and verify the text, setting, marker, alt text, and file remain. This refusal happens in the editor.
- [ ] Remove the oversized file. Pick a decodable 5,242,880-byte PNG and enter alt text. Save the source, alt text, and file digest in memory. For one attempt, lower the local proxy's cap to 5 MiB. Require a real 413, a visible error, and no new object or version. Restore the normal cap even on failure. Reload, check the saved draft, and retry **Publish** without reselecting the file.
- [ ] Observe the browser's multipart POST at the proxy. Require a body larger than the file, upload and publish responses of 200, one version, and one committed private object. Check that the draft clears only after confirmation. Publish a text-only second version through the editor.
- [ ] Open the public pin `/share/<slug>/v/1` signed out with scripts off. Compare the text and alt text with the originals. Fetch the pin's `/raw` and `/images/<image-id>` through the same proxy. Match the exact source, image length, and SHA-256 digest. Require 200, privacy headers, and no redirects. Check that latest shows version 2.

## Keep reports local and verify the candidate

- [ ] Keep [report-restart](../../tests/slice-04/report-restart.spec.ts), [report-queue](../../tests/slice-04/report-queue.spec.ts), and [report-queue-access](../../tests/slice-04/report-queue-access.spec.ts) in the same release run. Require a 303 then 200, a readable receipt after a Node restart, one committed row per confirmation across retries, and denial after revocation.
- [ ] Keep [public-report](../../tests/slice-04/public-report.spec.ts) as the positive control for the disposable receiver. Compare its cumulative attempt count before and after the queue group, including `ingress`. Require zero increase. Keep the startup checks that reject external report settings. Restrict the running app to the disposable services and fail on any attempt to contact an external destination.
- [ ] Update [Doctor](../../.agents/skills/verify-slip/doctor.mjs) to require the queue step and the exact test count for `ingress`. Update the [case map](../../.agents/skills/verify-slip/features/README.md) and [runbook](../../README.md#check-a-standalone-release). On a clean implementation commit, run `npm run check` and `npm run verify:release`. Require complete reports for 01 through 04, no skips, clean scans, and exit 0.
- [ ] Match the full PR head SHA to the [CI workflow](../../.github/workflows/ci.yml) run and checkout. On Ubuntu 24.04 with Node 24, require `verify (01)`, `verify (02)`, `verify (03)`, and `verify (release)` to pass on that SHA. Link the run. Repeat after any change.
- [ ] Check cleanup on success, failure, and interruption. Stop Node, its peer, the proxy, relay, and receiver. Remove the disposable stack, data, certificates, and browser profile. Scan app and proxy logs for sensitive data. Keep logs and `report.json` private. Share only the revision, command, expected and observed results, aggregate counts, exit status, and cleanup outcome.

## Stop before hosted staging or launch

Local checks prove only the disposable setup. Keep traffic off at every failed or unapproved step.

1. **Selected host.** Wait for an approved host and isolated staging environment. Confirm both provider regions directly, the actual proxy's request limit and headers, HTTPS origin, Auth callback, private Storage, test inbox, and cleanup schedule. Stop before any spend, provisioning, DNS change, or hosted setting change.
2. **Rollback.** Verify a snapshot restore in isolation before migrations. If a check fails before writes, restore the matching build, settings, secret, database, and Storage together. After acceptance, stop intake, preserve committed rows and objects, and fix forward. Check counts and a retry before reopening. Never switch to the test receiver.
3. **Hosted rehearsal.** After separate approval, rebuild the exact green revision for that origin. Follow the [standalone runbook](../../README.md#check-a-standalone-release). Repeat the browser, receipt, restart, retry, and revocation checks with synthetic data. Record separate staging evidence, rehearse rollback, and remove the fixtures. Never point the disposable runner at hosted services.
4. **Report handling.** Get approval for who triages reports, who has access, escalation, retention, deletion, and the destination. A receipt proves a database commit only.
5. **Deployment.** Require separate deployment approval and verify the approved delivery path before opening traffic. Measure [production performance](04-release-readiness.md#decisions-before-launch) only with real traffic.
