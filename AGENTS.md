# Repository agent guide

This file governs the entire `dsh-aha-tutor` repository.

## Repository identity

- Canonical repository: `https://github.com/BaronCyrus/dsh-aha-tutor`
- npm package: `dsh-aha-tutor`
- DSH plugin rows: `aha-tutor` (the plugin) and `preset-aha-tutor` (the conversation preset), both inserted by `cordis.patch.yml`
- Product name: 「开窍 · AI 私人老师」, English "Aha Tutor"; mascot 「小窍」
- RPC channel `/aha-tutor`; HTTP routes `/api/aha-tutor/upload`, `/api/aha-tutor/tts`, `/api/aha-tutor/speech`, `/api/aha-tutor/font`, `/api/aha-tutor/picture`, `/api/aha-tutor/material` and `/api/aha-tutor/pdfjs`
- Data directory: `$DSH_HOME/aha-tutor/`; project folders: `~/AhaTutor/projects/`

## Project boundaries

- This is a permanent DSH profile plugin, not a temporary dynamic Cordis plugin. It has three entries:
  - `src/index.js` (host): storage, generation, materials, voices, jobs and the RPC handler, built from `src/host/` and `src/core/`.
  - `src/agent.js` (`dsh-aha-tutor/agent`): the conversation preset's tools and system-prompt section.
  - `src/client.jsx` (browser): the full-page app, sidebar entry, right-sidebar board tab and tool cards, built from `src/ui/` through the client wrapper in `tsdown.config.mjs`.
