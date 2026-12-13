# 04. Release readiness

A reader can report an abusive public share. A maintainer can check the standalone app with one command before deciding whether to launch.

This suite follows [Slice 03](03-private-links-and-screenshots.md) on [main at 4a5d4da](https://github.com/aduthekaddu/slip/commit/4a5d4dacb59fb3c37a15e59de4f08fcc72fa7fc6). It covers the [remaining checklist](08-release.md) and repeats the [release checks](../../SPEC.md#release-checks). Use this checklist on each candidate. See the [standalone runbook](../../README.md#check-a-standalone-release) for the startup command and launch decisions.

## Reproduce the test-first change

- [ ] Extend the [runner](../../scripts/verify.ts) for `tests/slice-04/`. Reuse the [03 setup](../../.agents/skills/verify-slip/SKILL.md) with disposable Supabase, Mailpit, private Storage and trusted loopback HTTPS. Use only a disposable loopback report receiver. Reject external destinations. Use generated notes, images and accounts. A setup failure blocks the test.
- [ ] Commit `public-report.spec.ts` before changing [Reader](../../src/components/Reader.astro). Run `node scripts/verify.ts --slice 04 --case public-report`. Have Playwright publish two public versions through the editor. In a fresh signed-out browser, open version 1 with scripts off. Expect the first failure at the missing **Report** control.
- [ ] Put **Report** beside the reader metadata. Confirm by keyboard. Check the receiver for one report about the displayed version, even on a double submit. Compare the public reference and version in memory. Exclude note contents, images, credentials and reporter identity. Show success only after receipt. Allow retry if the receiver is down. Refresh must not resend. Repeat on latest.
- [ ] In `report-access`, keep an old public page open while the author changes access. On submit, have the server check that the share is still public and active and the version exists. Private, link-only, expired, revoked, deleted and missing shares yield no receipt or share details. Show no action on nonpublic readers or management previews. Reading alone never sends a report.

Add each case before its fix. Record the first failing assertion and exit code. Make the smallest change and rerun the same case unchanged. Record existing passes as such. Keep test controls outside Slip.

## Exercise the standalone build

- [ ] In `standalone`, set `SLIP_ORIGIN` before `npm run build` for [Astro's host list](../../astro.config.mjs). Start `node dist/server/entry.mjs` with `NODE_ENV=production`, the same HTTPS origin, disposable runtime settings and default limits. Check sign-in, upload, publish, read and unlock over HTTPS. Confirm missing required settings stop the check before serving traffic.
- [ ] Extend the [runbook](../../README.md) with build and runtime settings, trusted proxy, Auth callback and email confirmation, server-only keys, private bucket, migrations, cleanup and rollback. Test the region check with local declarations. Require matching app and Supabase regions. Fail on missing or different regions.
- [ ] In `request-limits`, restart with low local limits. Check the last allowed publish and upload per account and unlock attempt per link. Require 429 on the next request, no extra version, object or grant, and a successful retry after the window. Replaying a completed publish must leave quota unchanged.
- [ ] In `responses`, repeat [03's access matrix](03-private-links-and-screenshots.md#browser-matrix) on both path families. Check GET and HEAD for latest, pins, raw and images. Require `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow` on success, challenges and denials, including report responses. Scan raw app and proxy logs before redaction for plain and URL-encoded fixture values, including tokens, passwords and note text. Fail on missing capture or any match.

## Measure the reader and editor locally

- [ ] Run `layout` against the unchanged main app first, then the candidate. Use the same Chromium build and machine. Run each view and fixture three times in fresh contexts at 375 and 1366 px. Use a 90,000-character note and a note with three differently sized screenshots. Record the median and range for time until the text appears and time from keystroke to editor paint. Record layout shifts. Keep timing runs free of artificial delays.
- [ ] Separately hold real image responses, scroll to deferred images and release each in turn. Compare reserved boxes and following text positions before and after decode at fixed scroll. Fail on movement over one CSS pixel or overflow. Check editor previews, selection, autosave and reload. Keep the plain textarea, visible keyboard focus, two Tabs to **Publish**, clipboard paste, picker and script-free reader.

## Verify the implementation head

- [ ] Add `npm run verify:release` to [package.json](../../package.json). Run the full `npm run verify:01`, `npm run verify:02`, `npm run verify:03` and `node scripts/verify.ts --slice 04` in sequence. Each gets a clean stack on the shared ports. Extend [doctor](../../.agents/skills/verify-slip/doctor.mjs) and the verification guide. Run `node .agents/skills/verify-slip/doctor.mjs "$REPORT" "$SLICE"` on each fresh report. Require the same clean revision and full selection. Reject missing, duplicate, skipped or failed tests, failed scans and incomplete cleanup. Stop services and clear fixtures even on interruption. Print each result and return nonzero for any failure.
- [ ] Keep [CI](../../.github/workflows/ci.yml) jobs 01 through 03. Add `verify (release)` on Ubuntu 24.04 with Node 24, Docker, OpenSSL, `libnss3-tools` and runner-local `TMPDIR`. Check out the exact PR head with read-only permissions. Run `npm ci`, `npm run check`, `npx playwright install --with-deps chromium` and `npm run verify:release`. Require all four jobs green on the same implementation commit.
- [ ] Keep reports outside Git. In CI and the PR, share only commands, revision, expected and observed outcomes, exit codes, aggregate measurements and cleanup status. Omit fixture URLs, identifiers, secrets, note text, raw logs, traces and screenshots.

## Decisions before launch

Get maintainer approval for the recipient, handling process and retention before connecting a real destination. After separate deployment approval, verify delivery and check both providers' region settings. Production Core Web Vitals remain pending until real traffic exists. Compare mobile and desktop separately at the 75th percentile with the [spec targets](../../SPEC.md#implementation). Local timings cannot establish those results.
