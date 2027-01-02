// 按新目标升级 (core/upgrade.js): what a new goal demands is looked up on the
// web and in what the learner adds, and set beside the course and how well they
// know it (compare). They look that over, say what the teacher got wrong and
// answer a few questions (mark, answer). Then the outline is changed for it
// (courses.js planUpgrade), and they apply that to the course itself
// (applyProposal) or have a course of its own made with it, a 进阶版 (derive),
// which takes along all there is of the learner in the one it was made from.
// Both can be undone (courses.js undoUpgrade, goBack).

import { orderOptions } from '../core/choice-order.js'
import { flattenLessons, text } from '../core/course-model.js'
import { materialRoom } from '../core/course-parts.js'
import { newId } from '../core/ids.js'
import { correctedItem, itemForCheck } from '../core/item-fix.js'
import { sourceIndex } from '../core/lesson-sources.js'
import { movePlan } from '../core/merge.js'
import { toDay, weeklyPace } from '../core/planner.js'
import { advancedCourse, answerTo, openQuestions, outlineToCompare, pointsNow, readComparison, UPGRADE } from '../core/upgrade.js'
import { COURSE_MATERIALS, emptyProgress, materialImages, materialPassages, materialsSummary, readMaterials, sourcing } from './context.js'
import { createCourseFiles } from './course-files.js'
import { generateJson, streamCounter, TutorError } from './generate.js'
import { readLearned } from './learned.js'
import { checkSectionPrompt, comparePrompt } from './prompts.js'
import { createPaperShelf } from './test-paper-shelf.js'

// What the learner adds for the goal is read whole when it fits in this many
// characters (a syllabus does), else the parts that speak of the course.
const PASSAGE_CHARS = 24_000
// The words of a course such parts are found by.
const ABOUT_CHARS = 2000

// The course's upgrade as it stands by now: the points with how the learner
// stands on each, and the questions still to ask. Null when none is under way.
export async function readUpgrade(store, course) {
  const upgrade = await store.readJson(store.paths.upgrade(course.id), null)
  if (!upgrade?.points) return null
  const points = pointsNow(course, upgrade, await readLearned(store, course))
  const { answers = {}, ...rest } = upgrade
  return { ...rest, points, questions: openQuestions(upgrade, points), answered: Object.keys(answers).length }
}

// 这天是考试: the exam the goal is for goes onto the study plan, linked to the
// course, unless the course has one on that day.
export async function addGoalExam({ store, learner }, { exam, deadline }, courseId) {
  if (!exam?.title || !deadline) return
  const exams = (await store.readJson(store.paths.plan(), null))?.exams ?? []
  if (exams.some(entry => entry.courseId === courseId && entry.day === deadline)) return
  await learner.addExam({ title: exam.title, day: deadline, courseId })
}