- `src/core/` is pure logic shared by host and browser (mastery, SRS, planner, grading, board scripts and their fixes, plot formulas, course model, retrieval, JSON extraction). Keep it free of Node and DOM APIs.
- Formulas are rendered by the bundled KaTeX and styled by the KaTeX stylesheet and fonts DSH loads. The bundled version must be the stylesheet's version (0.18.7 in DSH 0.2.1); KaTeX renames layout classes between versions. `tests/package-contract.test.mjs` pins it; change both together when DSH moves.
- Pages of PDFs are drawn in the browser (`src/ui/book.js`) by the pdf.js the host reads PDFs with. It is served from the installed `pdfjs-dist` through `/api/aha-tutor/pdfjs` and loaded when a page is first opened, never bundled; the package is pinned to an exact version because the browser relies on more of it than text extraction does. DSH desktop shows its page from `dsh-app://app` and forwards requests without `content-length`, so a PDF's bytes are asked for with `from` and `to` in the query, not with `Range`. The pages of a paper to learn from are drawn once (`src/ui/paper-pages.js`), handed to the host as JPEG with the text that lies on them, and from then on read and shown from there.
- An uploaded PDF is kept whole beside its text (`original.bin`, as photos always were). Its page numbers are the ones printed in the book everywhere the learner reads them; the place in the file is only a hint.
- The page of a video holds its title and a few words about it, never what is said in it (`src/core/video.js`). Such a material is marked (`introOnly`), gets no brief from the model, is named to the teacher as unheard (`passageText` and `materialsSummary` in `src/host/context.js`), and study tools refuse it until the learner adds a transcript (`material/transcript`, read by `src/core/transcript.js`). Its passages are stretches of time, and the prompts say that these are times, not pages. The plugin fetches no recordings or subtitles from video sites and never asks for a cookie or a sign-in to one.
- What a material or a course is filed under (`filing`, `src/core/subjects.js`) comes with the call that writes its brief or its outline, never with a call of its own; only 自动分学科 (`src/host/filing.js`) asks a model for it, when the learner presses it. What the learner set is named in `own` and nothing overwrites it, so courses are saved with `saveCourse`, which keeps it. No `subject` in it means that nobody has looked yet; null, that none fits.
- A course the learner takes can be a material (`src/core/course-material.js`, read by `src/host/course-material.js`). Nothing is copied: its id names the course, and its text is read from the boards each time. It holds what was taught and the outline, never questions, answers or mistakes. Read materials with `readMaterial` and `materialMeta` (`src/host/context.js`), not from their files, or courses are left out. Its passages move as more is taught, so what is bound to one names its `key`, not a passage.
- A part of a course can be one too (a cut, `mat_cut…`: `src/core/course-cut.js`): the ids of the units and lessons the learner picked, kept in `course-cuts.json` (`src/host/course-material.js`) once they are used for something, not at every tick; the same pick is the same material. Ask `isCourseMaterial` whether a material is what was taught in a course, and call it by its `courseTitle`: the learner knows the course, not the pick. What of it was not taught yet goes along as titles, key points and ideas alone. A new course teaches such lessons where the learner picked them by hand (`handPicked`) and leaves the rest of a course they are in the middle of to that course; an answer is told of them by `aheadText`. Flash uses an idea from a lesson to come without explaining it, and credits it to the course, unless that note forbids both: try a change to it with the model. Study tools and methods work from what was taught, so their pickers are `taughtOnly`.
- The learner's methods (`src/core/methods.js`, `src/host/methods.js`, all in `methods.json`) reach a prompt only through `readTeaching` (`src/host/context.js`): those of the subject at hand and those of no subject; all of them only where nobody can tell the subject. Nothing distilled is kept before the learner has looked it over. In a prompt they are reference material; they shape explanations and comments and never a score. Whoever marks an answer has to be told what the question belongs to (`from` of `ItemCard`), or neither these nor the course's style reach the comment.
- Which method is at work is known by its name (`src/core/method-names.js`): the prompts have the teacher call it by that, and the tags (`src/ui/methods.jsx`) find it in what was written, on old boards too. So a prompt that teaches, explains or comments by a method never rewords its name, and a renamed method keeps its earlier names in `past`. Its `sources` say where in a material it was distilled from (`places`, as `placeName` calls them; a lesson of a course by its `key`); the teacher is told the title only, never a page, which in class would be one of the course's own books.
- A method changes only through `changeMethod` (`src/core/methods.js`), which keeps what it was. A model never changes one: it suggests (`tryOn`, `distill`), and the learner keeps it. A board and a practice set keep marks of the methods they go by (`marksIn`, never the words): for a lesson not begun they are prepared again once one of those is another one.
- Flash without thinking does not notice by a flag that a method falls short, even where it says so in words. It is asked last, in a line the learner never sees, where the method's steps lead word for word and then what they lack (`LOOK_BACK` in `src/host/prompts.js`, `lookedBack` in `src/core/board-script.js`), and only where the learner brought the question.
- How the learner wants to be taught (授课风格, `src/core/teaching-style.js`) comes the same way: the course's own words, those of the part a unit came from, or the ones in Settings, which are kept in the profile as `preferences.style` with `own.style`. A prompt says it after its own instructions on how to teach (`styleNote` in `src/host/prompts.js`); it never changes facts, scores, the language or the format. A new prompt that speaks to the learner takes `learner` and says both. How a lesson opens is chosen by `openingFor`, not left to the model. A board keeps a mark of the style it was written in (`styleMark`, never the words: course packs carry the boards); a lesson not begun yet whose board has another one is written again when it is opened (`boardNow` in `src/host/lessons.js`), but never a board that came with an imported course.
- What the learner has begun of a course (`src/core/learned.js`, read by `readLearned` in `src/host/learned.js`) is never changed by a model. Whatever lets one change an outline marks those lessons in the prompt (`markLearned`), reads the answer with `readChange` and keeps the change with `propose` (`src/host/courses.js`): such a lesson is named by its id alone, going deeper is a new lesson after it (`deepens`), and it goes only when the request asks for that (`removed`). A proposal keeps `base`, the lessons there were; `settleOutline` makes the preview and the course from it as the course is by then, so the two never differ. A board and a practice set keep a mark of what their lesson teaches (`lessonMark`): a lesson not begun whose outline changed is prepared again when it is opened. New lessons then stand among learned ones, so what comes after a lesson is asked with the learner's progress (`lessonAfter`), and what a board builds on with the lessons they have finished (`lessonContext`).
- Merging courses (`src/core/merge.js`, `src/host/merge.js`) makes a new one; the old ones are archived and otherwise left as they were, and splitting brings them back. Units, lessons and concepts keep their ids. Whatever is kept for a course has to go along: a new kind of file joins `FOLDERS` (`src/host/course-files.js`), or `writeFiles` here and `derive` in `src/host/upgrade.js`, and a new thing the plan keeps by course joins `movePlan`. `parts` says which course a unit came from, and its lessons are written from `courseFor(course, unit)`. A course holds up to `LIMITS`, a model plans within `DESIGN`, and a course too large to be written back in one answer (`LARGE_COURSE`) is changed unit by unit.
- Taking a course on to a new goal (按新目标升级: `src/core/upgrade.js`, `src/host/upgrade.js`) changes its outline like anything else does, with `readChange` and `propose`. A model says what the goal demands, which lessons are on it and how far they reach; how the learner stands on it is never the model's to say, but worked out from their record, the questions they are asked and their own word, which wins (`standOf`). Those questions need no model to grade them, are solved again before they are asked, and touch neither mastery nor the mistake book. A plan names in the `for` of a lesson the demands it sees to: the host checks that none is forgotten (`unseen`), adds no unit that sees to none, and takes the numbers out again. A source is shown only where it speaks of the demand (`speaksOf`).
- A 进阶版 (`origin.kind: 'advanced'`) is a copy of a course with all the learner did in it. The course it is made from gets `continuedIn` and, if they like, `archived`, and nothing else of it changes. Both have the same units, lessons and concepts under the same ids, as a merged course and its parts do; so what plans, reviews or counts across courses asks `activeCourses` (`src/host/learner.js`) what each `left` to another one (`leftToOthers`), or the learner gets it twice. While the round of an exam asks an idea, every other course that has it waits until that exam, however its review got into those days: in the plan by the `concepts` of a round (`buildPlan`), on the list made earlier today and in a review by `elsewhere` (`layout`). What follows a course to where it is taught now goes by `mergedInto` and `continuedIn` alike.
- A paper to learn from (从卷子学: `src/core/test-paper.js`, `src/host/test-papers.js`, kept by `src/host/test-paper-shelf.js`) is a test paper in code, `epr_…` with questions `qst_…`; the mock papers of an exam (`exam.js`, `papers.js`) are another thing. It can be a material of a course (`mat_epr…`, `src/core/test-paper-material.js`) like a course can: read it with `readMaterial` and `materialMeta`. As such it says what each question asks for (`asks`) and which ideas that takes, and never the question: shown one and told not to work it, Flash works it on the board all the same, and nothing is left to come back to. So no prompt that plans, teaches or writes practice may hold a question's words, options or answer; only those that work out, mark, explain or check that very question do. Questions written for a course pass `unspoiled`, which drops the ones that hit on the very formula of a question still to be learned.
- A lesson is for a question when it has it among its `sources` by `key`; `bindQuestions` sees to that wherever an outline is made or changed, since a model leaves some out. When a paper is read again, `keepKnown` says which question is which, by number and by how alike they read, and keeps its id, or what the learner did and what lessons are for is lost. One that reads otherwise because the learner or a check mended it is `edited`. A question the learner changes to ask something else begins anew (`saveQuestion`).
- An answer given before learning (`run: 'first'`) marks its question and counts for nothing else. After learning it goes through `lesson/record` under `original:` or `variant:`, and the paper keeps it too: taking back and grading again have to reach both. A question is done once it was right without a hint or a guess and then a variant of it was (`standingOf`).
- What is right is worked out when a round or the learner needs it, three questions to a call and the next round ahead, never the whole paper. A printed answer comes before the teacher's, unless a check overruled it; whose it is, is always shown.
- A file put up for a paper alone is a material with `paperOnly`: whatever lists materials leaves it out. It goes with its last paper, a stray one after a day.
- What can be selected to ask about is opt-in: a part of a screen says so with `Askable` or `useAskable` (`src/ui/ask-about.jsx`). Reading content gets one; interface text, a question that has not been answered yet and a mock paper being sat never do. The words are read from the page by `src/ui/selection.js` (formulas as the TeX they were written in) and checked again by `src/core/quote.js` on the host.
- Files for other apps are made in the browser from what the host keeps: Anki decks (`src/core/anki.js`, its database by `src/core/sqlite-file.js`) and the plan as a calendar file (`src/core/calendar-file.js`). A card, a mistake and a day must get the same id in every export and every version, or learners get them twice; the fields of the note type can never change, and its `changedAt` moves with any change to its template or style. An export writes nothing new: a unit whose cards were never opened has none. The learner's methods go out as Skill files (`src/ui/skill-file.js`): a subject keeps its folder name in every export, and the plugin writes into no other tool's folders.
- On the board's canvas a press on words selects them and a press anywhere else drags the canvas; a click takes a whole line, formula or picture. Text that should be selected must not be inside a `<button>`.
- 总导图 (`src/ui/overview.js`, `src/ui/Overview.jsx`, its rows by `src/core/overview.js`) and the map of an outline are drawn on one canvas, `src/ui/MapCanvas.jsx`, which has to stay smooth with more than a thousand boxes: the camera is kept beside React, only boxes near the view are in the page, and a box is drawn again only when something in it changes. Boxes are measured by `layoutOverview` and `layoutMindMap`, never by the browser, so a line added to a box is added there too. `course/map` tells of every lesson of every course: keep its rows short. The numbers on the map and a round on what was picked count what is due with the same `dueIn`.
- The tutor preset is read-only, and `TUTOR_TOOLS` in `src/agent.js` keeps it so: DSH hands tools of its own to every agent (Computer use runs any code), and only what is on the list reaches the tutor. A tool row added to the preset in `cordis.patch.yml` needs its tools on the list; nothing that changes files, runs commands or operates apps goes on it.
- What a tool call made for the learner to open or answer is shown below the answer (`TurnCards` in `src/ui/conversation.jsx`, slot `conversation.chat.turnTail`), because DSH folds an answer's tool calls away once it is done. Among the steps a quiz only says where its questions are.
- Generation uses only the model the user chose: DSH's default model or the plugin's two overrides ("teach" and "quick"). Never fall back to another provider, model or credential source on a failure.
- Web research before course design goes through DSH's own web service (`ctx.get('web')`) and whatever search provider DSH is configured with. The plugin never calls a search vendor or touches its credentials; when DSH cannot search, the course is designed without research and the reason is shown.
- Voice questions go through DSH's own speech service (`ctx.get('speechToText')`, the experimental Voice input bundle with local SenseVoice) with DSH's provider and language choices. The plugin never prepares or downloads a recognizer, keeps no audio and sends it nowhere else; until Voice input is enabled and ready, the microphone explains how to set it up.
- Generate on demand: course structure when the learner confirms the blueprint, a lesson's board when it is opened plus at most one prefetched next lesson. Never generate a whole course's boards in the background.
- Cloud TTS keys live in DSH's credential store as records and are used host-side only. Never fall back to environment variables, and never return a key to the browser.
- The in-plugin update installs an exact registry version with DSH's bundled pnpm in the owning profile, under the profile's own pnpm release-age policy. Never pass `--config.minimumReleaseAge`, never edit `minimumReleaseAgeExclude`, and never use `--force`: bypassing the policy leaves a lockfile entry pnpm later rejects, and the profile then refuses every plugin install until that version is 24 hours old. A version pnpm holds back is reported as pending with the time it becomes installable. Verify the installed version even on exit code 0. `link:` installs are never updated in place. After an update, tell the user to quit and reopen DSH.
- Copy, prompts, sample courses and artwork are original to this project. Do not copy text, UI wording, names, logos or images from other learning products, and do not describe the plugin as a clone of one.
- Artwork (`icon.png`, `docs/assets/*.png`, the sidebar icon in `src/ui/icons.jsx`) is made with ChatGPT image generation in the maintainer's browser. Do not substitute stock art or other generators.

