# Write and recover

A writer can leave the editor and return to the last saved draft.

## Sub-features

- `writing-surface` checks selection, pasting and early or continuous input.
- `draft-recovery` checks saved drafts and recovery when storage fails.

## How to get to it (user POV)

Open `/` directly, refresh with a saved draft or return from email sign-in.

## Driving it with Playwright

Preconditions: Use the runner’s fresh browser contexts and seeded drafts.

- Type in **Your note** with `npm run verify:01 -- --case writing-surface`. Check text and selection at 375 and 1366 pixels and that recovery preserves early typing.
- Refresh and sign in with `npm run verify:01 -- --case draft-recovery`. Check restored text and settings. A failed save must show an error and keep **Copy text** usable.

## Gotchas

Wait for the saved status before refreshing. The storage failure is intentional.
