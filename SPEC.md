Doc ID: slip/spec-first-release

# Slip

*Paste it. Pass it on.*

This draft describes the first release.

## Goal

Paste a note, choose who can read it, and share a URL. A reader can open a public or link-only share without an account. Public and link-only notes need no sign-in. Guests manage their own shares in the same browser. Private notes require a verified account.

## Write and publish

- Use one editor for plain text, Markdown, fenced code blocks, and screenshots pasted with `⌘V` or `Ctrl+V`. Offer an image picker on devices that lack clipboard image support. Insert each screenshot in the note at the cursor and let the author supply alt text. The reader renders Markdown and offers a **Copy** button on each code block.
- Store the original source text. Preserve line breaks in plain notes and offer the raw URL for exact text, including Markdown syntax.
- Save in-progress text, settings, and image files in the current browser. Keep the draft through refresh, sign-in, validation errors, and upload or publish failures. Keep it until the server confirms the exact draft that succeeded. Preserve edits made after that publish started. Show a message when local storage fails.
- The owner can choose `1`, `2`, or `deploy-notes` as the slug, the last part of the short URL. Normalize ASCII letters to lowercase and allow 1 to 64 letters, digits, or hyphens with an alphanumeric first and last character. When the field is blank, generate a random slug and retry a collision.
- Claim the slug inside the first successful publish transaction. If a custom slug is taken, show an error beside the field and keep the draft. Visiting a share URL only reads it. If a valid short address has no readable note, offer a separate new draft with that slug. Use the same response for missing and denied reads. A draft has no edit rights. Home and direct short addresses use the same local editor. Only **Publish** can create a note. Editing a taken address or choosing a generated address keeps the draft and its audience local until the writer tries again. Keep the slug reserved after deletion so a saved URL can never lead to someone else's note.
- Reject blank or whitespace-only notes unless they contain a screenshot. Start with limits of 100,000 UTF-16 code units of text and eight screenshots per version. Accept PNG, JPEG, and WebP up to 5 MiB and 20 million pixels each. Verify the type and dimensions before storing a screenshot. Show a clear error beside the item that exceeds a limit.

After confirmation, show the exact reader URL, **Open** and **Copy share link** in place of the publishing controls. Copy only on request. If access no longer permits a link, offer management instead. A lost response leaves the result uncertain. **Retry** sends the same request ID and snapshot. Keep later edits local through that retry.

## Access settings

Default new shares to Public. Keep the saved setting of each existing draft, including Link-only for drafts imported from the starter. Show the selected access setting above **Publish**.

| Setting | URL to send | Who can open it |
| --- | --- | --- |
| Public | `/share/deploy-notes` | Anyone with the URL. |
| Link-only | `/l/<token>` | Anyone with the separate random URL. The owner can add a password. When set, the reader enters it in the browser without signing in. |
| Private | `/share/deploy-notes` | The signed-in owner and people the owner invites. A recipient must verify the email address on the invitation. |

