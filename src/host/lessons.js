// The classroom: lesson boards generated on demand (and the next one
// prepared once a lesson is finished), raised-hand questions,
// re-explanations, understanding checks feeding the mastery model, and
// adaptive follow-ups when a lesson ends.
// Also practice and quizzes: their questions are checked again when the
// learner challenges one, and the evidence corrected.

import { applyFixes, boardForCheck, describeFixes, normalizeVerdict, sanitizeStep, stepJson } from '../core/board-fix.js'
import { boardToPlainText } from '../core/board-script.js'
import { courseFor, courseSubjects, isBrought, partOf } from '../core/course-parts.js'
import { orderOptions } from '../core/choice-order.js'
import { checkSheet, mentionedPages, readPages, scrubCard, scrubDeep, scrubItem, scrubPages, scrubStep, shownAside, shownBoard, shownSheet } from '../core/citations.js'
import { conceptIndex, courseSpan, findLesson, inferConcepts, insertLesson, intakeSummary, lessonAfter, lessonBefore, lessonContext, lessonMark, LIMITS, normalizeCards, normalizeCheatsheet, normalizeHandout, normalizePractice, outlineForPrompt, text, thinEvenly, thinKeeping, unitCardRange, unitConcepts, unitQuizRange } from '../core/course-model.js'
import { answersTo, correctEvidence, itemKey, logEvidence, stateBefore, takeEvidence, withdrawEvidence } from '../core/evidence-log.js'
import { OBJECTIVE_KINDS } from '../core/grading.js'
import { assertId, isId, newId } from '../core/ids.js'
import { cleanResponse, earlierGrade, fixItem, itemForCheck, normalizeGrade, normalizeItemVerdict, questionWords, regrade, responseText } from '../core/item-fix.js'
import { lessonQuery, sourcesOf } from '../core/lesson-sources.js'
import { createConceptState, isWrittenKind, masteryNeeds, masteryPercent, masteryStage, recommendNext, weakConcepts } from '../core/mastery.js'
import { marksHold, marksIn, marksThen } from '../core/method-names.js'
import { methodMark, methodsOf } from '../core/methods.js'
import { itemSig, mistakeState } from '../core/mistakes.js'
import { materialPlaces, placeName } from '../core/pages.js'
import { QUESTION_PICTURES } from '../core/pictures.js'
import { shakyLessons, untriedBefore } from '../core/prerequisites.js'
import { quotedQuestion } from '../core/quote.js'
import { isDue, rateCard, unrateCard } from '../core/srs.js'
import { isSystemCourse } from '../core/syllabus.js'
import { openingFor, styleFor, styleMark } from '../core/teaching-style.js'
import { answersSince } from '../core/upgrade.js'
import { allChunks, emptyProgress, masteryFor, materialMeta, materialPassages, readMaterials, readMethods, readProfile, readProgress, readTeaching } from './context.js'
import { fieldCounter, generateJson, generateSteps, TutorError } from './generate.js'
import { publicCode, publicMessage } from './jobs.js'
import { createMistakes } from './mistakes.js'
import { createPapers } from './papers.js'
import { createPictures } from './pictures.js'
import { readShaky } from './prerequisites.js'
import { askPrompt, challengePrompt, cheatsheetPrompt, correctionPrompt, detectLanguage, drillPrompt, explainItemPrompt, flashcardsPrompt, gradePrompt, handoutPrompt, lessonPrompt, quizPrompt, quotePrompt, reexplainPrompt, verifyItemPrompt, verifyStepPrompt } from './prompts.js'
import { createPaperShelf, isPaperSource } from './test-paper-shelf.js'

const EVENTS_KEPT = 200
// Questions and re-explanations kept per lesson, replayed where they were asked.
const ASIDES_KEPT = 30
const STEP_ID = /^s\d{1,4}$/u
// Jobs that write a lesson's board: opened by the learner, or prepared once
// the lesson before it is finished.
const BOARD_JOBS = ['lesson/board', 'lesson/prefetch']
const boardKey = (courseId, lessonId) => `board:${courseId}:${lessonId}`
// How a lesson of each kind is taught (see directiveFor).
const KIND_DIRECTIVES = Object.freeze({ remedial: 'remediate', review: 'review', challenge: 'challenge' })
// Jobs that write an instant-help thread's board: a question, 「讲这题」, or
// something selected outside a class.
const THREAD_JOBS = ['assist/turn', 'item/explain', 'quote/explain']
// Earlier open answers to a fixed question the grader looks at again.
const EARLIER_OPEN = 3
// The longest question a grader is given: one on a passage of an exam paper.
const QUESTION_CHARS = 10_000
// The material a raised hand is answered from, in characters.
const ASK_PASSAGE_CHARS = 3500
// Room for the page the learner has open beside the board, on top of that.
const OPEN_PAGE_CHARS = 4000
// Questions in a set on one concept (「练这个知识点」), and the fewest a
// written set may keep.
export const DRILL_SIZE = 5
const DRILL_MIN = 3
// Questions of a set the learner answers without options to pick from, which
// 掌握 takes at least one of (see core/mastery.js).
export const DRILL_WRITTEN = 2
// Questions of earlier sets on a concept a new set must not ask again.
const DRILL_EARLIER = 40
// Turns an instant-help thread keeps (as studio.js does).
const THREAD_TURNS = 20

