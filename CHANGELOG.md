# Changelog

All notable changes to this plugin are recorded here. Versions follow [SemVer](https://semver.org/); GitHub Release notes for each version live in `docs/releases/`.

## 2.8.0 - 2027-01-02

### Added

- **按新目标升级** (Upgrade to a new goal), in a course's **⋯** menu, on its outline page and, once all of it is learned, as a next step. The learner writes a higher goal for a course they have taken, with a day and a syllabus, past papers or another textbook if they like. The tutor looks the goal up on the web and lists what it demands beside what the course has taught: what they know, what they learned but not well or not deep enough, and what is still to learn, each with the lessons on it and where it is from. How well they know it is worked out from their answers, not by the model; they can say otherwise, and up to eight questions, each solved again before it is asked, settle what the record leaves open without counting for anything else.
- The plan made from that says which lesson sees to each demand before it shows what changes in the outline: lessons learned stay as they are, what has to go deeper gets new lessons after them. Short of time, **只留最要紧的** plans what fits and names what it leaves out. A day that is an exam goes onto the study plan.
- The plan is applied to the course itself, which **退回升级前** takes back, or to a **进阶版** (advanced version): a course of its own with a copy of the learner's progress, mistakes, flashcards, questions, boards and all else, while the original stays as it was, archived unless they keep it. **回到原课** leads back to it.
- A course and its advanced version, both being taken, are planned and reviewed once: an idea both have comes up in the later one only, and what the original's own exam asks for waits there until that exam.

### Changed

- A course used as a material goes on with its advanced version once it is archived, as it did with the course it was joined into.
- With a course taken again beside the one it was joined into, the plan and the reviews no longer have its lessons twice.

### Fixed

- After a lesson that was added among learned ones, to go deeper than they do, the next lesson offered, and the one prepared in advance, is the next still to be learned instead of one learned long ago; and the teacher knows that the lessons after it were taught, and no longer announces them.
- In a narrow window, the **⋯** menu of a course that is finished opened beyond the edge of the page.

## 2.7.0 - 2027-01-02

### Added

- **导图** (Map) on **我的课程**: all courses on one map that folds, by subject, course, unit and lesson. It shows how many lessons are done, how well each is known and how much is due for review, with the materials, papers and methods on a subject beside its courses. A click on a lesson shows its ideas, how well each is known and which lessons of other courses are on the same ones. The map opens unfolded down to the courses, the one being learned one level further, and remembers what was folded. Courses, lessons, ideas and materials are found on it by words. On a narrow page it is an indented list.
- Units, lessons and materials can be ticked on the map, across courses, and used at once: **建新课** (Build a course) and **提问** (Ask) take along only these, and **复习这一块** (Review these) asks the questions the lessons have already, without the model: what is due first, then what is known least.
- Lessons that were not taught yet can be ticked as well. Their titles and key points go along; the teacher is told that the learner has not had them, teaches them from the start in a new course and explains what an answer uses of them.
- **选单元** (Pick units) in the box for materials: single units and lessons of a course, instead of all of it. For a new course or a question a course not begun yet can be picked too.
- What goes along with a request is named in its box on the home page and in instant help, and can be taken off there.

### Changed

- The mind map of an outline draws only what is in view, so that one with hundreds of lessons moves as easily as a small one.

### Fixed

- After a lesson that did not go well and got one to go over it again (巩固), reviews had no question on its ideas until that one was practised, although the day's plan listed them as due. They are asked from the lesson before it, in the review before an exam as well.
- On the map of an outline, the minutes of a lesson with a short title were broken letter by letter.

## 2.6.0 - 2027-01-02

### Added

- **从卷子学** (Learn from a paper): an exam paper, as a PDF, photos, a Word file or text, is read question by question, with its figures as they are printed, its points, and what each question is on, ideas that several questions share being one. Answers printed with it, apart from it or at the end of the same file are its key; the others the teacher works out when they are needed, which the page says. What the reading may have missed is pointed out, and a question can be mended, added or deleted.
- The learner says which questions are to be learned: by doing the paper once, which counts for nothing, by ticking what they can do, or all of them. They become a course of their own, about a lesson to an idea, or join a course there is as a change to its outline. While an outline is looked over, **卷子查漏题** says which questions are in no lesson yet and has the teacher put them in.
- After the last lesson a question takes, the end of the lesson, the course page and the paper lead back to it. A question is learned once it was right without a hint or a guess and then a variant of it was, of three the teacher writes at a time. These answers count toward mastery, and wrong ones go to the course's mistake book as 「卷子原题」 and 「变式题」, with their figures, also on the way to Anki.
- The teacher is told what each question asks for and never the question itself, so that no lesson works it beforehand. A practice question, a quiz or a drill that hits on the very formula of a question still to be learned is left out.
- Papers have a page of their own in the library; a past paper in the library or in exam prep can be taken as one. Of a file longer than twelve pages the learner says which pages the paper is on.

### Changed

- A line with several gaps to fill in (____) shows them as gaps; two of them used to turn the words between them bold.
- The title over **讲这题** ends before a formula instead of inside it.

### Fixed

- An outline in which the model had put later units into the first one lost their lessons; they are taken out again.

## 2.5.0 - 2027-01-02

### Added

- Where a method of the learner's is at work, a tag names it and says where they have it from: by the caption and in the transcript in class and in instant help, and below the explanation of a question or the comment on an answer that goes by it. The teacher says so once as well. A click opens the method, and from there the page, the lesson or the minute it was distilled from. Methods distilled from now on know that; earlier ones name their material.
- **用一道题改进** (Improve with a question): the teacher works a question out, goes by the method step by step and says where it leads astray or what it lacks. The change is shown word by word and kept only when the learner agrees; a method that holds, or a question that is not of its kind, changes nothing. From an answered question, a mistake, the report on a mock paper, the tag in class, or a question pasted or photographed in the library.
- When the learner brings a question and a method alone would not have led to the right answer, the tag says so at the end, with what is missing.
- **改动记录** (History) of a method: what it was before each change, by hand, by distilling or by a question, the last 20 of them, and the way back to any. Going back can be undone as well.

### Changed

- A lesson prepared ahead that goes by a method which was changed, switched off or deleted since is prepared again when it is opened, with its practice, unless it was begun; also one that an earlier version prepared. Lessons that do not go by it stay as they are.
- A step or a phrase rewritten in a method is shown as one change, with what was taken out and put in.
- Skill files say where each method is from.

### Fixed

- A board whose every line closed one bracket too many could not be read at all, and the lesson or the answer failed.
- On a narrow screen a long button below an answered question stuck out of its card, and a long dialog title pushed the button that closes it onto a line of its own.

## 2.4.0 - 2027-01-01

### Added

- Changing the outline of a course one is in the middle of takes into account what has been learned. The teacher is told which lessons are learned and how well, whether it is asked for a change in words, for one more unit or to make use of new materials. To go deeper, or towards a higher goal, it adds lessons after the learned ones.
- The teacher's proposal says first how many learned lessons stay as they are and which ideas are not solid yet, then lists the lessons that go on from learned ones, the new, the changed and the ones left out, and how much is left to learn once it is applied. A new description of the course is shown too.
- **改时间** (Change time) beside the estimate on the outline page: the deadline and the time per week of a course can be changed after it was designed.

### Changed

- A lesson the learner has begun is never changed or lost when the teacher changes an outline: its board, progress, mastery and mistakes stay. It is left out only when the learner asks for that, and the proposal marks it as learned. What is learned while a proposal waits is kept too.
- The outline page shows how far the learner is, and its estimate counts only what is left to learn. Removing a unit or a chapter says how many lessons in it have been started.
- A large course (a systematic one, or one of more than 60 lessons) takes on a new goal or level when it is changed for one. Its lessons used to be written on for the learners it was first designed for.

### Fixed

- A lesson that was deepened after it had been learned still counted as done and opened with its old board; written anew instead, it lost its mastery and its mistakes from view.
- A lesson prepared ahead kept its old board and practice when the outline changed what it teaches. Both are written again when it is opened, unless it was begun.
- A change in words could clear the level of a course, or take its hands-on projects away, when the model left them out of its answer.

## 2.3.1 - 2026-12-31

### Fixed

- A teaching style changed after a lesson was finished did not reach the next one, which had been prepared by then, and nothing said so. A lesson not begun yet is now prepared again in the changed style when it is opened: once, and never where the board came with an imported course. When the model cannot be reached, the lesson is given as it was prepared before, with the reason.
- Leaving a lesson while it was being prepared again (**重新备课**, Re-prepare lesson) and coming back showed the old board. It shows the new one being written.
- The box for the teaching style cut a longer text off at 600 characters without a word. It now says how long the text is, and that it has to be shorter to be saved.

## 2.3.0 - 2026-12-31

### Added

- **解题方法** (Methods), a page of the library: which questions a method is for, its steps, the phrases that score and the traps. **提炼方法** (Distill methods) reads materials and taught courses, up to 60 at a time, and lists the methods they teach; the learner changes them, picks, and only then are they kept. Distilling more of a subject says what is new and what it would add to a method that is there. Methods can be written by hand, changed, switched off and deleted.
- The tutor goes by the methods of a subject by itself, and by those for every subject: it works examples and questions by them, by name and step by step, in class, in instant help, when it explains a question and in a DSH chat, where it looks them up (`aha_methods`). Practice, quizzes and mock papers explain by them. Comments on an answer say which step or phrase was missing; the score stays that of the model answer.
- **导出 Skill** (Export as Skill): the methods in use as `SKILL.md` files, a folder for each subject, for Claude, Codex or DSH's Standard mode.
- **授课风格** (Teaching style) in Settings: how the learner wants to be taught, in their own words, up to 600 characters. Lessons, answers, explanations and comments follow it, and so does the tutor in a DSH chat; facts, scores and the language of a course do not change. A course can have its own, from its ⋯ menu.

### Changed

- Lessons open in different ways, by what they teach: with what they are for, the result, an exercise, an everyday case, a common mistake, or where the last one stopped. They used to open with a riddle or a surprising fact nearly every time.
- What the learner wrote under "How I like things explained" in My profile is now the teaching style in Settings, and clearing the profile leaves it. What the tutor noted there itself is shown in Settings, to take over or delete.
- Solving a problem in instant help ends with another question of its kind, not the same one again.

### Fixed

- A step of a board was lost when the model wrote a formula's backslashes single, or two steps on one line; it was the first step, with the lesson's title, in two of five lessons looked at. Commands such as `\frac` and `\theta` that came through as control characters are read as they were meant.

## 2.2.0 - 2026-12-31

### Added

- **Subjects**: materials and courses are filed by subject, and a row of subjects above the library, My courses and the material picker shows one at a time, together with folders. What is new is recognised in the call that writes its summary or its outline, without a call of its own; **自动分学科** (Assign subjects) files what was there before, about 40 things a call. A subject can be changed by hand, or given a name of the learner's own, and is then left alone.
- **Kinds of material**: textbook, handout, methods, exam paper, exercises, notes or reference, recognised in the same call, to narrow the list down with. A text search keeps to what is shown, and what is shown can be picked, or made into a course, all at once.
- **Courses as materials**: the library and the picker have a page **我的课程** (My courses). A course picked for a new course, a question or a study tool brings what its teacher taught and its outline, and more as more of it is taught; never the learner's mistakes, questions or answers. The teacher builds on it by the names used there instead of teaching it again. Deleting a course says which others use it.
- **Joining courses**: **合并课程** (Join courses) in My courses makes one course of several, in the order chosen, without a model. Progress, mastery, mistakes, flashcards, plan ticks, exams and what the tutor noted go along; each unit says which course it came from and goes on being written from that course's materials. The old courses are archived as they were, and **拆回原来的课** (Split it again) brings them back.
- **让老师整理** (Have the teacher tidy it) looks over the outline of a joined course and proposes an order, lessons to leave out as repeats and titles that tell units apart. Lessons already begun are never left out, and nothing changes until it is applied.

### Changed

- A course holds up to 60 units and 400 lessons, from 24 and 240. What is planned in one go keeps to the old size.
- Materials added to a systematic course, or to one of more than 60 lessons, are taken up unit by unit: the teacher says which units gain from them, and only those are written again.
- The mistake notebook of a course keeps 400 questions, from 200.
- Course packs carry the subject.
- The outline of a large course drawn as a map opens at its beginning, at a size that can be read; **全貌** (All) still shows all of it.
- The buttons of a long dialog stay in sight.

### Fixed

- Adding materials to a course of more than about 110 lessons failed after two long answers, as the whole outline had to be written back at once.
- The hands-on projects of a course shared one folder, so that the second one opened with the first one's brief. Each has its own now. Projects already begun in a shared folder stay there.
- The first lesson of a course no longer speaks of a lesson before it.
- The first press on a zoom button of the outline map did nothing.

## 2.1.0 - 2026-12-30

### Added

- **Transcripts for videos**: the page of a video holds its title and intro, never what is said in it, and the library now says so. **补上文字稿** (Add transcript) on such a material takes a subtitle, text or Word file, or pasted text. Subtitles keep their times: the text is turned through in stretches such as 12:30–15:02, search results name them, and the teacher says about where in the video something is explained. A transcript that does not fit the length of its video is pointed out, and can be replaced.
- **Subtitle files** (.srt, .vtt, .ass, .ssa, and the JSON Bilibili keeps them in) are materials like any other.
- **Several web pages at once**: addresses pasted together, in a list or in the words a site adds when sharing, are found, compared with the library and shown before anything is read; at most 50 at a time. What could not be imported stays in the box, with the reason below it.
- **Web addresses typed on the home page or in a question** are asked about before it starts: read the pages first, or start without. They go into the library and come along as materials, and the text names them by their titles. A page that cannot be read stops it, with the reason, and the learner goes on without it or corrects the address. Until now an address there was only text to the model, and nothing said so.

### Changed

- Of a video's page the library keeps the title, the intro and the length the page states. It used to keep whatever text was around the video: the titles of other videos on Bilibili, the site's footer on YouTube.
- A video without its transcript costs no model call and gets no summary, which could only be a guess; summaries that older versions guessed are no longer shown or used. The teacher is told which videos nobody has heard and does not claim to know what they say. Study tools ask for the transcript first, or leave the video out and say so.
- Web research before a course or for an exam reads no video pages in full, and takes the next result instead.

### Fixed

- A two-minute short from the address of a video was made from its title alone, without a word about it. It now asks for a topic or an article instead.
- In Chinese, a list cut short after a few names said 「等 2 个」 for two more; it now says 「和另外 2 个」.

## 2.0.3 - 2026-12-29

### Fixed

- **Update plugin** works when DSH was started from the desktop app's own command line (`dsh --profile web`). It looked for pnpm on the computer there, and failed when there was none or another version of it; now it uses the pnpm that comes with DSH, as in the desktop app.
- After an update, every page of Aha Tutor but a lesson says that DSH has to be quit and opened again, until it has been. The reminder used to be gone within seconds, when DSH loaded the page afresh, and Settings then called the version up to date while DSH went on with the old code. An update on DSH's Plugins page is announced as well when conversations with the tutor still run the old code.

### Changed

- Opening Aha Tutor no longer asks npm for the latest version. Settings does, when it is opened.

## 2.0.2 - 2026-12-29

### Changed

- Asked to change a file, the tutor in a DSH chat says that it only reads files, gives the finished text and points to DSH's Standard mode. It could ask for write access before, which this preset does not have.

## 2.0.1 - 2026-12-29

### Fixed

- **The tutor in a DSH chat can no longer change files.** Its preset is described as read-only, but since 0.3 DSH gives every agent its Computer use, which runs any code: the tutor could rewrite a file in the workspace without asking. It is now offered only the tools on its list: the whiteboard, quizzes, courses, cheat sheets and the learner profile, reading and searching files, web search and page reading, and asking the learner a question. The limit holds once DSH has been opened again after the update.
- The instructions for Computer use are left out of the tutor's prompt as well. On DSH 0.4.0-rc.1 they were most of it: 25,000 characters with them, 5,800 without, in every request. A conversation that has had them is told that they no longer apply.
- **Quizzes in a chat can be seen again.** DSH 0.3 and later fold an answer's tool calls away once it is done, and the questions went with them. They are now below the answer, and so are the buttons that open the whiteboard, a course and a cheat sheet, in conversations from before the update too.
- A quiz in a chat keeps its place while the learner looks at another page or conversation, and a question whose answer was shown is not asked again.

### Changed

- An earlier quiz nobody began is one line with 「打开」; one that was begun stays open.
- Tools added to DSH, such as MCP servers, are not offered to the tutor on DSH 0.3 and later. DSH's own presets still have them.

## 2.0.0 - 2026-12-29

### Added

- **Export to Anki.** A unit's flashcards, a deck from the study tools, the mistakes of an exam without a course, or a whole course at once, with a deck inside it for each unit and one for its mistake notebook. The `.apkg` file opens in Anki on computers and phones. Formulas are typeset by Anki, code, tables and lists keep their form, and the figures of mistakes come along as pictures. A mistake has the question on the front, the right answer, the explanation and your last answer on the back.
- Flashcards you have studied take their progress along: tick “Import any learning progress” when importing to go on from there. Exporting again adds no card twice and leaves your progress in Anki alone; what you changed on a flashcard there stays, and a mistake you made again is updated.
- **Export to calendar.** 「导出到日历」 under the calendar of the study plan makes an `.ics` file: one event a study day at the time you choose, with what to learn and for how long in its title, each item in its notes and a reminder when it starts. Mock papers and exams are events of their own. Choose 1, 2 or 4 weeks, or the whole plan; exams and mock papers come however far off they are.
- The plan page says when you exported last, and on how many days the plan has changed since.

### Fixed

- A mistake from a mock paper is marked 模拟卷 in the course's mistake notebook, not 课后练习.

## 1.28.0 - 2026-12-29

### Added

- **Ask about just the part you did not get.** Click a line, a formula or a picture on the board, or select a few words, and two buttons appear beside it: 「讲讲这里」 has the teacher explain it at once, 「提问…」 takes it into the question box. In a list, a table or code, a click takes one item, row or line. Holding V to speak works on what is selected, too.
- While something is selected the teacher goes on and the board holds still; choosing a button pauses the lesson. The answer names what it is about in the transcript, and the board goes back to the teacher when it begins.
- The captions, the lesson's goals, the transcript, the textbook page beside the board and an answered check can be selected as well.
- **Outside a class, too:** on an open textbook page, in handouts, cheat sheets, notes and digests, on the back of flashcards, in answered practice questions and their explanations, in the mistake notebook and in marked mock papers. The teacher explains it on a board over the page, as with 「讲这题」; closing it leaves you where you were, and it is kept under 「即时答疑」.
- A question you have not answered yet, and a mock paper you are sitting, cannot be asked about.
- Formulas copied from the board, a handout or a cheat sheet are copied as LaTeX.

### Changed

- Dragging on the board moves it only from blank space, since pressing on words now selects them. The wheel and the trackpad move it as before.

### Fixed

- **Late in a long lesson, a raised hand is answered from where the lesson is.** The teacher was given the beginning of the board, and in a lesson of twenty-odd steps not the last ones.
- Double-clicking a page of the board fits it to the view, as the guide says. It did nothing.
- In a narrow window, asking with 「会带上第 N 页」 taken off left the textbook page over the answer.
- An explanation opened again under 「即时答疑」 shows the formulas in its title, not their code.
- In a narrow window, in English, the buttons under a marked question of a mock paper stay inside its card.

## 1.27.0 - 2026-12-29

### Added

- **See the textbook page beside the board.** A page number opens the page it names, as it looks in your PDF: click 「第 12 页」 above the board, on it, in the captions, in a check or in the transcript. The side column then shows 「教材原页」 instead of the transcript, the divider between the board and the page can be dragged, and the lesson goes on meanwhile. In a narrow window the page covers the board, so the lesson pauses.
- The open page follows the teacher: when a page is named, it turns there. Once you turn a page yourself it stays, until you choose 「回到老师讲的页」. You can type a page number (the one printed on the page), zoom, and select text to copy.
- **Ask about what you are looking at.** With a page open, a raised hand takes it along: its text and, when the model can see images, its picture, so 「这个图是什么意思」 needs no explaining. The chip above the question box says which page goes with it and can be taken off. The question remembers its page.
- **Page numbers open everywhere else too**, in a layer over the page: in a course's outline, 对照教材, handouts, notes, digests, flashcards, practice questions and their explanations. A cheat sheet's source opens with the quoted sentence marked, and so does what you find with 搜正文 in the library. Every material in the library has 「看原页」 or 「看原文」. Word, PowerPoint, Markdown and web pages have no pages to show, so they open as the text that was read from them.
- **PDFs keep their file from now on**, which takes as much disk space as the PDF. The library says how much, and 「只删原件」 under ⋯ deletes the file alone: its text and the courses made from it stay.
- A PDF uploaded before this version kept only its text, and a page of it opens as text. 「补上原件」 takes the same file again; once it is checked to be the same book, its pages can be seen, in the courses you already have too. No model is used.

## 1.26.0 - 2026-12-28

### Added

- **An answer given by mistake can be taken back.** A question you did not get right has 「点错了，撤回」 beside its result: in practice, unit quizzes, reviews and mistake rounds, in checks in class, in quizzes from the library and in the quiz of a chat. Its concepts, their reviews and the mistake notebook go back to how they were before that answer, and answers given since still count. One wrong click no longer starts the three right answers for 掌握 again.
- The question opens again with your answer still in it. As the right answer has been shown by then, what you answer now is graded but does not count; the question comes back in a later practice or review. An answer can be taken back until you give the next one: from the next question, which keeps what you have put into it, or in class with 「撤回刚才的小测」 once the lesson has gone on.
- **A flashcard rating can be taken back too.** 「撤回上一张」 brings back the card you rated last with its answer in sight, to rate it again.
- **A lesson checks what it builds on before it starts.** When it needs something you have not learned, answered wrongly lately or still mix up, the teacher waits and a card says what it is and which lesson teaches it. 「先做几道题」 asks questions you already have on it, two for each and six at most, while the lesson is being prepared, and then says what is still missing. 「重看这一讲」 and 「先学这一讲」 open the lesson that teaches it and lead back when you are done, and 「直接开讲」 starts all the same. An idea with one right answer, or one that is due for review, does not hold a lesson up.
- What you start without having learned here is taken as known and not brought up again; what you got wrong is, the next time a lesson needs it. Starting in the middle of a course, 「前面的我都会」 settles everything before that lesson at once.
- **The board recaps what is not steady yet.** Where the lesson first uses it, in a sentence or two. A board that was written before then stays as it is.
- **Every new course says what each lesson builds on**, which only a 系统课 did so far. A course designed earlier is asked about once, in the background, when you open one of its lessons, so its other lessons are checked from then on.

### Fixed

- **The result of a check in class comes into view in a narrow window.** It was below the part of the card you see, which showed only the button to go on.

## 1.25.0 - 2026-12-28

### Added

- **Reviews come forward before an exam.** The plan placed a review on its own due day only, so most of what you had learned did not come back before an exam: of a course of 24 concepts finished four weeks earlier, one did. For an exam with a course, each concept you have learned now gets one more question in the last seven days, the due and the weakest ones first, in at most half of each day's study time. When a week is not enough the round starts earlier, up to fourteen days before the exam, and when that is not enough either, the plan says how many fit and what weekly study time would hold them all. Exams a day or two apart are prepared side by side, and share the time by how much of each is reviewed when there is not enough of it.
- The round covers the concepts the exam's topics name, or all you have learned of the course when there are no topics; topics you typed in are matched by name.
- These reviews are marked 考前复习 in the plan. Today's are part of 开始复习, and the exam's page shows how many are done, what you have not learned yet and what you have learned that no topic names, and starts the round without waiting for the planned days. A review schedule changes only by your answers, so taking the exam off the plan takes its reviews back.

### Fixed

- **A finished review stays ticked in the plan.** Reviewing the concept again on a later day took the tick off the earlier one.
- **Finishing today's reviews no longer puts more on today's list.** The time they took came off the day, but not off the day's share for reviews.
- **A right answer long before its review day no longer pushes the next review out by months.** It counted as a full interval, so practising a concept five days running put its next review three months to a year away. It now counts for the days that have gone by, and the concept keeps the interval it had.

### Changed

- **An exam's topics take in whole parts of the course.** A topic could name four concepts at most, which the teacher copied by their ids from a long list. In real runs that left 30% of a midterm's concepts out on a course of 60, and 61% on one of 469. A topic now points at units, chapters and lessons by number and covers all they teach; five exams set out this way missed nothing and added nothing the exam is not on, in half the time for the large course. A topic set out by an earlier version also takes the rest of the chapter or lesson it is named after, and the exam's page says when some may still be missing: 重新整理试卷结构 matches them anew. After a mock paper, 练这个知识点 beside a topic opens the concept its missed questions test most.
- **掌握 takes at least one answer given without options.** One of the three right answers now has to be to a fill-in, number, short-answer or written-working question; single choice, multiple choice and ordering do not count for it. The line under a concept says when that is what is missing, such as 「明天再答对 1 道填空、计算或简答题就算掌握」. Concepts that are 掌握 already stay so, and the new rule applies once a wrong answer starts their count again.
- **Reviews and 练这个知识点 bring such a question.** In real courses a third of the concepts had choice questions only. A concept that has no right answer without options yet now gets a fill-in or number question first in a review, or a short-answer question when there is none and that is all it still needs, and a set on one concept always has at least two questions without options.

## 1.24.0 - 2026-12-27

### Added

- **Your tutor says when it is not sure how to grade.** A short answer or a written working that can be read in two ways, one right and one wrong, or that points to something the tutor cannot see, no longer gets a guessed grade. The tutor takes a second look with the lesson model, thinking first, and if that does not settle it either, asks you one question. Add to your answer and submit it again, or see the model answer with nothing counted: not toward mastery, reviews, the mistake notebook or the round's accuracy. You can still ask the teacher to check it afterwards, and the grade it gives then counts. Short, vague or wrong answers lose marks as before. In a mock paper the points given count toward the total for now, marked 老师拿不准, and reach mastery and the mistake notebook once the teacher has checked the question.

### Changed

- **掌握 takes three right answers and a later day.** A concept showed 掌握 as soon as its estimate reached 90%, which took no more than two confident right answers in a row. It now also takes three right answers in a row, without a hint or a guess, with at least one of them on a later day than the first, as the mistake notebook asks before a mistake counts as resolved. The same question counts once a day, so doing a set again does not add up, a partly right answer neither counts nor starts the count again, and a wrong one starts it again. Until then a concept stays at 熟练 and 89%, and the course page and the end of a practice round say what is missing, such as 「明天再答对 1 次就算掌握」. A lesson shows 掌握 once every concept in it does.
- **Concepts you have already studied follow the same rule.** They are judged again from the answers on record, so some go back from 掌握 to 熟练. Those answers do not say which question they were given to, so each of them counts. The answers themselves and the review schedule do not change.
- **A lesson that goes well still makes the next one go deeper**, on the same day too. The note at its end now says 学得很好 instead of 掌握得很好, so that it does not contradict the new rule.

## 1.23.1 - 2026-12-27

### Fixed

- **Installation on DSH 0.4.0-rc.1** now passes the compatibility checks for the tools, credentials and UI packages, and DSH 0.4 runs the plugin and the tutor preset. Support for DSH 0.2.x and 0.3.x is unchanged. If DSH was updated first and stopped 1.23.0, open the plugin on DSH's Plugins page and update it under Version information; courses and learning data are kept.
- **The whiteboard beside a conversation shows its board.** When the tutor taught on the whiteboard in a chat, the tab in the right sidebar opened with nothing but its title, because the classroom in it was laid out zero pixels wide. The board, captions and controls now fill the tab, on every supported DSH version.

## 1.23.0 - 2026-12-22

### Added

- **对照教材: which sections of the textbook a course leaves out.** The contents of a course's materials are compared with the pages its lessons are tied to, without asking a model. The course page says 「对照教材：48 节中 45 节已讲到」, and the outline editor lists what is missing chapter by chapter: open and in amber for a 系统课, folded for other courses. A 系统课 is compared down to the smallest headings (3.2.1), other courses by the sections of each chapter (3.2). A lesson counts for the sections it names, up to four. One that names more, or a whole chapter, only runs through them and counts for none, unless they are a few pages in all. Prefaces, copyright pages, exercises, summaries, appendices and indexes are left out. Sections marked * or 选学 are listed as optional, and so are closing words and whatever stands without a number before or after a book's numbered chapters, unless it opens the subject (绪论).
- **补一讲, 全部补上 and 这节不讲.** 补一讲 writes a lesson from a section's own text and puts it into the outline being edited, in the book's order. 全部补上 has everything missing written at once, a new unit for each chapter no unit is there for and lessons for the rest, and proposes it for you to review; the lessons you have stay as they are. Outside a 系统课, a chapter that is no more than a lesson goes into the unit beside it. 这节不讲 takes a section off the list, and it can be restored.
- **A 系统课 follows its textbook's chapters.** With a material that has contents, each unit of the skeleton names the chapters it covers, and chapters without a unit are listed, each one button away from the skeleton. A unit is then written from the whole contents of its chapters, down to the smallest sections, with every lesson tied to the ones it teaches.

### Changed

- **Longer contents.** A material keeps up to 600 contents entries (it was 200), and a PDF with more bookmarks loses its smallest headings instead of its last chapters. Materials already in the library keep the contents they have; import a thick book again to get its smaller sections.
- **Contents of PDFs with untidy bookmarks.** A bookmark that points to a wrong page no longer takes the chapter there apart, and a chapter whose bookmark has no page of its own is kept, with its sections inside it; they used to end up in the chapter before.

### Fixed

- **A lesson keeps every section it is made from.** A lesson on four sections of a textbook kept the pages of the first three only, so the teacher prepared it without reading the fourth. It now keeps up to eight, and course design is asked for no more than four a lesson. Pages that follow each other are shown as one stretch (📖 第 204–211 页).
- **A section is read to its end.** Many sections of a textbook end on the page where the next one begins, and that page counted as the next section's only: the last lines, often the finished code or the complexity, reached a lesson, its practice and the answers to questions only when a search happened to find them. What stands there before the next title is now read with the section, in the materials and courses you already have too.
- **A lesson that could not be written says so where you are.** When 补一讲, 拆成两讲 or 讲深一些 failed in the outline editor, the reason was only shown at the top of the outline, which can be far away. It now also pops up, as it does when they work.
- **Revising a course keeps what you have mastered.** Changing a 系统课 or a large course in a sentence gave every concept in the rewritten units a new id, so their mastery and reviews no longer counted even for lessons the change kept. A kept lesson's concepts now keep their ids, by name, in every kind of revision. Courses already revised this way do not get the lost mastery back.

## 1.22.2 - 2026-12-22

### Changed

- **The fake-ip proxy change of 1.22.1 is taken back.** Web pages are read by the same rules as in 1.22.0: a site that resolves into 198.18.0.0/15, as every site does behind Clash, Surge or sing-box in fake-ip mode, is refused as a local address again. Everything else is as in 1.22.1.

## 1.22.1 - 2026-12-21

### Fixed

- **Web pages are read behind a fake-ip proxy.** Clash, Surge and sing-box in fake-ip mode resolve every site into 198.18.0.0/15, an address range the plugin refused as local. With such a proxy on, importing a web page or making a 讲解短片 from one failed with 「不支持本机、局域网」, and the research for 备考 and 系统课 read none of the pages it found. A public site at such an address is now read through the proxy on ports 80 and 443. The proxy picks the real destination by name, so a name that is or spells out a local address (`nas.lan`, `router.home.arpa`, `127.0.0.1.nip.io`) is still refused, and every redirect is checked the same way. A site on another port is refused too, with a message that says the proxy is the reason.

## 1.22.0 - 2026-12-21

### Added

- **系统课: a whole subject as a university course or a textbook covers it.** A new course size plans 60–200 lessons, as many as the subject needs, without merging ideas to save lessons. With web research on, the teacher also reads a few syllabi and textbook contents pages it found.
- **The skeleton comes first.** The teacher lays out every unit with what it covers, its key points and about how many lessons it needs, for you to rename, reorder, remove, add, give more or fewer lessons, or change in a sentence (shown as a proposal first). It shows how many hours the course takes and how many weeks at your weekly time, and warns when that runs past your deadline.
- **默认你已掌握.** The skeleton lists what the course takes for granted, such as high-school physics or C pointers. What you untick is taught first, in a 先修 unit at the start.
- **Units written out one by one.** The teacher writes each unit lesson by lesson, a few at a time, while the outline grows as a mind map. A stop keeps the units already written, and 继续展开 writes the rest without rewriting them.
- **Gaps you can see.** Every lesson of a 系统课 records the ideas it builds on. A lesson that builds on something no earlier lesson taught, and that you did not say you know, is flagged in the outline editor, and 补一讲 writes a lesson for it, to go right before.
- **Lessons taught as thoroughly as a textbook.** A 系统课 lesson takes 20–30 minutes on a longer board: precise definitions and notation, a reason for each derivation step, at least two worked examples from routine to harder, common mistakes, and circuits, timing diagrams or code where the subject has them. Its board is thought through before it is written, so a lesson opened cold starts after a minute or two; one prepared after the lesson before it is usually ready.

### Changed

- **Large courses change unit by unit.** Changing a 系统课 or a course of more than 60 lessons in a sentence first works out which units the change touches, then rewrites only those; the rest, and your progress in kept lessons, stay as they are.
- **A course can hold 24 units and 240 lessons** (it was 12 and 120).
- **Pace and time.** The pace choices no longer promise a length (约 6 周, 约 3 个月). Every blueprint shows how many hours its lessons take and the weeks that is at your weekly time, and a course sized by the teacher takes the study time before your deadline into account.

## 1.21.2 - 2026-12-21

### Fixed

- **A lesson knows the course around it.** Its board is now written knowing what the lessons before it taught, unit by unit, which lessons come next, and what you said you already know when the course was designed. It builds on what came before and says so, explains in a few words an idea the course has not taught instead of taking it for granted, and leaves what the next lessons cover to them. Before, a lesson knew only the lesson just before it, so it could assume what was never taught, and its last step could name the wrong lesson as the next one.
- **A board is not lost to keys that lost a quote.** DeepSeek-V4.1-Flash sometimes leaves out the opening quote of a key in every op of a board (`…",at":0`), and the whole lesson failed with 「模型这次没给出可用的结果」. Such keys are mended now, in boards and in every other answer the model writes as JSON.
- **A course outline is never cut short without a word.** An outline holding more than a course can (12 units, 8 chapters a unit, 8 lessons a chapter, 120 lessons) used to lose whatever was over. A new design that is too big now goes back to the teacher to fit; a change that would make a course too big is refused and says so; the outline editor stops adding at the limit and does not save an outline past it. An outline the model stops writing at its length limit is written again with more room, and if it stops again nothing is saved and you are told why, instead of the course quietly losing its last units.

## 1.21.1 - 2026-12-21

### Fixed

- **What the tutor notes in one course stays in that course.** After a lesson, the tutor notes your goals, strengths, weak spots and a short note for that lesson's course, and only that course's lessons, raised hands and 讲这题 are told them. Before, every course read one shared profile, so a chemistry review lesson could quiz a game's damage multipliers noted in an earlier course about the game. Designing a new course and 即时答疑 are told only what applies to every course: what you write on 我的画像, what you like to be called, your background and how you like things explained. Your background and interests may still give an analogy, said to be one, but never a review question or a key point.
- **我的画像 lists what the tutor noted, course by course**, each entry with 删除; an entry you delete is not noted again, and deleting a course deletes its entries. What the tutor noted before this update cannot be traced to a course, so no lesson uses it any more: it is listed apart under 更新前记下的, to delete or to keep as your own with 留作我的. A new 备忘 field holds notes of your own for every course.

## 1.21.0 - 2026-12-20

### Added

- **Exam prep (备考) and mock papers.** Add an exam to the plan and open 备考 beside it. Paste what the school says about the exam (the notice, the review outline), add photos of it and up to three past papers, and pick the textbooks it covers; past papers go into the library, in a folder named after the exam. The teacher sets out the structure of the paper: its sections, questions, points, time allowed, level, marking rules and topics, with what it had to guess marked. Change it in the table, or ask for a change in a sentence and see it before it applies. A unified exam given no requirements (中考, 高考 and the like) is looked up through DSH's web search first; a school's own exam gets the usual structure for its level.
- **Mock papers written to the structure** when you ask for one, a section at a time, every question solved again before you see it: passages with their questions, worked problems with parts and scoring points. A language exam is written in its own language (an English exam in English, explained in Chinese). Gap passages number their gaps as the paper numbers its questions, and gaps that share one list of options (such as seven sentences for five gaps) show it once. A question that repeats another in the same paper is written again, and a new paper asks nothing an earlier one did. Essays and listening are listed with their points but not written.
- **Sit it on screen or on paper.** On screen: the whole paper, an answer sheet with flags, and a countdown you can pause; leaving the page pauses it. When time is up you may hand in or keep writing, and the report keeps the score within time apart. On paper: print the paper (and, separately, its answers and marking scheme), write it while the clock runs, then pick the objective answers and photograph each written one.
- **Marked by the exam's own rules**: multi-select part marks as the structure says, open answers point by point against their scoring points, photos too blurry to read set aside for a clearer one. The report gives the score, each section's, the topics that lost most and every question with 讲这题 and 这题有问题？. An exam of a course counts toward its mastery and mistake book; one without a course keeps its own mistake book, redone from the next day.
- **The plan keeps time for mock papers**, about a week and two or three days before the exam, and ticks them when they are handed in. A course page shows the exams ahead that belong to it.

## 1.20.2 - 2026-12-17

### Fixed

- **A lesson you mastered is followed by a deeper one**, as the end of the lesson says. The next lesson is now written once you finish a lesson and rate it, so it is taught knowing how that lesson went: when you mastered every concept in it, the next lesson spends less time on the basics, goes deeper and asks harder checks. Before, the next lesson was written as soon as the current lesson's board was, before any of its checks were answered, and the promised deeper lesson never came. The note now shows only when the next lesson is really taught that way. A remedial lesson added at the end of a lesson is prepared the same way.
- **Every lesson is prepared when you finish the one before.** Before, opening a lesson that had been prepared in advance did not prepare the one after it, so only every other lesson was ready when you opened it. A lesson you open before it is ready starts as soon as its first step is written, as before.

## 1.20.1 - 2026-12-15

### Changed

- **The navigation stays as you left it** when you open 即时答疑 or 讲解短片 from it: they no longer fold it to icons under the pointer that picked them, and unfold it again when you leave. Fold it with 收起 to give the board more room; the choice is remembered. A lesson still folds it while it is on show.

### Fixed

- **Course cards line up**: on 首页 (继续学习 and 示例课程) and 我的课程, a card's progress bar, lesson line and button now sit at its bottom edge, so the cards of a row line up however long their titles and subtitles are. The emoji stays beside the title instead of above it, a title takes at most two lines and a subtitle three, and the lessons done and the next lesson share one line; the full text shows on hover. Cards in 学习工具 and on a course's 速查表 and 项目 tabs keep their last line at the bottom edge too.

Thanks to unmagic for [#8](https://github.com/BaronCyrus/dsh-aha-tutor/issues/8).

## 1.20.0 - 2026-12-14

### Added

- **Photo answers** for short questions and written solutions in practice, lesson checks, quizzes and review. Paste, drop or choose up to four images, or take a photo on a touch device. Typed notes are optional when the tutor can read the work. Objective questions still grade instantly.
- **Step-by-step feedback** uses the learner’s selected grading model. When only the teaching model supports images, it transcribes the work first. Each picture shows what the grader can read. Unreadable photo-only submissions can be retried without recording a zero.
- **Review and regrading** use the photos from the corresponding attempt. Open the last incorrect answer from the mistake notebook or during review, and keep a separate copy in the library. Course packs omit the photos and their local references. Deleting the course removes its answer photos.

Thanks to harbinresearcher for [#7](https://github.com/BaronCyrus/dsh-aha-tutor/issues/7).

## 1.19.1 - 2026-12-12

### Fixed

- **Installation on DSH 0.3.0-rc.1** now passes the compatibility checks for the tools, credentials and UI packages. The client also accepts React 19. Existing DSH 0.2.x and React 18 support is unchanged.
- **Voice input documentation** now explains how to keep transcription local when DSH 0.3 can select a cloud recognizer automatically.

## 1.19.0 - 2026-12-10

### Added

- **Delete all unfiled materials**: 未分类 in the library now has a header with its count and a 全部删除 button, so photos and files that piled up there no longer have to be deleted one at a time. With the title filter on, the button deletes only the materials shown (删除这 N 份). The confirmation gives the count and says that deleting cannot be undone. More than 200 materials are deleted in turns.
- **Courses that use a material**: deleting materials, one or many, now says how many of them courses use and names up to three of those courses, because lessons of those courses that are not prepared yet can no longer cite them. Drafts and archived courses count.

### Fixed

- **A digest after its material was deleted**: a digest still being written when its material was deleted saved itself back into the library as a material with no title. Deleting a material now stops its digest, and a digest never writes back a material that is gone.
- **Filters that match nothing**: in 未分类 or a folder, a title filter that matched nothing said that every material was in a folder, or that the folder was empty. It now says that no title or topic matches.
- **A delete that failed**: the confirmation stayed open without a word. It now closes and says what went wrong.

## 1.18.0 - 2026-12-05

### Added

- **Vietnamese courses**: Vietnamese is written in Latin letters, so a goal or material in Vietnamese was taken for English and the whole course came out in English. Vietnamese is now recognized by its own letters (đ, ă, ơ, ư and the tone-marked vowels), and the course is designed and taught in Vietnamese. A few Vietnamese words in English or French text, Romanian ă and Croatian đ do not count as Vietnamese. A goal in Vietnamese that also contains Chinese characters, such as a Vietnamese learner's goal for learning Chinese, counts as Vietnamese. Text from a PDF that stores its tone marks apart from their letters is recognized and found as well. The plugin's own interface stays in Chinese and English.
- **Vietnamese handwriting**: Caveat has none of Vietnamese's tone-marked vowels, so a Vietnamese board mixed Caveat with a system font inside words and lost some marks. A board written in Vietnamese now writes every Latin letter in Patrick Hand (SIL OFL 1.1, bundled, about 35 KiB). It is loaded only for such boards and is used in the lesson, its PDF and PNG pages and its video. Chinese characters stay in LXGW WenKai.
- **Vietnamese narration**: the system voice follows the course's language, so a Vietnamese course is narrated by a Vietnamese voice when the OS has one, such as macOS's Linh. Settings lists other languages' system voices in a group of their own. Vietnamese writes one syllable per word, so its words are now timed as syllables, about as fast as Chinese. Short words with marked vowels (từ, vận, tốc) are no longer spelled out as abbreviations. Before, a Vietnamese sentence was estimated about three times longer than it is said, and the board fell well behind the voice.
- **Copy the plugin writes itself**: a revisit lesson's title, a project's PROJECT.md and the prompt its workspace opens with, a question sent as a picture only, and the title of several materials taken together are in Vietnamese in a Vietnamese course.

### Fixed

- **Long ops on fast screens**: an op that takes long to write, such as a long paragraph, was not redrawn while it was being written. A frame was drawn only when progress moved more than 0.002 since the previous frame, so at high refresh rates the board stayed still until the next op or sentence, and then the whole op appeared at once. This hit ops longer than about 4 s on a 120 Hz screen and 8 s on a 60 Hz one; 9 of the 62 ops in the two sample lessons are over the 120 Hz line. The board is now redrawn as each op is written, at any refresh rate.

Thanks to nviquang, who wrote both in [#5](https://github.com/BaronCyrus/dsh-aha-tutor/pull/5) and [#6](https://github.com/BaronCyrus/dsh-aha-tutor/pull/6).

## 1.17.3 - 2026-11-24

### Fixed

- **Captions with a cloud voice**: a cloud voice spoke each step as one recording, and captions moved on by each sentence's estimated share of it. Sentences with numbers, units and formulas were estimated far too short, so captions and the board ran ahead of the voice, by almost three seconds in a learner's recording. Each sentence is now its own recording, and its caption and its part of the board start when its audio does.
- **Sentence lengths**: numbers, symbols and abbreviations are now timed as they are read out (298 as 二百九十八, ≈ as 约等于, DNA letter by letter), with pauses at punctuation. Measured against two system voices, the estimate was 20% off on average; it is now about 6% off. It paces the board within each sentence, and the whole lesson when no voice is heard.
- **Exported videos**: with a cloud voice, each sentence is also synthesized on its own, so its caption and ops start with its audio.
- **A voice that stops partway**: the caption stayed on the last sentence heard until the step ended. It now follows the board's clock and never goes back to a sentence already heard.

### Changed

- **One speech request per sentence**: a cloud voice now sends one request per sentence instead of one per step. Within a step it sends one request at a time, up to two sentences ahead of the one being said, and it fetches the next step's first sentence in advance. Services that bill by characters cost the same, but a lesson played before this version is synthesized once more, sentence by sentence. If a sentence after the first fails for a reason that may pass, it is requested once more. A service that answers HTTP 429 is asked again twice after a short wait.

## 1.17.2 - 2026-11-23

### Fixed

- **Formulas in hints**: a practice hint was shown as plain text, so a formula in it showed its LaTeX source, such as `$\omega = 2\pi / T$`. Hints are now Markdown with typeset formulas, like the question above them.
- **Formulas under pictures**: figure captions and the names of a plot's sliders are typeset like the rest of the board.
- **Formulas inside pictures**: a diagram, chart or plot cannot typeset LaTeX, so a formula written in one of its labels showed its dollar signs. It is now drawn as readable text (ω₀, x², √(k/m)), on the board and in exported videos.
- **Fill-in answers**: an answer key written as a formula (`$-kx$`) did not match the same answer typed without dollar signs. Dollar signs are now ignored when a blank is graded.

### Changed

- **LaTeX everywhere a learner reads**: the teacher is now asked to write every formula, variable and expression in LaTeX on the whole board (headings, lists, tables, notes, captions) and in every question, option, hint and explanation, not only in paragraphs. Narration stays in words, since it is read aloud; words inside a picture stay plain Unicode; plot formulas keep their calculator syntax; and a blank's accepted answers stay plain text a learner can type.

## 1.17.1 - 2026-11-23

### Fixed

- **Board and narration in step**: a synced step wrote at one speed for the whole step, so a figure drawn during a short sentence held back the sentences after it, sometimes by several seconds. Each sentence's ops now get the time until the next sentence that writes, and a board that falls behind the voice catches up.
- **Cloud voices**: the board followed a cloud voice by an estimate that started with the step, before the audio had arrived and at a speed the voice did not keep, so it ran one to three seconds ahead. It now waits until the audio is heard and follows where the audio actually is.
- **No rewriting**: a system voice that started late let the board guess ahead and then take back what it had written. A voice that reports its sentences is waited for (up to 3 s) and never guessed ahead of, and writing never goes back.
- **Sentence lengths**: sentences were timed by their number of characters, so an English word counted like several Chinese characters. They are now timed by how long they take to say.
- **Exported videos**: an exported video timed its board and captions the old way. It now uses the same timing as the classroom, with each sentence stretched to the real narration, and a sentence's caption and its ops start together.
- **Sample courses**: both sample courses now write each item with the sentence it belongs to; before, they used the whole-step timing.

## 1.17.0 - 2026-11-15

### Added

- **Feedback QQ group**: the last section of both READMEs and the plugin's **About the author** page now show the QR code of the 开窍AI教师交流群 QQ group, with the group name and a clickable invite link. Learners without a GitHub account can scan it to report a problem, suggest something or talk to the author. The code was decoded to its qm.qq.com invite to check it; the READMEs link the invite too, and the image is bundled into the client for the About page.

## 1.16.0 - 2026-11-15

### Added

- **DeepSeek voice**: **Settings → Narration → Cloud voice** offers DeepSeek's own TTS, first in the list, from its app API suite. It speaks with **Stella** (female, the default) or **Tide** (male), picked from a list, names no model and recognizes the language from the text. Its key is kept in DSH's credential store like the others'. The service answers raw PCM at 24 kHz, 16-bit mono; the host wraps the joined parts of a narration in a WAV file, so it plays in the classroom, in an exported video and from the local cache like the other services' MP3. It takes no speed parameter: the player's own rate applies.
- **Alibaba Cloud Token Plan voice**: **Settings → Narration → Cloud voice** has a fifth service, **Alibaba Cloud Token Plan**, last in the list. It speaks with Token Plan's one speech model, qwen-audio-3.0-tts-plus, in the Plus voice longanlingxin unless another is entered (longanlufeng is the other Plus voice), and its key is kept in DSH's credential store like the others. Token Plan answers with a link to the audio, which is downloaded only from Alibaba Cloud, over https and without the key. Alibaba Cloud allows Token Plan only for interactive use inside AI coding and agent tools; the README says so. Thanks to moore-hemw, who wrote the first version in [#1](https://github.com/BaronCyrus/dsh-aha-tutor/pull/1).

## 1.15.0 - 2026-11-07

### Added

- **Pictures in a question**: a screenshot or a photo of a problem can be pasted (⌘V / Ctrl+V) or dropped straight into **Ask anything**, up to four a question, and a question may be pictures alone: **Solve with me** solves the problem in them, **Explain a concept** explains what they show, **Show me visually** draws it out. Before, a picture had to be uploaded into the library through **Add material** first, and a question needed words. The pictures stay with the question's thread, not in the library, and are deleted with it; each one shown over the board opens large and has **Save to library**. A thread of pictures alone is named by the topic its board opens with, not by the question every such thread asks. Pictures pasted but never asked about are removed after a day. A copy that also carries text (cells from a spreadsheet) pastes its text.
- **Whether the tutor sees the pictures**: when the "Course design & teaching" model can see images, the tutor is given the pictures themselves; when only "Grading & questions" can, the text in them is read as they arrive and the tutor gets that text; when neither can, each picture says the tutor cannot see it, with the setting that fixes it, a question of pictures alone is not sent, and one with typed words goes ahead on the words alone. Before, a picture no model could see was attached without a word and the tutor answered as if there were none.
- **Files dropped on the home page**: the home composer takes dropped files and folders and pasted pictures, by mode. **Build a course** puts them into the library and attaches them; **Digest a long read** digests a dropped document at once, or asks which one when several came; the question modes keep pictures with the question and put other files into the library; **Two-minute short** takes none and says so.
- **Delete an instant-help thread**: each thread in **History** has **⋯ → Delete**, after a confirmation; it stops an answer still being written to it and deletes its boards and pictures.

### Changed

- **A digest asks which document**: with several materials attached, **Digest a long read** digested the first and said nothing about the rest; it now asks which one to digest.

## 1.14.0 - 2026-11-06

### Added

- **Delete a course that is not finished**: a course still at its questions or its blueprint opened only its creation pages, which had no delete, so the only way to get rid of one was to finish it first. Its card in **My courses** now has a **⋯** menu with **Delete course**, and so do its question and blueprint pages. Deleting a course stops whatever it is still writing first (its questions, its blueprint, its practice), and what that work would still write is removed too, so a deleted course never comes back.
- **Library folders**: materials of one kind can be kept in a folder: **Library** shows a row of chips (**All**, **Unfiled** and each folder, with how many it holds), where a folder is made, opened, renamed or deleted (its materials stay, unfiled). Each material has **Move to folder**, filtering and full-text search keep to the open folder, files and links added there go into it, and **Course from this folder** builds a course from it (at most 30 materials, by name, after saying so when it holds more). Every material picker has the same chips and **Pick this whole folder**, as much of it as there is room for, saying how many were left out.
- **Upload a whole folder**: **Upload a whole folder**, or a folder dropped on the upload box, uploads a folder of the computer, its subfolders included, into a library folder of the same name (the one there is, when there is one). First it says how many files it will upload and what that costs in model calls; files already in that folder (same name and size) and files it cannot read are skipped and listed, the computer's own leftovers (.DS_Store, ~$ lock files, hidden folders) are passed over. A file from a subfolder shows its path under its title, such as 「第一章/练习.pdf」, and a folder lists its materials by file name, as the computer does. The upload shows which file of how many, can be cancelled, and reports what was uploaded, skipped and refused. A folder of more than 1,000 files is not read.
- **Up to 30 materials, counted**: a new course, the study tools and instant help took at most 8 materials and a course at most 12, and the picker said nothing: a ninth box simply would not tick, and of several files uploaded in it only the first 8 were picked. Every picker now takes up to 30, shows how many are picked, greys out the rest once full and says why, and says when files uploaded in it were saved to the library but not picked. **Add materials** shows how many more the course can take and refuses more than that instead of dropping the rest.

### Changed

- **Room for many materials**: course design keeps each material's contents and brief as before up to 15 materials (10 for the brief); with more, their contents and briefs share a fixed room, so 30 materials keep their chapters with pages without making the prompt three times as long. When there are too many materials for each to get a useful share of a lesson's passages, the passages that match best are taken from all of them, instead of the first materials' only. Thirty short materials in a deck or quiz are read a few to a part (each passage under its own title) instead of one model call each, and a study aid made from more than four is named by the first two and how many.
- **A start that fails or is cancelled leaves no course**: a course was saved before its questions were written, so a start that failed, was cancelled or was cut off by quitting DSH left a course at its questions in **My courses** and on Home. A start that fails or is cancelled now leaves nothing, one cut off by quitting DSH is removed 15 minutes after it began, and the page that waits for the questions has **Cancel**.

### Fixed

- **Excerpts of one-chunk materials**: excerpting a material made of a single chunk longer than its share (the text of a photo, a one-page handout) threw. With six or more such materials, adding them to a course at once failed, and so did a lesson or question whose words matched nothing in any of them.

## 1.13.0 - 2026-11-05

### Added

- **Practise one concept**: every concept on a course's **Progress** tab has **Practise this concept**, and so does each concept in a round's results; when the course's next step is a weak concept, it opens that concept instead of its lesson's old practice. It writes five questions on that concept alone, pitched at the learner's mastery of it (two basic ones first when it is weak, edge cases and links when it is mastered), aimed at the misconceptions their answers showed, and asking none of the questions on it they have met (its lesson's practice and class checks, its unit's quiz, earlier sets). Answers count toward mastery and missed ones go to the mistake notebook like any practice; the questions can be checked with **Something wrong with this question?**, and reviews draw on them. A set is offered again until one of its questions is answered; after that the next one is new, and **Another set** writes one at once.
- **Explain this question**: once a question is graded (lesson practice, unit quizzes, reviews, mistake rounds, concept practice, library quizzes), and on every row of the mistake notebook, **Explain this** opens the teacher's board over the page. It starts from the learner's answer (what they probably thought and where it breaks, or why a right answer works), solves the question step by step, writes the idea to remember and ends with a similar question to try. In a course that question counts toward mastery like a class check and never enters the notebook. Closing the board goes back to the same question, with the round as it was; the explanation is also kept under **Ask anything**, where the learner can ask on. The button is more prominent when the answer was not right.

### Fixed

- **The chat teacher sees the answers**: after a quiz in a conversation, the learner sent back only ✔ or ✘ and the first 60 characters of each question, so the teacher could not tell what went wrong. The report now gives each answer, the right answer when it was missed (a short answer's model answer) and the grading, and a skipped question says so instead of shifting the numbers. The teacher is told to correct each mistake.
- **Answer keys show their formulas**: the right answer shown under a wrong one was plain text, so an option written in math read `$P(A\mid B)$`. It is now set like the options.

## 1.12.0 - 2026-11-05

### Added

- **A mistake notebook in every course**: a question the learner did not get fully right in a class check, lesson practice, a unit quiz or a review goes to the course's **Mistake notebook**, with the question as it was asked and every answer to it since, short and worked answers too (library quizzes are not collected). A mistake comes back from the day after its last wrong answer and is resolved by a right answer on a later day; right again the same day, just after seeing the answer, does not count, and a wrong answer opens it again. The top of the practice tab shows the notebook: how many are ready to redo, **Redo mistakes** in rounds of at most ten, each open mistake with its last answer, how often it was missed and the day it comes back, and the resolved ones folded away. **Start review** asks due mistakes first, then for each due concept the question answered longest ago instead of one at random. A check that fixes a question (**Something wrong with this question?**, **Is this step wrong?**) fixes its mistakes too and grades their answers again.
- **Functions in pieces**: plot formulas can compare and choose: `if(x < 0, -x, x)`, `piecewise(x < 0, 0, x < 1, x, 1)` (the last value covers the rest) and `x < 0 ? -x : x`, with `<`, `<=`, `>`, `>=`, `=`, `!=` (also `≤`, `≥`, `≠` and their LaTeX), `and`, `or` and chained comparisons such as `0 <= x < 2`. They are still read as calculator syntax and evaluated over numbers only. A curve breaks where it jumps, also for `floor`, `round`, `sign` and `mod`, instead of drawing a vertical line, and a continuous joint such as |x| still meets. The formula beside it reads like a textbook: "−x (x < 0); x (x ≥ 0)". The board prompt says how to write one.
- **Contents and printed page numbers for materials**: a material now keeps its outline. A PDF's comes from its bookmarks; one without bookmarks gets its chapter and section titles from the pages (a title like 第三单元 or Chapter 2 at the top of a page or set larger than the text, or a line set much larger; contents pages and boxes such as 例1 or 练习 are not chapters). Word documents use their headings, Markdown its `#` headings, web pages their article's headings. Each PDF page also keeps the number printed on it, from the PDF's page labels or read off the pages themselves where they agree page after page, so a textbook's 第 12 页 is the page that says 12, not the twelfth page of the file; running heads and page numbers are left out of the text. **Library** shows a material's contents with their pages (the PDF page on hover), and search results give the printed page. Course design sees a material's contents with their pages instead of a list of topics. Materials added before this version keep working as they were; adding them again gives them contents.
- **Lessons know their pages**: when a course is designed from materials with contents, each lesson names the contents entries it teaches from (some pages of a long one where it covers only those), and the lesson keeps those pages. Its board, a raised hand in it, its practice, and its unit's quiz, flashcards and cheat sheet read those pages first (the parts matching the lesson or the question when they do not all fit), then whatever else matches. The course outline, the blueprint editor and the classroom show them as 📖 第 12–15 页, with the material, the contents entry and the PDF pages on hover. When a material is in another language than the course (a Chinese course on an English textbook), each lesson also gets a few key terms as the material words them, so its passages are found. Revisions keep the pages of the lessons they leave alone; lessons they add, and lessons that materials added later cover, get their own. Split or deepened lessons keep the pages of the lesson they came from. Course packs leave the pages behind, since they belong to the sender's library. Courses without materials are designed exactly as before.
- **Every page number shown has been checked**: a page the teacher names is kept only when that lesson, answer or note was actually given that page. Narration, board text, checks, raised hands, re-explanations, corrections, handouts, notes, digests, practice, quizzes and flashcards all follow this; a page that was not read is left out ("课本第37页的例2" becomes "课本的例2", a bracketed "(p. 37)" goes). A cheat-sheet item now quotes a few words of the passage it comes from, and its citation is shown only when those words are found in the material, on the page where they are found, which may move it; the quoted words show on hover. Boards, notes, digests and cheat sheets made before this version had no such check, so they no longer show page numbers. Prompts name pages as the book prints them.

### Changed

- **A raised hand reads the book**: a question asked in a lesson was answered from the board alone, so "how do I do the example on page 12?" got an answer that had never seen the book. The course's materials now come with the question, about 3,500 characters of them: the pages it names first, then the passages matching the question and the lesson. They are reference material: the teacher works from what the book says, names its page, and says so when the excerpts do not hold what the learner means. Questions on an Instant help board use that thread's materials the same way.
- **A new set of questions is new**: **New set of questions** wrote a unit quiz as if the last one never existed. It now leaves out the last set's questions, also reworded or with other numbers, and asks two or three questions on each concept the learner is weakest on (tried, below 70% or with a misconception).

### Fixed

- **A figure that cannot be drawn no longer vanishes**: a diagram, function plot, chart or animation the model got wrong was left off the board without a word while the teacher went on talking about it. What can be fixed without asking anyone is now fixed where the board is written: in a diagram, a stray `&`, an HTML entity such as `&nbsp;`, a `<` in a label, an undeclared `xlink:` prefix, a name in the wrong case (`viewbox`), an unquoted or repeated attribute, quotes escaped twice, scripts and HTML the board removes anyway, and anything after the closing `</svg>`; in a plot, a letter a formula uses without declaring it becomes a slider from 0 to 2 starting at 1, and values given as `constants` keep their value. Whatever is still wrong once a board is written goes back to the model in one call (at most six figures, the teach model thinking as little as it can), with what is wrong with each and what the teacher says while it is shown. A figure that comes back is checked like any other before it takes the broken one's place, which is shown as being redrawn meanwhile. One that still cannot be drawn says so on the board, with its caption and, for a plot, its formulas, and so do the PDF, PNG, Markdown and video exports. A board with nothing wrong costs no extra call. This covers lessons, prefetched lessons, answers to raised hands, re-explanations, corrections, checked steps, instant answers and shorts.
- **An animation whose code fails shows its still frame**: an error in an animation's script (a syntax error, a name it never defined) left a blank or frozen frame. The board now shows the animation's still frame instead, or says that it could not play.
- **Diagrams keep their labels in view**: a label or shape drawn past a diagram's viewBox ran into what came next on the board and was cut off in videos. The viewBox now grows to hold all the diagram draws, on the board and in every export. A lower-case `viewbox` no longer squashes a diagram in videos.
- **Lessons always see their materials**: when no passage of the materials matched a lesson's words (a Chinese course on an English textbook, or a lesson worded differently from the book), the lesson, its practice, unit quizzes, flashcards and cheat sheets were written without any passages. They now get the stretch of each material where the lesson most likely is, since a course made from a book follows its order, and the prompt says these are excerpts rather than matches. Numbered things match by their number too: 例2 finds 例2, not 例1.
- **Course outline at phone width**: next to its buttons, a lesson's name was squeezed to one character per line; the buttons now move under the name when there is no room for both.
- **Word tables and Markdown code**: a Word document was read as plain text, so a table came out one cell per paragraph; each row is now one line with its cells in order. A `#` comment inside a Markdown code block no longer starts a new section.
- **One review per sitting**: every scored answer moved a concept's review on, so a few right answers minutes apart pushed it out by weeks (three answers: 15 days, seven: a year), and misses in a row sank its ease to the floor. Answers less than six hours apart are now one sitting: its first answer schedules the next review, and only its first miss counts as a lapse. Flashcards follow the same rule.
- **The right answer is no longer nearly always A**: options were shown in the order the model wrote them, and models put the right one first (15 of the samples' 16 choice questions). A question just written now gets an order of its own, fixed by a hash of its text: lesson practice, unit and library quizzes, quizzes in chat, class checks and the samples. Numbers run from small to large, true/false and yes/no keep that order, "all of the above" and "cannot be determined" keep their place, and a question whose options name other options by letter keeps its order. Letters that name options in the explanation and hints follow them; letters the model put before its options, and a question that lists its options again, are taken out. Questions already written keep their order, since answers are logged by option.
- **Misconceptions can clear**: a confident wrong answer marked a misconception that stayed for good, in the lesson prompts and in the remedial advice. Two right answers in a row, the second not a guess, now clear it.
- **The profile keeps what the learner wrote**: the refresh after a lesson replaced the goals, strengths, weak spots and background wholesale, undoing the learner's own edits. Entries the learner adds or changes on **My profile**, and the background and preferred style once edited, are now theirs: the refresh changes only the tutor's own entries, and a tutor's entry the learner deleted does not come back.
- **Unit quiz answers count**: a unit quiz question that named its concept by name instead of its id, or named none, did not count toward mastery. Names and `id=name` are now read, and a question naming none gets the concepts it mentions.
- **Video captions follow the voice**: an exported video showed the last two lines of a step's whole narration, so its first sentences never appeared. It now shows the sentence being spoken, two lines at a time.
- **The grading model's empty choice**: left empty, **Grading & questions** said it followed DSH's default model; it follows the teaching model, and now says so.

## 1.11.1 - 2026-11-04

### Fixed

- **"Drag the slider" now has a graph and a slider to drag**: a learner reported that the teacher sometimes asked to look at a graph and drag its slider when the board had a graph without a slider, or neither. A slider the model named r (a rate), θ or theta (an angle) was refused, and with it every curve that used it, so the whole graph went; one named e (an eccentricity) was read as Euler's number and lost its slider. A slider written with another key (`param`, `var`), a `range`, as an object of sliders by name, with an end missing, its ends swapped or equal, or as a fifth or sixth slider, went the same way. All of these are now kept: only the variable a curve runs over (x, t of a parametric curve, θ of a polar one), y and π are refused, and a missing range is taken around the slider's value. A slider no curve uses is left out instead of moving nothing. Formulas also read a Greek letter under its name (a slider ω answers to `omega`), LaTeX that slips in (`\frac{1}{x}`, `\sqrt{x}`, `e^{-x}`, `\cdot`, `\left(`, `v_{0}`, also a backslash lost in JSON), square brackets and `mod`. The board prompt now gives a slider's shape and names, says to draw a comparison a formula gives as curves of one plot, and to ask for dragging only while a plot with sliders is on the board.
- **A check no longer hides the sliders it asks about**: the question card covers the bottom of the board, where the plot just written and its sliders were. The board now moves what was written last above the card, in both board views, and a plot too tall for the room left shows its sliders and the curve above them; they can be dragged while the question is open.
- **An animation's own slider is not cut off**: in a column narrower than the animation was written for, its canvas shrank but a slider or buttons under it did not, and the frame cut them off. The animation now reports how tall its content is and the frame grows to fit, up to 640 px.

## 1.11.0 - 2026-10-29

### Changed

- **Library flashcards and quizzes cover the whole material**: they were written from about 18,000 or 16,000 characters picked from the materials, always 24 cards or 10 questions. A long material is now read in parts of about 20,000 characters, three at a time, each part writing its own cards or questions: two to four cards per key point, at most 300 a deck, each question kept once; a quiz of 5 to 30 questions by length (a short handout 5–10), shared out over the parts. Cards are written without thinking, quizzes with it. **Study tools** and **Library** show how many parts are read and how many cards or questions are written, with Cancel. A part that could not be read is named on the deck or quiz; a model that refuses (sign-in, quota) stops the whole job at once. A large deck is studied in rounds of at most 40 cards, and the page shows the total.
- **The focus counts for flashcards, quizzes and notes**: the **Focus** box of Study tools only reached cheat sheets. Every part of a deck or quiz now covers only what falls within it, and parts outside it are skipped; notes are written from the passages on it. What is made with a focus is named after it, and a focus nothing matches says so.

### Fixed

- **Unit flashcards and quizzes keep their last lessons**: a unit deck or quiz the model wrote longer than it may be was cut at its end, dropping the cards or questions of the unit's last lessons; it is now thinned out evenly.
- **Library at phone width**: a long topic under a material pushed the page sideways; topics are clipped, with the whole topic on hover.

## 1.10.0 - 2026-10-29

### Added

- **Flashcards for each unit**: every unit has **Unit flashcards** beside **Unit quiz**, in the outline and in the practice tab. A unit's deck is written the first time it is opened, from its lessons and concepts and from the course materials' pages on them: two to four cards per concept, at most 60. The deck keeps its review schedule, and the button shows how many of its cards are due. Course packs carry the unit decks.
- **Flashcard review**: at the top of the practice tab, beside **Start review**, it brings the due cards of every unit together, oldest first.
- **New set of questions**: the end of a unit quiz offers **New set of questions**, which writes the quiz again; **Retry** still repeats the same questions. A new set's questions get new ids, so answers to the old set are never graded again against them. Leaving while the new set is written and coming back waits for it instead of showing the old one.

### Changed

- **Unit quizzes as long as the unit**: a unit quiz always had 10 questions. It now has at least one per concept of the unit and more for the central ones, usually 10 to 30, the model choosing inside that range, and it follows the course materials' pages on the unit: their exercises, notation and units. While it is written, the page counts the questions done.
- **One tab for practice, quizzes and flashcards**: the practice tab is now 「练习、测验与闪卡」 (Practice, quizzes & flashcards), and the Flashcards tab, which only held a button, is gone; links to it open the practice tab. The whole-course deck of earlier versions (30 cards from the outline and 6,000 characters of the materials) is no longer written. A deck already made joins **Flashcard review** with its schedule kept, its unseen cards included.
- **Uploads up to 200 MB**: the limit was 60 MB, too small for a textbook full of pictures. 200 MB is DSH's own budget for attachments and fits both upload routes; the host no longer keeps a second copy of the file while reading it.

### Fixed

- **Navigation**: a course's flashcards and cheat sheets highlighted **Study tools** instead of **My courses**.
- **Narrow pages**: the course title no longer pushes the course page sideways at phone width.

## 1.9.0 - 2026-10-27

### Added

- **Text size**: **Settings → Text size** offers Standard, Large and Extra large, and all of the plugin's text grows at once, in the board tab beside a conversation too. DSH's own font size (Settings → General → Font size) scales it as well. The board and the mind map keep their own zoom, and exports and printouts their own sizes; cards in a conversation keep DSH's text size.
- **Fold the navigation yourself**: **Collapse** at the foot of the navigation folds it to icons, and **»** opens it again; the choice is kept in the browser. A folded icon names itself beside it on hover or keyboard focus. The names no longer disappear by themselves in a medium window. In a lesson, instant answers and explainer shorts the navigation keeps to its icons to leave the board room, and other pages show it as you left it; so does a page narrower than 640px. There, **»** opens it over the page until a page is picked, the shade is clicked or Escape is pressed.

### Changed

- **Larger text by default**: body text is 15px (14px before) and hints 13.5px (12.5px). A question's prompt is 16px and its options 15px in the text colour; both were DSH's 13px caption grey. Flashcards are 22px.

### Fixed

- **Flashcards**: their text was meant to be 18px but showed at 14px, and a long answer spilled out of the card; the card now grows with its longer side.
- **The board beside a conversation** wore the course page's tab style: all its text was grey and the transcript never wrapped.
- **Cheat sheets**: their entries ignored the sheet's font size and printed in grey.
- **Narrow pages**: course cards no longer push the page sideways on a phone-width window.

## 1.8.0 - 2026-10-26

### Added

- **Scanned pages and pictures are read**: a PDF page without text of its own (a scan, a photo, a full-page figure), a Word document made mostly of pictures, a slide that is only a picture, and an uploaded photo have their text read by a model chosen in Aha settings that can see images (marked 🖼; DeepSeek-V4.1-Flash can): the quick route first, else the teaching route, never another model. Pages are read three at a time; the upload shows how many are done and can be cancelled, and up to 200 pages or pictures of a file are read. The text keeps its page or slide, so courses, study tools, the library search and citations use it like any other. Pages that failed (and why), pages left over and pages a model without vision could not read are named under the material. A scan without a model that sees images is refused with a note on which model to pick, instead of "no text". A photo whose text was read works in the study tools too, and stays a picture for models that see images. Black-and-white scans (CCITT, JBIG2) and JPEG 2000 pages decode with pdf.js's own WebAssembly decoders.

### Fixed

- **DSH 0.2.1-rc.3 refused the tutor preset**: the plugin card said 加载失败 (`tool-fs-search … sampleOverCapGlobResults missing required value`), because rc.3 requires that setting and gives it no default. The preset now sets it as DSH's own presets do; DSH 0.2.1-rc.2 still loads it.
- **A correction no longer stalls the lesson**: after **See the correction** on a written-out working, the classroom started the correction's first step twice in one go; Chromium dropped the second narration and held the system voice, so the lesson sat at "playing" until Pause and Play. The step now starts once, a sentence spoken right after a cancel waits for the next task, and a system voice that does not start (tried twice) or never reports an end is let go instead of holding the lesson; one that stalls twice in a row is turned off with a note.
- **Multi-select questions take several answers**: a practice or quiz question with several right options could show 多选 and take one answer. The quiz prompt never gave the question format, and a question the model wrote as a single choice with several answers kept only the first. Practice and quiz prompts now give the format; such a question, one whose kind is named like "multi-select", or one whose prompt says to pick several becomes multi-select, answers like "A, C" are understood, and a multi-select question says **Select all that apply**.

## 1.7.0 - 2026-10-22

### Added

- **How each lesson is taught**: every lesson of a new blueprint has a depth, one of building intuition, making the idea precise, deriving it, applying it and going further, shown beside the lesson on the course page and in the blueprint editor, where it can be changed. The teacher teaches the lesson that way. The sample courses show theirs.
- **Your name in class**: the profile asks what the tutor should call you, and a lesson's opening says it once.
- **A handout for every lesson**: **Handout** above a lesson (and **Handout of this lesson** when it ends) turns what its board taught into one printable page: what the lesson was about, the key points each with a line you could repeat to a friend, a worked example step by step, common mistakes with their fix, a glossary and three questions to check yourself. It is made on request (without the model thinking first) and kept; **Print** opens the answers.
- **Add materials to a course**: **Add materials** in a course's ⋯ menu, or in the outline editor, takes materials from the library or uploaded there, with an optional note on how to use them. The teacher reads them and proposes changes to the outline, such as new lessons where they fit or lessons taken deeper, shown like any other proposal; applying it keeps the progress of lessons left alone and attaches the materials, so later lessons cite them. A course can use up to 12 materials (8 before).
- **Search the library**: typing above the library filters it by title and topic; Enter searches the text of every material at once and lists the best passages with their material, page or slide and the matching words marked, and choosing one shows its material. It runs on this computer without the model; the index is kept until the library changes.
- **A tour of the classroom**: the first classroom opened in a browser starts with a six-step tour (the board, the controls, raising a hand, explaining differently, challenging a step and the side panel), each part lit up in turn with a card saying what it does. The lesson starts when the tour ends; it can be skipped, stepped with the arrow keys, and seen again from **?** above the classroom. The narrow conversation board has none.
- **Hold V to ask**: in a lesson, instant answers or an explainer short, hold V while you speak and let go, or tap V, speak and tap it again. The lesson pauses, the question box opens if the side panel was folded, and the question is recorded through DSH's Voice input like the microphone button; the words land in the box to check before asking. After a spoken question is sent, or Escape in the box, the keyboard is back with the lesson (space, arrows and V). The board beside a DSH conversation leaves V alone, so typing there never records. The tooltips of Raise hand and the microphone name the key, and the tour mentions it.
- **The blueprint grows as a mind map**: while the teacher writes a blueprint, the outline is drawn as a map that grows to the right (course, units, lectures, lessons) and follows the newest lesson until you drag or zoom it; **Back to the newest** resumes. The editor shows a new blueprint as the map, with each lesson's depth and minutes, and switches to the list for editing; choosing a lesson on the map opens it in the list.

### Changed

- Printing a cheat sheet or a handout prints only it, across as many pages as it needs, instead of one clipped page beside the hidden app.
- **Something wrong with this question?** also grades the earlier answers to a question it fixes: another round of practice, a review or the lesson's own check. Each recorded answer now keeps which question it answered and how, and when a check fixes the question, each earlier answer takes its grade against the fixed one, with mastery and the review schedule recomputed as for the answer checked. Under a wrong question a grade can go up or down; under an unclear one it only goes up, since the earlier answer may have been right under the other reading. Short and written-out answers go to the grader again, the latest three. The check says how many earlier answers it graded again. Answers recorded before this version, and those older than the latest 50, keep their grades.

### Fixed

- A microphone that finished opening after its question box had closed (the learner left the page meanwhile) stayed on; it is now closed at once.

## 1.6.0 - 2026-10-22

### Added

- **Is this step wrong?**: a learner who thinks the teacher made a mistake can say so, from the classroom controls (the step on screen) or from any line of the transcript (an earlier step). An optional note, typed or spoken, says what looks wrong. The teacher model checks the step with thinking on (recomputing numbers, re-deriving formulas, checking facts, units and answer keys), which takes a few seconds to half a minute, then answers at the board. A real mistake is boxed and corrected there, and the lesson itself is fixed where it is kept: the wrong ops, later steps that carried the mistake forward, the narration and check answers. Each fixed op shows **✎ Corrected**, with the original on hover, also in PDF and PNG exports. A step that is right is explained, aimed at the learner's doubt. Either answer stays with the lesson and in the transcript, and neither changes mastery. It works in lessons (answers to raised hands included), instant answers, explainer shorts and the conversation board.
- **Something wrong with this question?**: after a practice, unit-quiz, library-quiz or review question is graded, the learner can ask the teacher to check it, with an optional note, typed or spoken. The teacher model checks the question, its answer key and the grading with thinking on, and the answer appears under the question: a verdict, then a few sentences aimed at the learner's doubt. A question that is wrong is fixed where it is kept (prompt, options, answer, explanation and hints; a review question from a lesson check fixes that check), and it shows **✎ Corrected**, with the original on hover. A question that depends on an unstated convention gets the convention written in, and an answer that is right under another reasonable reading counts as right. A short or written-out answer graded wrongly is graded again. The answer is then graded again against the fixed question, and mastery and the review schedule are recomputed as if it had been graded right the first time: the concept goes back to before that answer, takes the new score, then takes every later answer again in order, and a misconception the misgrade left is dropped. The round's stars, accuracy and streaks follow. The learner can go on while the check runs; a line at the top of the page reports what it found.
- **Exact function plots**: a new board element draws curves from formulas the app computes point by point, so a sine wave or a parabola is never drawn wrong. It takes y = f(x), parametric and polar curves; labelled points (on a curve from their x alone), dashed guides such as asymptotes, shaded areas and tangents; and textbook axes through the origin with arrows, ticks in π for angles and an optional equal scale. Up to four parameters become sliders under the plot; moving one pauses the lesson. Exports and videos show the plot at its default values. Practice and quiz items can use a plot as their figure. Formulas are read in calculator syntax by the plugin's own parser and evaluated over numbers only, never run as code.

### Changed

- The first lesson of the harmonic-motion sample shows its wave as a plot with sliders for the amplitude and the angular frequency.

### Fixed

- **A cloud voice that stops answering is noticed in seconds.** A voice service that took a request and then sent nothing held the first step of a lesson for the full 45-second limit before the note about the missing voice appeared. Now a service that sends nothing for 10 seconds, or stops sending half way, counts as not responding: the note says so and the lesson goes on silently. A long step gets more time to start, up to the old 45 seconds, since Volcengine, MiniMax and many local servers answer only once the whole text is synthesized, and a slow service that is still sending is waited for as before. **Test** in Settings gives up just as quickly.
- **A changed cloud voice is heard at once.** After another voice, model, service or address was chosen in Settings, **Test** and every sentence heard before in the same page still played the old voice until the page was reloaded, because the browser kept audio by its words alone. Audio is now kept per voice, so going back to a voice still finds its audio. **Test** waits for a field just left to be saved. Other open views of the plugin pick up changed settings, the system voice included, without being reopened: the side-panel board, the cards in a conversation, and the plugin in another window or tab of the same browser.
- **Replaying a cloud voice no longer pays for it twice.** Synthesized audio was meant to be kept on this computer so that hearing a lesson again calls the service no more, but the folder for it was never created, so every replay was synthesized and paid for again. The folder is now made with the first audio.
- **The microphone's note fits a narrow window.** Beside the microphone, a note (how to set up Voice input, a refused or missing microphone) was cut off on the left in a narrow window. It now narrows and moves inward to stay on the page.
- **Voice questions use the microphone chosen in DSH.** The microphone followed the system default instead of the input device chosen in the details of DSH's Voice input. It now records from that device, and the button's tooltip names it. When the chosen one is unplugged, the plugin says so instead of switching to another microphone, as DSH does. DSH's speech service does not report the device; the plugin reads the choice where DSH's Voice input keeps it in the browser, and falls back to the system default if it cannot.

## 1.5.0 - 2026-10-21

### Added

- **The board is a canvas**: a lesson's pages sit top to bottom on one canvas that pans (drag, scroll wheel or trackpad) and zooms (Ctrl/⌘ with the wheel, a pinch, or the − and + buttons) from 5 % to 300 %. Double-click a page to fit it, and **All** shows every page. During a lesson the view follows the writing; moving it yourself stops that until **Back to the teacher**. **Settings → Board view → Pages** brings back one page at a time with page numbers. Exports are unchanged.
- **Voice questions**: the ask box in a lesson and the instant-answer box have a microphone. Click it, say the question, click again to stop, and the words are filled into the box to check before asking; a lesson pauses while you speak. Recognition is DSH's experimental Voice input (local SenseVoice, in the language set there), so nothing leaves the computer and the plugin keeps no audio. Until Voice input is enabled in DSH's Plugins page and its model is prepared, the microphone is greyed out and says how to set it up. A recording is at most two minutes.

## 1.4.0 - 2026-10-20

### Added

- **Web research before a course**: a new course can start by looking the subject up with DSH's web search (on by default, off when materials are attached, switchable on the home page). A few searches are made, and what comes back informs the questions and the blueprint. The course page lists the sources under **Sources**. When DSH cannot search, for example without a DeepSeek key, the course is designed as before and the questionnaire says why.
- **Plan calendar with ticks**: the plan page shows a month calendar; past days keep what was planned and what came of it. Finishing a lesson or a review ticks it on its own, and today's or an earlier day's items can be ticked or unticked by hand, here and on the home page. A lesson ticked by hand counts as done, and the days ahead are planned again; time already studied today comes off today's list instead of pulling the next lesson in.
- **Live lesson preparation**: when preparing a lesson takes more than three seconds, the board shows what the teacher is doing instead of a spinner: thinking the lesson through (for a model that thinks first, with how much it has thought), then writing step N with that step's heading appearing as it is written, how many steps are ready and the seconds so far. When the lesson catches up with the writing, it shows the step being written.
- **Board export as PDF and pictures**: **Export board** in a lesson or a short now offers a PDF with one board page per page, a PNG picture per page (several pages come as a ZIP) and the Markdown text as before. The pages are drawn from the board itself, so they keep the handwriting font, formulas, highlights, marks and the questions asked in class, in the board look chosen in Settings.

### Changed

- **Lessons start in a second or two.** Lesson boards (prefetched ones too), re-explanations, instant answers and explainer shorts no longer wait for the model to think first: they ask for no reasoning where the model can turn it off (DeepSeek, for one) and for the model's lightest effort otherwise (low for Claude 5.5, minimal for GPT-5). With DeepSeek-V4.1-Flash, three lessons started 1–2 seconds after they were opened instead of 25–77 seconds, and their boards kept the same shape: hook, figures, a worked example, a written-working check and a recap.

### Fixed

- **The cloud voice works.** With **Cloud voice** chosen, opening a lesson left the plugin page blank, and it stayed blank on every return because the plugin reopens the last screen; **Test** in Settings did nothing. Lessons now play with the cloud voice, **Test** shows what went wrong (a missing key, for one), and a voice that fails to start lets the lesson go on silently instead of breaking the page.
- **A lesson says why it has no voice.** When the cloud voice fails (no key saved, a rejected key, a wrong address or region, a refused request, a timeout) or the system voice cannot speak, a note above the controls gives the reason and the lesson goes on silently, instead of going quiet without a word and asking the service again at every step. A failure that may pass, such as a lost connection or a busy service, turns the voice off only when the next step fails too. **Retry** turns the voice back on and tells the step again, **Settings** opens the voice settings, and the sound button shows the lesson as muted until then. In Settings, a failed **Test** or key change is reported under its button instead of at the top of the page, where a narrow window hid it, and removing a key that fails now says so.
- **Long formulas fit their board column.** A display formula wider than its column was cut off at the column's edge, the rest hidden behind a scroll bar macOS does not show (the overall equation of photosynthesis ended at "C₆H"). It now shrinks onto one line when that keeps at least 70 % of its size, and otherwise breaks after its =, + and → like a teacher carrying on below; only a piece that cannot break, such as a bracket or a matrix, shrinks further. A formula on several lines is written one line at a time. PDF and PNG pages follow the same rule at their own column width.
- While a formula is written, the pencil follows the writing instead of waiting at the formula's end, which for a long formula was over the other column.
- An equation number such as (1) follows its formula instead of covering the formula's last characters, on the board and in exports.
- **Formulas are read as what they show.** Narration (system and cloud voices) and exported videos turned formulas into text that kept the LaTeX names the plugin did not know, such as "P(A mid B)", "xrightarrow光" or "frac6.63×10⁻³⁴…"; about one formula in nine that the model wrote in testing was affected. Every command now reads as what it shows: a condition over an arrow or an equals sign follows it in brackets ("→(光、叶绿体)", "=(点燃)"), marks stay on their letters (D̄, v⃗), the rows of a derivation, a system or a matrix are separated by semicolons, and a command the plugin does not know is left out instead of read out.
- A board could stop in the middle of a step when the model's reasoning used up the output limit (DeepSeek at low effort once thought 40,000 characters before a lesson). A low effort now gets 16k tokens of room for its reasoning instead of 8k.
- On a narrow board, the small "preparing" notice stays on one line instead of breaking after a few characters.
- **Instant answers and shorts fit narrow windows.** In one column (a phone, or DSH at 1024 px with its sidebar open), the follow-up box squeezed an answer's classroom until its controls disappeared, and a short sat in a 16:9 frame that showed little more than its title. Both pages now scroll as a whole: the classroom keeps its full height, with the board at about 60% of the screen and the captions, controls and transcript under it, then the follow-up box and the history. Opening an item from the history, asking a follow-up or making a short scrolls up to the classroom. In wide windows a short now fills the space under its form, as a lesson does.
- **Formulas render as KaTeX meant them again.** The plugin bundled KaTeX 0.16 while DSH 0.2.1 styles formulas with KaTeX 0.18.7's stylesheet, which renamed its layout classes, so superscripts and subscripts were drawn at full size and stacked symbols such as ≠ came apart. The bundled KaTeX is now 0.18.7, and a test keeps the two in step.
- **A crash no longer blanks the plugin.** Anything that went wrong while showing a screen left the whole plugin page blank, and because the plugin reopens the last screen, it stayed blank after a reload, with no way to reach Settings. The screen now shows a short notice with **Retry** and **Back to home** while the navigation keeps working, and the next visit starts at home instead of reopening it. The board tab and the cards in a conversation show the notice with **Retry** in place of the part that failed, instead of DSH swapping them out until it reloads.
- Dashed lines in board figures (guide lines, heights) stay dashed after they are drawn instead of turning solid.
- A highlight may contain a single "=", so `==乘积 = 0==` is highlighted instead of showing its marks.
- **Explain differently works while the board is still being written.** Choosing a style before a new lesson's board was saved showed "Nothing to re-explain yet"; it now re-explains the step on screen from the steps already written. The same goes for instant answers and explainer shorts, where re-explaining, raising a hand or a correction during the writing failed with "Not found". A raised hand and a correction now see the board written so far, a lesson being regenerated is asked about its new steps rather than the old saved ones, and a follow-up in instant help is asked about its own answer rather than the previous one.
- **Every error shows in your language.** Messages that reached the Chinese interface in English ("出了点问题：…" followed by English) now have their own Chinese and English wording: empty inputs, files that cannot be imported, course packs, cloud voice settings and keys, missing items, a lost connection to DSH and others. Messages that only a bug could cause share one line. A test checks that every error the host can send has both.

## 1.3.0 - 2026-10-19

### Added

- **Show your working**: a lesson with a calculation or derivation asks once for the whole working, typed with a live math preview. The grader finds the first line that goes wrong, and the teacher corrects it on the board, starting from that line. The correction stays with the lesson and appears in the transcript.
- **Course size and a visible build**: the questionnaire asks how big the course should be (let the teacher decide, short 3–8, standard 10–20 or full 25–45 lessons). While the blueprint is written you see the steps and the outline growing unit by unit.
- **Blueprint editing**: split a lesson in two or take it deeper with one click; deleting a unit, a chapter or a started lesson asks first; and **Edit outline** in a course's ⋯ menu reopens the editor after the course has started, with **Ask for one more unit**. Progress on lessons that stay is kept.
- **Practice**: items can carry a figure (drawn through the SVG allow-list), a round ends with stars, accuracy, the best streak, how each concept moved and one next step, the current streak shows while you answer, and the keyboard works (1–4 to choose, Enter to submit or continue, H for a hint).
- **Course page**: concepts show five stages (not started, weak, learning, proficient, mastered), and a **Next step** card suggests due reviews first, then the weakest concept, then the next lesson.

### Fixed

- **Reasoning models no longer cut lessons and shorts short.** At its default effort a reasoning model (DeepSeek through DSH or a relay, among others) could spend the whole output limit thinking, so a short stopped after two steps ("came back too short") or came back empty (`EMPTY_RESPONSE`). Boards, shorts, re-explanations and quick answers now ask for a low reasoning effort, every call leaves room for its reasoning within the model's limit, and an answer lost to reasoning is retried with more room. Model errors in the classroom and on checks now show in your language.

### Changed

- **AI changes to a blueprint are proposals**: the editor lists the lessons added, removed, renamed and changed, and nothing changes until you apply them.
- Mastery meters stay empty until there is evidence; an untouched concept no longer lights a segment. **Start review** on a course page reviews that course only.
- Plans and today's list name a course by its emoji and main title (the part before a colon), with the full title on hover.

## 1.2.0 - 2026-10-19

### Added

- **Handwriting board font**: the board writes in LXGW WenKai GB (Chinese) and Caveat (Latin), bundled as OFL subsets (GB 2312 and CJK punctuation, about 1.8 MB) and fetched slice by slice through a new `/api/aha-tutor/font` route, with the system stack as the fallback; the slices a board needs are fetched before the pencil reaches them, and exported videos use the same font. Settings → board font switches between handwriting and the app's standard font.
- **The board follows the narration sentence by sentence**: new lessons tag each board item with the sentence it belongs to, so it is written when that sentence is spoken and highlighted while it is being talked about. Older boards keep their pacing. Exported videos follow the same timing.
- **Side panel in the classroom**: the lesson's goals with progress (new lessons tag each step with the goal it serves), a transcript of what has been said with your questions and re-explanations (click a line to go back to it), and the ask box. It folds away, and drops below the board on narrow screens.

### Fixed

- **Web import** no longer reaches this computer or the local network through other spellings of an address (`localhost.`, `[::ffff:127.0.0.1]`, IPv6 link-local, shared and reserved ranges, `*.internal`) or through a public name that resolves to a private address: every resolved address is checked when the connection is made, each redirect hop is checked again, and the page size is capped while it downloads. Import errors are translated.
- **Leaving a screen no longer cancels its generation.** Blueprints, course confirmation, lesson boards, practice, cheat sheets and digests keep running in the background and are picked up when you come back; long waits show a cancel button instead. A cancelled job reads as cancelled, not failed.
- **Long documents are read in full.** A digest reads the whole document part by part and combines the notes (failed parts are retried once, and any still missing are named in the digest with a "Digest again" button); the summary used for course design samples the whole document instead of its first pages.
- **Captions** show the sentence being spoken, with formulas typeset; narration speaks formulas as readable text instead of raw TeX.
- **Raised-hand answers and re-explanations** appear on the board while they are written, stay with the lesson (replayed where they were asked when you come back), and show up in the side panel's transcript. The saved position now counts the lesson's own steps.
- **Confirming a course is quicker**: it prepares the projects and the first unit's practice; a later lecture gets practice for all its lessons when one of them is first opened or practised, with room for every lesson. The blueprint step shows how many lessons have been written so far.
- **Sample course**: the first lesson of the Bayes sample writes the set {2, 4, 6} as a formula instead of showing stray backslashes.

## 1.1.0 - 2026-10-19

### Added

- **About the author** page at the bottom of the navigation: author, a short note, links to the GitHub repository and issues, and the WeChat and Alipay tip codes (bundled as data URLs, so the page works offline).

### Changed

- The English label of 「我的画像」 is now "My profile", so it no longer reads like the new About page.

## 1.0.0 - 2026-10-18

First release.

### Added

- **Craft a course**: start from a sentence or uploaded materials; an intake of multiple-choice questions about background, goal, depth and time; an editable unit → chapter → lesson blueprint that can also be revised by request; confirming generates practice sets and hands-on projects for the whole course.
- **Whiteboard classroom**: lessons are step scripts (headings, text, KaTeX math, lists, sanitized SVG diagrams, data charts, tables, code, notes, marks and sandboxed animations) played with handwriting reveal synchronized to narration and captions; play and pause (Space), step back and forward (← →), speed, resume from the saved position, a pencil that follows the handwriting and a Markdown export of the board.
- **Adaptive checks**: in-lesson checks with a confidence prompt; a Bayesian knowledge-tracing mastery model that weighs confidence, hints and hesitation; remedial lessons inserted after a lesson for concepts below threshold; challenge suggestions for strong learners.
- **Ask and re-explain**: questions mid-lesson are answered on the board right after the current step, then the lesson resumes; re-explain a step by analogy, drawing, example, simpler or deeper.
- **Practice and review**: per-lesson practice with objective auto-grading and model-graded open answers against key points; flashcards and concepts on an SM-2 spaced-repetition schedule; a study planner that respects weekly time, study days and deadlines and flags deadline risk.
- **Materials**: PDF (pdf.js, with CJK radical repair), Word (.docx), PowerPoint (.pptx), Markdown and text (UTF-8, with a GB18030 fallback), public web pages (Readability, with private-address refusal) and images for vision models; BM25 retrieval with CJK bigrams; page citations; reading digests.
- **Studio**: explain a concept, solve with me, show me visually, topic cheat sheets (columns, font size, highlighting, print), notes, flashcard decks, quizzes and two-minute explainer shorts from a topic or a link.
- **Video export**: any lesson or short renders to a 1280×720 WebM video in the board's theme, with handwriting, captions (no line starts with closing punctuation), a watermark and, with a cloud voice, narration audio. Animations carry an SVG poster frame that stands in for them in videos.
- **Projects**: each project gets a folder with its brief and starter files under `~/AhaTutor/projects/` that opens as a DSH workspace session; existing files are never overwritten. Submissions (notes plus the folder's text files) get a rubric review.
- **Learner profile**: background, goals, preferences and weak spots remembered across courses, with view, edit and clear.
- **Conversation preset** "开窍 · AI 私人老师" with tools `aha_whiteboard`, `aha_quiz`, `aha_course`, `aha_cheatsheet` and `aha_learner`, rendered as cards in the chat; boards open in the right sidebar.
- **Voices**: browser speech by default with per-language voice choice; optional cloud TTS from OpenAI-compatible APIs, Volcengine (Doubao), MiniMax and Azure Speech, with keys in DSH's credential store and a local audio cache.
- **Models**: DSH's default model, with separate overrides for "course design & teaching" and "grading & questions"; vision detection for image materials.
- **Course packs**: export and import `.aha-course.json` packs; two bundled sample courses (harmonic motion, Bayesian thinking).
- **In-plugin update**: checks the registry and installs an exact version with DSH's bundled pnpm in the owning profile; versions inside pnpm's release-age window are reported as pending; `link:` installs are left alone.
- Chinese and English interface; light and dark themes; macOS and Windows support.
