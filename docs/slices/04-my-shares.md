# 04. Find, edit, and restore shares

An owner can search **My shares**, open a share, browse its history, and restore an earlier version. See [My shares](../../SPEC.md#my-shares) and [Versions and routes](../../SPEC.md#versions-and-routes).

## Build

1. List only the signed-in owner's shares. Add slug search and show the latest publish date and access setting. Link to the edit route and version history.
2. Let the owner copy a link to the version they are viewing. Keep the original text and screenshot references on each historical version. Apply current access to the copied reader URL.
3. Restore the selected source and screenshot references in a new version through the same publish transaction. Check request IDs and the base version before advancing the current pointer. Retain the owner's draft when an edit or restore conflicts. Keep history stable through autosave.

## Run and prove

```sh
npm run verify:04
```

- Create shares with two accounts. Search by slug and check that the list, edit routes, and history expose only the owner's records. The list shows the saved access setting and latest publish date.
- Publish two versions and restore version 1. The version 1 URL still returns version 1's HTML, raw source, and screenshot bytes. The latest URL shows version 3 with the restored content. The copied pinned URL opens the version selected in history.
- Replay the completed restore and observe one version 3. Race another restore against an edit from the same base and observe one new version and one conflict. Changes to an autosaved draft leave the server's version count unchanged.
