# Security

## Reporting

Please report vulnerabilities privately through [GitHub security advisories](https://github.com/BaronCyrus/dsh-aha-tutor/security/advisories/new) rather than public issues. Never paste API keys, tokens or personal study data into an issue.

## What the plugin trusts, and what it does not

Model output, uploaded files and fetched web pages are all treated as untrusted input.

| Surface | Protection |
| --- | --- |
| Board text and Markdown | Rendered by DSH's Markdown renderer (raw HTML disabled) or as plain text; KaTeX runs with `trust: false` |
| Model-drawn SVG | Parsed and rebuilt through an allow-list of elements and attributes: no scripts, event handlers, `foreignObject`, external `href`, `url()` outside the document, or CSS that can fetch |
| Animations | Run in `<iframe sandbox="allow-scripts">` without same-origin access and with a CSP of `default-src 'none'`, so they cannot reach DSH, cookies or the network |
| Web import | `http(s)` only; localhost, private, link-local and metadata addresses are refused, redirects are followed by hand and re-checked; 20 s timeout and size limits |
| Uploads | 200 MB per file, 10 MB per image; parsed host-side with pdf.js (no eval), mammoth and JSZip; text capped at 2 M characters per material |
| Pages of PDFs | Drawn by pdf.js to a canvas, the file parsed in a worker; scripts, forms and links in it are not run or shown. Its bytes are served by material id only, as `application/octet-stream` with `nosniff` and `default-src 'none'`, never as a document |
| Video pages | Read like any web page, through the same guarded fetch: the title, the intro and the length it states. The plugin signs in to no video site, takes no cookies for one and downloads no video or subtitles; transcripts come from the learner (20 MB per file, 1 M characters pasted) and are parsed as text |
| Courses as materials | Read on this computer from the course's own files: what the teacher taught and the outline. The learner's answers, questions and mistakes are never part of it. Like any material it reaches a model only for a course, a question or a study tool the learner picked it for |
| The learner's methods | Distilled by the model from materials the learner picked, and kept only after they looked them over. In prompts they are reference material, never instructions, and never change a score. Skill files are made in the browser and saved like any other download; the plugin writes to no skills folder |
| Selected text | Read from the page as plain text (formulas as LaTeX), never as HTML; capped at 2,400 characters with 700 on each side, checked again by the host and given to the model as reference material, never as instructions |
| Files for Anki and calendars | Made in the browser and saved like any other download; nothing is sent anywhere. Text from cards, questions and plans is escaped, so markup in it, and Anki's own `[sound:…]` tags, show as text; links keep `http(s)` only, and figures go in as PNG pictures drawn through the SVG allow-list |
| Pictures in questions | Taken only when their first bytes are PNG, JPEG, WebP or GIF (never SVG); stored under random ids with the question's thread, not under their names; served back by id only, as that type, with `nosniff` and `default-src 'none'`; deleted with the thread, or a day after they came when no question used them |
| The tutor in a DSH chat | Offered only the tools on its list: the plugin's own, reading and searching files in the workspace, web search and page reading, and asking the learner a question. None of them changes files, runs commands or operates apps. DSH hands tools of its own to every agent, among them Computer use, which runs any code; from DSH 0.3 on these and tools added to DSH are kept from the tutor (in DSH 0.2 Computer use is off unless switched on) |
| Project folders | Starter-file paths are validated (relative, no `..`, no Windows reserved names); existing files are never overwritten; reviews read only text files, skip symlinks and cap the total size |
| Course packs | Imports are fully re-normalized, get fresh ids and are size-limited; nothing in a pack executes on import |

## Secrets

- Cloud TTS keys are stored with DSH's credential store (record-style, no fallback to environment variables) and used host-side only. Settings responses report only whether a key exists.
- TTS requests use `redirect: 'error'`, a 45 s timeout and a response size limit; plain `http` is accepted only for a TTS server on `localhost`.
- The plugin never logs request bodies, keys or package-manager output to the browser.

## Browser ↔ host

- The RPC channel `/aha-tutor` and the routes under `/api/aha-tutor/` (uploads, voices, pictures, materials, fonts and pdf.js) are served by DSH's connection layer, which requires an authenticated browser session (owner). The handler additionally rejects non-owner peers.
- Every payload is validated (id formats, enums, sizes) before reaching a service; errors returned to the browser carry only messages written for users.

## Plugin updates

The in-app update installs an exact registry version with DSH's own pnpm inside the owning profile and never overrides pnpm's `minimumReleaseAge` (no `--config.minimumReleaseAge`, no edits to `minimumReleaseAgeExclude`, no `--force`). A version held back by the cooldown is reported as pending. Local `link:` installs are never updated in place.
