// The papers the learner learns from, as they are kept (host/test-papers.js
// reads and writes them), for the parts of the tutor that take one question at
// a time: where a question of a paper or a variant of it is, with its figure;
// what an answer to it changes on the paper; and which questions a lesson that
// has just ended leads back to. No model is called here.

import { itemKey } from '../core/evidence-log.js'
import { assertId, isId } from '../core/ids.js'
import { paperMaterialId, paperOfMaterial, questionName } from '../core/test-paper-material.js'
import { areasOf, askedQuestion, BACK_STATES, conceptsFor, givesAway, groupOf, keepTry, lessonsByQuestion, marked, positionsOf, takeFix, toLearn } from '../core/test-paper.js'
import { TutorError } from './generate.js'

// The most of its pages a model sees with a question.
const PICTURES = 2

const missing = () => new TutorError('not-found', 'Not found')
export const isPaperSource = source => source?.kind === 'original' || source?.kind === 'variant'

// The question a recorded answer was to, from its key (itemKey).
function sourceOf(key) {
  const [kind, paperId, questionId, itemId] = String(key ?? '').split(':')
  return (kind === 'original' || kind === 'variant') && isId(paperId, 'epr') && isId(questionId, 'qst') ? { kind, paperId, questionId, ...(itemId ? { itemId } : {}) } : null
}