export function createUpgrades({ store, llm, jobs, courses, research, learner, pictures, testPapers = createPaperShelf({ store }), now = () => new Date() }) {
  const stamp = () => now().toISOString()
  const files = createCourseFiles({ store, pictures })

  async function readyCourse(courseId) {
    const course = await courses.readCourse(courseId)
    if (course.status !== 'ready' || !course.units?.length || course.archived) throw new TutorError('upgrade-not-ready', 'Only a course that is being taken can be taken on to a new goal')
    return course
  }

  // Another change to the outline waits for the learner: that comes first.
  async function nothingWaits(courseId) {
    const proposal = await store.readJson(store.paths.proposal(courseId), null)
    if (proposal && !proposal.upgrade) throw new TutorError('change-waiting', 'A change to the outline is waiting')
  }

  async function change(courseId, edit) {
    await store.updateJson(store.paths.upgrade(courseId), null, upgrade => {
      if (!upgrade?.points) throw new TutorError('upgrade-gone', 'There is no upgrade under way')
      return edit(upgrade)
    })
    return { upgrade: await readUpgrade(store, await courses.readCourse(courseId)) }
  }

  // Step 1: what the goal demands, beside what the course has taught. exam: {
  // title } when the day the learner wants to be done by is that of an exam.
  // materialIds: what they add for the goal (a syllabus, past papers, another
  // textbook); it joins the course once the upgrade is applied.
  function compare({ courseId, goal, deadline = null, weeklyMinutes = null, exam = null, materialIds = [], web = true }) {
    const aim = text(goal, UPGRADE.goal)
    if (!aim) throw new TutorError('upgrade-no-goal', 'Say what the new goal is')
    return jobs.start('upgrade/compare', async api => {
      const course = await readyCourse(courseId)
      await nothingWaits(courseId)
      const added = await addedMaterials(course, materialIds)
      const about = [course.title, ...course.units.map(unit => unit.title), ...flattenLessons(course).map(({ lesson }) => lesson.title)].join(' ').slice(0, ABOUT_CHARS)
      const { research: found, pages } = web ? await lookUp(api, { course, aim, about }) : { research: { skipped: 'off', sources: [] }, pages: new Map() }
      const sources = [...found.sources.filter(source => pages.has(source.url)), ...found.sources.filter(source => !pages.has(source.url))]
      const read = sources.map(source => ({ url: source.url, title: source.title, text: pages.get(source.url) ?? source.snippet }))
      api.progress(0, 0, 'comparing')
      const { learned } = await readLearned(store, course)
      const index = sourceIndex(added)
      const { points, questions, beyond } = await generateJson(llm, {
        purpose: 'teach',
        prompt: comparePrompt({
          goal: aim,
          was: course.goal,
          course,
          outline: outlineToCompare(course, learned),
          web: read,
          materials: added.length ? materialsSummary(added, { refs: true }) : '',
          passages: added.length ? materialPassages(added, { query: `${aim} ${about}`, maxChars: PASSAGE_CHARS, whole: true }).text : '',
          refs: sourcing(added, course.language).refs,
          most: UPGRADE.points,
          questions: UPGRADE.questions,
          language: course.language,
        }),
        images: added.length && llm.supportsImages?.('teach') ? await materialImages(store, added) : undefined,
        maxTokens: 12000,
        signal: api.signal,
        onText: streamCounter('"needs"', count => api.progress(count, 0, 'comparing')),
        normalize: raw => {
          const value = readComparison(raw, { course, web: read, index })
          if (value.points.length < UPGRADE.fewest) throw new Error('"points" has to list what the new goal demands of this subject, one thing after another.')
          return value
        },
      })
      // A question of a paper the learner is still to do is not asked before.
      const unspoiled = await testPapers.unspoiled({ materialIds: [...(course.materialIds ?? []), ...added.map(({ meta }) => meta.id)] })
      if (questions.length) api.progress(0, 0, 'checking')
      const asked = await checked(unspoiled(questions), { goal: aim, language: course.language, signal: api.signal })
      const day = /^\d{4}-\d{2}-\d{2}$/u.test(String(deadline ?? '')) ? deadline : null
      const title = day ? text(exam?.title, 120) : ''
      await store.writeJson(store.paths.upgrade(courseId), {
        goal: aim,
        deadline: day,
        weeklyMinutes: weeklyPace(weeklyMinutes),
        ...(title ? { exam: { title } } : {}),
        materials: added.map(({ meta }) => ({ id: meta.id, title: meta.title })),
        research: { ...found, sources: sources.map(source => (pages.has(source.url) ? { ...source, read: true } : source)) },
        points,
        questions: asked,
        answers: {},
        ...(beyond ? { beyond } : {}),
        at: stamp(),
      })
      // A plan made from an earlier comparison is none for this one.
      await store.removeDir(store.paths.proposal(courseId))
      return { upgrade: await readUpgrade(store, course) }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // The questions solved again before the learner is asked them, as those of a
  // mock paper are (exams.js): a wrong key would take what they know for
  // something to learn. One that is wrong is corrected, or else left out; a
  // check that fails leaves them as they are.
  async function checked(questions, { goal, language, signal }) {
    if (!questions.length) return []
    let fixes
    try {
      fixes = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        prompt: checkSectionPrompt({ exam: goal, section: 'A few questions that show what a learner can do already', questions: questions.map(({ point: _point, ...question }) => `${question.id}: ${itemForCheck(question)}`).join('\n\n'), language }),
        maxTokens: 3000 + questions.length * 500,
        signal,
        normalize: raw => (Array.isArray(raw?.fixes) ? raw.fixes : []),
      })
    } catch (error) {
      if (signal.aborted) throw error
      return questions
    }
    return questions.flatMap(question => {
      const fix = fixes.find(entry => String(entry?.id ?? '') === question.id)
      if (!fix) return [question]
      const next = correctedItem(question, fix.item)
      return next ? [{ ...orderOptions(next), point: question.point }] : []
    })
  }

  // What joins the course with its new goal; more than it has room for is
  // refused, not cut short. A course is no material of its own.
  async function addedMaterials(course, materialIds) {
    const known = course.materialIds ?? []
    const wanted = [...new Set(materialIds)].filter(id => !known.includes(id))
    const room = materialRoom(course, COURSE_MATERIALS)
    if (wanted.length > room) throw new TutorError(room ? 'materials-too-many' : 'materials-full', 'More materials than this course has room for')
    return (await readMaterials(store, wanted)).filter(({ meta }) => meta.courseId !== course.id)
  }

  // What the web says the goal demands: the sources found and the text of those
  // read whole, by their address. Without a search it goes on all the same.
  async function lookUp(api, { course, aim, about }) {
    if (!research) return { research: { skipped: 'unavailable', sources: [] }, pages: new Map() }
    api.progress(0, 0, 'research')
    const found = await research.demands({ goal: aim, course: course.title, today: toDay(now()), language: course.language, signal: api.signal })
    if (!found.sources.length) return { research: found, pages: new Map() }
    api.progress(0, 0, 'reading')
    const pages = await research.pages({ sources: found.sources, signal: api.signal, demanded: about })
    return { research: found, pages: new Map(pages.map(page => [page.url, page.text])) }
  }

  // Step 2: what the learner says of some points ('known', 'learn', or null for
  // what the record says), and their answer to one of the questions (passed:
  // they cannot do it). Neither is evidence of anything but what to plan.
  const mark = ({ courseId, marks }) => change(courseId, upgrade => ({ ...upgrade, points: upgrade.points.map(point => (Object.hasOwn(marks, point.id) ? { ...point, mark: marks[point.id] } : point)) }))

  const answer = ({ courseId, questionId, response, passed = false, guessed = false }) => change(courseId, upgrade => {
    const question = upgrade.questions.find(entry => entry.id === questionId)
    if (!question) throw new TutorError('not-found', 'Not found')
    return { ...upgrade, answers: { ...upgrade.answers, [questionId]: answerTo(question, { response, passed, guessed }, stamp()) } }
  })

  // Step 3: the outline changed for what is to be learned, as a proposal. fit:
  // only what there is time for.
  function plan({ courseId, fit = false }) {
    return jobs.start('upgrade/plan', async api => {
      await readyCourse(courseId)
      await nothingWaits(courseId)
      const upgrade = await store.readJson(store.paths.upgrade(courseId), null)
      if (!upgrade?.points) throw new TutorError('upgrade-gone', 'There is no upgrade under way')
      return { proposal: await courses.planUpgrade(api, courseId, upgrade, { fit }) }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // The learner gives it up: the comparison goes, and the plan made from it.
  async function drop({ courseId }) {
    await courses.readCourse(courseId)
    await nothingWaits(courseId).then(() => store.removeDir(store.paths.proposal(courseId)), () => undefined)
    await store.removeDir(store.paths.upgrade(courseId))
    return { ok: true }
  }

  // Step 4, with a course of its own: a 进阶版 with the changed outline and a
  // copy of everything the learner did. title: its name; archive: whether the
  // course it is made from steps back. That one is otherwise left as it is.
  // Either way the reviews and the study plan go on in the new one (leftToOthers in
  // core/upgrade.js), and so do the exams when the old one is archived.
  function derive({ courseId, title = '', archive = true }) {
    return jobs.start('course/derive', async api => {
      const { course, next, upgrade } = await courses.upgraded(courseId)
      const id = newId('crs')
      const at = stamp()
      const exams = archive ? ((await store.readJson(store.paths.plan(), null))?.exams ?? []).filter(exam => exam.courseId === courseId).map(exam => exam.id) : []
      const made = advancedCourse(course, next, { id, title, at, exams })
      api.progress(0, 2, 'copying')
      try {
        await files.folders(courseId, id)
        const { progress, mistakes } = await files.answers(courseId, id)
        await store.writeJson(store.paths.progress(id), { ...emptyProgress(id), ...progress, courseId: id })
        if (mistakes.length) await store.writeJson(store.paths.mistakes(id), { items: mistakes })
        await files.oldDecks([courseId], id)
        const intake = await store.readJson(store.paths.intake(courseId), null)
        if (intake) await store.writeJson(store.paths.intake(id), intake)
        await courses.markWritten({ ...course, id }, made)
        api.progress(1, 2, 'copying')
        api.signal.throwIfAborted()
        // Without its outline it was not there for anyone. From here on it is
        // not stopped half way.
        await store.writeJson(store.paths.course(id), { ...made, updatedAt: at })
        await learner.changePlan(current => movePlan(current, ({ courseId: from, kind, examId }) => (from !== courseId || (!archive && (kind === 'exam' || kind === 'mock' || examId)) ? from : id)))
        await learner.joinNotes([courseId], id, made.title)
        await addGoalExam({ store, learner }, upgrade, id)
        await store.updateJson(store.paths.course(courseId), null, value => {
          if (!value) throw new TutorError('not-found', 'Course not found')
          return { ...value, continuedIn: id, ...(archive ? { archived: true } : {}) }
        })
      } catch (error) {
        if (await store.exists(store.paths.course(id))) await planBack(made, course).catch(() => undefined)
        await store.removeDir(store.paths.courseDir(id)).catch(() => undefined)
        await pictures.removeCourse(id).catch(() => undefined)
        await learner.forgetCourse(id).catch(() => undefined)
        throw error
      }
      await store.removeDir(store.paths.proposal(courseId))
      await store.removeDir(store.paths.upgrade(courseId))
      api.progress(2, 2, 'copying')
      return { courseId: id, title: made.title }
    }, { key: `blueprint:${courseId}`, meta: { courseId } })
  }

  // The study plan pointed at the course a 进阶版 (made) was made from again.
  // What only the 进阶版 has (its new lessons, an exam it got) stays with it.
  function planBack(made, was) {
    const own = new Set(flattenLessons(was).flatMap(({ lesson }) => [lesson.id, ...(lesson.concepts ?? []).map(concept => concept.id)]))
    return learner.changePlan(current => movePlan(current, ({ courseId, kind, refId, conceptId, examId }) => {
      if (courseId !== made.id) return courseId
      return (kind === 'exam' || kind === 'mock' ? made.origin.exams.includes(examId) : own.has(conceptId ?? refId)) ? was.id : courseId
    }))
  }

  // 回到原课: the course a 进阶版 was made from is taken again, as it was left,
  // and the 进阶版 is archived with what was learned in it since.
  async function goBack({ courseId }) {
    const course = await courses.readCourse(courseId)
    if (course.origin?.kind !== 'advanced') throw new TutorError('invalid', 'This course was not made from another one')
    const was = await store.readJson(store.paths.course(course.origin.from.id), null)
    if (!was) throw new TutorError('upgrade-origin-gone', 'The course it was made from has been deleted')
    if ((course.archived && course.mergedInto) || (was.archived && was.mergedInto)) throw new TutorError('merge-joined', 'This course is part of another one now')
    await planBack(course, was)
    await store.updateJson(store.paths.course(was.id), null, value => {
      const { continuedIn, ...rest } = value ?? was
      return { ...rest, ...(continuedIn && continuedIn !== courseId ? { continuedIn } : {}), archived: false }
    })
    await store.updateJson(store.paths.course(courseId), null, value => ({ ...value, archived: true, origin: { ...value.origin, backAt: stamp() } }))
    return { courseId: was.id, title: was.title }
  }

  return Object.freeze({ compare, mark, answer, plan, drop, derive, goBack })
}
