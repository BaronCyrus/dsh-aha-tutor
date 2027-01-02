<div align="center">

<img src="docs/assets/aha-tutor-mascot.png" width="200" height="200" alt="Aha's mascot Qiao: a friendly light bulb teacher with glasses and chalk">

# Aha · AI tutor (开窍)

[简体中文](README.md) · **English**

**A private tutor for DeepSeek Harness: say what you want to understand, and it gets to know you, builds a course around you, and teaches it on a handwriting chalkboard while it speaks.**

[![CI](https://github.com/BaronCyrus/dsh-aha-tutor/actions/workflows/ci.yml/badge.svg)](https://github.com/BaronCyrus/dsh-aha-tutor/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-aha-tutor?logo=npm&label=npm)](https://www.npmjs.com/package/dsh-aha-tutor)
[![Total npm downloads](https://img.shields.io/npm/d18m/dsh-aha-tutor?logo=npm&label=total%20downloads)](https://www.npmjs.com/package/dsh-aha-tutor)
[![GitHub stars](https://img.shields.io/github/stars/BaronCyrus/dsh-aha-tutor?style=flat&logo=github&label=stars)](https://github.com/BaronCyrus/dsh-aha-tutor/stargazers)
[![MIT](https://img.shields.io/badge/license-MIT-111111.svg)](LICENSE)

[What it does](#what-it-does) · [Install](#install) · [Quick start](#quick-start) · [Voices](#voices) · [Privacy](#privacy-and-data) · [FAQ](#faq) · [Support](#support-the-author) · [Feedback](#feedback-and-community)

</div>

<p align="center"><img src="docs/assets/aha-tutor-hero.png" alt="A laptop showing a chalkboard with formulas and a wave, with a glowing light bulb tutor beside it" width="860"></p>

## What it does

| Feature | What you get |
| --- | --- |
| **A course made for you** | Say what you want to learn or drop in a textbook. The tutor can look the subject up on the web first, then asks a few multiple-choice questions about your background, goal, time and the course size you want, then writes a unit → chapter → lesson blueprint while you watch. Edit it by hand, have a lesson split or deepened, or ask for changes and review them before they apply. A running course can change too: what you have learned stays, with its progress, and when you aim higher (from passing finals to an entrance exam, say) one sentence is enough for the tutor to add lessons that go on from there. Confirming prepares the hands-on projects and the first unit's practice; later lectures get theirs when you reach them. To study a whole subject, pick a systematic course: 60–200 lessons laid out like a university course or a textbook, its units and their lesson counts first, what you already know ticked, then each unit written out, with any idea a lesson builds on that nothing taught before flagged and one click away from a lesson of its own. A course made from a textbook is checked against its contents: the sections no lesson teaches are listed, to be added one by one or all at once |
| **Handwriting chalkboard lessons** | Narration (voice + captions) while the board fills up in a handwriting font with points, formulas, diagrams, charts and, when it helps, a small animation; each item is written as its sentence is spoken and highlighted while it is discussed; curves given by a formula are computed point by point, with sliders for their parameters; the lesson's pages sit on one canvas you can drag and zoom while the view follows the teacher, and a side panel shows the lesson's goals and a transcript; pause, rewind and change speed any time |
| **Quick checks that adapt** | At key moments the lesson stops for a question and asks how sure you are. Lucky guesses, hesitation and confident mistakes count differently; a lesson with a calculation asks you to write out your working and corrects it on the board. A revisit lesson is added automatically for concepts that did not stick. Before a lesson starts, you hear which of the things it builds on are not steady yet: warm up with a few questions from your earlier practice, go to the lesson that teaches it, or start anyway |
| **Raise your hand, hear it again** | Ask anything mid-lesson, typed or spoken (using the local or cloud recognizer selected in DSH’s Voice input), and the tutor answers on the board, then picks up where it left off; or have a step re-explained with an analogy, a drawing, an example, more simply or in more depth. Think a step is wrong? Ask the teacher to check it: a real mistake is corrected at the board and fixed in the lesson, and a step that is right is explained |
| **Ask anything, with a photo** | No course needed: ask, and the tutor explains on the whiteboard. Paste or drop a screenshot or photo of the problem straight into the question, without adding it to the library, words optional; a model that sees images looks at the picture, one that only reads it for “Grading & questions” passes its text on, and when none of your models can see pictures you are told how to fix that |
| **Practice, flashcards, reviews** | Practice questions can include figures. Type your short answer or upload up to four photos or screenshots of your work. The tutor checks the steps and explains any gaps, and asks back instead of guessing when it is not sure how to grade. An answer given by mistake can be taken back, and your mastery, reviews and mistake notebook are as they were before it. If you dispute a question or grade, the tutor checks it, fixes a wrong question, grades your answers to it again (earlier ones too) and corrects your mastery; a round ends with stars, how your mastery moved and a next step. Any concept can be practised on its own: five new questions on it alone, pitched at your mastery and never repeating what you have done. Any graded question, and every question in the mistake notebook, has **Explain this**: the teacher starts from your answer at the board, shows where it went wrong and how to do it, and ends with a similar question to try. A question you miss goes to the course's mistake notebook, comes back from the next day, counts as resolved once you get it right on a later day, and comes first in reviews. Concepts work the same way: Mastered takes three right answers in a row, at least one of them on a later day and one without options to pick from. Each unit has a quiz and a flashcard deck, as long as its concepts call for. Flashcards and concepts come back on a spaced-repetition schedule, and the study plan leaves time for them |
| **Your materials become courses** | PDF, Word, PowerPoint, Markdown, subtitles, web links (several at once) and images; of a video page only the intro can be read, so add its subtitles or transcript to use what is said in it; a model that can see images reads scanned PDFs, documents made of pictures and photos. each material keeps its contents and the page numbers printed in it, every lesson is tied to its pages, lessons and raised hands work from the text itself, and every page number shown has been checked; long readings can be digested into structure, claims and a glossary. Materials and courses are filed by subject on their own, and materials can be narrowed down to textbooks, methods, exam papers and other kinds |
| **Courses you can build on** | A course you have been taught is a material too: tick it for a new course or a question, and the tutor works with the methods you learned there instead of teaching them again. Several small courses can be joined into one, with your progress, mastery, mistakes, flashcards and plan; have the tutor put it in order and take out repeats if you like, and split it into the old courses again at any time |
| **Aim higher without starting over** | Passed the final, and now it is the entrance exam? Write the new goal on a course you have taken. The tutor looks up what it demands and sets that beside what you have learned, point by point: known, not deep enough, or still to learn, with a few questions where your record cannot tell. You see the plan before anything changes, then upgrade the course itself, or make an advanced version that takes along your progress, mistakes and flashcards and leaves the original as it was. Short of time, have only what matters most planned. Either way you can go back |
| **All your courses on one map** | My courses can be shown as a map that folds: subjects, courses, units and lessons, with how far you are, where you are weak, what is due for review, and where else an idea is taught. Tick a few units or lessons, also ones you have not had yet, and build a course from them, ask about them or go over them, instead of handing over whole courses and every material each time |
| **Your own methods** | Hand the tutor your handouts on techniques, transcripts, answer templates or courses you have taken, and it distills them into methods: which questions each is for, its steps, the phrases that score. You look them over before any is kept, and the collection grows as you add more. The tutor goes by them, subject by subject, when it teaches, answers and writes questions, names the one it uses with the course or the page you have it from, and its comments on your answers say which step was missing. A question a method cannot cope with improves it, and every change can be undone. They can be exported as Skill files for other AI tools |
| **Taught your way** | Say in your own words how you want to be taught, such as “the result first, then why” or “be strict, tell me directly what is wrong”. Lessons, answers and comments follow it, and a course can have a style of its own. Lessons no longer all open the same way either |
| **The textbook page beside the board** | When the teacher names a page, one click opens it beside the board, as it looks in your PDF, and it turns along as the lesson moves on. Raise your hand while it is open and the teacher sees the page too, so “what does this figure mean?” just works. Page numbers in outlines, cheat sheets, handouts and practice open the same way |
| **Select it, ask about it** | When just one spot is unclear, click that line, formula or picture on the board, or select a few words: the tutor explains exactly that, or you take it along with a question of your own. Handouts, cheat sheets, textbook pages, answered questions, flashcards and the mistake notebook can be selected in the same way |
| **Cheat sheets, notes, quizzes** | Printable cheat sheets organized by theme (columns, font size and highlighting adjustable), plus notes, flashcard decks and quizzes; decks and quizzes read the whole material part by part, size themselves by its length, and can keep to a focus |
| **Explainer shorts and exports** | A two-minute whiteboard explainer from a topic or a link; any lesson exports to a video with the handwriting, captions and a watermark, or its board to a PDF (one board page per page, handwriting and formulas included) or a PNG picture per page |
| **Hands-on projects** | Code projects get a folder with starter files and a DSH session where a coding agent helps you build; submit it back for a rubric-based review |
| **Start from an exam paper** | Drop in a paper you want to be able to do (a PDF, photos or a Word file): the tutor reads it question by question, with its figures and points, and lists what each one is on. Do it once or tick what you can do, and the rest becomes a course, or joins one you are taking, with a check that no question is left out. After each lesson you go back to the questions it was for; one counts as learned when you get it right without a hint and then a variant of it. Where the paper prints no answers, the tutor works them out and says so |
| **Mock exam papers** | Add an exam to the plan and open Exam prep: paste the school's notice or review outline, add photos and past papers, and the tutor sets out the paper's structure (sections, questions, points, time, level, marking rules, topics), marking what it guessed; edit it, or ask for a change in a sentence. A unified exam given nothing is looked up on the web first. Mock papers are written to the structure and checked before you see them; sit one on screen against a pausable clock (with the score within time kept apart if you write on), or print it and enter your answers and photos afterwards. Marking follows the exam's rules and scoring points; the report shows each section, the topics that lost most and every question with an explanation at the board, and mistakes go to a mistake book. The plan keeps time for mock papers about a week and two or three days before the exam, and in the last week reviews what you have learned for it once more, the weakest first |
| **Study plan and learner profile** | Lessons are scheduled around your weekly time, study days and deadlines, with warnings when a deadline is at risk; a month calendar ticks what you finish, takes ticks by hand and replans the days ahead; the tutor remembers your background and, course by course, your weak spots, used only in that course; you can view, edit or clear them |
| **On to Anki and your calendar** | A unit's flashcards, a deck made from your materials, a whole course and the mistake notebook export as Anki decks that open in Anki on a computer or a phone, with their formulas, figures and review progress; exporting again updates the cards instead of adding them twice. The study plan exports as a calendar file: one event a day with what to learn and for how long, a reminder when it starts, and your exams and mock papers |
| **In conversations too** | A new conversation preset, "开窍 · AI 私人老师", lets the tutor explain on the whiteboard, run interactive quizzes, design a course or make a cheat sheet right from a DSH chat |

Two sample courses ship with the plugin (harmonic motion and Bayesian thinking, in Chinese) so you can try the chalkboard classroom without spending tokens.

## Install

You need the **DeepSeek Harness** desktop app (0.2.x from 0.2.1-rc.1, 0.3.x from 0.3.0-rc.1 or 0.4.x from 0.4.0-rc.1) with at least one working model. See the [DSH instructions](https://github.com/deepseek-ai/deepseek-harness#run) if you do not have it yet.

1. Open **Plugins** in the desktop app, click **Add plugin** and enter `dsh-aha-tutor` as the package, with the official registry as the source. During the first 24 hours after a release, the package name alone may select an older version. To install the current version directly, enter `dsh-aha-tutor@2.8.0`.
2. **Quit and reopen** the desktop app. Refreshing the page does not load the plugin's host side.
3. Open **Aha · AI tutor** in the left sidebar (shown as 「开窍 · AI 私人老师」 in Chinese).

Offline: download `dsh-aha-tutor-<version>.tgz` from [GitHub Releases](https://github.com/BaronCyrus/dsh-aha-tutor/releases/latest) and enter its absolute path instead. For your own profiles, `dsh plugin --profile <name> add dsh-aha-tutor@<version>` works; the desktop profile is managed by the app's Plugins page only.

## Quick start

1. Type what you want to learn on the home page (or attach a handout) and press **Start**.
2. Answer a few questions and choose a pace, then **Design my course**. Edit the blueprint or ask for changes.
3. **Confirm and build the course**, then **Continue learning**.

Have an exam paper you want to be able to do? Choose "Learn from a paper" on the home page and drop it in.

For a single question, use "Explain a concept", "Solve with me" or "Show me visually" on the home page; no course needed.

## Voices

| Option | Notes |
| --- | --- |
| **System voice (default, free)** | macOS / Windows voices, selectable in settings; you are told when no voice matches the course language |
| **Cloud voice (optional)** | DeepSeek voice (Stella / Tide), OpenAI-compatible APIs (including SiliconFlow and others), Volcengine (Doubao), MiniMax, Azure Speech and Alibaba Cloud Token Plan. Keys live in DSH's credential store, are used host-side only and never reach the browser; synthesized audio is cached locally so replays cost nothing. Alibaba Cloud allows Token Plan only for interactive use inside AI coding and agent tools, and calls outside that scope can get the subscription suspended or the key banned; read its [terms](https://help.aliyun.com/zh/model-studio/token-plan-personal-overview) (in Chinese) before using it |

Only cloud voices can be recorded into exported videos; with a system voice the video has captions and no sound. Board animations appear in videos as a still frame.

## Models

Aha uses your DSH default model. In **Aha → Settings** you can pick separate models for "course design & teaching" and "grading & questions". The plugin never switches to another paid model on its own and never generates in bulk in the background: the course structure is made when you confirm it, and each lesson's board when you open it (plus the next one), as is the practice for later lectures. Follow the terms of subscription-based models you use.

## Privacy and data

- Courses, progress, materials, profile, plan and exam prep stay on this computer under `$DSH_HOME/aha-tutor/` (default `~/.dsh/aha-tutor/`, on Windows `C:\Users\<you>\.dsh\aha-tutor\`).
- Project folders live under `~/AhaTutor/projects/`; files you changed are never overwritten.
- DSH’s Voice input transcribes spoken questions. Aha Tutor does not store recordings. From DSH 0.3 on, Automatic mode may send audio to DeepSeek for cloud transcription. To keep recognition on your computer, choose local SenseVoice in the Voice input settings.
- Models receive only what the current task needs: your request, the course outline, relevant passages from your materials and a short learner profile.
- Web import fetches public addresses only, never localhost or private networks; every address a name resolves to is checked again when connecting.
- Model-drawn diagrams pass an allow-list sanitizer; animations run in a sandbox without network access.

See [SECURITY.md](SECURITY.md).

## FAQ

**No sound?** Open **Aha → Settings → Narration** and press **Test**. Install a system voice for your language, or use a cloud voice.

**A generation failed or looks weak?** Retry, or choose a stronger model for "course design & teaching".

**No text from a scanned PDF?** Scanned pages are read by the model you chose, which must be able to see images (marked 🖼 in Aha settings, such as DeepSeek-V4.1-Flash). The upload shows how many pages are done and can be cancelled; up to 200 pages of a file are read.

**Aha gone after a DSH update?** DSH stops a plugin version that does not support it, and the Plugins page says "This plugin is incompatible with the current DSH version". Select `dsh-aha-tutor` there, open **Version information**, update to the new version, then quit and reopen DSH. Your courses and learning data are kept.

**Using the tutor in a chat?** Choose the "开窍 · AI 私人老师" preset when starting a session.

## Development

```bash
pnpm install --frozen-lockfile
pnpm run check
```

Runs every test, builds the host and browser bundles and packs a tarball into `.artifacts/`. For local iteration, add the repository's absolute path in the DSH Plugins page (installs as `link:`); host changes need a DSH restart. See [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE) © BaronCyrus. Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Aha Tutor (开窍) is an independent open-source project, not affiliated with DeepSeek or any other learning product.

## Support the author

Aha Tutor is free and open source, and tips are entirely optional. If it helped something finally click for you, a tip keeps Qiao growing.

<table align="center">
  <tr>
    <td align="center"><img src="docs/assets/sponsor-wechat.png" width="200" alt="WeChat tip code"><br><b>WeChat</b></td>
    <td align="center"><img src="docs/assets/sponsor-alipay.png" width="200" alt="Alipay payment code"><br><b>Alipay</b></td>
  </tr>
</table>

## Feedback and community

Found a problem, have an idea, or want to talk about teaching with Aha Tutor? Open a [GitHub issue](https://github.com/BaronCyrus/dsh-aha-tutor/issues) or scan the QR code to join the **开窍AI教师交流群** QQ group and talk to the author.

<p align="center"><a href="https://qm.qq.com/q/WAlhIlHswo"><img src="docs/assets/qq-group.png" width="320" alt="QR code for the 开窍AI教师交流群 QQ group"></a><br><b>开窍AI教师交流群</b> (QQ group) · <a href="https://qm.qq.com/q/WAlhIlHswo">Open the group invite</a></p>