export function createPaperShelf({ store, now = () => new Date() }) {
  const pathOf = paperId => store.paths.testPaper(assertId(paperId, 'epr'))

  async function read(paperId) {
    const paper = await store.readJson(pathOf(paperId), null)
    if (!paper) throw missing()
    return paper
  }

  // change(paper) gives the paper anew; it is saved under its lock.
  async function update(paperId, change) {
    let saved = null
    await store.updateJson(pathOf(paperId), null, async paper => {
      if (!paper) throw missing()
      saved = { ...await change(paper), updatedAt: now().toISOString() }
      return saved
    })
    return saved
  }

  async function all() {
    const ids = await store.listIds(store.paths.testPapers(), 'epr')
    return (await Promise.all(ids.map(id => store.readJson(pathOf(id), null).catch(() => null)))).filter(Boolean)
  }

  const questionOf = (paper, id) => {
    const question = paper.questions?.find(entry => entry.id === id)
    if (!question) throw missing()
    return question
  }

  // The pages the figures of some questions are on, as a model takes them:
  // { pages, images }.
  async function figures(paper, questions, most = PICTURES) {
    const wanted = [...new Set(questions.flatMap(question => [groupOf(paper, question), question]).filter(entry => entry?.figure).flatMap(entry => areasOf(entry).map(area => area.page)))].slice(0, most)
    const pages = []
    const images = []
    for (const page of wanted) {
      const data = await store.readBlob(store.paths.testPaperPage(paper.id, page))
      if (!data) continue
      pages.push(page)
      images.push({ mime: 'image/jpeg', base64: data.toString('base64') })
    }
    return { pages, images }
  }

  const readVariants = (paperId, questionId) => store.readJson(store.paths.testPaperVariants(paperId, questionId), null)

  // The lessons of a course that teach what a question takes.
  const lessonsOf = (paper, question, course) => (course ? lessonsByQuestion(course, paperMaterialId(paper.id)).get(question.id) ?? [] : [])

  // Where a question of a paper, or a variant of it, is kept, as lessons.js
  // takes the place of any question. course: the one its answers count in.
  async function place(source, course = null) {
    const paper = await read(source.paperId)
    const question = questionOf(paper, source.questionId)
    const lessons = lessonsOf(paper, question, course)
    const conceptIds = conceptsFor(paper, question, lessons)
    const common = {
      course,
      lessonId: lessons[0]?.id ?? null,
      language: paper.language,
      scope: `${paper.title} — ${questionName(paper.language, question.number)}`,
      // Its own questions are no reading for it.
      without: paperMaterialId(paper.id),
    }
    if (source.kind === 'variant') {
      const path = store.paths.testPaperVariants(paper.id, question.id)
      const item = (await readVariants(paper.id, question.id))?.items?.find(entry => entry.id === source.itemId)
      if (!item) throw missing()
      const save = async change => {
        let saved = null
        await store.updateJson(path, null, set => {
          const index = set?.items?.findIndex(entry => entry.id === source.itemId) ?? -1
          if (index < 0) throw missing()
          saved = change(set.items[index])
          set.items[index] = saved
          return set
        })
        return saved
      }
      return { ...common, item: { ...item, conceptIds }, save }
    }
    const item = askedQuestion(paper, question, { conceptIds })
    if (!item) throw missing()
    const save = async change => {
      let saved = null
      await update(paper.id, current => {
        const asked = questionOf(current, question.id)
        const before = askedQuestion(current, asked, { conceptIds })
        if (!before) throw missing()
        const fixed = takeFix(current, asked, change(before))
        const next = { ...current, questions: current.questions.map(entry => (entry.id === asked.id ? fixed.question : entry)), keys: { ...current.keys, [asked.id]: fixed.key } }
        saved = askedQuestion(next, fixed.question, { conceptIds })
        return next
      })
      return saved
    }
    return { ...common, item, save, ...(item.scan ? { figures: () => figures(paper, [question]) } : {}) }
  }

  // ── what an answer changes ────────────────────────────────────────────────

  // The answers to a question, and with them what its mark says.
  const withTries = (paper, id, tries, options) => ({
    ...paper,
    questions: paper.questions.map(question => (question.id === id ? marked(question, tries, options) : question)),
    tries: { ...paper.tries, [id]: tries },
  })

  // An answer, kept with its question. id: its evidence. first: it was given
  // before learning, and says whether there is something to learn.
  async function answered(source, { id, at, correct, score, hinted = false, guessed = false, skipped = false, first = false }) {
    const run = first ? 'first' : source.kind === 'variant' ? 'variant' : 'back'
    await update(source.paperId, paper => {
      questionOf(paper, source.questionId)
      const entry = { id, at, run, ...(source.kind === 'variant' ? { item: source.itemId } : {}), correct: correct === true, score: Number(score) || 0, ...(hinted ? { hinted: true } : {}), ...(guessed ? { guessed: true } : {}), ...(skipped ? { skipped: true } : {}) }
      return first ? withTries(paper, source.questionId, keepTry(paper.tries?.[source.questionId], entry), { anew: true }) : { ...paper, tries: { ...paper.tries, [source.questionId]: keepTry(paper.tries?.[source.questionId], entry) } }
    })
  }

  // Changes the answer a piece of evidence stands for, wherever it is; nothing
  // when the question is gone. patch: null takes it back.
  async function changeTry(key, evidenceId, patch) {
    const source = sourceOf(key)
    if (!source) return
    await update(source.paperId, paper => {
      const tries = paper.tries?.[source.questionId] ?? []
      if (!tries.some(entry => entry.id === evidenceId)) return paper
      return withTries(paper, source.questionId, patch ? tries.map(entry => (entry.id === evidenceId ? { ...entry, ...patch } : entry)) : tries.filter(entry => entry.id !== evidenceId))
    }).catch(() => undefined)
  }
  const regraded = (key, evidenceId, { score, correct }) => changeTry(key, evidenceId, { score: Number(score) || 0, correct: correct === true })
  const takenBack = (key, evidenceId) => changeTry(key, evidenceId, null)

  // ── after a lesson ────────────────────────────────────────────────────────

  // The papers a course is taken for.
  async function papersOf(course) {
    const ids = (course?.materialIds ?? []).map(paperOfMaterial).filter(Boolean)
    return (await Promise.all(ids.map(id => store.readJson(pathOf(id), null).catch(() => null)))).filter(paper => paper?.questions?.length)
  }

  // For questions written for a course: unspoiled(items) are those that are not
  // one the learner is going to do on a paper of it. Should none be left, they
  // stay as they are.
  async function unspoiled(course) {
    const questions = (await papersOf(course)).flatMap(toLearn)
    return items => {
      const kept = items.filter(item => !questions.some(question => givesAway(item.prompt, question)))
      return kept.length ? kept : items
    }
  }

  // The questions a lesson was for that the learner can go back to now, all of
  // their lessons being done: [{ paperId, title, questions: [{ id, number }] }].
  async function leadsTo(course, progress, lessonId) {
    const out = []
    for (const paper of await papersOf(course)) {
      const positions = positionsOf(paper, course, progress, paperMaterialId(paper.id))
      const questions = paper.questions.filter(question => BACK_STATES.includes(positions[question.id].state) && positions[question.id].lessons.some(lesson => lesson.id === lessonId)).map(({ id, number }) => ({ id, number }))
      if (questions.length) out.push({ paperId: paper.id, title: paper.title, questions })
    }
    return out
  }

  return Object.freeze({ read, update, all, questionOf, lessonsOf, conceptsOf: conceptsFor, figures, readVariants, place, answered, regraded, takenBack, papersOf, unspoiled, leadsTo, keyOf: itemKey })
}