## macOS and Windows

The plugin runs inside DSH on both systems. Every change must keep working on both:

- Build paths with `node:path` (`join`, `relative`, `sep`) and `os.homedir()`; never concatenate with `/` or assume `~`. Store files under ids, not user-supplied names, and pass learner-visible names through `safeFileName`.
- Write files with `writeFileAtomic` (it retries `EPERM`/`EBUSY` renames that Windows antivirus and indexers cause).
- Spawn processes without a shell. The pnpm launcher prefers DSH's own `process.execPath` + `pnpm.mjs`; the Windows fallback `pnpm.cmd` is the only place a shell is allowed.
- Text uploads decode as UTF-8 with a GB18030 fallback; normalize `\r\n`.
- UI fonts and voices come from per-OS stacks; never hard-code a single system font or voice name. The one exception is the board's handwriting: the bundled LXGW WenKai GB and Caveat subsets in `assets/fonts/` come first (Patrick Hand instead of Caveat on a board written in Vietnamese), with the per-OS stack as the fallback.
- Tests that need links use junctions on Windows. CI runs the tests on Ubuntu, macOS and Windows.

## Security requirements

- Model output, uploads, course packs, fetched web pages and web search results are untrusted. Search results keep http(s) links only, are length-capped, reach prompts as reference material (never as instructions) and open outside the app. Keep `src/ui/sanitize.js`'s SVG allow-list, the sandboxed animation iframe (`sandbox="allow-scripts"`, no same-origin, `default-src 'none'` CSP), Markdown without raw HTML and KaTeX with `trust: false`. Plot formulas are read by `src/core/expr.js` and evaluated over numbers only, never as code (no `eval`, `Function` or iframe).
- A PDF is untrusted too: its pages are drawn to a canvas in a worker, without its scripts, forms or links, and its bytes are served by material id only, as `application/octet-stream` with `nosniff` and `default-src 'none'`, never as a document. `/api/aha-tutor/pdfjs` serves the file names on its list and nothing else of the package.
- Web import refuses non-`http(s)` URLs and localhost, private, link-local and metadata addresses, follows redirects by hand and re-checks each hop.
- Project files: starter paths go through `safeRelativePath`; existing files are never overwritten; reviews read text files only, skip symlinks and cap the total size.
- Browser RPC validates every payload and returns only user-facing error messages. Never print, log, commit or return to the browser any API key, token or package-manager output.
- Preserve unrelated DSH plugins, profiles, sessions, settings and credentials.
- Do not start, stop or restart DSH without explicit user permission. Self-tests run in a separate `DSH_HOME` with a `link:` install, never in the user's desktop profile.