export function createLessons({ store, llm, jobs, courses, learner, mistakes = createMistakes({ store }), now = () => new Date(), pictures = createPictures({ store, llm, jobs, now }), papers = createPapers({ store }), testPapers = createPaperShelf({ store, now }), uiLanguage = () => 'zh-CN' }) {
  const stamp = () => now().toISOString()
  // The methods each board being written may go by, as they were when it was
  // begun: { [method id]: mark }, by the key of its job.
  const begunWith = new Map()
  // The marks of the methods a board or a practice set of a unit goes by. What
  // came with an imported course goes by nobody's.
  const marksOf = (made, course, unit, methods) => made.methodMarks ?? (isBrought(course, unit) ? {} : marksThen(made, methodsOf(methods, courseSubjects(courseFor(course, unit)))))

  // course: as the lesson is written from it (see courseFor); saved: as it
  // is kept, the one to save.
  async function context(courseId, lessonId) {
    const saved = await courses.readCourse(courseId)
    const row = findLesson(saved, assertId(lessonId, 'les'))
    if (!row) throw new TutorError('not-found', 'Lesson not found')
    return { course: courseFor(saved, row.unit), saved, row }
  }

  // The pages a lesson teaches from that are still in its course, with the
  // titles of their materials.
  async function shownSources(course, lesson) {
    const sources = (lesson.sources ?? []).filter(source => course.materialIds?.includes(source.materialId))
    const titles = new Map()
    for (const id of new Set(sources.map(source => source.materialId))) titles.set(id, (await materialMeta(store, id))?.title ?? '')
    return sources.map(source => ({ ...source, materialTitle: titles.get(source.materialId) }))
  }

  async function get({ courseId, lessonId }) {
    const { course, row } = await context(courseId, lessonId)
    // A course designed before its lessons named what they build on gets
    // that now, for the lessons opened after this one.
    courses.nameRequires?.(course)
    const [{ writing, board, progress, asides }, practice, sources] = await Promise.all([
      boardNow(course, row),
      practiceSet(course, row.lesson),
      shownSources(course, row.lesson),
    ])
    const state = progress.lessons?.[lessonId] ?? { status: 'new', stepIndex: 0 }
    return {
      courseId,
      language: course.language,
      sources,
      unit: { id: row.unit.id, title: row.unit.title },
      lecture: { id: row.lecture.id, title: row.lecture.title },
      lesson: row.lesson,
      // null: it is being written, or has to be (see prepare).
      board: writing ? null : shownBoard(board),
      practice,
      asides: Array.isArray(asides?.items) ? asides.items.map(shownAside) : [],
      state,
      prerequisites: state.status === 'new' ? await beforeLesson(course, progress, lessonId) : null,
      next: lessonAfter(course, lessonId, state.status === 'done' ? null : progress)?.lesson ?? null,
      job: jobs.running(boardKey(courseId, lessonId)),
      mastery: Object.fromEntries(row.lesson.concepts.map(concept => [concept.id, masteryPercent(progress.concepts?.[concept.id] ?? createConceptState(concept.id, concept.name))])),
    }
  }

  // What the learner should know before a lesson they have not started: the
  // lessons to go back to, and how many questions the course can ask on what
  // they got wrong (see learner.warmUp). Null when nothing is in the way.
  async function beforeLesson(course, progress, lessonId) {
    const ideas = await readShaky(store, course, progress, lessonId)
    if (!ideas.length) return null
    return { lessons: shakyLessons(course, progress, ideas), questions: (await learner.warmUp(course, progress, ideas)).length }
  }

  // The learner starts a lesson that builds on something they never learned
  // here: it is taken as known from then on, for the lessons after it too.
  // all: they know everything before this lesson, not only what it builds on.
  // What they answered wrongly is still asked about either way.
  async function startAnyway({ courseId, lessonId, all = false }) {
    const { course } = await context(courseId, lessonId)
    const progress = await readProgress(store, courseId)
    const ids = all ? untriedBefore(course, progress, lessonId) : (await readShaky(store, course, progress, lessonId)).filter(idea => idea.kind === 'new').flatMap(idea => idea.ids)
    if (ids.length) {
      await store.updateJson(store.paths.progress(courseId), null, value => ({
        ...(value ?? emptyProgress(courseId)),
        takenAsKnown: { ...value?.takenAsKnown, ...Object.fromEntries(ids.map(id => [id, all || lessonId])) },
      }))
    }
    return { ok: true }
  }

  // directive: how to teach it (see directiveFor); left out, it is worked
  // out here, and null teaches it the usual way. wanted: the learner's
  // teaching style, as boardNow read it; style: how to teach it this once.
  async function buildBoard({ course: whole, row, signal, onStep, onProgress, directive, wanted, style }) {
    const course = courseFor(whole, row.unit)
    const progress = await readProgress(store, course.id)
    const materials = await readMaterials(store, course.materialIds ?? [])
    const query = lessonQuery([row.lesson])
    const learner = { ...await readTeaching(store, { course, materials: materials.map(({ meta }) => meta), query }), style: wanted }
    const rows = conceptIndex(course)
    const lessonsInOrder = [...new Set([...rows.values()].map(concept => concept.lessonId))]
    const previousId = lessonsInOrder[lessonsInOrder.indexOf(row.lesson.id) - 1]
    const previous = previousId ? findLesson(course, previousId)?.lesson : null
    const taught = directive === undefined ? directiveFor(course, progress, row) : directive
    // The board names only pages it was given.
    const read = materialPassages(materials, { query, maxChars: 8000, around: courseSpan(course, [row.lesson.id]), sources: row.lesson.sources })
    const allowed = readPages(read.passages)
    // What the learner said they know when the course was designed, so the
    // board neither repeats it nor assumes more.
    const asked = await store.readJson(store.paths.intake(course.id), null)
    const intake = asked?.parts?.[partOf(course, row.unit.id)?.courseId] ?? asked
    const system = isSystemCourse(course)
    const prompt = lessonPrompt({
      course,
      unit: row.unit,
      lecture: row.lecture,
      lesson: row.lesson,
      language: course.language,
      learner: { ...learner, mastery: masteryFor(course, progress, row.lesson.id) },
      opening: openingFor(course, row.lesson.id),
      passages: read.text,
      previous: previous ? `${previous.title}: ${previous.summary}` : '',
      context: lessonContext(course, row.lesson.id, { known: new Set(Object.keys(progress.lessons ?? {}).filter(id => progress.lessons[id].status === 'done')) }),
      answers: answersSince(course, text(intakeSummary(intake?.questionnaire, intake?.answers), 1500)),
      directive: taught ?? undefined,
      shaky: await readShaky(store, course, progress, row.lesson.id, { own: true }),
      style,
      system,
      known: system ? (course.assumed ?? []).filter(item => item.known !== false).map(item => item.name) : undefined,
    })
    const board = await generateSteps(llm, {
      purpose: 'teach',
      // A 系统课's longer, more rigorous board is thought through first, at
      // the lightest effort that still thinks; other boards do not think.
      effort: system ? 'low' : 'lowest',
      prompt,
      // A 系统课 lesson of 30 minutes runs to 20-odd steps after thinking
      // that alone took 60k characters (DeepSeek-V4.1-Flash, 2026-12-21).
      maxTokens: system ? 32000 : 14000,
      signal,
      conceptIds: row.lesson.concepts.map(concept => concept.id),
      onStep,
      onProgress,
      minSteps: 3,
      clean: step => scrubStep(step, allowed),
    })
    return { ...board, pagesChecked: true, styleMark: styleMark(wanted), lessonMark: lessonMark(row.lesson), ...marksIn(board, learner.methods.list), ...(taught ? { directive: taught } : {}) }
  }

  // What there is of a lesson's board for someone who opens it now: the job
  // that is writing it, else the saved one. What is in another style than the
  // learner wants now, goes by a method that is another one now, or was
  // written before the outline changed what the lesson teaches, is no good for
  // a lesson they have not begun (gone past its first step, or asked something
  // there): a saved board is then `old`, and a job is stopped, or it would end
  // up in place of one that is good. Nobody can tell yet which methods a job
  // goes by: it is stopped when any it may have been given has changed.
  async function boardNow(course, row) {
    const key = boardKey(course.id, row.lesson.id)
    const [progress, asides, profile, methods] = await Promise.all([
      readProgress(store, course.id),
      store.readJson(store.paths.asides(course.id, row.lesson.id), null),
      readProfile(store),
      readMethods(store),
    ])
    const wanted = styleFor(courseFor(course, row.unit), profile)
    const mark = styleMark(wanted)
    const begun = ['learning', 'done'].includes(progress.lessons?.[row.lesson.id]?.status) || asides?.items?.length > 0
    const suits = (style, lesson, marks) => style === mark && lesson === lessonMark(row.lesson) && marksHold(marks, methods)
    const running = jobs.running(key)
    if (running && !begun && !suits(running.meta.styleMark, running.meta.lessonMark, begunWith.get(key))) jobs.cancelKey(key)
    // Looked up before the board: a job that ends meanwhile has all its steps.
    const writing = jobs.running(key)
    // The job just stopped may still be removing the board.
    const saved = await store.readSettled(store.paths.board(course.id, row.lesson.id))
    // A board without a mark is from before boards kept one, and taken for one
    // in no style, of the lesson as it is (it gets that mark when the outline
    // changes the lesson); that of an imported course is taught as it came.
    const good = saved && (begun || suits(saved.styleMark ?? (isBrought(course, row.unit) ? mark : ''), saved.lessonMark ?? lessonMark(row.lesson), marksOf(saved, course, row.unit, methods)))
    return { writing, board: good ? saved : null, old: good ? null : saved, wanted, methods, progress, asides }
  }

  // Starts writing a lesson's board, or follows the job that is. now: from
  // boardNow. A saved board stays until the new one is whole, an old one until
  // that has its first step; when it comes to none, the learner is given the
  // old one and told why (failed). A job that was stopped touches neither,
  // however long its model writes on.
  function writeBoard(kind, { course, row, now, directive, style, meta }) {
    const path = store.paths.board(course.id, row.lesson.id)
    const key = boardKey(course.id, row.lesson.id)
    return jobs.start(kind, async api => {
      const given = Object.fromEntries(methodsOf(now.methods, courseSubjects(course)).filter(method => method.on).map(method => [method.id, methodMark(method)]))
      begunWith.set(key, given)
      api.progress(0, 1, 'writing')
      let gone = null
      const onStep = step => {
        if (now.old && !api.signal.aborted) gone ??= store.removeFile(path).catch(() => undefined)
        api.push(step)
      }
      let board
      try {
        board = await buildBoard({ course, row, signal: api.signal, onStep, onProgress: info => api.preview(info), directive, wanted: now.wanted, style })
      } catch (error) {
        await gone
        const old = shownBoard(now.old)
        if (!old?.steps?.length || gone || api.signal.aborted) throw error
        old.steps.forEach(step => api.push(step))
        return { board: old, failed: { code: publicCode(error), message: publicMessage(error) } }
      } finally {
        if (begunWith.get(key) === given) begunWith.delete(key)
      }
      api.signal.throwIfAborted()
      const saved = { ...board, title: board.title || row.lesson.title, lessonId: row.lesson.id, createdAt: stamp() }
      await store.writeJson(path, saved)
      api.progress(1, 1, 'done')
      return { board: saved }
    }, { key, meta: { courseId: course.id, lessonId: row.lesson.id, styleMark: styleMark(now.wanted), lessonMark: lessonMark(row.lesson), ...meta } })
  }

  // The board a lesson is opened with: the saved one, or the job that writes
  // it, whose steps stream in. force: written again, whatever there is.
  async function prepare({ courseId, lessonId, force = false, style }) {
    const { course, row } = await context(courseId, lessonId)
    ensurePractice(course, row)
    const now = await boardNow(course, row)
    if (!force && now.writing) return { job: now.writing }
    if (!force && now.board) return { board: shownBoard(now.board) }
    // Regenerating replaces a board that is still being written, and drops
    // the questions asked about the old one.
    if (force) {
      jobs.cancelKey(boardKey(courseId, lessonId))
      await store.writeJson(store.paths.asides(courseId, lessonId), { items: [] })
    }
    return { job: writeBoard('lesson/board', { course, row, now, style: text(style, 300) || undefined }) }
  }

  // Prepare the lesson the learner goes on to (next) in the background once
  // they have finished one, so that it is taught knowing how that one went
  // (see directiveFor) and is under way when they open it. A lesson already
  // written, or being written, is left as it is, unless its style or what it
  // teaches no longer suits (boardNow). Returns how the lesson is taught: its
  // directive, or null for the usual way, for none and when it cannot be told.
  async function prefetch(course, next) {
    if (!next) return null
    const now = await boardNow(course, next)
    const there = now.writing?.meta ?? now.board
    if (there) return there.directive ?? null
    const directive = directiveFor(course, now.progress, next) ?? null
    // Opening the lesson while it is prepared follows this job.
    return writeBoard('lesson/prefetch', { course, row: next, now, directive, meta: { prefetch: true, directive } }).meta.directive ?? null
  }

  // The job writing the board on the learner's screen, when the classroom
  // follows one (scope.jobId) and it is the job for this board.
  function followedJob(scope, kinds, meta) {
    const job = scope?.jobId ? jobs.get(scope.jobId) : null
    return job && kinds.includes(job.kind) && Object.entries(meta).every(([key, value]) => job.meta?.[key] === value) ? job : null
  }

  // Resolve the board a question refers to: a course lesson, an assist thread
  // or an explainer short. While that board is still being written (the first
  // time, or again over a saved one), it is the steps written so far: the
  // learner sees those, and the saved board starts with the same ones.
  // materialIds: the materials the board was taught from.
  async function scopeBoard(scope) {
    if (scope?.kind === 'lesson') {
      const { course, row } = await context(scope.courseId, scope.lessonId)
      const writing = followedJob(scope, BOARD_JOBS, { courseId: course.id, lessonId: row.lesson.id })
      const board = shownBoard(writing ? { steps: writing.partial, pagesChecked: true } : await store.readJson(store.paths.board(course.id, row.lesson.id), null))
      return { course, lesson: row.lesson, board, language: course.language, writing, materialIds: course.materialIds ?? [] }
    }
    if (scope?.kind === 'thread' || scope?.kind === 'short') {
      const thread = scope.kind === 'thread'
      const writing = thread ? followedJob(scope, THREAD_JOBS, { threadId: scope.id }) : followedJob(scope, ['short/make'], { id: scope.id })
      const item = await store.readJson(store.paths.item(thread ? 'assist' : 'shorts', scope.id), null)
      if (!item && !writing) throw new TutorError('not-found', 'Not found')
      const board = shownBoard(writing ? { steps: writing.partial, pagesChecked: true } : thread ? item.turns?.[Math.max(0, Math.min(item.turns.length - 1, Number(scope.turn) || 0))]?.board : item.board)
      // A new thread or short has no saved language yet: its steps are written in it.
      const language = item?.language ?? detectLanguage((board?.steps ?? []).map(step => step.say).join(' '))
      return { course: null, lesson: { title: item?.title ?? writing.meta?.title ?? '', objectives: [] }, board, language, writing, materialIds: thread ? [...new Set([...(writing?.meta?.materialIds ?? []), ...(item?.materialIds ?? [])])] : [] }
    }
    throw new TutorError('invalid', 'Unknown board')
  }

  // What the materials say about a raised hand: the page the learner has
  // open beside the board first (`page`: { materialId, place }), then the
  // pages the question names, the lesson's own pages (the parts matching the
  // question when they do not all fit), and the passages matching the
  // question and the lesson; when nothing matches, a lesson's question gets
  // the part of the materials about where the lesson sits in the course.
  // lessons: the course's lessons it is about, when that is a whole unit;
  // their words would drown the question's, so they only say where to look.
  // Returns the text for the prompt, the pages in it, the open page: its
  // material and what it is called, and the materials' metas.
  async function askPassages({ course, lesson, lessons = lesson?.id ? [lesson] : [], materialIds, question, page }) {
    const ids = [...new Set([...(page ? [page.materialId] : []), ...(materialIds ?? [])])]
    if (!ids.length) return { text: '', read: new Set(), open: null, metas: [] }
    const materials = await readMaterials(store, ids)
    const query = [question, lesson?.title, ...(lesson?.concepts ?? []).map(concept => concept.name), ...(lesson?.terms ?? [])].filter(Boolean).join(' ')
    const book = page ? materials.find(({ meta }) => meta.id === page.materialId) : null
    const places = book ? materialPlaces(book.meta, book.chunks) : null
    const open = places && page.place <= places.count ? { meta: book.meta, ...placeName(places, page.place) } : null
    const found = materialPassages(materials, {
      query,
      maxChars: ASK_PASSAGE_CHARS + (open ? OPEN_PAGE_CHARS : 0),
      open: open ? page : undefined,
      pages: mentionedPages(question),
      sources: sourcesOf(lessons),
      around: course && lessons.length ? courseSpan(course, lessons.map(entry => entry.id)) : undefined,
    })
    const read = readPages(found.passages)
    // A page that is all picture has no passage, but the learner sees it.
    if (open?.unit === 'page') read.add(open.label ?? String(open.place))
    return { text: found.text, read, open, metas: materials.map(({ meta }) => meta) }
  }

  // The open page as it looks, for a model that can see it: the picture the
  // browser drew of it, or the photo that is the material.
  async function openPicture(open, image, purpose = 'quick') {
    if (!open || !llm.supportsImages?.(purpose)) return null
    if (open.meta.kind !== 'image') return image ? { mime: 'image/jpeg', base64: image } : null
    const photo = await store.readBlob(store.paths.materialBlob(open.meta.id))
    return photo ? { mime: open.meta.mime ?? 'image/png', base64: photo.toString('base64') } : null
  }

  // The pages an answer at the board may name: those it was given, and those
  // the board it answers on already names (they were checked when it was
  // written).
  const pagesFor = (read, ...texts) => new Set([...(read ?? []), ...texts.flatMap(value => mentionedPages(value))])

  // A lesson keeps its questions and re-explanations, so they are still on
  // the board (and in the classroom's transcript) when the learner comes back.
  // The job saves them itself: leaving mid-answer loses nothing.
  async function keepAside(scope, aside) {
    if (scope?.kind !== 'lesson') return null
    const saved = { id: newId('asd'), ...aside, at: stamp() }
    await store.updateJson(store.paths.asides(scope.courseId, scope.lessonId), null, value => ({
      items: [...(Array.isArray(value?.items) ? value.items : []), saved].slice(-ASIDES_KEPT),
    }))
    return saved
  }

  const anchorFor = (board, stepIndex, anchorStepId) => (STEP_ID.test(String(anchorStepId)) ? anchorStepId : board?.steps?.[Math.max(0, Number(stepIndex) || 0)]?.id ?? 's1')

  // page: what the learner has open beside the board ({ materialId, place,
  // image? }, image being that page as base64 JPEG); it goes with the
  // question, and the kept question says which page it was asked at.
  // quote: what they selected to ask about (core/quote.js); without a
  // question they want just that explained.
  function ask({ scope, stepIndex = 0, question, anchorStepId, page, quote }) {
    const request = text(question, 1500)
    if (!request && !quote) throw new TutorError('empty-question', 'Type your question')
    return jobs.start('lesson/ask', async api => {
      const { course, lesson, board, language, materialIds } = await scopeBoard(scope)
      const boardSoFar = board ? boardToPlainText(board, { uptoStep: Number(stepIndex) || 0, maxChars: 6000, fromEnd: true }) : ''
      const passages = await askPassages({ course, lesson, materialIds, question: [request, quote?.text].filter(Boolean).join('\n'), page })
      const { open } = passages
      const learner = await readTeaching(store, { course, materials: passages.metas, said: course ? '' : lesson.title, query: [request, quote?.text, lesson?.title].filter(Boolean).join('\n') })
      const picture = await openPicture(open, page?.image)
      const allowed = pagesFor(passages.read, boardSoFar)
      const answer = await generateSteps(llm, {
        purpose: 'quick',
        prompt: askPrompt({ course, lesson, language, boardSoFar, question: request, quote, learner, passages: passages.text, open: open ? { ...open, book: open.meta.title, picture: Boolean(picture) } : null }),
        images: picture ? [picture] : undefined,
        maxTokens: 5000,
        signal: api.signal,
        conceptIds: lesson?.concepts?.map(concept => concept.id) ?? [],
        onStep: step => api.push(step),
        clean: step => scrubStep(step, allowed),
      })
      const at = open ? { page: { materialId: open.meta.id, unit: open.unit, place: open.place, ...(open.label ? { label: open.label } : {}), ...(open.title ? { title: open.title } : {}) } } : {}
      const aside = await keepAside(scope, { kind: 'question', question: request, ...(quote ? { quote: { text: quote.text, from: quote.from } } : {}), ...at, anchorStepId: anchorFor(board, stepIndex, anchorStepId), steps: answer.steps, pagesChecked: true })
      if (scope.kind === 'lesson') await logEvent(scope.courseId, { type: 'question', lessonId: scope.lessonId, text: quotedQuestion(quote, request).slice(0, 200) })
      return { steps: answer.steps, aside }
    })
  }

  function reexplain({ scope, stepIndex = 0, style = 'example', anchorStepId }) {
    return jobs.start('lesson/reexplain', async api => {
      const { course, lesson, board, language } = await scopeBoard(scope)
      if (!board?.steps?.length) throw new TutorError('no-board', 'The board is not written yet. Try again once its first step is up.')
      const index = Math.min(board.steps.length - 1, Math.max(0, Number(stepIndex) || 0))
      const step = boardToPlainText({ steps: [board.steps[index]] }, { maxChars: 3000 })
      const boardSoFar = boardToPlainText(board, { uptoStep: index, maxChars: 5000, fromEnd: true })
      const allowed = pagesFor(null, step, boardSoFar)
      const answer = await generateSteps(llm, {
        purpose: 'teach',
        effort: 'lowest',
        prompt: reexplainPrompt({ lesson, language, step, boardSoFar, style, learner: await readTeaching(store, { course, said: course ? '' : lesson.title, query: step }) }),
        maxTokens: 6000,
        signal: api.signal,
        conceptIds: lesson?.concepts?.map(concept => concept.id) ?? [],
        onStep: next => api.push(next),
        clean: next => scrubStep(next, allowed),
      })
      const aside = await keepAside(scope, { kind: 'reexplain', style, anchorStepId: anchorFor(board, index, anchorStepId), steps: answer.steps, pagesChecked: true })
      if (scope.kind === 'lesson' && course) {
        const conceptIds = lesson.concepts.map(concept => concept.id)
        await record({ courseId: course.id, lessonId: lesson.id, conceptIds, evidence: { kind: 'reexplain' } })
      }
      return { steps: answer.steps, aside }
    })
  }

  // The step the learner challenged: one of the board's own steps, a step of
  // an answer kept with the lesson (asideId), or a step the classroom sends
  // for an answer the host does not keep (instant answers, shorts), which is
  // fixed in the classroom only. context: the steps before it, for the answer.
  async function challengedPlace(scope, board, target) {
    const stepId = String(target?.stepId ?? '')
    if (target?.asideId) {
      const kept = scope.kind === 'lesson' ? await store.readJson(store.paths.asides(scope.courseId, scope.lessonId), null) : null
      const aside = shownAside(kept?.items?.find(item => item.id === target.asideId))
      const index = aside?.steps?.findIndex(item => item.id === stepId) ?? -1
      if (index < 0) throw new TutorError('not-found', 'Not found')
      const anchor = board?.steps?.findIndex(step => step.id === aside.anchorStepId) ?? -1
      return { ref: { asideId: aside.id }, steps: aside.steps, step: aside.steps[index], context: [...(board?.steps ?? []).slice(0, anchor + 1), ...aside.steps.slice(0, index + 1)] }
    }
    if (target?.step) {
      const step = sanitizeStep(target.step)
      if (!step) throw new TutorError('invalid', 'Nothing to check')
      const anchor = board?.steps?.findIndex(item => item.id === target.anchorStepId) ?? -1
      return { ref: { local: true }, steps: [step], step, context: [...(board?.steps ?? []).slice(0, anchor + 1), step] }
    }
    const index = board?.steps?.findIndex(step => step.id === stepId) ?? -1
    if (index < 0) throw new TutorError(board?.steps?.length ? 'not-found' : 'no-board', board?.steps?.length ? 'Not found' : 'The board is not written yet. Try again once its first step is up.')
    return { ref: { main: true }, steps: board.steps, step: board.steps[index], context: board.steps.slice(0, index + 1) }
  }

  // Apply fixes where the challenged step is kept: the lesson's board, a
  // kept answer, or the instant answer or short. A board still being written
  // is fixed once it is saved; one that never is keeps the fix in the
  // classroom only. Returns the fixes as applied.
  async function storeFixes(scope, place, fixes, writing) {
    let applied = []
    const fix = steps => {
      const result = applyFixes(Array.isArray(steps) ? steps : [], fixes)
      applied = result.applied
      return result.steps
    }
    if (place.ref.local) {
      fix(place.steps)
      return applied
    }
    if (place.ref.asideId) {
      await store.updateJson(store.paths.asides(scope.courseId, scope.lessonId), null, value => ({
        items: (Array.isArray(value?.items) ? value.items : []).map(item => (item.id === place.ref.asideId ? { ...item, steps: fix(item.steps) } : item)),
      }))
      return applied
    }
    if (writing && (await jobs.wait(writing.id))?.status !== 'done') return applyFixes(place.steps, fixes).applied
    const missing = () => new TutorError('not-found', 'Not found')
    if (scope.kind === 'lesson') {
      const checks = []
      await store.updateJson(store.paths.board(scope.courseId, scope.lessonId), null, saved => {
        if (!saved) throw missing()
        const steps = fix(saved.steps)
        // Checks the fix changed, for the mistake book.
        const before = new Map((saved.steps ?? []).map(step => [step.id, step.check]))
        for (const step of steps) if (step.check && before.get(step.id) && JSON.stringify(step.check) !== JSON.stringify(before.get(step.id))) checks.push({ stepId: step.id, before: before.get(step.id), item: step.check })
        return { ...saved, steps }
      })
      for (const { stepId, before, item } of checks) await bookFix(scope.courseId, { kind: 'check', courseId: scope.courseId, lessonId: scope.lessonId, stepId }, { before, item, fixed: true, verdict: 'wrong' })
    } else if (scope.kind === 'thread') {
      await store.updateJson(store.paths.item('assist', scope.id), null, thread => {
        const turn = thread?.turns?.[Math.max(0, Math.min(thread.turns.length - 1, Number(scope.turn) || 0))]
        if (!turn?.board) throw missing()
        turn.board = { ...turn.board, steps: fix(turn.board.steps) }
        return thread
      })
    } else {
      await store.updateJson(store.paths.item('shorts', scope.id), null, short => {
        if (!short?.board) throw missing()
        return { ...short, board: { ...short.board, steps: fix(short.board.steps) } }
      })
    }
    return applied
  }

  // The learner says a step is wrong. A model that thinks first checks it.
  // A wrong step is fixed where it is kept (with the later steps that carried
  // the mistake) and corrected at the board; a right one is explained there.
  // Either answer stays with the lesson like a raised hand; neither changes
  // the learner's mastery.
  function challenge({ scope, stepIndex = 0, anchorStepId, target = {}, note }) {
    const doubt = text(note, 800)
    return jobs.start('lesson/challenge', async api => {
      const { course, lesson, board, language, writing } = await scopeBoard(scope)
      const place = await challengedPlace(scope, board, { ...target, anchorStepId })
      // Fixes and the answer name only pages the board already names.
      const allowed = pagesFor(null, boardToPlainText({ steps: place.steps }, { maxChars: 20000 }), boardToPlainText({ steps: place.context }, { maxChars: 20000 }))
      api.preview({ phase: 'checking' })
      const checked = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        prompt: verifyStepPrompt({ course, lesson, language, board: boardForCheck(place.steps, place.step.id), step: stepJson(place.step, { full: true }), stepId: place.step.id, note: doubt }),
        maxTokens: 6000,
        signal: api.signal,
        normalize: raw => {
          const verdict = normalizeVerdict(raw, place.steps)
          return { ...verdict, fixes: verdict.fixes.map(fix => checkedFix(fix, allowed)) }
        },
      })
      api.preview({ phase: 'answering', verdict: checked.verdict })
      const answer = await generateSteps(llm, {
        purpose: 'teach',
        effort: 'lowest',
        prompt: challengePrompt({
          course,
          lesson,
          language,
          boardSoFar: boardToPlainText({ steps: place.context }, { maxChars: 5000, fromEnd: true }),
          step: boardToPlainText({ steps: [place.step] }, { maxChars: 3000 }),
          note: doubt,
          verdict: checked.verdict,
          summary: checked.summary,
          fixes: describeFixes(checked.fixes, place.steps),
          learner: await readTeaching(store, { course }),
        }),
        maxTokens: 5000,
        signal: api.signal,
        conceptIds: lesson?.concepts?.map(concept => concept.id) ?? [],
        onStep: step => api.push(step),
        clean: step => scrubStep(step, allowed),
      })
      const fixes = checked.fixes.length ? await storeFixes(scope, place, checked.fixes, writing) : []
      const aside = await keepAside(scope, { kind: 'challenge', verdict: checked.verdict, note: doubt, summary: checked.summary, anchorStepId: anchorFor(board, stepIndex, anchorStepId), steps: answer.steps, pagesChecked: true })
      if (scope.kind === 'lesson') await logEvent(scope.courseId, { type: 'challenge', lessonId: scope.lessonId, verdict: checked.verdict })
      return { verdict: checked.verdict, summary: checked.summary, target: place.ref, fixes, steps: answer.steps, aside }
    })
  }

  // Apply one piece of evidence to the concepts it covers. It is logged
  // with what each concept was before it (evidenceId), so an answer graded
  // wrongly can be graded again; item ({ source, response, sig }): the
  // question it answered and how, so a later fix of the question grades it
  // again, and the mistake book takes it (see host/mistakes.js).
  async function record({ courseId, lessonId, conceptIds = [], evidence = {}, item = null }) {
    const course = await courses.readCourse(courseId)
    const index = conceptIndex(course)
    const ids = (Array.isArray(conceptIds) && conceptIds.length ? conceptIds : findLesson(course, lessonId)?.lesson.concepts.map(concept => concept.id) ?? [])
      .filter(id => index.has(id))
      .slice(0, 8)
    const at = now().getTime()
    const evidenceId = newId('evd')
    const key = item?.source?.courseId === courseId ? itemKey(item.source) : null
    const sig = key && typeof item.sig === 'string' && item.sig ? item.sig : null
    const answer = key ? { key, response: item.response ?? '', ...(sig ? { sig } : {}) } : null
    if (key && item.pictureIds?.length) answer.pictures = await pictures.claimAnswer(item.pictureIds, { courseId, key, evidenceId })
    const next = await store.updateJson(store.paths.progress(courseId), null, progress => {
      const value = progress ?? { courseId, lessons: {}, concepts: {}, reviews: {}, practice: {}, projects: {}, events: [] }
      value.concepts ??= {}
      value.reviews ??= {}
      const before = {}
      for (const id of ids) {
        before[id] = stateBefore(value.concepts[id], value.reviews[id])
        const taken = takeEvidence(value.concepts[id] ?? createConceptState(id, index.get(id).name), value.reviews[id], evidence, at)
        value.concepts[id] = taken.state
        if (taken.card) value.reviews[id] = taken.card
      }
      if (ids.length || answer?.pictures) logEvidence(value, { id: evidenceId, at: new Date(at).toISOString(), lessonId: lessonId ?? null, conceptIds: ids, evidence: JSON.parse(JSON.stringify(evidence)), before, ...(answer ? { item: answer } : {}) })
      pushEvent(value, { type: 'evidence', lessonId: lessonId ?? null, conceptIds: ids, kind: evidence.kind ?? 'practice', score: evidence.score ?? null, confidence: evidence.confidence ?? null, at: new Date(at).toISOString() })
      return value
    })
    // A set on a concept sits in its concept's lesson; once answered, the next
    // 「练这个知识点」 writes a new one.
    const placeLesson = key && item.source.kind === 'drill' ? index.get(item.source.conceptId)?.lessonId ?? null : key && item.source.kind === 'paper' ? ids.map(id => index.get(id)?.lessonId).find(Boolean) ?? null : key && isPaperSource(item.source) ? lessonId ?? null : undefined
    if (key && item.source.kind === 'drill') await markDrillStarted(courseId, item.source).catch(() => undefined)
    const noted = key ? await noteMistake(courseId, { source: item.source, ...answer, conceptIds: ids, id: evidenceId, at, evidence, lessonId: placeLesson }) : false
    // A question of a paper the learner learns from, or a variant of it: how far
    // it is shows on the paper.
    const onPaper = key && isPaperSource(item.source) ? await testPapers.answered(item.source, { id: evidenceId, at: new Date(at).toISOString(), score: evidence.score, correct: evidence.correct === true, hinted: Number(evidence.hintsUsed) > 0, guessed: evidence.confidence === 'guess' }).then(() => true, () => false) : false
    const states = ids.map(id => next.concepts[id]).filter(Boolean)
    return {
      ...standing(states, at),
      // Also the id of an answer only the mistake book or a paper keeps, so a check of its question finds it there.
      evidenceId: ids.length || answer?.pictures || noted || onPaper ? evidenceId : null,
    }
  }

  // An answer to a question the course keeps, for its mistake book. The
  // answer is recorded whatever happens to the book.
  function noteMistake(courseId, { source, conceptIds, id, at, evidence, lessonId, ...given }) {
    const { courseId: _course, ...where } = source
    const answer = { ...given, source: where, lessonId: lessonId ?? source.lessonId ?? null, unitId: source.unitId ?? null, conceptIds, id, at: new Date(at).toISOString(), score: evidence.score, correct: evidence.correct }
    return mistakes.note(courseId, answer, () => keptPlace(source).then(place => place.item)).catch(() => false)
  }

  // The mistake book follows a question a check fixed, or answers to it the
  // check graded again (see core/mistakes.js fixMistakes). The answers
  // logged to the question as it was are answers to the fixed one from now
  // on, so a later fix of it grades them again too.
  async function bookFix(courseId, source, change, lessonId = null) {
    const key = itemKey(source)
    const { courseId: _course, ...where } = source
    const place = { source: where, lessonId: lessonId ?? source.lessonId ?? null, unitId: source.unitId ?? null, conceptIds: change.item.conceptIds ?? [] }
    await mistakes.fixed(courseId, { ...change, key, place }).catch(() => false)
    const [was, sig] = [itemSig(change.before), itemSig(change.item)]
    const logged = entry => entry.item?.key === key && entry.item.sig === was
    if (!change.fixed || was === sig || !(await store.readJson(store.paths.progress(courseId), null))?.evidenceLog?.some(logged)) return
    await store.updateJson(store.paths.progress(courseId), null, progress => {
      for (const entry of progress?.evidenceLog ?? []) if (logged(entry)) entry.item.sig = sig
      return progress
    })
  }

  // Grade a recorded answer again (see core/evidence-log.js). Null when the
  // answer is no longer in the log.
  async function regradeEvidence(course, evidenceId, patch) {
    const index = conceptIndex(course)
    let changed = null
    const next = await store.updateJson(store.paths.progress(course.id), null, progress => {
      const value = progress ?? { courseId: course.id, lessons: {}, concepts: {}, reviews: {}, events: [] }
      changed = correctEvidence(value, evidenceId, patch, { known: id => index.get(id)?.name ?? null, at: stamp() })
      if (changed) pushEvent(value, { type: 'regrade', evidenceId, conceptIds: changed.conceptIds, score: patch.score, at: stamp() })
      return value
    })
    if (!changed?.conceptIds.length) return null
    return standing(changed.conceptIds.map(id => next.concepts[id]).filter(Boolean), now().getTime())
  }

  // Take back an answer given by mistake, as if it had never been given: its
  // question leaves the mistake book (or is there as it was before), its
  // concepts and their reviews go back to before it and take every later
  // answer again, and its photos are free for another try. A call that broke
  // off can be made again: what is taken back already stays so. Returns how
  // the concepts stand now, null for one no answer is left of. source: the
  // question, where its paper keeps the answer too.
  async function takeBack({ courseId, evidenceId, source = null }) {
    const course = await courses.readCourse(courseId)
    const index = conceptIndex(course)
    await mistakes.takeBack(course.id, evidenceId)
    if (isPaperSource(source)) await testPapers.takenBack(itemKey(source), evidenceId)
    let taken = null
    let progress = await readProgress(store, course.id)
    if (progress.evidenceLog?.some(entry => entry.id === evidenceId)) {
      progress = await store.updateJson(store.paths.progress(course.id), null, value => {
        if (value) taken = withdrawEvidence(value, evidenceId, { known: id => index.get(id)?.name ?? null })
        if (taken) pushEvent(value, { type: 'take-back', evidenceId, conceptIds: taken.conceptIds, at: stamp() })
        return value
      })
    }
    // Photos that cannot be freed only have to be attached again.
    if (taken?.pictures.length) await pictures.release(taken.pictures.map(ref => ref.id), owner => owner.evidenceId === evidenceId).catch(() => undefined)
    const states = (taken?.conceptIds ?? []).map(id => progress.concepts?.[id] ?? id)
    const seen = states.filter(state => typeof state !== 'string')
    const unseen = Object.fromEntries(states.filter(state => typeof state === 'string').map(id => [id, null]))
    const { mastery, needs, recommendation } = standing(seen, now().getTime())
    return { mastery: { ...mastery, ...unseen }, needs: { ...needs, ...unseen }, recommendation: seen.length ? recommendation : null }
  }

  // Where a question the learner challenged is kept (see keptPlace). sig
  // tells which question they answered: one the course keeps in another
  // form now (written anew, or gone) is found in the mistake book, and
  // fixed there (book: true).
  async function itemPlace(source, sig = null) {
    if (source.kind === 'paper') return paperPlace(source, sig)
    if (isPaperSource(source)) return printedPlace(source, sig)
    if (!sig || source.kind === 'deck') return keptPlace(source)
    const kept = await keptPlace(source).catch(error => { if (error?.code === 'not-found') return null; throw error })
    if (kept && itemSig(kept.item) === sig) return kept
    const whole = kept?.course ?? await courses.readCourse(source.courseId)
    const book = await mistakes.place(whole.id, itemKey(source), sig)
    if (!book) {
      if (kept) return kept
      throw new TutorError('not-found', 'Not found')
    }
    const concept = source.kind === 'drill' ? conceptIndex(whole).get(source.conceptId) : null
    const unit = whole.units?.find(entry => entry.id === source.unitId) ?? findLesson(whole, source.lessonId ?? concept?.lessonId)?.unit
    const course = courseFor(whole, unit)
    const part = source.kind === 'quiz' ? unit?.title : source.kind === 'drill' ? concept?.name : findLesson(course, source.lessonId)?.lesson.title
    return { item: book.item, course, lessonId: source.lessonId ?? concept?.lessonId ?? null, language: course.language, scope: part ? `${course.title} — ${part}` : course.title, save: book.save, book: true }
  }

  // A question of a mock paper: where its paper keeps it, or the question
  // as answered in a mistake book (its course's, or its exam's own when
  // the exam has no course) when the paper keeps another in its place now.
  // With a course, it sits with the lesson of its first concept.
  async function paperPlace(source, sig) {
    // The course is the one the exam belongs to, whatever the source says.
    const exam = await papers.examEntry(source.examId)
    const course = exam?.courseId ? await courses.readCourse(exam.courseId).catch(() => null) : null
    const index = course ? conceptIndex(course) : new Map()
    const lessonOf = item => (item?.conceptIds ?? []).map(id => index.get(id)?.lessonId).find(Boolean) ?? null
    const kept = await papers.place(source).catch(error => { if (error?.code === 'not-found') return null; throw error })
    if (kept && (!sig || itemSig(kept.item) === sig)) return { ...kept, course, lessonId: lessonOf(kept.item) }
    const key = itemKey(source)
    const book = course ? await mistakes.place(course.id, key, sig) : await papers.bookPlace(source.examId, key, sig)
    if (!book) {
      if (kept) return { ...kept, course, lessonId: lessonOf(kept.item) }
      throw new TutorError('not-found', 'Not found')
    }
    return { item: book.item, course, lessonId: lessonOf(book.item), language: kept?.language ?? course?.language ?? 'zh-CN', scope: kept?.scope ?? course?.title ?? '', materialIds: kept?.materialIds ?? [], save: book.save, book: true }
  }

  // A question of a paper the learner learns from, or a variant of one: where
  // the paper keeps it, or as it was answered in its course's mistake book,
  // when it reads otherwise by now.
  async function printedPlace(source, sig) {
    const kept = await keptPlace(source).catch(error => { if (error?.code === 'not-found') return null; throw error })
    if (kept && (!sig || itemSig(kept.item) === sig)) return kept
    const book = source.courseId ? await mistakes.place(source.courseId, itemKey(source), sig) : null
    if (book) {
      const course = kept?.course ?? await courses.readCourse(source.courseId)
      return { lessonId: null, language: course.language, scope: course.title, ...kept, course, item: book.item, save: book.save, book: true }
    }
    if (kept) return kept
    throw new TutorError('not-found', 'Not found')
  }

  // Where a course or the library keeps a question: a lesson's practice, a
  // unit quiz, a quiz from the library, the check of a lesson step, or a set
  // on one concept (a review session draws on practice, checks and sets);
  // or a mock paper, or a paper to learn from. save(change) rewrites it there
  // and returns it as saved.
  async function keptPlace(source) {
    const missing = () => new TutorError('not-found', 'Not found')
    if (source.kind === 'paper') return { ...(await papers.place(source)), course: null, lessonId: null }
    if (isPaperSource(source)) {
      const course = source.courseId ? await courses.readCourse(source.courseId).catch(() => null) : null
      const place = await testPapers.place(source, course)
      return { ...place, course: course && courseFor(course, findLesson(course, place.lessonId)?.unit) }
    }
    const rewrite = (path, listOf) => async change => {
      let saved = null
      await store.updateJson(path, null, value => {
        const items = listOf(value)
        const index = Array.isArray(items) ? items.findIndex(entry => entry.id === source.itemId) : -1
        if (index < 0) throw missing()
        saved = change(items[index])
        items[index] = saved
        return value
      })
      return saved
    }
    if (source.kind === 'deck') {
      const path = store.paths.item('decks', source.deckId)
      const deck = await store.readJson(path, null)
      const item = deck?.kind === 'quiz' ? deck.items?.find(entry => entry.id === source.itemId) : null
      if (!item) throw missing()
      return { item, course: null, lessonId: null, language: deck.language, scope: deck.title, save: rewrite(path, value => (value?.kind === 'quiz' ? value.items : null)) }
    }
    const whole = await courses.readCourse(source.courseId)
    if (source.kind === 'quiz') {
      const unit = whole.units?.find(entry => entry.id === source.unitId)
      const course = courseFor(whole, unit)
      const path = unit ? store.paths.unitQuiz(course.id, unit.id) : null
      const item = path ? (await store.readJson(path, null))?.items?.find(entry => entry.id === source.itemId) : null
      if (!item) throw missing()
      return { item, course, lessonId: null, language: course.language, scope: `${course.title} — ${unit.title}`, save: rewrite(path, value => value?.items) }
    }
    if (source.kind === 'drill') {
      const concept = conceptIndex(whole).get(source.conceptId)
      const course = courseFor(whole, findLesson(whole, concept?.lessonId)?.unit)
      const path = concept ? store.paths.drill(course.id, concept.id) : null
      const item = path ? (await store.readJson(path, null))?.items?.find(entry => entry.id === source.itemId) : null
      if (!item) throw missing()
      return { item, course, lessonId: concept.lessonId, language: course.language, scope: `${course.title} — ${concept.name}`, save: rewrite(path, value => value?.items) }
    }
    const row = findLesson(whole, source.lessonId)
    if (!row) throw missing()
    const course = courseFor(whole, row.unit)
    const scope = `${course.title} — ${row.lesson.title}`
    if (source.kind === 'check') {
      const path = store.paths.board(course.id, row.lesson.id)
      const item = (await store.readJson(path, null))?.steps?.find(step => step.id === source.stepId)?.check
      if (!item) throw missing()
      const save = async change => {
        let saved = null
        await store.updateJson(path, null, board => {
          const step = board?.steps?.find(entry => entry.id === source.stepId)
          if (!step?.check) throw missing()
          saved = change(step.check)
          step.check = saved
          return board
        })
        return saved
      }
      return { item, course, lessonId: row.lesson.id, language: course.language, scope, save }
    }
    const path = store.paths.practice(course.id, row.lesson.id)
    const item = (await store.readJson(path, null))?.items?.find(entry => entry.id === source.itemId)
    if (!item) throw missing()
    return { item, course, lessonId: row.lesson.id, language: course.language, scope, save: rewrite(path, value => value?.items) }
  }

  // Grading and correction use quick, verification and explanation use
  // teach. Resolve sight again for each call. Never grade an unseen photo
  // as a blank response, or silently lose pages during regrading.
  async function answerInput(pictureIds, response, options) {
    if (!pictureIds?.length) return {}
    const { views, images, refs } = await pictures.forAnswer(pictureIds, options)
    if (!response && refs.every(ref => ref.seen === 'none')) throw new TutorError('answer-unread', 'Add your answer in words or use a clearer photo.')
    if (options.evidenceId && views.some(view => view.seen === 'none' && view.meta.graded !== 'none')) throw new TutorError('answer-unread', 'The original answer could not be read.')
    return { views, refs, attachments: images.length ? { images, requireImages: true } : {} }
  }

  // What a model sees with a question: the learner's photos (input, as
  // answerInput gives it) and, behind them, the page of the paper the
  // question's figure is printed on, as far as there is room for it.
  async function withFigure(place, input, purpose) {
    const own = input.attachments?.images ?? []
    const room = QUESTION_PICTURES - own.length
    const pages = place.figures && room > 0 && llm.supportsImages?.(purpose) ? (await place.figures()).images.slice(0, room) : []
    const about = place.item.scan?.about ?? ''
    return {
      figure: about || pages.length ? { about, pages: pages.length } : null,
      attachments: pages.length ? { ...input.attachments, images: [...own, ...pages] } : input.attachments ?? {},
    }
  }

  // Earlier answers to a question a check fixed (in another round, a review
  // or the lesson itself) graded again against the fixed question, and
  // corrected in the learner's progress. Open answers go to the grader, the
  // latest few only; one it cannot grade keeps its grade. version: the
  // question as those answers saw it (sig); answers logged before versions
  // were told apart count too, unless strict (a question the course keeps
  // only in the mistake book). Null when none changed; answers: each one
  // graded again, for the mistake book.
  async function regradeEarlier({ course, key, item, verdict, except, language, signal, version = {} }) {
    const answers = answersTo(await store.readJson(store.paths.progress(course.id), null), key, except)
      .filter(entry => (entry.item.sig ? !version.sig || entry.item.sig === version.sig : !version.strict))
    const open = !OBJECTIVE_KINDS.includes(item.kind)
    const graded = await Promise.all((open ? answers.slice(-EARLIER_OPEN) : answers).map(async entry => {
      const again = open ? await grade({
        item, response: entry.item.response, language, signal,
        pictureIds: entry.item.pictures?.map(ref => ref.id),
        owner: { courseId: course.id, key, evidenceId: entry.id },
      }).catch(error => { if (signal?.aborted) throw error; return null }) : null
      // One the grader is not sure about keeps its grade too.
      if (open && (!again || again.unsure)) return null
      return { id: entry.id, at: entry.at, response: entry.item.response, pictures: entry.item.pictures, next: earlierGrade(item, entry.item.response, { verdict, score: entry.evidence.score, grade: again }) }
    }))
    let found = null
    const regraded = []
    for (const { id, at, response, pictures, next } of graded.filter(entry => entry?.next)) {
      regraded.push({ id, at, response, pictures, score: next.score, correct: next.correct })
      const corrected = await regradeEvidence(course, id, { score: next.score, errorTag: next.errorTag, correct: next.correct, partial: next.partial })
      if (corrected) found = { count: (found?.count ?? 0) + 1, mastery: { ...found?.mastery, ...corrected.mastery }, needs: { ...found?.needs, ...corrected.needs }, recommendation: corrected.recommendation }
    }
    return found || regraded.length ? { count: found?.count ?? 0, mastery: found?.mastery ?? null, needs: found?.needs ?? null, recommendation: found?.recommendation ?? null, answers: regraded } : null
  }

  // The learner says a practice or quiz question, or the grading of their
  // answer, is wrong. A model that thinks first checks it. A wrong question
  // is fixed where it is kept and the answer graded again; an answer
  // recorded as evidence (evidenceId) is then corrected in the learner's
  // mastery and review schedule, as if it had been graded right the first
  // time, and so are earlier answers to the question. shown: the grade the
  // learner saw; sig: which question they answered (see itemPlace). The
  // mistake book follows the fix and the new grades. An answer its graders
  // were not sure about (shown.unscored, shown.doubt: what they asked) gets
  // its first grade here; it was never recorded, so whoever asked records
  // it, and a mock paper keeps it itself.
  function challengeItem({ source, response, pictureIds, shown = {}, evidenceId, note, sig = null }) {
    const doubt = text(note, 800)
    return jobs.start('item/challenge', async api => {
      const place = await itemPlace(source, sig)
      const key = itemKey(source)
      const logged = evidenceId && place.course ? (await readProgress(store, place.course.id)).evidenceLog?.find(entry => entry.id === evidenceId) : null
      if (logged?.item && logged.item.key !== key) throw new TutorError('invalid', 'Invalid answer')
      const answer = cleanResponse(place.item, logged?.item?.response ?? response)
      const photos = logged?.item ? logged.item.pictures?.map(ref => ref.id) : pictureIds
      const input = await answerInput(photos, answer, { purpose: 'teach', courseId: place.course?.id, key, evidenceId, examId: source.examId, signal: api.signal })
      const { figure, attachments } = await withFigure(place, input, 'teach')
      const written = place.item.kind === 'short' || place.item.kind === 'work'
      const ungraded = written && shown.unscored === true && !evidenceId
      const told = ungraded ? `No grade was settled. The graders were not sure and asked the learner: ${shown.doubt || '(no reason kept)'}` : written
        ? [`A grader gave this answer a score of ${shown.score} (${shown.correct ? 'correct' : shown.partial ? 'partial' : 'incorrect'}).`, shown.feedback ? `Feedback shown: ${shown.feedback}` : '', shown.wrongStep ? `First wrong line found: ${shown.wrongStep}` : '', shown.fix ? `Fix shown: ${shown.fix}` : ''].filter(Boolean).join('\n')
        : `The answer key marked this answer ${shown.correct ? 'correct' : shown.partial ? 'partly correct' : 'incorrect'}.`
      api.preview({ phase: 'checking' })
      const checked = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        ...attachments,
        prompt: verifyItemPrompt({ scope: place.scope, language: place.language, item: itemForCheck(place.item), kind: place.item.kind, response: responseText(place.item, answer), grading: [told, place.item.key?.from === 'paper' ? 'The answer is the one printed with the paper the question is from.' : ''].filter(Boolean).join('\n'), note: doubt, views: input.views, ungraded, learner: await readTeaching(store, { course: place.course }), figure }),
        maxTokens: 5000,
        signal: api.signal,
        // The check saw no material: it names only pages the question named.
        normalize: raw => {
          const verdict = normalizeItemVerdict(raw, place.item, { ungraded })
          const allowed = new Set(mentionedPages(JSON.stringify(place.item)))
          return { ...verdict, summary: scrubPages(verdict.summary, allowed), explanation: scrubPages(verdict.explanation, allowed), item: verdict.item ? scrubItem(verdict.item, allowed) : verdict.item }
        },
      })
      const item = checked.item ? await place.save(stored => fixItem(stored, checked.item, { at: stamp() })) : place.item
      const result = regrade(item, answer, checked)
      const changed = Boolean(result) && (ungraded || result.correct !== Boolean(shown.correct) || Math.abs(result.score - (Number(shown.score) || 0)) > 1e-6)
      const corrected = changed && evidenceId && place.course
        ? await regradeEvidence(place.course, evidenceId, { score: result.score, correct: result.correct, partial: result.partial, ...(result.correct ? { errorTag: '' } : result.errorTag ? { errorTag: result.errorTag } : {}) })
        : null
      const earlier = checked.item && place.course
        ? await regradeEarlier({ course: place.course, key: itemKey(source), item, verdict: checked.verdict, except: evidenceId, language: place.language, signal: api.signal, version: { sig: itemSig(place.item), strict: Boolean(place.book) } })
        : null
      if (place.course && (checked.item || changed)) {
        const answers = [...(changed && evidenceId ? [{ id: evidenceId, at: logged?.at ?? stamp(), response: answer, pictures: logged?.item?.pictures ?? input.refs, score: result.score, correct: result.correct }] : []), ...(earlier?.answers ?? [])]
        await bookFix(place.course.id, source, { before: place.item, item, fixed: Boolean(checked.item), verdict: checked.verdict, answers }, place.lessonId)
      }
      if (isPaperSource(source)) for (const regraded of [...(changed && evidenceId ? [{ id: evidenceId, ...result }] : []), ...(earlier?.answers ?? [])]) await testPapers.regraded(key, regraded.id, regraded)
      if (place.course) await logEvent(place.course.id, { type: 'item-challenge', lessonId: place.lessonId, verdict: checked.verdict, changed, earlier: earlier?.count ?? 0 })
      // A question of a mock paper: the paper's grade of the answer follows.
      const paper = source.kind === 'paper' && !place.book && (checked.item || changed)
        ? await papers.checked(source, { before: place.item, item, verdict: checked.verdict, fixed: Boolean(checked.item), result: changed ? result : null, response: answer, evidenceId, at: logged?.at ?? stamp(), record, course: place.course })
        : null
      const both = field => (corrected?.[field] || earlier?.[field] ? { ...corrected?.[field], ...earlier?.[field] } : null)
      return {
        verdict: checked.verdict,
        summary: checked.summary,
        explanation: checked.explanation,
        item: checked.item ? item : null,
        result: changed ? result : null,
        earlier: earlier?.count ?? 0,
        mastery: both('mastery'),
        needs: both('needs'),
        recommendation: earlier?.recommendation ?? corrected?.recommendation ?? null,
        ...(paper ? { paper } : {}),
      }
    })
  }

  // Where the learner stands with a question of a mistake book, its last wrong
  // answer among it (see core/mistakes.js mistakeState); null for one that is
  // in none.
  async function lastWrong(source, sig, { course, item }) {
    const book = course ? await mistakes.read(course.id) : source.kind === 'paper' ? await papers.bookRead(source.examId) : []
    const entry = book.find(row => row.key === itemKey(source) && row.sig === (sig ?? itemSig(item)))
    return entry ? mistakeState(entry) : null
  }

  // A mistake in words, with its key and what was answered: for one of the
  // learner's methods to be tried on it.
  async function mistakeWords({ source, sig = null }) {
    const place = await itemPlace(source, sig)
    return questionWords(place.item, { given: (await lastWrong(source, sig, place))?.response })
  }

  // 「讲这题」: the teacher explains one question at the board from the
  // learner's answer (what they probably thought, where it breaks, the
  // right way) and ends with a similar question to try. source and sig name
  // the question as for a check; response and shown are the answer and the
  // grade the learner saw, or, for a mistake from the book (book), its last
  // wrong answer. The board is kept as an instant-help thread (newThreadId),
  // where the learner can ask on and find it again. In a course, the closing
  // question counts toward the question's concepts (the classroom records
  // it, never for the mistake book).
  function explainItem({ source, response, pictureIds, shown = {}, book = false, sig = null, newThreadId }) {
    const id = isId(newThreadId, 'thd') ? newThreadId : newId('thd')
    return jobs.start('item/explain', async api => {
      const place = await itemPlace(source, sig)
      const { course, item } = place
      let answer = cleanResponse(item, response)
      let photos = pictureIds
      let graded = shown
      if (book) {
        const state = await lastWrong(source, sig, place)
        if (state) {
          answer = cleanResponse(item, state.response)
          photos = state.pictures?.map(ref => ref.id)
          graded = { score: state.score, correct: false, partial: Number(state.score) > 0 }
        }
      }
      const index = course ? conceptIndex(course) : new Map()
      const concepts = (item.conceptIds ?? []).map(conceptId => index.get(conceptId)).filter(Boolean)
      const progress = course ? await readProgress(store, course.id) : null
      const misconceptions = [...new Set(concepts.flatMap(concept => progress?.concepts?.[concept.id]?.misconceptions ?? []))].slice(0, 6)
      // What the question comes from: its course's lessons, or the materials
      // of the library quiz it is in.
      const lessons = course ? [...new Set([place.lessonId, ...concepts.map(concept => concept.lessonId)].filter(Boolean))].map(lessonId => findLesson(course, lessonId)?.lesson).filter(Boolean) : []
      const materialIds = (place.materialIds?.length ? place.materialIds : course ? course.materialIds ?? [] : source.kind === 'deck' ? (await store.readJson(store.paths.item('decks', source.deckId), null))?.materialIds ?? [] : []).filter(id => id !== place.without)
      const materials = await readMaterials(store, materialIds)
      const found = materialPassages(materials, {
        query: [item.prompt, ...concepts.map(concept => concept.name), lessons.length ? lessonQuery(lessons) : ''].filter(Boolean).join('\n'),
        maxChars: 5000,
        ...(lessons.length ? { around: courseSpan(course, lessons.map(lesson => lesson.id)), sources: sourcesOf(lessons) } : {}),
      })
      const allowed = pagesFor(readPages(found.passages), JSON.stringify(item))
      const open = item.kind === 'short' || item.kind === 'work'
      const told = open ? [graded.unscored ? `Not settled. The graders asked: ${graded.doubt || '(no reason kept)'}` : '', graded.feedback ? `Feedback shown: ${graded.feedback}` : '', graded.wrongStep ? `First wrong line found: ${graded.wrongStep}` : '', graded.fix ? `Fix shown: ${graded.fix}` : ''].filter(Boolean).join('\n') : ''
      const input = await answerInput(photos, answer, { purpose: 'teach', courseId: course?.id, key: itemKey(source), examId: source.examId, signal: api.signal })
      const { figure, attachments } = await withFigure(place, input, 'teach')
      const written = await generateSteps(llm, {
        purpose: 'teach',
        effort: 'lowest',
        ...attachments,
        prompt: explainItemPrompt({
          views: input.views,
          figure,
          scope: place.scope,
          item: itemForCheck(item),
          response: responseText(item, answer),
          verdict: graded.unanswered && !answer && !photos?.length ? 'none' : open && graded.unscored ? 'unsure' : graded.correct ? 'correct' : graded.partial ? 'partial' : 'incorrect',
          grading: told,
          concepts: concepts.map(concept => `${concept.id}=${concept.name}`).join(', '),
          misconceptions,
          passages: found.text,
          language: place.language,
          learner: await readTeaching(store, { course, materials: materials.map(({ meta }) => meta), said: course ? '' : place.scope, query: item.prompt }),
        }),
        maxTokens: 10000,
        signal: api.signal,
        conceptIds: concepts.map(concept => concept.id),
        onStep: step => api.push(step),
        minSteps: 2,
        clean: step => scrubStep(step, allowed),
      })
      const board = { ...written, pagesChecked: true }
      const turn = { mode: 'item', request: text(item.prompt, 600), board, at: stamp() }
      const saved = await store.updateJson(store.paths.item('assist', id), null, current => {
        // Named by the board's own title, else by the question.
        const named = board.title || board.steps.flatMap(step => step.ops ?? []).find(op => op.t === 'title')?.text
        const next = current ?? { id, title: text(named || item.prompt, 60), language: place.language, materialIds: [], turns: [], createdAt: stamp() }
        next.turns = [...(next.turns ?? []), turn].slice(-THREAD_TURNS)
        next.materialIds = [...new Set([...(next.materialIds ?? []), ...materialIds])].slice(0, LIMITS.materials)
        next.updatedAt = stamp()
        return next
      })
      return { threadId: saved.id, turn: saved.turns.length - 1, board }
    }, { meta: { threadId: id } })
  }

  // Something the learner selected outside a class (a line of a cheat sheet,
  // of a handout, of an open textbook page…), explained at a board of its
  // own, which is kept as an instant-help thread (newThreadId) like 「讲这题」.
  // quote: the selection (core/quote.js); question: what they ask about it,
  // or nothing to have just that explained. scope: what it belongs to
  // ({ courseId, lessonId, unitId, materialIds }, all optional); page: the
  // textbook page it is on, as for a raised hand.
  function explainQuote({ quote, question, scope = {}, page, newThreadId }) {
    const request = text(question, 1500)
    if (!quote) throw new TutorError('invalid', 'Nothing selected')
    const id = isId(newThreadId, 'thd') ? newThreadId : newId('thd')
    const ids = [...new Set([...(page ? [page.materialId] : []), ...(scope.materialIds ?? [])])]
    return jobs.start('quote/explain', async api => {
      const whole = scope.courseId ? await courses.readCourse(scope.courseId) : null
      const row = whole && scope.lessonId ? findLesson(whole, scope.lessonId) : null
      const lesson = row?.lesson ?? null
      const unit = whole && !lesson && scope.unitId ? whole.units?.find(entry => entry.id === scope.unitId) ?? null : null
      const course = whole && courseFor(whole, row?.unit ?? unit)
      const materialIds = [...new Set([...ids, ...(course?.materialIds ?? [])])].slice(0, LIMITS.materials)
      const found = await askPassages({ course, lesson, ...(unit ? { lessons: unitLessons(unit) } : {}), materialIds, question: [request, quote.text].filter(Boolean).join('\n'), page })
      const picture = await openPicture(found.open, page?.image, 'teach')
      const allowed = pagesFor(found.read, quote.text, quote.before, quote.after)
      // A course is taught in its own language; elsewhere the learner's words
      // decide, never the material's: an English page is not a wish for English.
      const language = course?.language ?? detectLanguage(request, uiLanguage())
      const written = await generateSteps(llm, {
        purpose: 'teach',
        effort: 'lowest',
        prompt: quotePrompt({
          scope: course ? [course.title, lesson?.title ?? unit?.title].filter(Boolean).join(' — ') : '',
          quote,
          question: request,
          passages: found.text,
          open: found.open ? { ...found.open, book: found.open.meta.title, picture: Boolean(picture) } : null,
          language,
          learner: await readTeaching(store, { course, materials: found.metas, said: course ? '' : quote.title ?? '', query: [request, quote.text].filter(Boolean).join('\n') }),
        }),
        images: picture ? [picture] : undefined,
        maxTokens: 6000,
        signal: api.signal,
        conceptIds: lesson?.concepts?.map(concept => concept.id) ?? [],
        onStep: step => api.push(step),
        minSteps: 1,
        clean: step => scrubStep(step, allowed),
      })
      const board = { ...written, pagesChecked: true }
      const asked = quotedQuestion(quote, request)
      const named = board.title || board.steps.flatMap(step => step.ops ?? []).find(op => op.t === 'title')?.text
      const saved = await store.updateJson(store.paths.item('assist', id), null, current => {
        const next = current ?? { id, title: text(named || asked, 60), language, materialIds: [], turns: [], createdAt: stamp() }
        next.turns = [...(next.turns ?? []), { mode: 'quote', request: asked, quote: { text: quote.text, from: quote.from }, board, at: stamp() }].slice(-THREAD_TURNS)
        next.materialIds = [...new Set([...(next.materialIds ?? []), ...materialIds])].slice(0, LIMITS.materials)
        next.updatedAt = stamp()
        return next
      })
      return { threadId: saved.id, turn: saved.turns.length - 1, board }
    }, { meta: { threadId: id, materialIds: ids } })
  }

  // What the teacher is told of the learner (readTeaching) for something of a
  // course, down to its lesson or unit, or of some materials: scope, as for
  // explainQuote. One that is gone by now leaves what holds for anything.
  async function teachingFor({ courseId, lessonId, unitId, materialIds = [] }, options) {
    const whole = courseId ? await courses.readCourse(courseId).catch(() => null) : null
    const unit = whole && (lessonId ? findLesson(whole, lessonId)?.unit : whole.units?.find(entry => entry.id === unitId))
    const metas = whole ? [] : (await Promise.all(materialIds.map(id => materialMeta(store, id).catch(() => null)))).filter(Boolean)
    return readTeaching(store, { course: whole && courseFor(whole, unit), materials: metas, ...options })
  }

  // Open answers. A "work" item (a written-out working) also gets the first
  // wrong line and its fix, for the correction at the board.
  //
  // unsure: what the grader would have to ask the learner before it could
  // settle the grade; such an answer counts for nothing. doubt takes the
  // second look at one: the teach model, thinking, settles it or asks too.
  // scope: what the question belongs to, as for explainQuote.
  async function grade({ item, response, pictureIds, language = 'zh-CN', signal, owner, scope = {}, doubt = '' }) {
    if (!item?.prompt) throw new TutorError('invalid', 'Missing question')
    const work = item.kind === 'work'
    const answer = text(response, 4000)
    if (pictureIds?.length && !work && item.kind !== 'short') throw new TutorError('invalid', 'Invalid question type')
    const asked = text(doubt, 300)
    const purpose = asked ? 'teach' : 'quick'
    const input = await answerInput(pictureIds, answer, { purpose, signal, ...owner })
    if (!answer && !input.refs) return { score: 0, verdict: 'incorrect', feedback: '', errorTag: '', misconception: false, ...(work ? { wrongStep: '', why: '', fix: '' } : {}) }
    const learner = await teachingFor({ courseId: owner?.courseId, ...scope }, { query: text(item.prompt, 2000), few: true })
    const result = await generateJson(llm, {
      purpose,
      ...(asked ? { effort: 'low' } : {}),
      ...input.attachments,
      // A question on a passage of an exam paper is as long as that.
      prompt: gradePrompt({ item: { kind: work ? 'work' : 'short', prompt: text(item.prompt, QUESTION_CHARS), answer: text(item.answer, 3000), rubric: Array.isArray(item.rubric) ? item.rubric.map(entry => text(entry, 300)) : [] }, response: answer, language, views: input.views, doubt: asked, learner, figure: item.scan?.about ? { about: text(item.scan.about, 1200) } : null }),
      maxTokens: work ? 2000 : 1400,
      signal,
      normalize: raw => {
        if (input.refs && raw?.unreadable === true) return { unreadable: true }
        const unsure = text(raw?.unsure, 300)
        const graded = normalizeGrade(unsure && raw?.score == null ? { ...raw, score: 0 } : raw, item.kind)
        if (!graded || (raw.score == null && !unsure)) throw new Error('Return a numeric score for this answer.')
        return { ...graded, misconception: raw.misconception === true, ...(unsure ? { unsure } : {}) }
      },
    })
    if (result.unreadable) throw new TutorError('answer-unread', 'Add your answer in words or use a clearer photo.')
    if (input.refs && !owner) {
      for (const ref of input.refs) await pictures.remember(ref.id, { graded: ref.seen })
      return { ...result, pictures: input.refs }
    }
    return result
  }

  // A written-out working went wrong: the teacher corrects it at the board,
  // and the correction stays with the lesson like an answer to a raised hand.
  function correct({ scope, stepIndex = 0, anchorStepId, item, response, pictureIds, grade: graded }) {
    const working = text(response, 4000)
    if (!item?.prompt || (!working && !pictureIds?.length)) throw new TutorError('invalid', 'Nothing to correct')
    const notes = graded && typeof graded === 'object' ? graded : {}
    return jobs.start('lesson/correct', async api => {
      const { course, lesson, board, language } = await scopeBoard(scope)
      const boardSoFar = board ? boardToPlainText(board, { uptoStep: Number(stepIndex) || 0, maxChars: 5000, fromEnd: true }) : ''
      const allowed = pagesFor(null, boardSoFar)
      const key = itemKey({ kind: 'check', lessonId: scope.lessonId, stepId: anchorStepId ?? board?.steps?.[stepIndex]?.id })
      const input = await answerInput(pictureIds, working, { purpose: 'quick', courseId: course?.id, key, signal: api.signal })
      const answer = await generateSteps(llm, {
        purpose: 'quick',
        ...input.attachments,
        clean: step => scrubStep(step, allowed),
        prompt: correctionPrompt({
          views: input.views,
          course,
          lesson,
          language,
          boardSoFar,
          item: { prompt: text(item.prompt, 2000), answer: text(item.answer, 3000) },
          response: working,
          learner: await readTeaching(store, { course, said: course ? '' : lesson.title, query: text(item.prompt, 2000) }),
          grade: { feedback: text(notes.feedback, 1200), wrongStep: text(notes.wrongStep, 400), why: text(notes.why, 400), fix: text(notes.fix, 400) },
        }),
        maxTokens: 4000,
        signal: api.signal,
        conceptIds: lesson?.concepts?.map(concept => concept.id) ?? [],
        onStep: step => api.push(step),
      })
      const aside = await keepAside(scope, { kind: 'correction', errorTag: text(notes.errorTag, 80), anchorStepId: anchorFor(board, stepIndex, anchorStepId), steps: answer.steps, pagesChecked: true })
      return { steps: answer.steps, aside }
    })
  }

  async function savePosition({ courseId, lessonId, stepIndex = 0 }) {
    assertId(lessonId, 'les')
    await store.updateJson(store.paths.progress(assertId(courseId, 'crs')), null, progress => {
      const value = progress ?? { courseId, lessons: {}, concepts: {}, reviews: {}, events: [] }
      value.lessons ??= {}
      const current = value.lessons[lessonId] ?? { status: 'new' }
      value.lessons[lessonId] = {
        ...current,
        status: current.status === 'done' ? 'done' : 'learning',
        stepIndex: Math.max(0, Math.min(500, Math.round(Number(stepIndex) || 0))),
        startedAt: current.startedAt ?? stamp(),
        lastAt: stamp(),
      }
      value.lastLessonId = lessonId
      return value
    })
    return { ok: true }
  }

  // Finish a lesson; adapt the course if the evidence says so. backTo: the
  // lesson the learner came from, to learn this one first (see beforeLesson).
  async function complete({ courseId, lessonId, selfRating, backTo }) {
    const { course: written, saved: course, row } = await context(courseId, lessonId)
    if (selfRating) await record({ courseId, lessonId, evidence: { kind: 'self', rating: selfRating } })
    let again = false
    const progress = await store.updateJson(store.paths.progress(courseId), null, value => {
      const next = value ?? { courseId, lessons: {}, concepts: {}, reviews: {}, events: [] }
      next.lessons ??= {}
      again = next.lessons[lessonId]?.status === 'done'
      next.lessons[lessonId] = { ...(next.lessons[lessonId] ?? {}), status: 'done', completedAt: stamp() }
      pushEvent(next, { type: 'lesson-done', lessonId, title: row.lesson.title, at: stamp() })
      return next
    })
    const states = row.lesson.concepts.map(concept => progress.concepts?.[concept.id]).filter(Boolean)
    const recommendation = recommendNext(states)
    let inserted = null
    const alreadyRemedial = row.lesson.kind === 'remedial'
    if (recommendation.action === 'remediate' && !alreadyRemedial) {
      const weak = row.lesson.concepts.filter(concept => recommendation.conceptIds.includes(concept.id))
      inserted = insertLesson(course, lessonId, {
        title: remedialTitle(written.language, weak.map(concept => concept.name), row.lesson.title),
        summary: row.lesson.summary,
        objectives: row.lesson.objectives,
        concepts: weak,
        estMinutes: Math.min(15, row.lesson.estMinutes || 12),
        kind: 'remedial',
        sources: row.lesson.sources,
        terms: row.lesson.terms,
      })
      await courses.saveCourse(course)
    }
    learner.noteLesson({ course, lesson: row.lesson, states }).catch(() => undefined)
    // The lesson they go on to (a remedial lesson just added, if any), or the
    // one they go back to, is written now, knowing how this one went. One gone
    // through again leads to the one after it, learned or not.
    // deeper: it goes deeper, as the end of a lesson that went well says.
    const back = backTo && !inserted ? findLesson(course, backTo) : null
    const onward = lessonAfter(course, lessonId, again ? null : progress)
    const following = await prefetch(course, back ?? onward).catch(() => null)
    const deeper = !back && recommendation.action === 'challenge' && following === 'challenge'
    // The questions of a paper this lesson was the last one for.
    const questions = await testPapers.leadsTo(course, progress, lessonId).catch(() => [])
    return { recommendation, inserted, deeper, next: onward?.lesson ?? null, ...(questions.length ? { questions } : {}) }
  }

  // Practice for one lesson. The first unit's comes with the course; a later
  // lecture gets practice for all its lessons at once, in the background when
  // one of them is opened (prepare) or right away when it is practised. The
  // job result maps every lesson of the lecture to its set.
  async function practice({ courseId, lessonId }) {
    const { course, row } = await context(courseId, lessonId)
    const existing = await practiceSet(course, row.lesson)
    if (existing) return { practice: existing }
    return { job: lecturePractice(course, row) }
  }

  // The practice a lesson has; null when it has none, or only what is no good
  // any more while nothing of the lesson has been answered on: what was written
  // before the outline changed what the lesson teaches, or, for a lesson not
  // begun, what goes by a method that is another one now.
  async function practiceSet(course, lesson) {
    const set = await store.readJson(store.paths.practice(course.id, lesson.id), null)
    if (!set) return null
    const same = (set.lessonMark ?? lessonMark(lesson)) === lessonMark(lesson)
    const methods = same ? await readMethods(store) : []
    if (same && marksHold(marksOf(set, course, findLesson(course, lesson.id).unit, methods), methods)) return set
    const { concepts, lessons } = await readProgress(store, course.id)
    const begun = ['learning', 'done'].includes(lessons?.[lesson.id]?.status)
    return (same && begun) || lesson.concepts.some(concept => concepts?.[concept.id]?.attempts > 0) ? set : null
  }

  // Follows the job that writes a lecture's practice, or starts one; one that
  // writes it for lessons the outline has changed since is stopped.
  function lecturePractice(course, row) {
    const key = `practice:${course.id}:${row.lecture.id}`
    const marks = row.lecture.lessons.map(lessonMark).join()
    const running = jobs.running(key)
    if (running && running.meta.lessonMarks !== marks) jobs.cancelKey(key)
    return jobs.start('lesson/practice', async api => {
      const missing = []
      for (const lesson of row.lecture.lessons) if (!(await practiceSet(course, lesson))) missing.push(lesson)
      const written = missing.length ? await courses.writeLecturePractice({ course, lecture: row.lecture, lessons: missing, signal: api.signal }) : {}
      const sets = {}
      for (const lesson of row.lecture.lessons) sets[lesson.id] = written[lesson.id] ?? await store.readJson(store.paths.practice(course.id, lesson.id), null)
      if (!Object.values(sets).some(Boolean)) throw new TutorError('bad-output', 'No practice items came back. Try again.')
      return { sets }
    }, { key, meta: { courseId: course.id, lectureId: row.lecture.id, lessonMarks: marks } })
  }

  // Opening a lesson prepares its lecture's practice in the background.
  function ensurePractice(course, row) {
    practiceSet(course, row.lesson).then(set => { if (!set) lecturePractice(course, row) }).catch(() => undefined)
  }

  // A lesson's printable handout, made on request from its board (and kept).
  async function handout({ courseId, lessonId, force = false }) {
    const { course, row } = await context(courseId, lessonId)
    if (!force) {
      const existing = await store.readJson(store.paths.handout(courseId, lessonId), null)
      if (existing) return { handout: existing }
    }
    const board = shownBoard(await store.readJson(store.paths.board(courseId, lessonId), null))
    if (!board?.steps?.length) throw new TutorError('no-board', 'The board is not written yet. Try again once its first step is up.')
    const job = jobs.start('lesson/handout', async api => {
      const taught = boardToPlainText(board, { maxChars: 12000 })
      // A handout names only the pages its board names.
      const allowed = pagesFor(null, taught)
      const made = await generateJson(llm, {
        purpose: 'teach',
        effort: 'lowest',
        prompt: handoutPrompt({ course, lesson: row.lesson, language: course.language, board: taught }),
        maxTokens: 5000,
        signal: api.signal,
        normalize: raw => scrubDeep(normalizeHandout(raw), allowed),
      })
      const saved = { ...made, title: made.title || row.lesson.title, lessonId, createdAt: stamp() }
      await store.writeJson(store.paths.handout(courseId, lessonId), saved)
      return { handout: saved }
    }, { key: `handout:${courseId}:${lessonId}`, meta: { courseId, lessonId } })
    return { job }
  }

  async function unitSheet({ courseId, unitId, force = false }) {
    const whole = await courses.readCourse(courseId)
    const unit = whole.units?.find(item => item.id === assertId(unitId, 'unt'))
    if (!unit) throw new TutorError('not-found', 'Unit not found')
    const course = courseFor(whole, unit)
    if (!force) {
      const existing = await store.readJson(store.paths.sheet(courseId, unitId), null)
      if (existing) return { sheet: shownSheet(existing) }
    }
    const job = jobs.start('unit/sheet', async api => {
      const materials = await readMaterials(store, course.materialIds ?? [])
      const outline = outlineForPrompt({ units: [unit] })
      const read = materialPassages(materials, { query: `${outline}\n${lessonQuery(unitLessons(unit))}`, maxChars: 9000, around: unitSpan(course, unit), sources: sourcesOf(unitLessons(unit)) })
      const sheet = await generateJson(llm, {
        purpose: 'teach',
        prompt: cheatsheetPrompt({ scopeTitle: `${course.title} — ${unit.title}`, outline, passages: read.text, language: course.language }),
        maxTokens: 9000,
        signal: api.signal,
        normalize: raw => checkSheet(normalizeCheatsheet(raw), { read: read.passages, all: allChunks(materials) }),
      })
      const saved = { ...sheet, title: sheet.title || unit.title, unitId, createdAt: stamp() }
      await store.writeJson(store.paths.sheet(courseId, unitId), saved)
      return { sheet: saved }
    }, { key: `sheet:${courseId}:${unitId}`, meta: { courseId, unitId } })
    return { job }
  }

  async function saveSheetLayout({ courseId, unitId, layout }) {
    const path = store.paths.sheet(assertId(courseId, 'crs'), assertId(unitId, 'unt'))
    const saved = await store.updateJson(path, null, sheet => {
      if (!sheet) throw new TutorError('not-found', 'Cheat sheet not found')
      sheet.layout = cleanLayout(layout, sheet)
      return sheet
    })
    return { sheet: saved }
  }

  async function unitOf(courseId, unitId) {
    const whole = await courses.readCourse(courseId)
    const index = whole.units?.findIndex(item => item.id === assertId(unitId, 'unt')) ?? -1
    if (index < 0) throw new TutorError('not-found', 'Unit not found')
    const unit = whole.units[index]
    const course = courseFor(whole, unit)
    const concepts = unitConcepts(unit)
    const outline = outlineForPrompt({ units: [unit] })
    // What the unit covers in the course's materials, found by its lessons
    // and concepts.
    const passages = async () => {
      const materials = await readMaterials(store, course.materialIds ?? [])
      const found = materialPassages(materials, { query: `${outline}\n${lessonQuery(unitLessons(unit))}`, maxChars: 9000, around: unitSpan(course, unit), sources: sourcesOf(unitLessons(unit)) })
      return { text: found.text, read: readPages(found.passages), metas: materials.map(({ meta }) => meta) }
    }
    return { course, unit, concepts, outline, passages, about: { title: unit.title, n: index + 1 } }
  }

  // A unit quiz as long as the unit needs (unitQuizRange), with more
  // questions on the concepts the learner is weakest on. force writes a new
  // set that asks none of the old set's questions again, whose questions get
  // new ids: answers to the old set are logged by question id and must never
  // pass for answers to the new one. A question that names no concept of the
  // unit is given the ones it mentions, so its answer counts.
  async function unitQuiz({ courseId, unitId, force = false }) {
    const { course, unit, concepts, outline, passages } = await unitOf(courseId, unitId)
    const path = store.paths.unitQuiz(courseId, unitId)
    const key = `quiz:${courseId}:${unitId}`
    // A new set still being written is the quiz to wait for, not the old one.
    const running = jobs.running(key)
    if (running) return { job: running }
    if (!force) {
      const existing = await store.readJson(path, null)
      if (existing) return { quiz: existing }
    }
    const job = jobs.start('unit/quiz', async api => {
      const range = unitQuizRange(unit)
      const previous = await store.readJson(path, null)
      const weak = weakConcepts(concepts, await readProgress(store, courseId))
      const found = await passages()
      const unspoiled = await testPapers.unspoiled(course)
      const quiz = await generateJson(llm, {
        purpose: 'teach',
        prompt: quizPrompt({ scopeTitle: `${course.title} — ${unit.title}`, outline, concepts: concepts.map(concept => `${concept.id}=${concept.name}`).join(', '), weak: weak.map(concept => `${concept.id}=${concept.name}`).join(', '), passages: found.text, earlier: earlierQuestions(previous), language: course.language, range, learner: await readTeaching(store, { course, materials: found.metas, query: outline }) }),
        maxTokens: 2000 + range.max * 500,
        signal: api.signal,
        onText: countWritten(api, '"prompt"', range.max),
        normalize: raw => {
          // Too many questions are thinned out evenly: the last lessons keep theirs.
          const items = unspoiled(inferConcepts(normalizePractice(raw, concepts, LIMITS.quizItems * 2).items, concepts))
          const set = { items: thinEvenly(items, range.max).map((item, index) => ({ ...orderOptions(scrubItem(item, found.read)), id: `i${index + 1}` })) }
          if (set.items.length < Math.max(3, Math.ceil(range.min / 2))) throw new Error(`The quiz is too short: write at least ${range.min} questions.`)
          return set
        },
      })
      const round = previous ? (previous.round ?? 1) + 1 : 1
      const items = round === 1 ? quiz.items : quiz.items.map(item => ({ ...item, id: `r${round}${item.id}` }))
      const saved = { unitId, round, items, createdAt: stamp() }
      await store.writeJson(path, saved)
      return { quiz: saved }
    }, { key, meta: { courseId, unitId } })
    return { job }
  }

  // 「练这个知识点」: DRILL_SIZE questions on one concept, written when asked,
  // pitched at the learner's mastery of it and aimed at the misconceptions
  // their answers showed, asking none of the questions on it they have met.
  // A set is kept (its questions can be checked, its mistakes go to the
  // book) and offered again until one of its questions is answered; after
  // that, or with fresh (「再来一组」), a new set is written. Its questions
  // get ids by round (r<round>i<n>): answers are logged by question id and
  // must never pass for answers to another set.
  async function conceptDrill({ courseId, conceptId, fresh = false }) {
    const whole = await courses.readCourse(courseId)
    const concept = conceptIndex(whole).get(assertId(conceptId, 'cpt'))
    const row = concept ? findLesson(whole, concept.lessonId) : null
    if (!row) throw new TutorError('not-found', 'Concept not found')
    const course = courseFor(whole, row.unit)
    const path = store.paths.drill(course.id, concept.id)
    const key = `drill:${course.id}:${concept.id}`
    const running = jobs.running(key)
    if (running) return { job: running }
    const previous = await store.readJson(path, null)
    if (!fresh && previous?.items?.length && !previous.startedAt) return { drill: shownDrill(previous, concept) }
    const job = jobs.start('concept/drill', async api => {
      const progress = await readProgress(store, course.id)
      const state = progress.concepts?.[concept.id]
      const materials = await readMaterials(store, course.materialIds ?? [])
      const found = materialPassages(materials, { query: `${concept.name}\n${lessonQuery([row.lesson])}`, maxChars: 5000, around: courseSpan(course, [row.lesson.id]), sources: sourcesOf([row.lesson]) })
      const read = readPages(found.passages)
      const met = await metQuestions(course, row, concept, previous)
      const unspoiled = await testPapers.unspoiled(course)
      const items = await generateJson(llm, {
        purpose: 'teach',
        prompt: drillPrompt({
          scopeTitle: `${course.title} — ${row.unit.title}`,
          lesson: [row.lesson.title, row.lesson.summary, ...(row.lesson.objectives ?? [])].filter(Boolean).join('\n'),
          concept,
          stage: masteryStage(state),
          misconceptions: state?.misconceptions ?? [],
          passages: found.text,
          earlier: earlierQuestions({ items: met.map(prompt => ({ prompt })) }),
          language: course.language,
          count: DRILL_SIZE,
          written: DRILL_WRITTEN,
          learner: await readTeaching(store, { course, materials: materials.map(({ meta }) => meta), query: `${concept.name}\n${lessonQuery([row.lesson])}` }),
        }),
        // Room for the model's thinking as well as the questions.
        maxTokens: 9000,
        signal: api.signal,
        onText: countWritten(api, '"prompt"', DRILL_SIZE),
        normalize: (raw, { last = false } = {}) => {
          const items = unspoiled(normalizePractice(raw, [concept], DRILL_SIZE * 2).items)
          if (items.length < DRILL_MIN) throw new Error(`Write ${DRILL_SIZE} questions on this concept.`)
          const typed = item => isWrittenKind(item.kind)
          if (!last && items.filter(typed).length < DRILL_WRITTEN) throw new Error(`At least ${DRILL_WRITTEN} of the questions must have no options: "blank", "number" or "short".`)
          return thinKeeping(items, DRILL_SIZE, typed, DRILL_WRITTEN).map(item => orderOptions(scrubItem({ ...item, conceptIds: [concept.id] }, read)))
        },
      })
      const round = (Number(previous?.round) || 0) + 1
      const saved = { conceptId: concept.id, lessonId: row.lesson.id, round, language: course.language, items: items.map((item, index) => ({ ...item, id: `r${round}i${index + 1}` })), earlier: drillHistory(previous), createdAt: stamp() }
      await store.writeJson(path, saved)
      return { drill: shownDrill(saved, concept) }
    }, { key, meta: { courseId: course.id, conceptId: concept.id } })
    return { job }
  }

  // The questions on a concept the learner has met, the latest first: the
  // set on it they last had, its lesson's practice and board checks, its
  // unit's quiz, then the sets before.
  async function metQuestions(course, row, concept, previous) {
    const on = item => Boolean(item?.prompt) && Array.isArray(item.conceptIds) && item.conceptIds.includes(concept.id)
    const practice = (await store.readJson(store.paths.practice(course.id, row.lesson.id), null))?.items ?? []
    const board = (await store.readJson(store.paths.board(course.id, row.lesson.id), null))?.steps ?? []
    const quiz = (await store.readJson(store.paths.unitQuiz(course.id, row.unit.id), null))?.items ?? []
    return [...new Set([
      ...(previous?.items ?? []).map(item => item.prompt),
      // A practice question that names no concept is on its lesson's.
      ...practice.filter(item => on(item) || !item.conceptIds?.length).map(item => item.prompt),
      ...board.map(step => step.check).filter(on).map(item => item.prompt),
      ...quiz.filter(on).map(item => item.prompt),
      ...(previous?.earlier ?? []),
    ].filter(Boolean))]
  }

  // Once one of its questions is answered, a set on a concept is used: the
  // next 「练这个知识点」 writes a new one.
  async function markDrillStarted(courseId, source) {
    const path = store.paths.drill(courseId, source.conceptId)
    const set = await store.readJson(path, null)
    if (!set || set.startedAt || !set.items?.some(entry => entry.id === source.itemId)) return
    await store.updateJson(path, null, value => (value && !value.startedAt ? { ...value, startedAt: stamp() } : value))
  }

  // A unit's flashcards: written the first time they are opened, as many as
  // the unit needs (unitCardRange), and kept with their review state.
  async function unitCards({ courseId, unitId }) {
    const { course, unit, concepts, outline, passages, about } = await unitOf(courseId, unitId)
    const path = store.paths.unitCards(courseId, unitId)
    const existing = await store.readJson(path, null)
    if (existing?.cards?.length) return { deck: existing, unit: about }
    const job = jobs.start('unit/cards', async api => {
      const range = unitCardRange(unit)
      const found = await passages()
      const cards = await generateJson(llm, {
        purpose: 'teach',
        prompt: flashcardsPrompt({ scopeTitle: `${course.title} — ${unit.title}`, outline, concepts: concepts.map(concept => concept.name).join(', '), passages: found.text, language: course.language, range }),
        maxTokens: 2000 + range.max * 250,
        signal: api.signal,
        onText: countWritten(api, '"front"', range.max),
        normalize: raw => {
          const value = thinEvenly(normalizeCards(raw, LIMITS.cards * 2), range.max).map((card, index) => ({ ...scrubCard(card, found.read), id: `c${index + 1}` }))
          if (value.length < Math.max(4, Math.ceil(range.min / 2))) throw new Error(`Too few cards: write at least ${range.min}.`)
          return value
        },
      })
      const deck = { unitId, cards, srs: {}, createdAt: stamp() }
      await store.writeJson(path, deck)
      return { deck, unit: about }
    }, { key: `cards:${courseId}:${unitId}`, meta: { courseId, unitId } })
    return { job, unit: about }
  }

  // Flashcard review across the course: the cards of every unit's deck that
  // are due again, oldest first, then the whole-course deck of versions
  // before 1.10, whose unseen cards come too since nothing else opens it now.
  async function cardSession({ courseId }) {
    const course = await courses.readCourse(courseId)
    const at = now().getTime()
    const due = []
    const fresh = []
    const take = (deck, unit) => {
      for (const card of deck?.cards ?? []) {
        const state = deck.srs?.[card.id]
        const entry = { ...card, unitId: unit?.id ?? null, unit: unit ? { title: unit.title, n: course.units.indexOf(unit) + 1 } : null }
        if (state && isDue(state, at)) due.push({ entry, dueAt: Date.parse(state.dueAt) })
        else if (!state && !unit) fresh.push(entry)
      }
    }
    for (const unit of course.units ?? []) take(await store.readJson(store.paths.unitCards(courseId, unit.id), null), unit)
    take(await store.readJson(store.paths.cards(courseId), null), null)
    return { cards: [...due.sort((a, b) => a.dueAt - b.dueAt).map(({ entry }) => entry), ...fresh] }
  }

  // unitId names a unit's deck; without it, the whole-course deck. undo: take
  // back the deck's last rating, when it was this card's.
  async function reviewCard({ courseId, unitId, cardId, grade: answer, undo = false }) {
    const path = unitId ? store.paths.unitCards(assertId(courseId, 'crs'), unitId) : store.paths.cards(assertId(courseId, 'crs'))
    const deck = await store.updateJson(path, null, value => {
      if (!value?.cards?.some(card => card.id === cardId)) throw new TutorError('not-found', 'Card not found')
      if (undo) unrateCard(value, cardId)
      else rateCard(value, cardId, answer, now().getTime())
      return value
    })
    return { srs: deck.srs?.[cardId] ?? null }
  }

  async function logEvent(courseId, event) {
    await store.updateJson(store.paths.progress(courseId), null, value => {
      const next = value ?? { courseId, lessons: {}, concepts: {}, reviews: {}, events: [] }
      pushEvent(next, { ...event, at: stamp() })
      return next
    }).catch(() => undefined)
  }

  return Object.freeze({ get, startAnyway, prepare, ask, reexplain, challenge, challengeItem, mistakeWords, explainItem, explainQuote, handout, record, takeBack, grade, correct, savePosition, complete, practice, conceptDrill, unitSheet, saveSheetLayout, unitQuiz, unitCards, cardSession, reviewCard })
}

