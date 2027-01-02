// Course crafting and the course library: intake questionnaire → blueprint →
// revisions → confirmation (practice sets and project briefs) → ready. A 系统课
// (core/syllabus.js) goes intake → skeleton → units written out one by one →
// blueprint, and a large course is changed unit by unit.

import { orderOptions } from '../core/choice-order.js'
import { isCut } from '../core/course-cut.js'
import { courseMaterial, courseMaterialId, taughtLessons } from '../core/course-material.js'
import { exportCoursePack, importCoursePack } from '../core/coursepack.js'
import {
  blueprintOutline,
  COURSE_SCHEMA_VERSION,
  courseProgress,
  courseSpan,
  DESIGN,
  findLesson,
  flattenLessons,
  intakeSummary,
  keepConcepts,
  LIMITS,
  lessonContext,
  lessonMark,
  liftUnits,
  nextLesson,
  normalizeBlueprint,
  normalizeLesson,
  normalizePractice,
  normalizeProject,
  normalizeQuestionnaire,
  numberedOutline,
  outlineForPrompt,
  outlineOverflow,
  overflowProblem,
  text,
} from '../core/course-model.js'
import { isBrought, materialRoom, materialsFor } from '../core/course-parts.js'
import { unitSources } from '../core/coverage.js'
import { assertId, newId } from '../core/ids.js'
import { learnedNote, learnedSummary, markLearned, readChange, settleOutline } from '../core/learned.js'
import { extractJson } from '../core/json-extract.js'
import { bindBlueprint, bindSkeleton, keepSources, lessonQuery, sourceIndex, sourceRefs, sourcesOf, stripSources } from '../core/lesson-sources.js'
import { marksIn } from '../core/method-names.js'
import { mapRow } from '../core/overview.js'
import { daysBetween, toDay, weeklyPace } from '../core/planner.js'
import { lacksRequires, namedRequires } from '../core/prerequisites.js'
import { deckStatus } from '../core/srs.js'
import { fileAs, keepOwnFiling, saidFiling, sharedSubject } from '../core/subjects.js'
import { courseSkeleton, isSystemCourse, keepTicks, normalizeSkeleton, pendingUnits, skeletonFields, skeletonOf, skeletonOverflow, unitLessonCap, withPrerequisites, writtenBefore } from '../core/syllabus.js'
import { spreadPassages } from '../core/retrieval.js'
import { bindQuestions, paperOfMaterial } from '../core/test-paper-material.js'
import { cleanStyle } from '../core/teaching-style.js'
import { demands, pointsNow, pointsOf, seenBy, takeFor, unseen, unseenProblem, upgradedFields, wantsLesson } from '../core/upgrade.js'
import { introOnly } from '../core/video.js'
import { mentionedPages, readPages, scrubBlueprint, scrubDeep, scrubItem } from '../core/citations.js'
import { COURSE_MATERIALS, designFrom, emptyProgress, materialImages, materialPassages, materialsSummary, passageText, questionIdeas, readLearner, readMaterials, readProgress, readTeaching, sourcing } from './context.js'
import { dropCuts, keepCuts, readCutMetas, readCuts } from './course-material.js'
import { createFiling } from './filing.js'
import { generateJson, streamCounter, TutorError } from './generate.js'
import { waitAtMost } from './jobs.js'
import { readLearned } from './learned.js'
import { createMistakes } from './mistakes.js'
import { createPictures } from './pictures.js'
import { blueprintPrompt, bridgeLessonPrompt, detectLanguage, materialsRevisePrompt, materialsRoutePrompt, practicePrompt, projectsPrompt, questionnairePrompt, requiresPrompt, revisePrompt, reviseRoutePrompt, reworkPrompt, skeletonPrompt, skeletonRevisePrompt, unitPrompt, upgradePrompt, upgradeRoutePrompt } from './prompts.js'
import { createPaperShelf } from './test-paper-shelf.js'
import { createToc } from './toc.js'
import { addGoalExam, readUpgrade } from './upgrade.js'

const TIMELINES = ['intensive', 'balanced', 'relaxed']
const SIZES = ['auto', 'short', 'standard', 'full', 'system']
// Units of a 系统课 written out at the same time.
const UNIT_WORKERS = 3
// A course with more lessons than this is changed unit by unit, like a 系统课:
// rewriting all of it in one answer would be slow and could stop at the limit.
const LARGE_COURSE = 60
// How long removing a course waits for its cancelled jobs to stop writing.
const REMOVE_WAIT_MS = 5000
// A start no process here knows of is given up after this long: writing the
// questions, web research included, takes a few minutes at most.
const STALE_START_MS = 15 * 60_000
// How far past the time there is an outline that has to keep within it may run.
const TIME_SLACK = 1.25
// The blueprint streams: count the lessons written so far (there is no total
// yet) and, at each new lesson, repair the text so far into an outline the
// learner can watch grow.
function outlineStream(api) {
  let soFar = ''
  const counter = streamCounter('"estMinutes"', count => {
    api.progress(count, 0, 'blueprint')
    try {
      api.preview(blueprintOutline(extractJson(soFar)))
    } catch {
      // not parseable yet; the next lesson will be
    }
  })
  const onText = delta => {
    soFar += String(delta ?? '')
    counter(delta)
  }
  // An outline cut off at the limit is written again from the start.
  onText.reset = () => {
    soFar = ''
    counter.reset()
    api.preview(blueprintOutline({}))
  }
  return onText
}

// The outline of a blueprint the model wrote, checked against what a course
// holds before it is normalized (which would drop whatever is over). A new
// design goes back to the model to fit; a change to a course the learner has
// is theirs to rethink, so it is refused (outline-too-big).
function checkedOutline(said, { revising }) {
  const most = revising ? LIMITS : DESIGN
  const raw = said && typeof said === 'object' ? { ...said, units: liftUnits(said.units) } : said
  const overflow = outlineOverflow(raw?.units, most)
  if (!overflow) return revising || !Array.isArray(raw?.projects) ? raw : { ...raw, projects: raw.projects.slice(0, DESIGN.projects) }
  if (revising && overflow.total) throw new TutorError('outline-too-big', 'The change would make the course bigger than a course can be')
  throw new Error(overflowProblem(overflow, most))
}

