# 03. Read Markdown and copy code

A reader can open plain text, Markdown, fenced code, and screenshots on a narrow screen. See [Write and publish](../../SPEC.md#write-and-publish) and the rendering rules in [Implementation](../../SPEC.md#implementation).

## Build

1. Confirm how the one editor distinguishes plain text from Markdown if that affects how it renders a note. Keep the original text as the source for the raw route.
2. Render Markdown on the server. Disable raw HTML and allow only approved URL schemes. Resolve inline images to authorized screenshot references in the selected version. Use stored dimensions and lazy-load images below the first screen.
3. Add a keyboard-accessible **Copy** button to each fenced code block. Keep the note and code readable with JavaScript off. Use the spec's single column, system fonts, and plain CSS.

## Run and prove

```sh
npm run verify:03
```

- Publish plain text with multiple line breaks and a Markdown fixture with a heading, list, code block, and screenshot. Verify that the reader renders the intended content and that raw returns the original source bytes.
- Check HTML and URL handling with fixtures that contain raw HTML, a disallowed URL scheme, an external image, and an image reference from a different version. The reader displays only permitted markup and version-owned screenshots. The browser makes no request for the external image.
- Open the reader with JavaScript disabled and read the note and code. With JavaScript enabled, tab to **Copy** and verify the clipboard contains the exact code. Use the editor by keyboard on a narrow viewport. Focus stays visible and the browser exposes field errors and screenshot alt text.