// How the concepts of an answer stand after it: their mastery, what each
// still needs to be mastered (see masteryNeeds), and what to do next.
function standing(states, at) {
  return {
    mastery: Object.fromEntries(states.map(state => [state.id, masteryPercent(state)])),
    needs: Object.fromEntries(states.map(state => [state.id, masteryNeeds(state, at)])),
    recommendation: recommendNext(states),
  }
}

// The title of a lesson inserted to revisit weak concepts, in the course's
// language; the lesson's own title when no concept is named.
export function remedialTitle(language, names, fallback) {
  const code = String(language ?? '')
  if (code.startsWith('zh')) return `巩固：${names.join('、') || fallback}`
  if (code.startsWith('vi')) return `Ôn lại: ${names.join(', ') || fallback}`
  return `Revisit: ${names.join(', ') || fallback}`
}

// How a lesson is taught: a remedial, review or challenge lesson as its kind
// says. Any other lesson goes briskly and deeper when the learner did well on
// every concept of the lesson before it (see recommendNext), which is what
// the end of that lesson tells them; otherwise it is taught the
// usual way (undefined).
export function directiveFor(course, progress, row) {
  const kind = KIND_DIRECTIVES[row.lesson.kind]
  if (kind) return kind
  const concepts = lessonBefore(course, row.lesson.id)?.lesson.concepts ?? []
  const states = concepts.map(concept => progress?.concepts?.[concept.id])
  if (!states.length || !states.every(Boolean)) return undefined
  return recommendNext(states).action === 'challenge' ? 'challenge' : undefined
}