- The short path of a link-only share is available only to its signed-in owner. Guest writers manage it in My shares and read it at the random URL. Never redirect it to the random URL for an anonymous visitor. Generate link tokens with at least 128 bits from a cryptographically secure random source. Show the URL when issuing it and let the owner replace it from **My shares**. Replacement immediately disables the old token and its password grants.
- Hash link passwords with Argon2id and rate-limit attempts. A successful unlock grants access to that link in the browser for one hour through a secure HTTP-only cookie. Never put the password in a URL. Changing or removing the password invalidates prior grants. Check the current share and token on each request. [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- Access changes, removed invitations, expiry, revocation, and deletion take effect on the next request across every version, raw response, and screenshot. Switching away from link-only retires its token. A later switch back issues a new one. Treat a missing share or a denied request to a short path the same. A generic missing page can offer sign-in and return to the same path.
- Keep share responses out of shared caches and set `Cache-Control: no-store` at launch, including on public shares. Keep library listings owner-only and keep share routes out of search indexes. Use `Referrer-Policy: no-referrer` on share responses and redact tokens, passwords, and note bodies from logs. Access changes apply to future responses. Readers may already have copies they saved.

## Versions and routes

- A successful publish creates the next numbered version. `/share/1` shows the latest version the reader can access. `/share/1/v/2` always resolves to version 2 when access permits. The reader can copy a link to the exact version being viewed.
- Restore copies the old text and screenshot references into a new version. Local draft saves and access changes never create versions. Each changed public autosave publishes one version. Retries and unchanged text add no versions. Old versions keep their original content and use the share's current access settings.
- Use the same route structure under `/share/<slug>` and `/l/<token>`. Append `/v/<number>` to pin a version. Append `/raw` to the latest or pinned URL to return its source as UTF-8 plain text. Use pinned screenshot paths such as `/share/1/v/2/images/<image-id>`. Return an image only when that version references it and the reader can open that version.
- Check permission before returning content, redirects, or image bytes. The HTML reader, pinned reader, raw response, and screenshot response all call the same server-side access check. [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html#validate-the-permissions-on-every-request)

## Public editing

The public short URL opens an editor for its author and a reader for everyone else. Only an existing, active public editor offers **Autosave**. A new text edit can publish after a pause. Turning it off cancels scheduled work. Opening an editor, restoring a draft or regaining access never submits text. After a refusal keep the text local for review. The author can enable or stop shared editing in **My shares**. Warn that anyone with a guessed or forwarded address can then choose **Edit** without signing in. Keep the original format and screenshot references. Require the current public policy and base version inside the write transaction. Apply the writer's limits and receipts. Stop shared editing on revocation or a switch away from Public. Keep pins, raw responses, and protected readers read-only.

## My shares

Show a compact list with search by slug, the latest publish date, access setting, and expiry or revocation state. The owner can edit, browse and restore versions, manage invitations or passwords, set or clear an expiry, revoke access, and delete a share. Folders and workspaces are outside the first release.

- Expiry disables reader access at the set time. Revocation disables access immediately until the owner explicitly reopens the share. Reopening a link-only share issues a new token. The owner can still reach share history from **My shares** while reader access is disabled.
- Ask for confirmation before deletion. Disable all read paths when deletion commits. Clean up the version content and screenshot objects with retryable work. Keep only the slug reservation after cleanup.

## Implementation

Use Astro with TypeScript, a standalone Node server, and plain CSS. Render the reader on the server so its text arrives in the first HTML response and each request can check access. Keep client code limited to the editor, copy controls, and forms that need it. Use system fonts, a single content column, and keyboard-accessible controls. The stack uses Astro's on-demand routes and Node adapter. [Astro rendering guide](https://docs.astro.build/en/guides/on-demand-rendering/)

Use Supabase for Postgres, email sign-in, and a private screenshot bucket. Keep the application and Supabase in the same region. Use browser IndexedDB for drafts with image files. Pass deployment origins and service addresses through runtime configuration. [Supabase Auth server guide](https://supabase.com/docs/guides/auth/server-side) · [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control) · [MDN IndexedDB guide](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)

| Record | What it owns |
| --- | --- |
| Writer | Verified account or browser identity. The browser holds an encrypted HTTP-only cookie. A writer ID alone grants no rights. |
| Share | Owner, unique slug, current version, visibility, lifecycle, and optional expiry. |
| Version | Share ID, unique version number within the share, source text, publish time, and screenshot references. |
| Screenshot | Share ID and private storage key for immutable bytes. |
| Link | Share ID, active token digest, optional password hash, and grant revision. |
| Invitation | Share ID and invited verified email. Bind accepted invitations to the recipient's account ID. |

Use the share row as the transaction lock for edits and restores. Lock it before assigning the next version, then commit the new version and latest pointer together. Require a writer-scoped publish request ID for new shares, edits, and restores. Check completed request IDs before checking the editor's base version so a network retry returns the original result. Reject reuse of a request ID with a different payload. Use the editor's base version to detect a conflicting edit in another tab and preserve the local draft. The database's unique constraint decides which first publish claims a slug. [Postgres unique constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS)

Upload validated screenshots to a private staging area before publishing. Promote their references in the publish transaction only after the objects exist. Publish and cleanup must agree on which staging objects are committed. Retain committed screenshots while any version references them. Keep the bucket private and stream image bytes through Slip after authorization.

Render user-provided Markdown with raw HTML disabled and restrict allowed URL schemes. Only render inline images that reference uploaded screenshots in the authorized version. Rate-limit publishing, uploads, and password attempts. The release needs a way for readers to report abusive public shares.

Reserve space for each screenshot with its stored dimensions. Load screenshots below the first screen as the reader scrolls. When production traffic is available, target the good Core Web Vitals thresholds at the 75th percentile for mobile and desktop. Aim for largest contentful paint within 2.5 seconds, interaction to next paint within 200 milliseconds, and cumulative layout shift of 0.1 or less. [Core Web Vitals thresholds](https://web.dev/articles/vitals)

## Release checks

| Check | Expected result |
| --- | --- |
| Open a public or ordinary link-only share in a fresh browser session. | The note opens without an account. The link-only short path reveals neither the note nor its random URL. |
| Open a password-protected link with a fresh browser session. | The reader can unlock it without signing in. Before unlock, pinned versions, raw text, and screenshots stay unavailable. Rotating the token or password invalidates an earlier unlock. |
| Open a private share as the owner, an invited account, and a different account. | Only the owner and the invited account can read it. Remove the invitation and verify that the next request is denied. |
| Visit an unused short path and race two publishes for the same slug. | Visiting it starts a local draft and changes nothing on the server. Typing, changing the address and refreshing create no share. Both writers choose **Publish**. Exactly one publish claims it. The other keeps its draft, chooses a different address and publishes there. A fresh browser opens the copied link. The first URL still serves the original note. |
| Paste a screenshot and make its upload fail. Then refresh and retry. | The draft still includes the text and screenshot. A successful retry creates exactly one version. |
| Publish twice, reopen version 1, and restore it. | The pinned URL and its raw text and images still show version 1. The latest URL shows version 3 with the restored content. |
| Submit a blank note, an oversized note, a wrong image type, and a duplicate request. | The editor explains invalid input and retains it. The duplicate request creates one version. |
| Expire, revoke, delete, or tighten access after opening a share. | Reopening the latest, pinned, raw, and image routes uses the new policy. An image guessed from a different version stays unavailable. A deleted slug stays reserved. |
| Open the reader with JavaScript off. Use the editor by keyboard on a narrow screen. | The note can be read. With JavaScript on, the editor remains usable, reports errors, and keeps focus visible. |

## Build order

1. Add sign-in and publish text to a public or link-only URL. Verify collisions, public access, and retry behavior.
2. Add Markdown, pinned versions, raw text, and **My shares**. Verify restore, expiry, revocation, and deletion.
3. Add private invitations, optional link passwords, and screenshots. Verify the full read-access matrix before release.
4. [Check release readiness](docs/slices/04-release-readiness.md). Verify public share reporting, the standalone build, request limits, response headers, logs, and local reader and editor performance.