// research: optional web research (research.js) run before the questions.
// learner: the learner service, told when a course is deleted.
// removeWaitMs: how long removing a course waits for its cancelled jobs.
export function createCourses({ store, llm, jobs, research, mistakes = createMistakes({ store }), now = () => new Date(), pictures = createPictures({ store, llm, jobs, now }), filing = createFiling({ store, llm, jobs }), learner = null, testPapers = createPaperShelf({ store, now }), removeWaitMs = REMOVE_WAIT_MS }) {
  const stamp = () => now().toISOString()

  async function readCourse(courseId) {
    const course = await store.readJson(store.paths.course(assertId(courseId, 'crs')), null)
    if (!course) throw new TutorError('not-found', 'Course not found')
    return course
  }

  // The subject the learner may have set since `course` was read is kept.
  const saveCourse = course => store.updateJson(store.paths.course(course.id), null, saved => ({ ...keepOwnFiling(course, saved), updatedAt: stamp() }))

  // A new course filed as its design says (see core/subjects.js), or, when
  // that names no subject, under the one its materials share.
  function filed(course, said, materials) {
    const subject = said.subject ?? sharedSubject(materials.map(({ meta }) => meta)) ?? said.subject
    return subject === undefined ? course : fileAs(course, { subject })
  }

  async function summary(courseId) {
    const course = await store.readJson(store.paths.course(courseId), null)
    if (!course || abandoned(course)) return null
    const progress = await readProgress(store, courseId)
    const stats = course.units ? courseProgress(course, progress) : { total: 0, done: 0, percent: 0, minutesLeft: 0 }
    const next = course.units ? nextLesson(course, progress) : null
    return {
      id: course.id,
      title: course.title || course.goal,
      subtitle: course.subtitle ?? '',
      emoji: course.emoji ?? '📘',
      status: course.status,
      language: course.language,
      level: course.level ?? '',
      progress: stats,
      units: course.units?.length ?? 0,
      next: next ? { lessonId: next.lesson.id, title: next.lesson.title, unit: next.unit.title } : null,
      updatedAt: course.updatedAt,
      createdAt: course.createdAt,
      archived: course.archived === true,
      origin: course.origin?.kind ?? 'crafted',
      filing: course.filing ?? null,
      // Joined with others: the course that stands for it now (list() adds its
      // title). Made of others: how many (host/merge.js).
      ...(course.archived && course.mergedInto ? { mergedInto: { id: course.mergedInto } } : {}),
      ...(course.origin?.kind === 'merged' ? { mergedFrom: course.origin.courses.length } : {}),
      // The 进阶版 made from it, and the course one was made from (host/
      // upgrade.js).
      ...(course.continuedIn ? { continuedIn: { id: course.continuedIn } } : {}),
      ...(course.origin?.kind === 'advanced' ? { advancedFrom: { ...course.origin.from } } : {}),
    }
  }

  async function list() {
    const ids = await store.listIds(store.paths.courses(), 'crs')
    const found = (await Promise.all(ids.map(id => summary(id).catch(() => null)))).filter(Boolean)
    const titles = new Map(found.map(row => [row.id, row.title]))
    const named = other => (other && titles.has(other.id) ? { ...other, title: titles.get(other.id) } : null)
    const rows = found.map(row => ({ ...row, ...(row.mergedInto ? { mergedInto: named(row.mergedInto) } : {}), ...(row.continuedIn ? { continuedIn: named(row.continuedIn) } : {}), ...(row.advancedFrom ? { advancedFrom: named(row.advancedFrom) ?? row.advancedFrom } : {}) }))
    return rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  }

  // Every course as 总导图 shows it, the archived ones and those still being
  // made too, in the order they were made: on a map, things keep their places.
  async function map() {
    const at = now().getTime()
    const ids = await store.listIds(store.paths.courses(), 'crs')
    const rows = await Promise.all(ids.map(async id => {
      const course = await store.readJson(store.paths.course(id), null)
      if (!course || abandoned(course)) return null
      if (course.status !== 'ready' || !course.units?.length) return mapRow(course)
      const [progress, written, book] = await Promise.all([readProgress(store, id), store.listIds(store.paths.boardsDir(id), 'les'), mistakes.entries(course)])
      return mapRow(course, { progress, written, book, now: at })
    }).map(row => row.catch(() => null)))
    return { courses: rows.filter(Boolean).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))) }
  }

  // The courses that can be used as materials (core/course-material.js), as
  // the library lists them: the ones ready to be taken, but for archived
  // ones, with how much of each was taught.
  async function asMaterials() {
    const ids = await store.listIds(store.paths.courses(), 'crs')
    const rows = await Promise.all(ids.map(async id => {
      const course = await store.readJson(store.paths.course(id), null)
      if (course?.status !== 'ready' || course.archived || !course.units?.length) return null
      const [progress, written] = await Promise.all([readProgress(store, id), store.listIds(store.paths.boardsDir(id), 'les')])
      return { ...courseMaterial(course, { taught: taughtLessons(course, progress, written).length }), updatedAt: course.updatedAt }
    }).map(row => row.catch(() => null)))
    // cuts: the parts of courses that were picked as materials so far
    // (core/course-cut.js), for what uses them to name them.
    return { courses: rows.filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))), cuts: await readCutMetas(store) }
  }

  // The materials that what was picked of some courses is (see keepCuts).
  async function pickParts({ picks }) {
    const materials = await keepCuts(store, picks)
    if (!materials.length) throw new TutorError('not-found', 'Nothing of what was picked is there any more')
    return { materials }
  }

  // The courses the library's materials are used by (drafts and archived
  // courses too), each with its materials, most recently changed first: a
  // material about to be deleted is named with them. A course that uses a part
  // of another one uses that one.
  async function materialUsage() {
    const [ids, cuts] = await Promise.all([store.listIds(store.paths.courses(), 'crs'), readCuts(store)])
    const courses = (await Promise.all(ids.map(id => store.readJson(store.paths.course(id), null).catch(() => null))))
      .filter(course => course?.materialIds?.length && !abandoned(course))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    const whole = id => (isCut(id) && cuts[id] ? courseMaterialId(cuts[id].courseId) : id)
    return { courses: courses.map(course => ({ id: course.id, title: course.title || course.goal || '', materialIds: [...new Set([...course.materialIds, ...course.materialIds.map(whole)])] })) }
  }

  async function get({ courseId }) {
    const course = await readCourse(courseId)
    if (abandoned(course)) throw new TutorError('not-found', 'Course not found')
    const [progress, intake, proposal] = await Promise.all([readProgress(store, courseId), store.readJson(store.paths.intake(courseId), null), store.readJson(store.paths.proposal(courseId), null)])
    const boards = new Set(await store.listIds(store.paths.boardsDir(courseId), 'les'))
    const practice = new Set(await store.listIds(store.paths.practiceDir(courseId), 'les'))
    const sheets = new Set(await store.listIds(store.paths.sheetsDir(courseId), 'unt'))
    const upgrade = course.status === 'ready' ? await readUpgrade(store, course) : null
    return {
      course,
      // The course is being taken on to a new goal: what that demands, and how
      // the learner stands on it.
      ...(upgrade ? { upgrade } : {}),
      progress,
      // The mistake book as the course page lists it.
      mistakes: course.status === 'ready' ? await mistakes.list(course) : [],
      intake,
      proposal: proposal?.blueprint?.units ? await asOfNow(course, proposal) : proposal,
      jobs: {
        questions: jobs.running(`questions:${courseId}`),
        blueprint: jobs.running(`blueprint:${courseId}`),
        confirm: jobs.running(`confirm:${courseId}`),
      },
      ready: {
        boards: [...boards],
        practice: [...practice],
        sheets: [...sheets],
        cards: await cardsReady(course),
      },
    }
  }

  // A proposed change to an outline as it would be applied now (see
  // core/learned.js settleOutline). learned: what the learner has begun of the
  // course and has yet to get, for the preview. Of an upgrade also how they
  // stand on what the goal demands, and the lessons that see to it.
  async function asOfNow(course, proposal) {
    const { progress, learned } = await readLearned(store, course)
    const blueprint = settleOutline(course, proposal, learned)
    const there = new Set(flattenLessons(blueprint).map(({ lesson }) => lesson.id))
    const upgrade = proposal.upgrade ? { ...proposal.upgrade, points: pointsNow(course, proposal.upgrade, { learned, progress }).map(point => ({ ...point, seen: point.seen.filter(id => there.has(id)) })) } : null
    return { ...proposal, blueprint, learned: learnedSummary(progress, learned), ...(upgrade ? { upgrade } : {}) }
  }

  // Each unit's flashcard deck at a glance, how many cards the whole-course
  // deck of versions before 1.10 has (old), and how many cards the course's
  // flashcard review holds: due cards of every deck, and the unseen ones of
  // that old deck (see lessons.cardSession).
  async function cardsReady(course) {
    const at = now().getTime()
    const units = {}
    let review = 0
    for (const unitId of await store.listIds(store.paths.unitCardsDir(course.id), 'unt')) {
      if (!course.units?.some(unit => unit.id === unitId)) continue
      const status = deckStatus(await store.readJson(store.paths.unitCards(course.id, unitId), null), at)
      if (!status.total) continue
      units[unitId] = status
      review += status.due
    }
    const old = deckStatus(await store.readJson(store.paths.cards(course.id), null), at)
    return { units, old: old.total, review: review + old.due + old.fresh, decks: Object.keys(units).length + (old.total ? 1 : 0) }
  }

  // Step 1: create the draft and ask the intake questions (unless quick).
  // The draft shows in the course list at once, marked `starting`; a start
  // that fails or is cancelled before its questions are written leaves none.
  function startCraft({ goal, materialIds = [], quick = false, language, web = false }) {
    const cleanGoal = text(goal, 2000)
    if (!cleanGoal && !materialIds.length) throw new TutorError('empty-goal', 'Tell me what you want to learn')
    const ids = [...new Set(materialIds)].filter(id => /^mat_[a-z0-9]+$/u.test(id)).slice(0, COURSE_MATERIALS)
    const courseId = newId('crs')
    return jobs.start('craft/start', async api => {
      api.progress(0, quick ? 1 : 2, 'questions')
      const materials = await readMaterials(store, ids)
      const draft = {
        id: courseId,
        schemaVersion: COURSE_SCHEMA_VERSION,
        status: 'intake',
        goal: cleanGoal || materials.map(item => (introOnly(item.meta) ? '' : item.meta.brief?.suggestedGoal) || item.meta.title).join('; '),
        language: language || detectLanguage(`${cleanGoal} ${materials.map(item => item.meta.title).join(' ')}`),
        materialIds: ids,
        createdAt: stamp(),
      }
      await saveCourse({ ...draft, starting: true })
      try {
        // Look the subject up first, so the questions and the blueprint can use it.
        let found = null
        if (web && research) {
          api.progress(0, quick ? 1 : 2, 'research')
          found = await research.run({ goal: draft.goal, language: draft.language, signal: api.signal })
          api.progress(0, quick ? 1 : 2, 'questions')
        }
        let questionnaire = null
        if (!quick) {
          const profile = await readLearner(store, draft.id)
          questionnaire = await generateJson(llm, {
            purpose: 'teach',
            prompt: questionnairePrompt({ goal: draft.goal, language: draft.language, materialsSummary: materialsSummary(materials), profile, sources: found?.sources }),
            maxTokens: 3000,
            signal: api.signal,
            normalize: raw => {
              const value = normalizeQuestionnaire(raw)
              if (!value.questions.length) throw new Error('no questions')
              return value
            },
          })
        }
        api.signal.throwIfAborted()
        if (questionnaire || found) await store.writeJson(store.paths.intake(courseId), { questionnaire, answers: {}, ...(found ? { research: found } : {}), at: stamp() })
        await saveCourse(draft)
        if (!quick) api.progress(1, 2, 'questions')
        return { courseId, questionnaire, research: found }
      } catch (error) {
        await store.removeDir(store.paths.courseDir(courseId)).catch(() => undefined)
        throw error
      }
    }, { key: `questions:${courseId}`, meta: { courseId } })
  }

  // A draft whose start ended without its questions is gone, and its folder
  // is removed: at once when this process ran the start (it failed or was
  // cancelled), else once it is STALE_START_MS old (DSH quit meanwhile). A
  // younger one may be another DSH process's start, writing its questions
  // into the same data folder.
  function abandoned(course) {
    if (!course?.starting) return false
    const ended = jobs.ended(`questions:${course.id}`)
    if (ended === false) return false
    if (ended === null && now().getTime() - Date.parse(course.createdAt) < STALE_START_MS) return false
    store.removeDir(store.paths.courseDir(course.id)).catch(() => undefined)
    return true
  }

  // Step 2: answers → blueprint.
  function submitIntake({ courseId, answers = {}, timeline = 'balanced', size = 'auto', weeklyMinutes, deadline }) {
    assertId(courseId, 'crs')
    return jobs.start('craft/blueprint', async api => {
      const course = await readCourse(courseId)
      const intake = (await store.readJson(store.paths.intake(courseId), null)) ?? { questionnaire: null, answers: {} }
      const cleanAnswers = sanitizeAnswers(intake.questionnaire, answers)
      await store.writeJson(store.paths.intake(courseId), { ...intake, answers: cleanAnswers, at: stamp() })
      if (course.materialIds?.length) api.progress(0, 0, 'materials')
      const materials = await readMaterials(store, course.materialIds ?? [])
      const profile = await readLearner(store, course.id)
      const settings = {
        timeline: TIMELINES.includes(timeline) ? timeline : 'balanced',
        size: SIZES.includes(size) ? size : 'auto',
        weeklyMinutes: weeklyPace(weeklyMinutes),
        deadline: /^\d{4}-\d{2}-\d{2}$/u.test(String(deadline ?? '')) ? deadline : null,
      }
      // A 系统课 is set out as a skeleton of units first.
      if (settings.size === 'system') return designSkeleton(api, { course, intake, answers: cleanAnswers, materials, profile, settings })
      api.progress(0, 0, 'blueprint')
      // Lessons name the contents entries of the materials they teach from.
      const plan = sourcing(materials, course.language)
      const index = sourceIndex(materials)
      const summaryText = materialsSummary(materials, { refs: plan.refs })
      // The outline names only pages the materials' contents list.
      const listed = new Set(mentionedPages(summaryText))
      const own = await filing.own()
      const { said, ...blueprint } = await generateJson(llm, {
        purpose: 'teach',
        prompt: blueprintPrompt({
          goal: course.goal,
          language: course.language,
          intake: intakeSummary(intake.questionnaire, cleanAnswers),
          materialsSummary: summaryText,
          profile,
          timeline: settings.timeline,
          size: settings.size,
          weeklyMinutes: settings.weeklyMinutes,
          hours: hoursUntil(settings, now()),
          sources: intake.research?.sources,
          sourcing: plan,
          own,
          questions: questionIdeas(materials),
        }),
        images: llm.supportsImages?.('teach') ? await materialImages(store, materials) : undefined,
        maxTokens: 16000,
        whole: true,
        signal: api.signal,
        onText: outlineStream(api),
        normalize: raw => ({
          ...scrubBlueprint(attachProjectUnits(raw, normalizeBlueprint(bindBlueprint(checkedOutline(raw, { revising: false }), index), { language: course.language })), listed),
          said: saidFiling(raw, { known: own }),
        }),
      })
      // The sources the design leaned on stay with the course, for the course page.
      const sources = intake.research?.sources ?? []
      bindQuestions(blueprint.units, materials.map(({ meta }) => meta))
      const next = filed({ ...course, ...blueprint, language: course.language, status: 'blueprint', settings, ...(sources.length ? { sources } : {}) }, said, materials)
      await saveCourse(next)
      return { course: next }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // ── 系统课 ──────────────────────────────────────────────────────────────

  // Step 2 of a 系统课: answers → a skeleton of units, read against the
  // syllabi and textbook contents the research found (read in full here).
  async function designSkeleton(api, { course, intake, answers, materials, profile, settings }) {
    const sources = intake.research?.sources ?? []
    let pages = []
    if (sources.length && research?.pages) {
      api.progress(0, 0, 'reading')
      pages = await research.pages({ sources, signal: api.signal })
    }
    api.progress(0, 0, 'skeleton')
    // Units name the contents entries of the materials they cover.
    const { plan, index } = designFrom(materials, course.language)
    const own = await filing.own()
    const { said, ...skeleton } = await generateJson(llm, {
      purpose: 'teach',
      prompt: skeletonPrompt({
        goal: course.goal,
        language: course.language,
        intake: intakeSummary(intake.questionnaire, answers),
        materialsSummary: materialsSummary(materials, { refs: plan.refs }),
        profile,
        sources,
        pages,
        weeklyMinutes: settings.weeklyMinutes,
        deadline: settings.deadline,
        sourcing: plan,
        own,
      }),
      images: llm.supportsImages?.('teach') ? await materialImages(store, materials) : undefined,
      maxTokens: 12000,
      whole: true,
      signal: api.signal,
      onText: streamCounter('"lessons"', count => api.progress(count, 0, 'skeleton')),
      normalize: raw => {
        const value = normalizeSkeleton(bindSkeleton(raw, index), { language: course.language })
        const over = skeletonOverflow(value)
        if (over) throw new Error(`The skeleton plans ${over.lessons} lessons in ${over.units} units, and a course is planned with at most ${DESIGN.lessons} lessons in ${DESIGN.units} units (a prerequisite unit included). Plan within that.`)
        return { ...value, said: saidFiling(raw, { known: own }) }
      },
    })
    const next = filed({
      ...course,
      ...skeletonFields(skeleton),
      language: course.language,
      scope: 'system',
      units: [],
      status: 'skeleton',
      settings,
      ...(sources.length ? { sources } : {}),
      ...(pages.length ? { pages: pages.map(page => ({ url: page.url, title: page.title })) } : {}),
    }, said, materials)
    await saveCourse(next)
    return { course: next }
  }

  // A skeleton is the learner's to change until its units are written out.
  async function skeletonCourse(courseId) {
    const course = await readCourse(courseId)
    if (course.status !== 'skeleton' || !course.skeleton) throw new TutorError('no-skeleton', 'This course has no skeleton to change')
    if (course.units?.length) throw new TutorError('skeleton-locked', 'Its units are being written out, so the skeleton is fixed now')
    return course
  }

  // Edits on the skeleton page: titles, units and their lesson counts, and
  // what the learner ticked as known.
  async function saveSkeleton({ courseId, skeleton }) {
    const course = await skeletonCourse(courseId)
    let normalized
    try {
      normalized = normalizeSkeleton({ ...skeleton, projects: skeleton?.projects ?? course.projects }, { language: course.language })
    } catch {
      throw new TutorError('invalid', 'A skeleton needs at least one unit')
    }
    if (skeletonOverflow(normalized)) throw new TutorError('skeleton-too-big', 'The skeleton plans more than a course can hold')
    const next = { ...course, ...skeletonFields(normalized), language: course.language }
    await saveCourse(next)
    return { course: next }
  }

  // A change to the skeleton in words, proposed for the learner to apply.
  function reviseSkeleton({ courseId, instruction }) {
    const request = text(instruction, 1500)
    if (!request) throw new TutorError('empty-change', 'Describe the change you want')
    return jobs.start('craft/revise', async api => {
      const course = await skeletonCourse(courseId)
      api.progress(0, 0, 'skeleton')
      const current = courseSkeleton(course)
      const { plan, index, summary: contents } = designFrom(await readMaterials(store, course.materialIds ?? []), course.language)
      // The model reads and names what a unit covers by reference.
      const shown = { ...current, units: current.units.map(({ sources, ...unit }) => ({ ...unit, ...(plan.refs ? { src: sourceRefs(sources, index) } : {}) })) }
      const revised = await generateJson(llm, {
        purpose: 'teach',
        prompt: skeletonRevisePrompt({ skeleton: shown, instruction: request, language: course.language, materials: contents }),
        maxTokens: 8000,
        whole: true,
        signal: api.signal,
        normalize: raw => {
          const value = keepTicks(current, normalizeSkeleton({ ...bindSkeleton(raw, index, current), projects: raw?.projects ?? current.projects }, { language: course.language }))
          if (skeletonOverflow(value)) throw new TutorError('skeleton-too-big', 'The change would plan more than a course can hold')
          return value
        },
      })
      const proposal = { instruction: request, at: stamp(), skeleton: revised }
      await store.writeJson(store.paths.proposal(courseId), proposal)
      return { course, proposal }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // Step 3 of a 系统课: each unit of the skeleton written out on its own, a
  // few at a time, each saved as soon as it is written. A stop (cancelled, or
  // a unit that failed) keeps what is written; starting again writes the
  // rest. The skeleton is fixed from the first unit on, with the 先修 unit
  // first when the learner unticked something.
  function expand({ courseId }) {
    assertId(courseId, 'crs')
    return jobs.start('craft/expand', async api => {
      let course = await readCourse(courseId)
      if (course.status !== 'skeleton' || !course.skeleton) throw new TutorError('no-skeleton', 'This course has no skeleton to write out')
      if (!course.units?.length) {
        if (skeletonOverflow(courseSkeleton(course))) throw new TutorError('skeleton-too-big', 'The skeleton plans more than a course can hold')
        course = { ...course, skeleton: { units: withPrerequisites(courseSkeleton(course)).units }, units: [] }
        await saveCourse(course)
      }
      const design = designFrom(await readMaterials(store, course.materialIds ?? []), course.language)
      const total = course.skeleton.units.length
      const queue = pendingUnits(course)
      let done = total - queue.length
      const show = current => {
        api.progress(done, total, 'expand')
        api.preview(blueprintOutline({ title: current.title, units: current.units }))
      }
      show(course)
      let saving = Promise.resolve()
      let failure = null
      const worker = async () => {
        while (queue.length && !failure) {
          api.signal.throwIfAborted()
          const unit = queue.shift()
          try {
            const { unit: written } = await writeUnit({ course: await readCourse(courseId), unit, design, signal: api.signal })
            saving = saving.then(async () => {
              const current = await readCourse(courseId)
              const order = current.skeleton.units.map(entry => entry.id)
              current.units = [...(current.units ?? []).filter(entry => entry.id !== written.id), written].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
              await saveCourse(current)
              done += 1
              show(current)
            })
            await saving
          } catch (error) {
            if (api.signal.aborted) throw error
            failure ??= error
          }
        }
      }
      await Promise.all(Array.from({ length: Math.max(1, Math.min(UNIT_WORKERS, queue.length)) }, worker))
      await saving
      if (failure) throw failure
      // Every unit is written: the course is an outline to edit and confirm.
      const next = { ...(await readCourse(courseId)), status: 'blueprint' }
      await saveCourse(next)
      return { course: next }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // One unit of `course` (its skeleton has the unit) written out, or written
  // again: `current` holds its lessons as they are and `change` what to
  // change, for a revision. design: the materials (see designFrom): the
  // chapters the unit covers are shown with their whole contents. cap: the
  // most lessons it may have. passages: from materials that join the course
  // with the change. was: the unit as it is, whose lessons the learner has
  // begun (learned) stay; removable: whether the change can ask for one of
  // them to go. plan: see planUpgrade, with the points of the new goal this
  // unit is to see to. Returns { unit, removed, deeper, sees }: the normalized
  // unit, with the skeleton unit's id, for a unit rewritten what readChange
  // says, and which of its lessons see to which points.
  async function writeUnit({ course, unit, design, signal, current, change, passages, cap, was, learned = new Map(), removable = true, plan = null }) {
    const skeleton = { units: course.skeleton?.units?.length ? course.skeleton.units : skeletonOf(course).units }
    const unitIndex = skeleton.units.findIndex(entry => entry.id === unit.id)
    const most = cap ?? unitLessonCap(course, unit.id)
    const known = (course.assumed ?? []).filter(item => item.known !== false).map(item => item.name)
    const own = (unit.sources ?? []).filter(source => design.materials.some(({ meta }) => meta.id === source.materialId && meta.outline?.entries?.length))
    const materials = own.length ? materialsSummary(design.materials, { refs: true, own }) : design.summary
    const listed = new Set([...design.listed, ...(own.length ? mentionedPages(materials) : []), ...mentionedPages(passages)])
    const begun = Boolean(was) && flattenLessons({ units: [was] }).some(({ lesson }) => learned.has(lesson.id))
    return generateJson(llm, {
      purpose: 'teach',
      prompt: unitPrompt({ course, skeleton, unitIndex, known, written: writtenBefore(course, unit.id), cap: most, current, change, passages, sourcing: design.plan, materials, own: own.length > 0, learned: begun, removable, points: (plan?.points ?? []).map(point => plan.wanted.lines.get(point.id)).join('\n'), language: course.language }),
      maxTokens: 12000,
      whole: true,
      signal,
      normalize: (raw, { last = false } = {}) => {
        const said = { id: unit.id, title: unit.title, summary: unit.summary, objectives: unit.objectives, prerequisite: unit.prerequisite === true, lectures: Array.isArray(raw?.lectures) ? raw.lectures : [] }
        const read = was ? readChange({ units: [said], removed: raw?.removed }, [was], learned, { last, removable, language: course.language }) : { units: [said], removed: [], deeper: {} }
        const { units: shaped, sees } = plan ? takeFor(read.units, plan.wanted.refs) : { units: read.units }
        const overflow = outlineOverflow(shaped)
        if (overflow?.crowded?.length) throw new Error(overflowProblem(overflow))
        const lessons = shaped[0].lectures.reduce((sum, lecture) => sum + (Array.isArray(lecture?.lessons) ? lecture.lessons.length : 0), 0)
        if (!lessons) throw new Error('No lessons came back: write the unit\'s lectures and lessons.')
        if (lessons > most) throw new Error(`The unit has ${lessons} lessons; write it in at most ${most}.`)
        const written = scrubBlueprint(normalizeBlueprint(bindBlueprint({ units: shaped }, design.index), { language: course.language }), listed)
        bindQuestions(written.units, design.materials.map(({ meta }) => meta))
        const missing = plan && !last ? unseen(plan.points, written, { sees, learned }) : []
        if (missing.length) throw new Error(unseenProblem(missing, plan.wanted.refs))
        return { unit: written.units[0], removed: read.removed, deeper: read.deeper, sees }
      },
    })
  }

  // Excerpts of materials that join a course, 9,000 characters in all: fewer
  // of each (200 characters at least) when many share the room. The words
  // about a video stand in the summary already.
  function excerptsOf(added) {
    const readable = added.filter(item => item.chunks.length && !introOnly(item.meta))
    const share = Math.floor(9000 / Math.max(1, readable.length))
    const samples = Math.max(2, Math.min(8, Math.floor(share / 200)))
    return passageText(readable.map(({ meta, chunks }) => ({ meta, passages: spreadPassages(chunks, { maxChars: share, samples }) })))
  }

  // A change in words to a 系统课 or a large course, or materials that join it
  // (added), or a new goal (plan, see planUpgrade): the teacher first says
  // which units it touches, then only those are written again (or added), and
  // the rest is kept as it is. The result is a proposal, as for any revision.
  async function reviseByUnits(api, course, request, added = [], questions = null, plan = null) {
    api.progress(0, 0, 'blueprint')
    const { learned } = await readLearned(store, course)
    const begun = learned.size > 0
    const toCome = unit => unit.lectures.flatMap(lecture => lecture.lessons).filter(lesson => !learned.has(lesson.id)).reduce((sum, lesson) => sum + (lesson.estMinutes || 15), 0)
    const outline = course.units.map((unit, index) => `${index}: ${unit.title}${unit.prerequisite ? ' (prerequisites)' : ''}${plan ? ` (${toCome(unit)} minutes still to come)` : ''} — ${unit.lectures.flatMap(lecture => lecture.lessons).map(lesson => `${lesson.title}${learnedNote(learned, lesson)}`).join('; ')}`).join('\n')
    const known = await readMaterials(store, course.materialIds ?? [])
    let design = designFrom([...known, ...added], course.language)
    const { refs } = sourcing(added, course.language)
    const route = await generateJson(llm, {
      purpose: 'teach',
      prompt: plan
        ? upgradeRoutePrompt({ course, outline, goal: plan.upgrade.goal, was: course.goal, points: plan.wanted, materials: design.summary, hours: plan.hours, fit: plan.fit, learned: begun, language: course.language })
        : added.length
        ? materialsRoutePrompt({ outline, materials: materialsSummary(added, { refs, offset: known.length }), passages: excerptsOf(added), instruction: request, language: course.language, refs, learned: begun })
        : reviseRoutePrompt({ course, outline, instruction: request, language: course.language, materials: design.summary, learned: begun }),
      images: added.length && !plan && llm.supportsImages?.('teach') ? await materialImages(store, added) : undefined,
      maxTokens: plan ? 5000 : 3000,
      signal: api.signal,
      normalize: (raw, { last = false } = {}) => {
        const value = routeOf(raw, course.units.length, design.index, plan?.wanted.refs)
        if (!plan) return value
        // A new unit is for something the goal demands, and for nothing else.
        value.add = value.add.filter(({ points }) => points.length)
        // What is known stays where it is, whatever the plan makes of its unit.
        value.remove = value.remove.filter(index => flattenLessons({ units: [course.units[index]] }).every(({ lesson }) => !learned.has(lesson.id)))
        const said = new Set([...value.units, ...value.add].flatMap(entry => entry.points))
        const gone = new Set(value.remove.flatMap(index => flattenLessons({ units: [course.units[index]] })).map(({ lesson }) => lesson.id))
        const left = plan.fit ? pointsOf(raw?.left, plan.wanted.refs).filter(id => !said.has(id)) : []
        const missing = plan.points.filter(point => wantsLesson(point) && !said.has(point.id) && !left.includes(point.id) && !seenBy(point, course, { learned }).some(id => !gone.has(id)))
        if (missing.length && !last) throw new Error(`No unit sees to ${missing.map(point => plan.wanted.lines.get(point.id)).join('; ')}. Name each number in the "for" of one unit, an existing one or a new one${plan.fit ? ', or in "left" when there is no time for it' : ''}.`)
        return { ...value, left }
      },
    })
    // Of more materials than are read at once (a merged course has those of
    // several), the units to write come with their own.
    if (course.materialIds?.length > COURSE_MATERIALS) {
      const named = route.add.flatMap(({ unit }) => (unit.sources ?? []).map(source => source.materialId)).filter(id => course.materialIds.includes(id))
      const wanted = [...new Set([...named, ...materialsFor(course, route.units.map(entry => course.units[entry.index]))])]
      design = designFrom([...await readMaterials(store, wanted), ...added], course.language)
    }
    const metas = design.materials.map(({ meta }) => meta)
    const taken = new Map(route.units.map(entry => [entry.index, entry.sources]))
    const derived = skeletonOf(course)
    derived.units = derived.units.map((unit, index) => ({ ...unit, sources: [...unitSources(course, course.units[index], metas), ...(taken.get(index) ?? [])] }))
    // Materials that join a course take nothing away from it.
    const removed = new Set(added.length && !plan ? [] : route.remove)
    const pointsIn = new Map([...route.units.map(entry => [course.units[entry.index].id, entry.points]), ...route.add.map(entry => [entry.unit.id, entry.points])])
    const planFor = unit => (plan ? { ...plan, points: plan.points.filter(point => pointsIn.get(unit.id)?.includes(point.id)) } : null)
    // The skeleton after the change: units kept, with the new ones in place.
    const planned = []
    derived.units.forEach((unit, index) => {
      if (index === 0) planned.push(...route.add.filter(entry => entry.after < 0).map(entry => entry.unit))
      if (!removed.has(index)) planned.push(unit)
      planned.push(...route.add.filter(entry => entry.after === index).map(entry => entry.unit))
    })
    const rewrite = new Map(route.units.filter(entry => !removed.has(entry.index)).map(entry => [course.units[entry.index].id, entry.change]))
    const fresh = new Set(route.add.map(entry => entry.unit.id))
    // What the course is from now on, when that changes: its units and lessons
    // are written for the learners it names.
    const working = { ...course, ...(added.length && !plan ? {} : route.course), skeleton: { units: planned }, units: course.units.filter((unit, index) => !removed.has(index)) }
    // Pages the units name already stay as they are.
    for (const page of mentionedPages(JSON.stringify(stripSources(course.units)))) design.listed.add(page)
    const targets = planned.filter(unit => rewrite.has(unit.id) || fresh.has(unit.id))
    let done = 0
    api.progress(done, targets.length, 'blueprint')
    const rewritten = new Map()
    // The lessons begun that go, with a unit or out of one, and those the new
    // ones go on from.
    const left = [...removed].flatMap(index => flattenLessons({ units: [course.units[index]] })).map(({ lesson }) => lesson.id).filter(id => learned.has(id))
    const deeper = {}
    const sees = {}
    const queue = [...targets]
    const room = LIMITS.lecturesPerUnit * LIMITS.lessonsPerLecture
    const worker = async () => {
      while (queue.length) {
        api.signal.throwIfAborted()
        const unit = queue.shift()
        const existing = working.units.find(entry => entry.id === unit.id)
        const others = working.units.filter(entry => entry.id !== unit.id).reduce((sum, entry) => sum + entry.lectures.reduce((count, lecture) => count + lecture.lessons.length, 0), 0) + planned.filter(entry => fresh.has(entry.id) && entry.id !== unit.id).reduce((sum, entry) => sum + entry.lessons, 0)
        const cap = existing ? Math.max(1, Math.min(room, LIMITS.lessons - others)) : undefined
        const current = existing ? JSON.stringify(markLearned(stripSources([existing]), learned)[0].lectures.map(lecture => ({ title: lecture.title, lessons: lecture.lessons.map(lesson => ({ id: lesson.id, title: lesson.title, summary: lesson.summary, objectives: lesson.objectives, concepts: lesson.concepts.map(concept => concept.name), requires: lesson.requires ?? [], estMinutes: lesson.estMinutes, depth: lesson.depth, learned: lesson.learned, shaky: lesson.shaky })) }))) : undefined
        const change = rewrite.get(unit.id)
        const passages = added.length ? materialPassages(added, { query: [change, unit.title, unit.summary, ...unit.points].filter(Boolean).join('\n'), maxChars: 6000, sources: unit.sources }).text : ''
        const written = await writeUnit({ course: working, unit, design, signal: api.signal, current, change, passages, cap, was: existing, learned, removable: !added.length && !plan, plan: planFor(unit) })
        rewritten.set(unit.id, written.unit)
        left.push(...written.removed)
        Object.assign(deeper, written.deeper)
        Object.assign(sees, written.sees)
        done += 1
        api.progress(done, targets.length, 'blueprint')
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, Math.min(UNIT_WORKERS, queue.length)) }, worker))
    const units = planned.map(unit => rewritten.get(unit.id) ?? working.units.find(entry => entry.id === unit.id)).filter(Boolean)
    const blueprint = { title: working.title, subtitle: working.subtitle, emoji: course.emoji, summary: working.summary, level: working.level, units, projects: course.projects, ...(isSystemCourse(course) ? { scope: 'system', assumed: course.assumed ?? [] } : {}) }
    const overflow = outlineOverflow(units)
    if (overflow?.total) throw new TutorError('outline-too-big', 'The change would make the course bigger than a course can be')
    const proposal = await propose(course, { ...(questions ? { questions } : { instruction: request }), ...(added.length ? { materials: added.map(({ meta }) => ({ id: meta.id, title: meta.title })) } : {}), blueprint: normalizeBlueprint(blueprint, { language: course.language }) }, { learned, removed: left, deeper, sees, plan, left: route.left })
    return { course, proposal }
  }

  // 按新目标升级 (host/upgrade.js): the outline changed for what a new goal
  // demands and the learner still has to learn, proposed like any change.
  // upgrade: as it is kept, with the points (core/upgrade.js). fit: whether it
  // has to keep within the time there is, with what that leaves out listed.
  // plan, for what is written here: { upgrade, points: with how the learner
  // stands on them, wanted: what the prompts say of them, hours, fit }.
  async function planUpgrade(api, courseId, upgrade, { fit = false } = {}) {
    const course = await readCourse(courseId)
    const known = course.materialIds ?? []
    const added = await readMaterials(store, (upgrade.materials ?? []).map(({ id }) => id).filter(id => !known.includes(id)))
    const { learned, progress } = await readLearned(store, course)
    const points = pointsNow(course, upgrade, { learned, progress })
    const large = isSystemCourse(course) || flattenLessons(course).length > LARGE_COURSE
    const wanted = demands(course, points, { ids: true })
    if (!wanted.refs.size) throw new TutorError('upgrade-nothing', 'There is nothing left to learn for this goal')
    const hours = hoursUntil(upgrade, now())
    const plan = { upgrade, points, wanted, hours, fit: fit && hours !== null }
    if (large) return (await reviseByUnits(api, course, '', added, null, plan)).proposal
    const current = { title: course.title, subtitle: course.subtitle, emoji: course.emoji, summary: course.summary, level: course.level, units: markLearned(stripSources(course.units), learned), projects: course.projects }
    const design = designFrom([...await readMaterials(store, known), ...added], course.language)
    const listed = new Set([...design.listed, ...mentionedPages(JSON.stringify(current))])
    api.progress(0, 0, 'blueprint')
    const read = readRevision(course, { learned, index: design.index, listed, removable: false, plan })
    const { blueprint, removed, deeper, sees, left } = await generateJson(llm, {
      purpose: 'teach',
      prompt: upgradePrompt({ blueprint: current, goal: upgrade.goal, was: course.goal, points: wanted, materials: design.summary, sourcing: design.plan, hours, fit: plan.fit, learned: learned.size > 0, language: course.language }),
      maxTokens: 16000,
      whole: true,
      signal: api.signal,
      onText: streamCounter('"estMinutes"', count => api.progress(count, 0, 'blueprint')),
      normalize: (raw, options) => {
        const value = read(raw, options)
        if (!options?.last) checkUpgrade(value, { plan, learned, progress })
        return value
      },
    })
    return propose(course, { ...(added.length ? { materials: added.map(({ meta }) => ({ id: meta.id, title: meta.title })) } : {}), blueprint }, { learned, removed, deeper, sees, plan, left })
  }

  // Whether an outline does what an upgrade is for: every point that wants a
  // lesson has one, and, where that was asked, what is to be learned fits into
  // the time there is.
  function checkUpgrade({ blueprint, sees, left }, { plan, learned, progress }) {
    const missing = unseen(plan.points, blueprint, { sees, learned, left })
    if (missing.length) throw new Error(unseenProblem(missing, plan.wanted.refs, { fits: plan.fit }))
    if (!plan.fit) return
    const { minutesLeft } = courseProgress(blueprint, progress)
    if (minutesLeft > plan.hours * 60 * TIME_SLACK) throw new Error(`The lessons still to come take ${Math.round(minutesLeft / 60)} hours, and there are ${plan.hours}. Leave out more: what least of the goal hangs on goes into "left", and its lessons out of the outline.`)
  }

  // Keeps a change a model made to an outline, for the learner to look over
  // and apply. What it left as it was has the pages and the concept ids it
  // had, and the lessons begun (learned) are as they were. removed, deeper: as
  // readChange says. plan: it is for a new goal (planUpgrade); sees: the lessons
  // that see to its points, left: those there was no time for.
  async function propose(course, { blueprint, ...rest }, { learned, removed = [], deeper = {}, sees = {}, plan = null, left = [] }) {
    const base = flattenLessons(course).map(({ lesson }) => lesson.id)
    const next = settleOutline(course, { blueprint: keepConcepts(course, keepSources(course, blueprint)), base, removed }, learned)
    const there = new Set(flattenLessons(next).map(({ lesson }) => lesson.id))
    next.projects = next.projects.map(project => ({ ...project, unitId: next.units.some(unit => unit.id === project.unitId) ? project.unitId : next.units.at(-1).id }))
    // What the lessons teach may be what questions of a paper are on, also in
    // the lessons the change left alone.
    const papers = [...(course.materialIds ?? []), ...(rest.materials ?? []).map(({ id }) => id)].filter(paperOfMaterial)
    if (papers.length) bindQuestions(next.units, (await readMaterials(store, papers)).map(({ meta }) => meta))
    const proposal = { ...rest, at: stamp(), base, removed, deeper: Object.fromEntries(Object.entries(deeper).filter(([id]) => there.has(id))), blueprint: next, ...(plan ? { upgrade: upgradeOf(plan, next, { sees, learned, left }) } : {}) }
    await store.writeJson(store.paths.proposal(course.id), proposal)
    return proposal
  }

  // What a proposal keeps of the new goal it is for: all there is to show and
  // to apply, so that it stands without the comparison it was made from.
  function upgradeOf({ upgrade, points, fit }, outline, { sees, learned, left }) {
    const { goal, deadline, weeklyMinutes, exam, beyond, research } = upgrade
    return {
      goal,
      deadline: deadline ?? null,
      weeklyMinutes: weeklyMinutes ?? null,
      ...(exam ? { exam } : {}),
      ...(beyond ? { beyond } : {}),
      sources: research?.sources ?? [],
      points: points.map(point => ({ id: point.id, title: point.title, needs: point.needs, weight: point.weight, lessons: point.lessons, reach: point.reach, web: point.web, sources: point.sources, mark: point.mark, result: point.result, seen: seenBy(point, outline, { sees, learned }) })),
      ...(fit ? { fit: true, left } : {}),
    }
  }

  // 补一讲: a lesson that teaches an idea a lesson builds on and nothing
  // before it taught (see prerequisiteGaps), to go right before it. Nothing
  // is saved: the editor shows it as an unsaved edit, like a split.
  function bridgeLesson({ courseId, lessonId, idea }) {
    assertId(courseId, 'crs')
    assertId(lessonId, 'les')
    const name = text(idea, 80)
    if (!name) throw new TutorError('invalid', 'Name the idea to teach')
    return jobs.start('craft/bridge', async api => {
      const course = await readCourse(courseId)
      const row = findLesson(course, lessonId)
      if (!row) throw new TutorError('not-found', 'Lesson not found')
      const lesson = await generateJson(llm, {
        purpose: 'teach',
        prompt: bridgeLessonPrompt({ course, unit: row.unit, lecture: row.lecture, lesson: row.lesson, idea: name, before: lessonContext(course, lessonId).before, language: course.language }),
        maxTokens: 2000,
        signal: api.signal,
        normalize: raw => {
          const written = normalizeLesson({ ...raw, id: undefined, sources: row.lesson.sources, terms: row.lesson.terms })
          if (!written) throw new Error('Return one lesson with a title.')
          // It teaches the idea by that name, so the lesson after it no longer lacks it.
          if (!written.concepts.some(concept => concept.name === name)) written.concepts = [{ id: newId('cpt'), name }, ...written.concepts].slice(0, LIMITS.concepts)
          return written
        },
      })
      return { lesson }
    }, { key: `bridge:${courseId}:${lessonId}`, meta: { courseId } })
  }

  // What each lesson builds on, for a course designed before its lessons
  // said so: one call in the background, asked for when a lesson is opened,
  // so that the lessons after it can be checked (see core/prerequisites.js).
  // The course keeps the answer, and is not asked for again; after a call
  // that failed, not before DSH starts again. Null when there is nothing to do.
  const namingRequires = new Set()
  function nameRequires(course) {
    if (course.status !== 'ready' || namingRequires.has(course.id) || !lacksRequires(course)) return null
    namingRequires.add(course.id)
    return jobs.start('course/requires', async api => {
      const outline = numberedOutline(course, { maxChars: 24_000 })
      const named = await generateJson(llm, {
        purpose: 'teach',
        effort: 'lowest',
        prompt: requiresPrompt({ course, outline }),
        maxTokens: 2000 + flattenLessons(course).length * 60,
        signal: api.signal,
        normalize: (raw, { last = false } = {}) => {
          const { named: names, wrong } = namedRequires(course, raw)
          const kept = Object.values(names).flat().length
          if (!kept || (!last && wrong > kept)) throw new Error('Most of these are not ideas of an earlier lesson. For each lesson name what it needs from lessons before it: the number of the earlier lesson, then the name as in its brackets. Never what the lesson teaches itself.')
          return names
        },
      })
      // Into the course as it is by now, which may have been changed meanwhile.
      await store.updateJson(store.paths.course(course.id), null, current => {
        if (!current) throw new TutorError('not-found', 'Course not found')
        return { ...current, requires: named, requiresAt: stamp() }
      })
      return { lessons: Object.keys(named).length }
    }, { key: `requires:${course.id}`, meta: { courseId: course.id } })
  }

  // questions: it is about questions of an exam paper the course is taken for
  // (host/test-papers.js), { title, numbers }, which the learner is told in
  // place of the instruction.
  function revise({ courseId, instruction, questions = null }) {
    const request = text(instruction, 1500)
    if (!request) throw new TutorError('empty-change', 'Describe the change you want')
    return jobs.start('craft/revise', async api => {
      const course = await readCourse(courseId)
      if (!course.units?.length || course.status === 'skeleton') throw new TutorError('no-blueprint', 'There is no blueprint to revise yet')
      if (isSystemCourse(course) || flattenLessons(course).length > LARGE_COURSE) return reviseByUnits(api, course, request, [], questions)
      const { learned } = await readLearned(store, course)
      const current = { title: course.title, subtitle: course.subtitle, emoji: course.emoji, summary: course.summary, level: course.level, units: markLearned(stripSources(course.units), learned), projects: course.projects }
      const materials = await readMaterials(store, course.materialIds ?? [])
      const plan = sourcing(materials, course.language)
      const index = sourceIndex(materials)
      api.progress(0, 0, 'blueprint')
      const summaryText = materialsSummary(materials, { refs: plan.refs })
      const listed = new Set([...mentionedPages(summaryText), ...mentionedPages(JSON.stringify(current))])
      const { blueprint, removed, deeper } = await generateJson(llm, {
        purpose: 'teach',
        prompt: revisePrompt({ blueprint: current, instruction: request, language: course.language, materials: summaryText, sourcing: plan, learned: learned.size > 0, questions: Boolean(questions) }),
        maxTokens: 16000,
        whole: true,
        signal: api.signal,
        onText: streamCounter('"estMinutes"', count => api.progress(count, 0, 'blueprint')),
        normalize: readRevision(course, { learned, index, listed }),
      })
      // A revision is only proposed: the learner sees what changes first.
      return { course, proposal: await propose(course, { ...(questions ? { questions } : { instruction: request }), blueprint }, { learned, removed, deeper }) }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // Reads the whole outline of a course as a model changed it (for
  // generateJson): { blueprint, removed, deeper }, see readChange. What else it
  // says of the course it may leave out as well (its level, its projects), and
  // that stays. index, listed: the references and pages it may name. plan: it
  // was changed for a new goal (planUpgrade); then also { sees, left }, which
  // lessons see to what that demands, and what there is no time for.
  const readRevision = (course, { learned, index, listed, removable = true, plan = null }) => (raw, { last = false } = {}) => {
    const { units: read, removed, deeper } = readChange({ ...raw, units: liftUnits(raw?.units) }, course.units, learned, { last, removable, language: course.language })
    const { units, sees } = plan ? takeFor(read, plan.wanted.refs) : { units: read }
    const kept = Object.fromEntries(['title', 'subtitle', 'emoji', 'summary', 'level'].map(key => [key, text(raw?.[key]) ? raw[key] : course[key]]))
    const said = { ...raw, ...kept, projects: Array.isArray(raw?.projects) && !plan ? raw.projects : course.projects ?? [] }
    const outline = checkedOutline({ ...said, units }, { revising: true })
    const blueprint = scrubBlueprint(attachProjectUnits(said, normalizeBlueprint(bindBlueprint(outline, index), { language: course.language })), listed)
    return { blueprint, removed, deeper, ...(plan ? { sees, left: plan.fit ? pointsOf(raw?.left, plan.wanted.refs) : [] } : {}) }
  }

  // Materials added after the course was designed: the teacher proposes how
  // the outline should use them, as a revision the learner applies or
  // discards. Applying it attaches the materials, so lessons cite them.
  function addMaterials({ courseId, materialIds = [], instruction }) {
    // A course is no material of its own.
    const wanted = [...new Set(materialIds)].filter(id => /^mat_[a-z0-9]+$/u.test(id) && id !== courseMaterialId(courseId)).slice(0, COURSE_MATERIALS)
    if (!wanted.length) throw new TutorError('no-materials', 'Choose at least one material')
    const request = text(instruction, 600)
    return jobs.start('craft/revise', async api => {
      const course = await readCourse(courseId)
      if (!course.units?.length || course.status === 'skeleton') throw new TutorError('no-blueprint', 'There is no blueprint to revise yet')
      const known = course.materialIds ?? []
      const fresh = wanted.filter(id => !known.includes(id))
      if (!fresh.length) throw new TutorError('materials-known', 'These materials are already in the course')
      const room = materialRoom(course, COURSE_MATERIALS)
      if (!room) throw new TutorError('materials-full', 'This course uses as many materials as a course can')
      // More than the course has room for is refused, not cut short.
      if (fresh.length > room) throw new TutorError('materials-too-many', 'More materials than this course has room for')
      // Nor is a part of it.
      const added = (await readMaterials(store, fresh)).filter(({ meta }) => meta.courseId !== courseId)
      if (!added.length) throw new TutorError('not-found', 'These materials cannot be added')
      if (isSystemCourse(course) || flattenLessons(course).length > LARGE_COURSE) return reviseByUnits(api, course, request, added)
      const { learned } = await readLearned(store, course)
      const current = { title: course.title, subtitle: course.subtitle, emoji: course.emoji, summary: course.summary, level: course.level, units: markLearned(stripSources(course.units), learned), projects: course.projects }
      // The new materials are numbered after the course's own, as they will
      // be once the proposal is applied.
      const before = await readMaterials(store, known)
      const index = sourceIndex([...before, ...added])
      const plan = sourcing(added, course.language)
      const passages = excerptsOf(added)
      api.progress(0, 0, 'blueprint')
      const summaryText = materialsSummary(added, { refs: plan.refs, offset: before.length })
      const listed = new Set([...mentionedPages(summaryText), ...mentionedPages(passages), ...mentionedPages(JSON.stringify(current))])
      const { blueprint, removed, deeper } = await generateJson(llm, {
        purpose: 'teach',
        prompt: materialsRevisePrompt({ blueprint: current, materials: summaryText, passages, instruction: request, language: course.language, sourcing: plan, learned: learned.size > 0 }),
        images: llm.supportsImages?.('teach') ? await materialImages(store, added) : undefined,
        maxTokens: 16000,
        whole: true,
        signal: api.signal,
        onText: streamCounter('"estMinutes"', count => api.progress(count, 0, 'blueprint')),
        normalize: readRevision(course, { learned, index, listed, removable: false }),
      })
      return { course, proposal: await propose(course, { instruction: request, materials: added.map(item => ({ id: item.meta.id, title: item.meta.title })), blueprint }, { learned, removed, deeper }) }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  async function applyProposal({ courseId }) {
    const course = await readCourse(courseId)
    const proposal = await store.readJson(store.paths.proposal(courseId), null)
    if (proposal?.skeleton?.units && course.status === 'skeleton') {
      await skeletonCourse(courseId)
      const next = { ...course, ...skeletonFields(proposal.skeleton), language: course.language }
      await saveCourse(next)
      await store.removeDir(store.paths.proposal(courseId))
      return { course: next }
    }
    if (!proposal?.blueprint?.units) throw new TutorError('no-proposal', 'There is no proposed change')
    const next = await changed(course, proposal)
    if (proposal.upgrade) {
      // The way back (undoUpgrade).
      await store.writeJson(store.paths.beforeUpgrade(courseId), { at: stamp(), course })
      next.upgraded.undo = true
    }
    await markWritten(course, next)
    await saveCourse(next)
    await store.removeDir(store.paths.proposal(courseId))
    if (proposal.upgrade) {
      await store.removeDir(store.paths.upgrade(courseId))
      if (learner) await addGoalExam({ store, learner }, proposal.upgrade, courseId)
    }
    return { course: next }
  }

  // The course as a proposed change makes it. Lessons the revision kept have
  // the same ids, so their progress stays, and those begun are as they are by
  // now; materials it was made from join those of the course, all of which
  // stay. An upgrade sets its goal and its time as well.
  async function changed(course, proposal) {
    const { blueprint } = await asOfNow(course, proposal)
    const known = course.materialIds ?? []
    const materialIds = [...known, ...(proposal.materials ?? []).map(item => item.id).filter(id => !known.includes(id)).slice(0, materialRoom(course, COURSE_MATERIALS))]
    return {
      ...course,
      ...blueprint,
      language: course.language,
      status: course.status === 'ready' ? 'ready' : 'blueprint',
      ...(materialIds.length ? { materialIds } : {}),
      ...(proposal.upgrade ? upgradedFields(course, blueprint, proposal.upgrade, stamp()) : {}),
    }
  }

  // A course as the upgrade proposed for it makes it, for a 进阶版 (host/
  // upgrade.js): { course, next, upgrade }. Nothing is saved.
  async function upgraded(courseId) {
    const course = await readCourse(courseId)
    const proposal = await store.readJson(store.paths.proposal(courseId), null)
    if (!proposal?.upgrade || !proposal.blueprint?.units) throw new TutorError('no-proposal', 'There is no proposed change')
    return { course, next: await changed(course, proposal), upgrade: proposal.upgrade }
  }

  // 退回升级前: the outline, the goal and the time as they were before the last
  // upgrade of the course itself, and with them what was changed in the outline
  // since. The lessons begun since stay, in their places, and so does all the
  // learner did.
  async function undoUpgrade({ courseId }) {
    const course = await readCourse(courseId)
    const before = course.upgraded?.undo ? (await store.readJson(store.paths.beforeUpgrade(courseId), null))?.course : null
    if (!before?.units) throw new TutorError('upgrade-no-undo', 'There is nothing to go back to')
    if (await store.exists(store.paths.proposal(courseId))) throw new TutorError('change-waiting', 'A change to the outline is waiting')
    const { learned } = await readLearned(store, course)
    const outline = settleOutline(course, { blueprint: { units: before.units }, base: flattenLessons(course).map(({ lesson }) => lesson.id), removed: [] }, learned)
    const { title, subtitle, emoji, summary, level, goal, sources, parts } = before
    const next = {
      ...course,
      ...{ title, subtitle, emoji, summary, level, goal, sources, parts },
      units: outline.units,
      projects: (before.projects ?? []).map(project => ({ ...project, unitId: outline.units.some(unit => unit.id === project.unitId) ? project.unitId : outline.units.at(-1).id })),
      settings: { ...course.settings, deadline: before.settings?.deadline ?? null, weeklyMinutes: before.settings?.weeklyMinutes },
      upgraded: before.upgraded ? { ...before.upgraded, undo: false } : undefined,
    }
    await markWritten(course, next)
    await saveCourse(next)
    await store.removeDir(store.paths.beforeUpgrade(courseId))
    return { course: next }
  }

  // Boards and practice sets from before they kept a mark of their lesson get
  // it once the lesson changes: that of the lesson as it was. They then count
  // as written for another one, as any would (see boardNow in lessons.js).
  // byHand: the learner edited the outline themselves. A title or a depth they
  // change there takes nothing from a lesson that came with its board.
  async function markWritten(course, next, { byHand = false } = {}) {
    const marks = new Map(flattenLessons(next).map(({ lesson }) => [lesson.id, lessonMark(lesson)]))
    for (const { unit, lesson } of flattenLessons(course)) {
      const mark = lessonMark(lesson)
      if ((marks.get(lesson.id) ?? mark) === mark || (byHand && isBrought(course, unit))) continue
      for (const path of [store.paths.board(course.id, lesson.id), store.paths.practice(course.id, lesson.id)]) {
        const unmarked = value => value && value.lessonMark === undefined
        if (!unmarked(await store.readJson(path, null))) continue
        // One that was removed or written again meanwhile is left as it is.
        await store.updateJson(path, null, value => { if (!unmarked(value)) throw new Error('changed meanwhile'); return { ...value, lessonMark: mark } }).catch(() => undefined)
      }
    }
  }

  async function discardProposal({ courseId }) {
    assertId(courseId, 'crs')
    await store.removeDir(store.paths.proposal(courseId))
    return { ok: true }
  }

  // One lesson split in two or taken deeper. Nothing is saved: the editor
  // shows the result as an unsaved edit.
  function reworkLesson({ courseId, lesson: raw, unitTitle, lectureTitle, mode }) {
    const split = mode === 'split'
    const lesson = normalizeLesson(raw)
    if (!lesson) throw new TutorError('invalid', 'Unknown lesson')
    return jobs.start('craft/rework', async api => {
      const course = await readCourse(courseId)
      const lessons = await generateJson(llm, {
        purpose: 'teach',
        prompt: reworkPrompt({
          outline: outlineForPrompt(course, { maxChars: 4000 }),
          unitTitle: text(unitTitle, 120),
          lectureTitle: text(lectureTitle, 120),
          lesson: { title: lesson.title, summary: lesson.summary, objectives: lesson.objectives, concepts: lesson.concepts.map(concept => concept.name), requires: lesson.requires ?? [], estMinutes: lesson.estMinutes },
          mode: split ? 'split' : 'deepen',
          language: course.language,
        }),
        maxTokens: 3000,
        signal: api.signal,
        // The new lessons teach from the pages the old one did.
        normalize: value => {
          const list = (Array.isArray(value?.lessons) ? value.lessons : [value]).map(entry => normalizeLesson({ ...entry, id: undefined, sources: lesson.sources, terms: lesson.terms })).filter(Boolean).slice(0, split ? 3 : 1)
          if (split ? list.length < 2 : !list.length) throw new Error('no usable lessons')
          return list
        },
      })
      return { lessons }
    }, { key: `rework:${courseId}:${lesson.id}`, meta: { courseId } })
  }

  // Manual edits from the blueprint editor.
  async function saveBlueprint({ courseId, blueprint }) {
    const course = await readCourse(courseId)
    // An outline edited past what a course holds is refused, not cut short.
    if (outlineOverflow(blueprint?.units)) throw new TutorError('outline-too-big', 'The outline is bigger than a course can be')
    const normalized = normalizeBlueprint({ ...blueprint, projects: blueprint?.projects ?? course.projects }, { language: course.language })
    normalized.projects = normalized.projects.map(project => ({ ...project, unitId: normalized.units.some(unit => unit.id === project.unitId) ? project.unitId : normalized.units[normalized.units.length - 1].id }))
    const next = { ...course, ...normalized, language: course.language }
    await markWritten(course, next, { byHand: true })
    await saveCourse(next)
    return { course: next }
  }

  // Practice sets for some lessons of one lecture in one model call, each
  // saved as soon as it is checked. Returns { [lessonId]: saved set }.
  async function writeLecturePractice({ course, lecture, lessons = lecture.lessons, materials, signal }) {
    const query = lessonQuery(lessons)
    const sources = materials ?? await readMaterials(store, course.materialIds ?? [])
    const found = materialPassages(sources, { query, maxChars: 5000, around: courseSpan(course, lessons.map(lesson => lesson.id)), sources: sourcesOf(lessons) })
    const read = readPages(found.passages)
    const learner = await readTeaching(store, { course, materials: sources.map(({ meta }) => meta), query })
    const sets = await generateJson(llm, {
      purpose: 'teach',
      prompt: practicePrompt({ course, lecture, lessons, language: course.language, passages: found.text, learner }),
      // 4–6 items per lesson with hints and explanations: room for all of them,
      // so the last lessons of a long lecture are not cut off.
      maxTokens: Math.min(16000, 3000 + lessons.length * 2600),
      signal,
      normalize: raw => raw?.lessons ?? raw,
    })
    const unspoiled = await testPapers.unspoiled(course)
    const written = {}
    for (const lesson of lessons) {
      const raw = sets?.[lesson.id] ?? sets?.[lesson.title] ?? (lessons.length === 1 ? Object.values(sets ?? {})[0] : undefined)
      const set = normalizePractice(raw ?? { items: [] }, lesson.concepts)
      set.items = unspoiled(set.items).map(item => scrubItem(item, read))
      if (!set.items.length) continue
      written[lesson.id] = { lessonId: lesson.id, items: set.items.map(orderOptions), lessonMark: lessonMark(lesson), ...marksIn(set, learner.methods.list), createdAt: stamp() }
      await store.writeJson(store.paths.practice(course.id, lesson.id), written[lesson.id])
    }
    return written
  }

  // Step 3: confirm → project briefs, and practice for the first unit. Later
  // lectures get theirs when one of their lessons is first opened
  // (lessons.practice), so confirming stays quick even for a long course.
  function confirm({ courseId }) {
    return jobs.start('craft/confirm', async api => {
      const course = await readCourse(courseId)
      if (!course.units) throw new TutorError('no-blueprint', 'Generate a blueprint first')
      const lectures = course.units.slice(0, 1).flatMap(unit => unit.lectures.map(lecture => ({ unit, lecture })))
      const total = lectures.length + (course.projects?.length ? 1 : 0)
      let done = 0
      const warnings = []
      const materials = await readMaterials(store, course.materialIds ?? [])
      api.progress(done, total, 'projects')

      if (course.projects?.length) {
        try {
          const expanded = await generateJson(llm, {
            purpose: 'teach',
            prompt: projectsPrompt({ course: { ...course, outline: outlineForPrompt(course) }, projects: course.projects, language: course.language }),
            maxTokens: 14000,
            signal: api.signal,
            normalize: raw => (Array.isArray(raw?.projects) ? raw.projects : []),
          })
          // The briefs were written from no material: they name no pages.
          course.projects = course.projects.map(project => {
            const detail = expanded.find(item => item?.id === project.id) ?? expanded.find(item => text(item?.title, 120) === project.title)
            const written = detail ? normalizeProject({ ...project, ...detail, id: project.id, unitId: project.unitId }) ?? project : project
            return scrubDeep(written, new Set(), new Set(['id', 'kind', 'unitId', 'starterFiles']))
          })
        } catch (error) {
          if (api.signal.aborted) throw error
          warnings.push('projects')
        }
        done += 1
        api.progress(done, total, 'practice')
      }

      // Two lectures at a time: fast, and gentle with rate limits.
      const queue = [...lectures]
      const worker = async () => {
        while (queue.length) {
          api.signal.throwIfAborted()
          const { lecture } = queue.shift()
          try {
            await writeLecturePractice({ course, lecture, materials, signal: api.signal })
          } catch (error) {
            if (api.signal.aborted) throw error
            warnings.push(lecture.id)
          }
          done += 1
          api.progress(done, total, 'practice')
        }
      }
      await Promise.all([worker(), worker()])

      const next = { ...course, status: 'ready', confirmedAt: stamp() }
      await saveCourse(next)
      if (!(await store.exists(store.paths.progress(course.id)))) await store.writeJson(store.paths.progress(course.id), emptyProgress(course.id))
      return { course: next, warnings }
    }, { key: `confirm:${courseId}`, meta: { courseId } })
  }

  async function update({ courseId, title, archived, settings }) {
    const course = await readCourse(courseId)
    const next = { ...course }
    if (title !== undefined) next.title = text(title, 120) || course.title
    if (archived !== undefined) next.archived = archived === true
    if (settings && typeof settings === 'object') {
      next.settings = {
        ...course.settings,
        ...(settings.weeklyMinutes !== undefined ? { weeklyMinutes: weeklyPace(settings.weeklyMinutes) } : {}),
        ...(settings.deadline !== undefined ? { deadline: /^\d{4}-\d{2}-\d{2}$/u.test(String(settings.deadline)) ? settings.deadline : null } : {}),
        // How the learner wants this course taught ('': as everything else).
        ...(settings.style !== undefined ? { style: cleanStyle(settings.style) } : {}),
      }
    }
    await saveCourse(next)
    return summary(courseId)
  }

  // The course's jobs are cancelled first (a draft may be writing its
  // questions or blueprint): what they would still write is removed too,
  // whenever their work ends.
  async function remove({ courseId }) {
    assertId(courseId, 'crs')
    const folder = store.paths.courseDir(courseId)
    const ended = jobs.cancelWhere(meta => meta.courseId === courseId)
    await waitAtMost(ended, removeWaitMs)
    await store.removeDir(folder)
    ended.then(() => store.removeDir(folder)).catch(() => undefined)
    await pictures.removeCourse(courseId)
    await dropCuts(store, courseId).catch(() => undefined)
    // What the tutor noted about the learner in it goes too; the course is
    // gone either way, and no prompt asks for a course that is gone.
    if (learner) await learner.forgetCourse(courseId).catch(() => undefined)
    return { removed: courseId }
  }

  async function exportPack({ courseId, includeProgress = false, appVersion }) {
    const course = await readCourse(courseId)
    const progress = await readProgress(store, courseId)
    const boards = {}
    const practice = {}
    const sheets = {}
    for (const { lesson } of flattenLessons(course)) {
      const board = await store.readJson(store.paths.board(courseId, lesson.id), null)
      if (board) boards[lesson.id] = board
      const set = await store.readJson(store.paths.practice(courseId, lesson.id), null)
      if (set) practice[lesson.id] = set
    }
    for (const unit of course.units ?? []) {
      const sheet = await store.readJson(store.paths.sheet(courseId, unit.id), null)
      if (sheet) sheets[unit.id] = sheet
    }
    const cards = (await store.readJson(store.paths.cards(courseId), null))?.cards ?? []
    const unitCards = {}
    for (const unit of course.units ?? []) {
      const deck = await store.readJson(store.paths.unitCards(courseId, unit.id), null)
      if (deck?.cards?.length) unitCards[unit.id] = deck.cards
    }
    const pack = exportCoursePack({ course, progress, boards, practice, sheets, cards, unitCards }, { includeProgress: includeProgress === true, app: { version: appVersion } })
    return { fileName: `${safeFileName(course.title)}.aha-course.json`, json: JSON.stringify(pack) }
  }

  async function importPack({ json }) {
    let imported
    try {
      imported = importCoursePack(json)
    } catch (error) {
      // Only the pack reader's own errors are written for users.
      const known = ['bad-pack', 'pack-too-large', 'pack-too-new'].includes(error?.code)
      throw new TutorError(known ? error.code : 'bad-pack', known ? error.message : 'not a course pack')
    }
    const { course } = imported
    await saveCourse(course)
    for (const [lessonId, board] of Object.entries(imported.boards)) await store.writeJson(store.paths.board(course.id, lessonId), board)
    for (const [lessonId, set] of Object.entries(imported.practice)) await store.writeJson(store.paths.practice(course.id, lessonId), { lessonId, ...set })
    for (const [unitId, sheet] of Object.entries(imported.sheets)) await store.writeJson(store.paths.sheet(course.id, unitId), sheet)
    if (imported.cards.length) await store.writeJson(store.paths.cards(course.id), { cards: imported.cards, srs: {} })
    for (const [unitId, cards] of Object.entries(imported.unitCards)) await store.writeJson(store.paths.unitCards(course.id, unitId), { unitId, cards, srs: {}, createdAt: stamp() })
    await store.writeJson(store.paths.progress(course.id), { ...emptyProgress(course.id), ...(imported.progress ?? {}), courseId: course.id })
    return summary(course.id)
  }

  const toc = createToc({ store, llm, jobs, readCourse, saveCourse, writeUnit, stamp })

  return Object.freeze({ list, map, asMaterials, pickParts, materialUsage, get, summary, readCourse, saveCourse, startCraft, submitIntake, saveSkeleton, reviseSkeleton, expand, bridgeLesson, nameRequires, revise, addMaterials, planUpgrade, upgraded, undoUpgrade, applyProposal, discardProposal, markWritten, reworkLesson, saveBlueprint, toc, writeLecturePractice, confirm, update, remove, exportPack, importPack })
}

function sanitizeAnswers(questionnaire, answers) {
  const clean = {}
  for (const question of questionnaire?.questions ?? []) {
    const answer = answers?.[question.id]
    if (!answer || typeof answer !== 'object') continue
    const valid = new Set(question.options.map(option => option.id))
    const choice = (Array.isArray(answer.choice) ? answer.choice : []).filter(id => valid.has(id)).slice(0, question.multi ? 5 : 1)
    const other = text(answer.other, 300)
    if (choice.length || other) clean[question.id] = { choice, other }
  }
  return clean
}

// Which units a change in words touches (see reviseByUnits): indexes checked
// against the course's `count` units, new units shaped like a skeleton's.
// index: the references they may name (see sourceIndex). refs: the numbers of
// what a new goal demands (see planUpgrade), which each then names as `points`.
function routeOf(raw, count, index, refs = new Map()) {
  const unitAt = value => {
    const number = Math.round(Number(value))
    return Number.isInteger(number) && number >= 0 && number < count ? number : null
  }
  const seen = new Set()
  const units = []
  for (const entry of Array.isArray(raw?.units) ? raw.units : []) {
    const at = unitAt(entry?.index)
    const points = pointsOf(entry?.for, refs)
    const change = text(entry?.change, 600) || (points.length ? 'See to what to_learn lists.' : '')
    if (at === null || !change || seen.has(at)) continue
    seen.add(at)
    units.push({ index: at, change, points, sources: bindSkeleton({ units: [{ src: entry.src }] }, index).units[0].sources })
  }
  const add = (Array.isArray(raw?.add) ? raw.add : []).slice(0, 6).map(entry => {
    let unit
    try {
      unit = normalizeSkeleton(bindSkeleton({ units: [{ ...entry, id: undefined }] }, index)).units[0]
    } catch {
      return null
    }
    const after = Math.round(Number(entry?.after))
    return { after: Number.isInteger(after) ? Math.min(count - 1, Math.max(-1, after)) : count - 1, unit, points: pointsOf(entry?.for, refs) }
  }).filter(Boolean)
  const remove = [...new Set((Array.isArray(raw?.remove) ? raw.remove : []).map(unitAt).filter(value => value !== null))]
  if (remove.length >= count && !add.length) throw new Error('Keep at least one unit.')
  const course = Object.fromEntries(Object.entries({ title: 120, subtitle: 200, summary: 1200, level: 40 }).map(([key, max]) => [key, text(raw?.course?.[key], max)]).filter(([, value]) => value))
  return { units, add, remove, course }
}

// The hours of study left before a course's deadline at its weekly pace, or
// null without one: they bound how big a broad course is designed.
function hoursUntil(settings, today) {
  if (!settings.deadline) return null
  const days = daysBetween(toDay(today), settings.deadline) + 1
  if (days <= 0) return null
  return Math.max(1, Math.round(((days / 7) * (settings.weeklyMinutes ?? 180)) / 60))
}

// The model places projects by unit index; keep that placement after
// normalization assigned the units their ids.
function attachProjectUnits(raw, blueprint) {
  const rawProjects = Array.isArray(raw?.projects) ? raw.projects : []
  blueprint.projects = blueprint.projects.map(project => {
    if (project.unitId && blueprint.units.some(unit => unit.id === project.unitId)) return project
    const source = rawProjects.find(item => text(item?.title, 120) === project.title)
    const index = Math.round(Number(source?.unitIndex))
    const unit = blueprint.units[Number.isFinite(index) ? Math.min(blueprint.units.length - 1, Math.max(0, index)) : blueprint.units.length - 1]
    return { ...project, unitId: unit.id }
  })
  return blueprint
}

export function safeFileName(value) {
  const cleaned = String(value ?? 'course').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/[. ]+$/u, '').slice(0, 60)
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(cleaned) || !cleaned ? 'course' : cleaned
}