// The questions of the set a new one replaces, one short line each.
function earlierQuestions(set) {
  const lines = []
  let total = 0
  for (const [index, item] of (set?.items ?? []).entries()) {
    const line = `${index + 1}. ${text(item.prompt, 160).replace(/\s+/gu, ' ')}`
    total += line.length
    if (total > 6000) break
    lines.push(line)
  }
  return lines.join('\n')
}

// A set on a concept as the practice page gets it: with the concept's name
// as the course calls it now, without the questions of the sets before it.
function shownDrill(set, concept) {
  const { earlier: _earlier, ...shown } = set
  return { ...shown, conceptName: concept.name }
}

// The questions of the sets on a concept so far, the latest first, for the
// next set to keep clear of.
function drillHistory(previous) {
  return [...new Set([...(previous?.items ?? []).map(item => text(item.prompt, 200)), ...(previous?.earlier ?? [])].filter(Boolean))].slice(0, DRILL_EARLIER)
}

// The job's progress while a JSON answer streams in: how many questions or
// cards have been written so far.
function countWritten(api, field, total) {
  return fieldCounter(field, count => api.progress(Math.min(count, total), total, 'writing'))
}

const unitLessons = unit => (unit.lectures ?? []).flatMap(lecture => lecture.lessons ?? [])