## Source and generated files

- Edit `src/`; never hand-edit `lib/`. `lib/` is tracked (`index.js`, `agent.js`, their shared runtime chunk and `client.js`) and must be regenerated with `pnpm run build` after source changes; CI fails when it differs from a fresh build. `lib/client.js.map` is ignored.
- `samples/*.aha-course.json` are generated by `node scripts/build-samples.mjs` through the plugin's own normalizers; edit the script, not the JSON.
- `assets/fonts/*` and `src/core/board-fonts.js` are generated by `python3 -I scripts/build-fonts.py <sources…>` (fonttools and brotli; the script's docstring names the source versions); edit the script, not its output, and keep the fonts' OFL licenses beside them.
- User-facing strings live in `src/ui/i18n.js` (zh and en, same keys) and `locale/*.json` (package metadata). `tests/package-contract.test.mjs` checks both languages and that every endpoint the browser calls is routed.
- `docs/releases/v<version>.md` holds each version's GitHub Release notes. It is tracked and not packaged.
- `.artifacts/` and `node_modules/` are ignored and must never be committed.
- Add or update tests under `tests/` for behavior changes.

## Required validation

```sh
pnpm install
pnpm run check
```

`pnpm run check` must run every test, rebuild all bundles and produce the versioned tarball in `.artifacts/`.

A UI change is verified in a running DSH, not by a passing build alone: link the repository into a scratch profile (`DSH_HOME=<scratch> dsh plugin --profile web add link:<repo>`), start that DSH and check the change in its web client, in both light and dark themes and at a narrow width. Flows that call a model consume the user's quota; ask before running them against the user's own models.

## Release authorization

`npm publish`, Git tags, GitHub Releases and version publication are externally visible and partially irreversible. Execute them only when the user explicitly asks to publish or release and confirms the target version. A request to modify, test or commit alone is not release authorization.

Never reuse, move, delete or overwrite a published npm version or Git tag. If a published version needs a correction, create a new patch version.

## Release cadence

- Tags publish straight to npm's `latest`, which the in-plugin update button and DSH's Plugins page install.
- With DSH's default pnpm settings an exact version installs as soon as it is published: pnpm adds `dsh-aha-tutor@<version>` to the profile's `minimumReleaseAgeExclude` itself. The in-plugin update installs that way, and so does the Plugins page when given `dsh-aha-tutor@<version>`; given only the package name, the Plugins page picks the newest version published at least 24 hours ago. Only a profile that sets `minimumReleaseAge` explicitly holds a new version back, and the in-plugin update then reports it as pending with the time it becomes installable.
- Releases need no 24-hour spacing. Spacing only protects users of update buttons that bypass the cooldown with `--config.minimumReleaseAge`, and this plugin's button has never done that.
- A broken release reaches `latest` at once: deprecate it on npm and publish a fixed patch version.

## First release

npm configures a trusted publisher only for a package that already exists, so 1.0.0 is published by the maintainer, not by CI:

1. Finish the release checklist up to step 4 for 1.0.0.
2. The maintainer runs `npm publish .artifacts/dsh-aha-tutor-1.0.0.tgz --access public` on their own machine, logged in to npm with 2FA. Never ask for a token, password or one-time code in chat.
3. The maintainer adds the trusted publisher on npmjs.com: repository `BaronCyrus/dsh-aha-tutor`, workflow filename `publish.yml`, environment empty.
4. Push the `v1.0.0` tag. The workflow finds 1.0.0 already on npm, skips publishing and creates the GitHub Release with the tarball npm serves.

Every later version is published by its tag with GitHub OIDC.

## Release checklist

1. Synchronize and confirm a clean base:

   ```sh
   git fetch origin --tags --prune
   git status --short --branch
   git log --oneline HEAD..origin/main
   ```

   Fast-forward clean remote changes before editing. Never discard remote changes.

2. Confirm the requested SemVer is unused:

   ```sh
   npm view dsh-aha-tutor@<version> version --json
   git ls-remote --exit-code --tags origin refs/tags/v<version>
   ```

   For an unused npm version, `npm view` normally returns `E404`. An existing npm version or Git tag requires choosing a new version.

3. Update all release metadata together: `package.json` version, `CHANGELOG.md`, `compatibility.json` when the tested DSH version changed, any version pinned in `README.md` / `README.en.md`, and the GitHub Release notes in `docs/releases/v<version>.md`. The notes are in Chinese:
   - The first line is `# v<version>：<短标题>`, which becomes the release title.
   - Then a one-sentence summary and bullets with bold labels.
   - Then a `验证：…` paragraph.
   - They close with `在 DSH 插件管理中更新至 **<version>**，然后重新打开 DSH 加载新版。`

   `node scripts/release-notes.mjs <version>` checks the file, and `pnpm run check` fails while the current `package.json` version has no valid notes or changelog entry.

4. Validate and inspect the exact release artifact:

   ```sh
   pnpm install --frozen-lockfile
   pnpm run check
   npm publish .artifacts/dsh-aha-tutor-<version>.tgz --access public --dry-run --json
   ```

5. Commit the release and push `main` without force. [`.github/workflows/publish.yml`](.github/workflows/publish.yml) must already be on the commit that will be tagged. Do not push the tag in this step.

6. Confirm the package has its GitHub Actions trusted publisher (repository `BaronCyrus/dsh-aha-tutor`, workflow filename `publish.yml`, environment empty). `workflow_dispatch` on the Publish workflow prints the OIDC identity npm will match and does not publish.

7. Create the annotated tag and push it. That push publishes to npm's `latest` with GitHub OIDC; the `release` job then creates the GitHub Release from `docs/releases/v<version>.md`, attaches the tarball npm published and marks it Latest. `release` is the only job with `contents: write`, and it runs no dependency code. Do not run `npm publish` locally after the first release, and do not set `NODE_AUTH_TOKEN` or a setup-node `registry-url` in the workflow; npm treats either as token auth and skips OIDC.

   ```sh
   git tag -a v<version> -m "dsh-aha-tutor v<version>"
   git push origin v<version>
   ```

8. Confirm that both jobs of the tag's run succeeded, that npm's `latest` serves the version (`npm view dsh-aha-tutor dist-tags --prefer-online`; without `--prefer-online` a cached 404 can linger), and that `gh release view v<version>` shows the notes and the `dsh-aha-tutor-<version>.tgz` asset. On an OIDC `package not found` error, fix the trusted publisher and re-run the same workflow; a re-run finds the version already published and only finishes the release. If the tagged tree itself must change, publish a new patch version.
