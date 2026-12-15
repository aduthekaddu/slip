# Read and edit

Readers follow a shared URL. Owners can reopen their notes and publish edits.

## Sub-features

- `readers-and-owner-edits` checks signed-out, owner and second-account access.
- `concurrent-edits-and-drafts` checks conflicts and typing during a save.

## How to get to it (user POV)

Follow **Open** after publishing or visit the public short URL or active
`/l/` link directly. A public short URL opens the editor for its author. Choose **Read** to check the reader. With shared editing enabled a visitor can choose **Edit**. Run the `public-autosave` and `shared-edit` cases in slice 01 and `shared-text` in slice 03.

## Driving it with Playwright

Preconditions: The specs publish notes first and keep accounts in separate contexts.

- Open each URL with `npm run verify:01 -- --case readers-and-owner-edits`. Allowed readers receive the note in the first HTML response. A denied short URL looks missing. Only the owner can edit by default.
- Submit edits from two tabs with `npm run verify:01 -- --case concurrent-edits-and-drafts`. One advances the version and the other keeps its draft. Typing during a pending publish survives refresh.

## Gotchas

An owner session can hide an access failure. Keep anonymous checks signed out.
Never include the active link in proof.