// A fix of a challenged step with its pages checked (see scrubStep).
function checkedFix(fix, allowed) {
  if (fix.replace) return { ...fix, replace: scrubStep({ say: '', ops: [fix.replace] }, allowed).ops[0] ?? fix.replace }
  if (typeof fix.say === 'string') return { ...fix, say: scrubPages(fix.say, allowed) }
  if (fix.check) return { ...fix, check: scrubItem(fix.check, allowed) }
  return fix
}

// Where a unit sits in its course (see courseSpan).
function unitSpan(course, unit) {
  return courseSpan(course, unitLessons(unit).map(lesson => lesson.id))
}

function pushEvent(progress, event) {
  progress.events ??= []
  progress.events.push(event)
  if (progress.events.length > EVENTS_KEPT) progress.events.splice(0, progress.events.length - EVENTS_KEPT)
}

export function cleanLayout(layout, sheet) {
  const sectionIds = sheet.sections.map(section => section.id)
  const order = (Array.isArray(layout?.order) ? layout.order : []).filter(id => sectionIds.includes(id))
  for (const id of sectionIds) if (!order.includes(id)) order.push(id)
  const hidden = (Array.isArray(layout?.hidden) ? layout.hidden : []).filter(id => sectionIds.includes(id))
  return {
    columns: Math.min(4, Math.max(1, Math.round(Number(layout?.columns) || 3))),
    fontSize: Math.min(16, Math.max(8, Math.round(Number(layout?.fontSize) || 12))),
    highlight: layout?.highlight !== false,
    order,
    hidden,
  }
}
