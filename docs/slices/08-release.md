# 08. Verify the release

> Earlier checklist. Follow [Slice 04](04-release-readiness.md) for the current suite names and build order. Slices 01 through 03 cover the earlier checks 01 through 07.

A reader can report an abusive public share, and the built app passes all [release checks](../../SPEC.md#release-checks).

## Build

1. Confirm where reports should go and who handles them. Add a reporting action for a public share and verify that a report reaches the agreed destination in a test environment.
2. Document the runtime settings and the same-region requirement for Slip and Supabase. Exercise the standalone Node build with release-like settings. Check the publish, upload, and password rate limits and the required cache, referrer, indexing, and log protections.
3. Add the release command and run checks 01 through 07. Save a local reader and editor performance baseline using a long note and a note with several screenshots. Verify that reserved image space holds as each image loads. Use production measurements, when available, to check the spec's 75th-percentile targets separately for mobile and desktop. [Core Web Vitals thresholds](https://web.dev/articles/vitals)

## Run and prove

```sh
npm run verify:release
```

- Submit a report for a public share and check the test destination. Confirm that the reporting action exposes no access to private or link-only content. The deployed destination needs a separate check when deployment is authorized.
- The command runs all numbered proofs against the built app. It reports each result and exits nonzero if any release check fails. Run the browser release cases with keyboard navigation, a narrow viewport, JavaScript disabled for the reader, and the clipboard and picker paths for screenshots.
- Confirm the response headers and log rules on both route families, including denied requests. Check the raw log output for tokens in both plain and URL-encoded form. Record the local layout and load observations. Record production Core Web Vitals as pending until production traffic exists.
