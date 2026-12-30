# Publish a note

A writer chooses access and publishes a saved note. Only Private requires email sign-in.

## Sub-features

- `link-settings` and `validation` cover access and input limits.
- `publish-link-only` covers sign-in and the first share.
- `slug-claims`, `lost-response-and-double-submit` and `publish-rate-limit` cover competing requests and retries.

## How to get to it (user POV)

From **Your note**, publish directly or expand **Link settings** first.
For account checks choose **Link settings** and **Sign in**, enter **Email**, choose **Send sign-in link** and return
via the inbox link. Signed-in writers can publish immediately.

## Driving it with Playwright

Preconditions: Mailpit must receive the message in the local stack.

- Change access by keyboard with `npm run verify:01 -- --case link-settings --case validation`. Check Public defaults, Link-only selection and visible errors for invalid notes or slugs.
- Run `npm run verify:01 -- --case quick-share --case guest` for direct public URLs, browser management, concurrent claims, retries and quotas. Run `npm run verify:03 -- --case guest-screenshot` for uploads and cleanup.
- Publish after sign-in with `npm run verify:01 -- --case publish-link-only`. Check **Open**, **Copy share link**, the two-line signed-out reader and one share at version 1.
- Claim the same URL twice with `npm run verify:01 -- --case slug-claims`. One writer wins and the other keeps the draft.
- Double-submit and retry with `npm run verify:01 -- --case lost-response-and-double-submit`. Confirm one version per publish and the original link on replay.
- Publish past the limit with `npm run verify:01 -- --case publish-rate-limit`. The rejected draft stays editable and creates no version.

## Gotchas

Open the sign-in email in the requesting context. Use a separate context for
the reader. The runner lowers the publish limit to five for this test.
