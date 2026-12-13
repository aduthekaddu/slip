# 02. Publish screenshots and pin versions

> Earlier checklist. See the [current Slice 02 plan](02-markdown-and-my-shares.md) for pinned and raw text. The [build order](../../SPEC.md#build-order) puts screenshots in step 03. The original command below does not establish screenshot coverage.

A draft with screenshots survives an upload failure and publishes to a pinned version. Prove the object lifecycle and the common access check before expanding the reader or adding more access settings. See [Versions and routes](../../SPEC.md#versions-and-routes) and [Implementation](../../SPEC.md#implementation).

## Prove the assumptions first

- Upload to the private local Supabase bucket and read through Slip. Confirm that publish can lock and commit the staged references after the upload succeeds. Cleanup must claim a staged object in Postgres before trying to delete its bytes. Run both orders of the race. When cleanup claims first, publish must fail without a version. When publish commits first, cleanup must leave the referenced bytes readable. Include a lost upload response and a worker retry after deletion. [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- Store image files in IndexedDB. Prove that the real editor can recover them after refresh and after the sign-in redirect. Check paste support in the browser, and prove the picker can supply the same file when clipboard image support is absent. [IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
- Exercise verified email identity with two local accounts before building private invitations. Confirm that the server can obtain the verified address and account ID without trusting form fields. Check that the browser sends a `Secure`, `HttpOnly` cookie through the planned HTTPS setup. Use these probes to validate the assumptions for slices 06 and 07. Keep the probes in the test runner.

## Build

1. Extend the editor to insert screenshots at the cursor using paste or the file picker and accept alt text. Preserve pasted text when the clipboard also contains a screenshot. Persist the files with the draft. Keep the snapshot through upload failure, publish failure, and sign-in. Allow screenshot-only notes.
2. Verify actual PNG, JPEG, and WebP bytes and dimensions before storage. Enforce eight screenshots per version, 5 MiB per file, and 20 million pixels per file. Show an error beside the offending item. Rate-limit uploads.
3. Stage files under private, immutable keys. Coordinate upload completion, publish, and cleanup through the same staging records. Track which process can finish an in-flight upload and reclaim abandoned objects. Keep a committed screenshot while any version references it.
4. Add pinned HTML, latest and pinned raw text, and pinned screenshot URLs to both share paths. Return the exact UTF-8 source from raw routes. Authorize every response through the same server check and require the requested version to reference its image. Stream bytes through Slip. Render the screenshot at its source position with alt text and reserved dimensions.

## Run and prove

```sh
npm run verify:02
```

- Paste a screenshot, then force the upload to fail. Refresh and verify that the draft still holds the text and file. Retry and see exactly one version. Repeat with a screenshot-only note from the picker. Submit a mislabeled image, an oversized file, a file over the pixel limit, and nine images. Each invalid file stays in the draft and gets an error before storage.
- Publish two versions with different images. Check that latest resolves to version 2 and pinned version 1 still returns the original HTML, exact raw text, and image bytes. A request for version 2's image under version 1 returns the same missing result as an unknown image.
- Read each route through public, valid link-only, anonymous link-only short, and unknown-token paths. Denied requests reveal no content or redirect. An anonymous direct Storage request cannot fetch the uploaded screenshot.
- Run the cleanup race in both orders. A published version always returns its bytes. A claim that beats publish leaves no new version, and a repeat cleanup converges after an interrupted run. Check that an upload that finishes during cleanup leaves either a committed reference or an object a later cleanup can reclaim.
