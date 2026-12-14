# Slip verification map

Use [Launch and Doctor](../SKILL.md) from the repository root. Each command
owns one disposable stack. Run commands in sequence. The specs seed drafts
and create accounts through the local inbox. Keep each report with the
entry points it covered. Compare actions, visible outcomes and stored state.
If a prerequisite fails, report the blocked paths and the failed step.

- [Write and recover](drafts.md) covers typing, refresh and storage failures.
- [Publish](publish.md) covers settings, email, limits, slug claims and retries.
- [Read and edit](read.md) covers access, owner edits and competing tabs.

## Markdown and My shares

Use `npm run verify:02 -- --case pinned-raw` for a focused run. Substitute any name below or repeat the flag. Use the full `npm run verify:01` and `npm run verify:02` in sequence for a PR. Include the [shared draft and receipt checks](../../../../tests/slice-01/publish-recovery.spec.ts) with `npm run verify:01 -- --case publish-recovery` when debugging retries.

| Case | Start and verify |
| --- | --- |
| pinned-raw | Publish from / through Mailpit. Edit via Open. Both issued routes show 2 and preserve 1’s date, raw bytes and copied URL. |
| reader-access | Compare anonymous, owner and other-account GET and HEAD for latest, pinned and raw under both path families. Verify headers and copy from a still-open version. |
| format-recovery | Change format in Link settings. Block draft writes, reload, drop committed replies and sign in again. Keep the exact receipt and the later draft. |
| markdown-reader | Read identical plain and Markdown notes with scripts off, then check keyboard, copy, narrow code and themes at 375 and 1366 px. |
| my-shares | Sign in at /my-shares, search and page past 20. Only the owner can preview, edit or recover the current pin. |
| restore-version | Restore 1 over 2 in history. Verify 3, both original versions, current access and a stale local edit. |
| restore-retries | Drop a committed reply and reauthenticate. Race writers, check storage failure and retry at quota. |
| access-changes | Replace and switch links from history. Old tokens stop working, stale forms conflict and replay never substitutes a new link. |
| expiry-revoke | Set local expiry, advance only the disposable SQL clock through equality, revoke and reopen. Verify owner writes keep access off. |
| delete-cleanup | Cancel and confirm in history. Order competing writers with locks. Stop the cleanup process mid-item and rerun. Check reservation, retry and quota. |
| upgrade-01 | The runner seeds original records before migration and runs the server upgrade twice. Check old browser attempts, links and quota, then publish and manage the share. |

Use only the runner’s disposable stack. Keep fixture bodies, token URLs, browser state and raw logs out of proof comments. On failure first inspect preflight and the failed test location in the filtered report. Rerun the same selection after the fix.

## Private links and screenshots

Run `npm run verify:03` in its own turn on the disposable Docker host. Use
`npm run verify:03 -- --case screenshot-upload` to focus on a single case.
For a full run check the printed path with
`node .agents/skills/verify-slip/doctor.mjs "$REPORT" 03`. Require all five
preflights, clean scans, no skips, and teardown of the HTTPS listener and stack.

| Cases | How to reproduce |
| --- | --- |
| private-return, private-policy | Publish privately, invite in history, return to a pin through Mailpit. Cancel pending and bound invitations. |
| link-password, grant-lifecycle | Set a password in history. Unlock from a fresh browser, check the attempt limit and server-clock boundary, replace and reopen. |
| screenshot-draft, screenshot-upload | Paste into a selection or use Add screenshot. Reload, verify email, interrupt upload or lose the reply, then retry. |
| screenshot-selection | Insert a second screenshot before the first and publish. Replace a selected marker by paste and picker. Move, undo or delete a marker, then verify reload and publication. |
| screenshot-limits, screenshot-receipts | Try file and version limits. Interrupt after commit and edit the local copy before retrying. |
| screenshot-versions, screenshot-reader | Restore from history, read without scripts, compare raw source and pinned bytes. Check narrow keyboard and touch input. |
| access-matrix | Keep anonymous, owner, invited, signed-in and unlocked contexts open and compare GET and HEAD across policy changes. |
| stage-cleanup, delete-images | Run the worker against the disposable database and private bucket. Check both cleanup orderings and permanent slug retention. |
| upgrade-02 | Seed a Markdown edit and a link before pending SQL. Check replay, then publish with a file, protect, invite, restore and delete. |

## Release readiness

Run `node scripts/verify.ts --slice 04 --case public-report` to start. Substitute any case below.
Omit the case flag for the full run. The runner builds with the loopback HTTPS origin
and starts the standalone server in production mode. Use only disposable test data.
See [the runbook](../../../../README.md#check-a-standalone-release) for startup checks.

| Case | Entry point and observation |
| --- | --- |
| public-report | Publish twice. At 375 px without scripts, confirm with the keyboard on a pin and latest. Check replay, reload, a failed receiver and retry. |
| report-access | Open the public form, change access in My shares and submit. Require the same denial as a missing version and zero delivery attempts. |
| report-restart | Confirm a public pin by keyboard without scripts. Restart only Node. Reload with the same cookie and require a 200 receipt. |
| report-queue | Check the displayed version after a publish, sequential replay, concurrent submissions on two servers, rollback and a lost reply. Compare committed rows independently. |
| report-queue-access | Confirm, change access and check both the old receipt and a pending form. Check both lock orders and run deletion cleanup twice. |
| ingress | Expect 413 before Node counts an oversized request. Reload after both editor and proxy refusals. Retry a 5 MiB PNG, edit the share and compare the public pin’s source, alt text and exact bytes with scripts off. |
| standalone | Check queue and loopback startup, invalid settings and local regions, then sign in, upload, publish, lock and unlock over HTTPS. |
| responses | Repeat the Slice 03 access matrix. Inspect GET and HEAD headers and bodies on both path families. |
| request-limits | Restart with limits of two. Check replay, the third request, stored counts and retry after aging the disposable records. |
| layout | At 375 and 1366 px, check long text and three images, keyboard selection, paste, picker, autosave and reload. Read three-run median, minimum and maximum frame estimates in milliseconds. Check image movement separately. |

Use `node .agents/skills/verify-slip/doctor.mjs "$REPORT" 04` on the fresh full report.
The runner includes both ingress tests in queue mode. Check the local reports step for unchanged receiver counts. The standalone process can connect only to the disposable database, relay and configured test receiver. The test receiver listens only on loopback. Never set a real recipient.
