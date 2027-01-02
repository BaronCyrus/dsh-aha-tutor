// Exam prep (备考). An exam on the learner's plan gets its requirements
// (what the school said, photos of it, past papers, the textbook, the
// course), the structure of its paper read from them (looked up on the web
// for a unified exam the learner says nothing about, else guessed and
// flagged), mock papers written to that structure one at a time when the
// learner asks, the learner's attempt at each (answers, the clock, what
// they had when time was up) and the marking once it is handed in. Answers
// count toward a linked course like a unit quiz's; an exam without a course
// keeps its own mistake book (see host/papers.js).

import { orderOptions } from '../core/choice-order.js'
import { readPages, scrubItem } from '../core/citations.js'
import { conceptIndex, LIMITS, numberedOutline, partConcepts, text } from '../core/course-model.js'
import { itemKey } from '../core/evidence-log.js'
import {
  assemblePaper,
  cleanAnswer,
  difficultyCounts,
  effectiveMix,
  EXAM_LIMITS,
  findPaperItem,
  gradeOf,
  isOpenItem,
  longText,
  normalizeStructure,
  objectivePoints,
  openPoints,
  paperQuestions,
  paperScore,
  PASSAGE_KINDS,
  repeatedQuestions,
  sameAnswer,
  UNWRITTEN_KINDS,
  withPoints,
  writtenSection,
} from '../core/exam.js'
import { isId, newId } from '../core/ids.js'
import { correctedItem, itemForCheck } from '../core/item-fix.js'
import { QUESTION_PICTURES } from '../core/pictures.js'
import { toDay } from '../core/planner.js'
import { introOnly } from '../core/video.js'
import { materialKind, materialMeta, materialPassages, outlineText, readMaterials, readTeaching } from './context.js'
import { generateJson, TutorError } from './generate.js'
import { askedItem, createPapers, rescored } from './papers.js'
import { checkSectionPrompt, detectLanguage, examStructurePrompt, gradePaperPrompt, paperSectionPrompt, reviseStructurePrompt } from './prompts.js'

// Sections written or checked at the same time, and open answers marked.
const WORKERS = 3
// The longest a paper's clock is kept running.
const MAX_CLOCK_MS = 24 * 60 * 60_000

const emptyRequirements = () => ({ text: '', pictureIds: [], materialIds: [], sampleIds: [] })

// Run work(entry) for every entry, a few at a time.
async function pool(entries, size, work) {
  const queue = [...entries]
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift())
  }))
}

// The topics of a revised structure. One without "covers" is a topic kept as
// it was, by its name or, when only its name changed, its id: it keeps its
// concepts.
function keepScopes(topics, before) {
  const list = (Array.isArray(topics) ? topics : []).map(topic => (typeof topic === 'string' ? { name: topic } : topic ?? {}))
  const names = new Set(list.map(topic => topic.name))
  return list.map(topic => {
    if (topic.covers?.length) return topic
    const old = before.find(entry => entry.name === topic.name) ?? before.find(entry => entry.id === topic.id && !names.has(entry.name))
    return old ? { weight: old.weight, ...topic, conceptIds: old.conceptIds } : topic
  })
}

export function createExams({ store, llm, jobs, courses, lessons, pictures, research, mistakes, papers = createPapers({ store }), now = () => new Date(), uiLanguage = () => 'zh-CN' }) {
  const stamp = () => now().toISOString()
  const notFound = () => new TutorError('not-found', 'Not found')

  async function entry(examId) {
    const plan = await store.readJson(store.paths.plan(), null)
    const found = (plan?.exams ?? []).find(exam => exam.id === examId)
    if (!found) throw notFound()
    return found
  }

  async function detailOf(examId) {
    const saved = await store.readJson(store.paths.exam(examId), null)
    return { id: examId, structure: null, ...saved, requirements: { ...emptyRequirements(), ...saved?.requirements } }
  }

  async function linkedCourse(exam) {
    return exam.courseId ? courses.readCourse(exam.courseId).catch(() => null) : null
  }

  // What the teacher is told of the learner for an exam: how they want to be
  // spoken to, and their methods for its subject, which its course, its
  // materials, its title or its paper's structure name.
  async function teaching(exam, { course, materials = [], subject = '', query, few }) {
    return readTeaching(store, { course, materials: materials.map(({ meta }) => meta), said: `${exam.title} ${subject}`, query, few })
  }

  const conceptsOf = course => (course ? [...conceptIndex(course).values()] : [])

  async function readPaper(examId, paperId) {
    const paper = isId(paperId, 'ppr') ? await store.readJson(store.paths.examPaper(examId, paperId), null) : null
    if (!paper) throw notFound()
    return paper
  }

  async function papersOf(examId) {
    const list = []
    for (const paperId of await store.listIds(store.paths.examPapers(examId), 'ppr')) {
      const paper = await store.readJson(store.paths.examPaper(examId, paperId), null)
      if (paper) list.push(paper)
    }
    return list.sort((a, b) => a.n - b.n)
  }

  const readAttempt = (examId, paperId) => store.readJson(store.paths.examAttempt(examId, paperId), null)

  function statusOf(attempt) {
    if (attempt?.grades) return 'graded'
    if (attempt?.handedInAt) return 'grading'
    return attempt ? 'started' : 'new'
  }

  function paperSummary(paper, attempt) {
    return {
      id: paper.id,
      n: paper.n,
      createdAt: paper.createdAt,
      total: paper.total,
      fullTotal: paper.fullTotal,
      questions: paper.questions,
      minutes: paper.structure?.minutes ?? null,
      status: statusOf(attempt),
      usedMs: attempt?.clock?.ms ?? 0,
      ...(attempt?.handedInAt ? { handedInAt: attempt.handedInAt } : {}),
      ...(attempt?.score ? { score: { points: attempt.score.points, max: attempt.score.max } } : {}),
      ...(attempt?.withinTime?.score ? { withinTime: attempt.withinTime.score.points } : {}),
    }
  }

  async function materialsShown(ids) {
    const out = []
    for (const id of ids) {
      const meta = await materialMeta(store, id).catch(() => null)
      if (meta) out.push({ id, title: meta.title, kind: meta.kind })
    }
    return out
  }

  // Everything the exam's page shows.
  async function get({ examId }) {
    const exam = await entry(examId)
    const detail = await detailOf(examId)
    const course = await linkedCourse(exam)
    const all = await papersOf(examId)
    const list = []
    for (const paper of all) list.push(paperSummary(paper, await readAttempt(examId, paper.id)))
    const ids = new Set(all.map(paper => paper.id))
    const book = course
      ? (await mistakes.list(course)).filter(row => row.source?.kind === 'paper' && ids.has(row.source.paperId))
      : await papers.bookList(examId)
    return {
      exam,
      course: course ? { id: course.id, title: course.title, emoji: course.emoji ?? '' } : null,
      requirements: {
        text: detail.requirements.text,
        pictures: (await pictures.list(detail.requirements.pictureIds)).pictures.filter(Boolean),
        materials: await materialsShown(detail.requirements.materialIds),
        samples: await materialsShown(detail.requirements.sampleIds),
      },
      structure: detail.structure,
      research: detail.research ?? null,
      proposal: await store.readJson(store.paths.examProposal(examId), null),
      papers: list,
      mistakes: book,
      language: detail.language ?? null,
      // Work still going on for the exam, for a page opened meanwhile.
      jobs: {
        structure: jobs.running(`exam/structure:${examId}`),
        paper: jobs.running(`exam/paper:${examId}`),
        revise: jobs.running(`exam/revise:${examId}`),
      },
    }
  }

  // What the learner gives as the exam's requirements. Photos become the
  // exam's; ones taken away are deleted.
  async function saveRequirements({ examId, text: given, pictureIds = [], materialIds = [], sampleIds = [] }) {
    await entry(examId)
    const metas = await pictures.forExam(pictureIds, examId)
    await pictures.claimExam(metas.map(meta => meta.id), examId)
    const before = (await detailOf(examId)).requirements
    for (const id of before.pictureIds) if (!pictureIds.includes(id)) await store.removeDir(store.paths.pictureDir(id)).catch(() => undefined)
    const exists = async ids => (await materialsShown(ids)).map(item => item.id)
    const requirements = {
      text: longText(given, EXAM_LIMITS.requirements),
      pictureIds,
      materialIds: await exists(materialIds),
      sampleIds: await exists(sampleIds),
      updatedAt: stamp(),
    }
    await store.updateJson(store.paths.exam(examId), null, current => ({ id: examId, ...current, requirements }))
    return get({ examId })
  }

  // ── the paper's structure ─────────────────────────────────────────────────

  async function samplesText(ids, maxChars = 24_000) {
    const samples = await readMaterials(store, ids)
    const share = Math.max(4000, Math.floor(maxChars / Math.max(1, samples.length)))
    return samples.map(({ meta, chunks }) => `# ${meta.title}${introOnly(meta) ? ` (${materialKind(meta)})` : ''}\n${chunks.map(chunk => chunk.text).join('\n')}`.slice(0, share)).join('\n\n').slice(0, maxChars)
  }

  async function coverage(course, materialIds) {
    const materials = await readMaterials(store, materialIds)
    return [
      course ? `Course: ${course.title}\n${numberedOutline(course)}` : '',
      ...materials.map(({ meta, chunks }) => `Material: ${meta.title}${introOnly(meta) || meta.kind === 'course' ? ` (${materialKind(meta)})` : ''}\n${meta.outline ? outlineText(meta.outline, { maxChars: 2500 }) : chunks.slice(0, 2).map(chunk => chunk.text).join('\n').slice(0, 1200)}`),
    ].filter(Boolean).join('\n\n')
  }

  // The structure of the exam's paper, from its requirements; with none at
  // all, from the web for a unified exam, else guessed.
  function structure({ examId }) {
    return jobs.start('exam/structure', async api => {
      const exam = await entry(examId)
      const detail = await detailOf(examId)
      const course = await linkedCourse(exam)
      const req = detail.requirements
      const language = detectLanguage([req.text, exam.title].filter(Boolean).join('\n'), uiLanguage())
      api.progress(0, 3, 'reading')
      const metas = req.pictureIds.length ? await pictures.forExam(req.pictureIds, examId) : []
      const { views } = await pictures.prepare(metas, { purpose: 'teach', signal: api.signal })
      const images = await pictures.images(views)
      let found = null
      if (!req.text && !req.pictureIds.length && !req.sampleIds.length) {
        api.progress(1, 3, 'searching')
        found = await research.exam({ title: exam.title, hint: course?.title ?? '', language, signal: api.signal }).catch(error => {
          if (api.signal.aborted) throw error
          return { skipped: 'failed', sources: [] }
        })
      }
      api.progress(2, 3, 'structuring')
      const concepts = conceptsOf(course)
      const made = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        ...(images.length ? { images, requireImages: true } : {}),
        prompt: examStructurePrompt({
          title: exam.title,
          day: exam.day,
          requirements: req.text,
          views,
          samples: await samplesText(req.sampleIds),
          outline: await coverage(course, req.materialIds),
          numbered: Boolean(course),
          research: found?.sources?.length ? found : null,
          language,
        }),
        maxTokens: 6000,
        signal: api.signal,
        normalize: raw => normalizeStructure(raw, { concepts, parts: partConcepts(course) }),
      })
      const looked = found ? (found.sources?.length ? { sources: found.sources.map(({ url, title }) => ({ url, title })), at: found.at } : { skipped: found.skipped }) : null
      await store.updateJson(store.paths.exam(examId), null, current => ({ id: examId, ...current, structure: made, language, research: looked, structureAt: stamp() }))
      await store.removeDir(store.paths.examProposal(examId))
      return { structure: made }
    }, { key: `exam/structure:${examId}`, meta: { examId } })
  }

  // The learner's own edits of the structure.
  async function saveStructure({ examId, structure: given }) {
    const exam = await entry(examId)
    const course = await linkedCourse(exam)
    let next
    try {
      next = normalizeStructure(given, { concepts: conceptsOf(course) })
    } catch {
      throw new TutorError('structure-empty', 'The paper needs at least one section that can be written')
    }
    await store.updateJson(store.paths.exam(examId), null, current => ({ id: examId, ...current, structure: next, structureAt: stamp() }))
    await store.removeDir(store.paths.examProposal(examId))
    return get({ examId })
  }

  // A change the learner asks for in words: proposed first, applied once
  // they have seen it.
  function revise({ examId, instruction }) {
    const request = text(instruction, 600)
    if (!request) throw new TutorError('invalid', 'Say what to change')
    return jobs.start('exam/revise', async api => {
      const exam = await entry(examId)
      const detail = await detailOf(examId)
      if (!detail.structure) throw new TutorError('no-structure', 'Set out the paper structure first')
      const course = await linkedCourse(exam)
      const concepts = conceptsOf(course)
      const revised = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        prompt: reviseStructurePrompt({ structure: { ...detail.structure, topics: detail.structure.topics.map(({ conceptIds: _ids, ...topic }) => topic) }, instruction: request, outline: course ? numberedOutline(course) : '', language: detail.language ?? uiLanguage() }),
        maxTokens: 6000,
        signal: api.signal,
        normalize: raw => normalizeStructure({ ...raw, topics: keepScopes(raw?.topics, detail.structure.topics), mapped: detail.structure.mapped === true }, { concepts, parts: partConcepts(course) }),
      })
      const proposal = { instruction: request, structure: revised, at: stamp() }
      await store.writeJson(store.paths.examProposal(examId), proposal)
      return { proposal }
    }, { key: `exam/revise:${examId}`, meta: { examId } })
  }

  async function applyProposal({ examId }) {
    await entry(examId)
    const proposal = await store.readJson(store.paths.examProposal(examId), null)
    if (!proposal?.structure) throw new TutorError('no-proposal', 'There is no proposed change')
    await store.updateJson(store.paths.exam(examId), null, current => ({ id: examId, ...current, structure: proposal.structure, structureAt: stamp() }))
    await store.removeDir(store.paths.examProposal(examId))
    return get({ examId })
  }

  async function discardProposal({ examId }) {
    await entry(examId)
    await store.removeDir(store.paths.examProposal(examId))
    return get({ examId })
  }

  // ── writing a paper ───────────────────────────────────────────────────────

  // A section's questions solved again before the learner sees them: a
  // wrong key or a broken question is replaced by the checker's correction
  // (same kind, same options, same points). A failed check leaves the
  // section as written.
  async function checkSection(section, entries, { exam, language, signal }) {
    const byId = new Map()
    const lines = []
    const banked = new Set()
    for (const entry of entries) {
      const parts = entry.kind === 'group' ? entry.parts : [entry]
      if (entry.kind === 'group') lines.push(`Passage:\n${entry.stem}`)
      for (const part of parts) {
        const id = `c${byId.size + 1}`
        byId.set(id, part)
        if (entry.bank) banked.add(part)
        lines.push(`${id}: ${itemForCheck(part)}`)
      }
    }
    let fixes = []
    try {
      fixes = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        prompt: checkSectionPrompt({ exam, section: section.title || section.kind, questions: lines.join('\n\n'), language }),
        maxTokens: 3000 + byId.size * 500,
        signal,
        normalize: raw => (Array.isArray(raw?.fixes) ? raw.fixes : []),
      })
    } catch (error) {
      if (signal.aborted) throw error
      return { entries, fixed: 0 }
    }
    const replaced = new Map()
    for (const fix of fixes) {
      const old = byId.get(String(fix?.id ?? ''))
      const next = old ? correctedItem(old, fix?.item) : null
      if (!next) continue
      // A gap sharing its passage's options keeps them as they are: only
      // its key and explanation can change.
      const shared = banked.has(old)
      if (shared && JSON.stringify(next.options.map(option => option.text)) !== JSON.stringify(old.options.map(option => option.text))) continue
      const scored = withPoints(shared ? next : orderOptions(next), Array.isArray(fix.item?.scoring) ? fix.item : { scoring: old.scoring }, old.points)
      replaced.set(old, { ...scored, ...(old.topic ? { topic: old.topic } : {}) })
    }
    const swap = item => replaced.get(item) ?? item
    return { entries: entries.map(entry => (entry.kind === 'group' ? { ...entry, parts: entry.parts.map(swap) } : swap(entry))), fixed: replaced.size }
  }

  // The questions of the exam's earlier papers, so a new one asks none of
  // them again.
  function earlierPrompts(earlier, max = 80) {
    const prompts = earlier.flatMap(paper => paperQuestions(paper).map(({ item }) => text(item.prompt.replace(/\s+/gu, ' '), 140)))
    return prompts.slice(-max).map(prompt => `- ${prompt}`).join('\n')
  }

  // A new mock paper to the exam's structure: its sections written a few
  // at a time; a question that repeats one before it in the paper written
  // again; then every section checked; then numbered through. The
  // questions are in the exam's own language (an English exam in English),
  // their explanations in the learner's.
  function createPaper({ examId }) {
    return jobs.start('exam/paper', async api => {
      const exam = await entry(examId)
      const detail = await detailOf(examId)
      const structure = detail.structure
      if (!structure) throw new TutorError('no-structure', 'Set out the paper structure first')
      const earlier = await papersOf(examId)
      if (earlier.length >= EXAM_LIMITS.papers) throw new TutorError('too-many-papers', 'This exam has as many mock papers as it can keep')
      const course = await linkedCourse(exam)
      const concepts = conceptsOf(course)
      const language = detail.language ?? detectLanguage(exam.title, uiLanguage())
      const paperLanguage = structure.language || language
      const req = detail.requirements
      const materials = await readMaterials(store, [...new Set([...req.materialIds, ...(course?.materialIds ?? [])])].slice(0, LIMITS.materials))
      const samples = await readMaterials(store, req.sampleIds)
      const mix = effectiveMix(structure)
      const sections = structure.sections.filter(section => !UNWRITTEN_KINDS.includes(section.kind))
      const topics = structure.topics
      const earlierText = earlierPrompts(earlier)
      const total = sections.length * 2
      let done = 0
      let fixed = 0
      api.progress(0, total, 'writing')

      // One section's questions (also a few to replace repeats: section then
      // holds how many and their points), with what the paper asks already.
      const write = async (section, asked) => {
        const query = [section.title, ...topics.map(topic => topic.name)].join('\n')
        const found = materialPassages(materials, { query, maxChars: 6000 })
        const sample = samples.length ? materialPassages(samples, { query: section.title || section.kind, maxChars: 2500 }) : { text: '' }
        const allowed = readPages(found.passages)
        const tidy = item => orderOptions(scrubItem(item, allowed))
        const learner = await teaching(exam, { course, materials, subject: structure.subject, query })
        return generateJson(llm, {
          purpose: 'teach',
          prompt: paperSectionPrompt({
            exam: exam.title,
            section,
            counts: difficultyCounts(section.count, mix),
            structure,
            topics,
            concepts: concepts.map(concept => `${concept.id}=${concept.name}`).join(', '),
            passages: found.text,
            samples: sample.text,
            earlier: asked,
            language,
            paperLanguage,
            learner,
          }),
          maxTokens: Math.min(16_000, 2000 + section.count * 700 + (PASSAGE_KINDS.includes(section.kind) ? (section.passages ?? 1) * 1800 : 0)),
          signal: api.signal,
          // The gaps of a passage that share one list of options keep its order.
          normalize: raw => writtenSection(raw, section, { concepts, topics }).map(entry => (entry.kind === 'group' ? { ...entry, parts: entry.parts.map(part => (entry.bank ? scrubItem(part, allowed) : tidy(part))) } : tidy(entry))),
        })
      }

      const written = new Map()
      await pool(sections, WORKERS, async section => {
        written.set(section.id, await write(section, earlierText))
        api.progress(++done, total, 'writing')
      })

      // Sections written side by side can ask the same thing: a question
      // that repeats one before it is written again, knowing the whole paper.
      for (const [sectionId, indexes] of repeatedQuestions(sections, written)) {
        const section = sections.find(entry => entry.id === sectionId)
        const entries = written.get(sectionId)
        const keep = new Set(indexes)
        const asked = [
          earlierText,
          ...[...written.entries()].flatMap(([id, list]) => list.filter((entry, index) => !(id === sectionId && keep.has(index))).flatMap(entry => (entry.kind === 'group' ? entry.parts : [entry])).map(item => `- ${text(item.prompt.replace(/\s+/gu, ' '), 140)}`)),
        ].filter(Boolean).join('\n')
        try {
          const fresh = await write({ ...section, count: indexes.length, points: indexes.map(index => entries[index].points) }, asked)
          written.set(sectionId, entries.map((entry, index) => (keep.has(index) ? fresh[indexes.indexOf(index)] ?? entry : entry)))
        } catch (error) {
          if (api.signal.aborted) throw error
        }
      }

      await pool(sections, WORKERS, async section => {
        const checked = await checkSection(section, written.get(section.id), { exam: exam.title, language, signal: api.signal })
        fixed += checked.fixed
        written.set(section.id, checked.entries)
        api.progress(++done, total, 'checking')
      })
      const paper = {
        id: newId('ppr'),
        examId,
        n: Math.max(0, ...earlier.map(entry => entry.n ?? 0)) + 1,
        language,
        ...(paperLanguage !== language ? { paperLanguage } : {}),
        createdAt: stamp(),
        structure,
        ...assemblePaper(structure, written),
        checked: { fixed },
      }
      await store.writeJson(store.paths.examPaper(examId, paper.id), paper)
      return { paperId: paper.id, paper: paperSummary(paper, null) }
    }, { key: `exam/paper:${examId}`, meta: { examId } })
  }

  // ── sitting it ────────────────────────────────────────────────────────────

  // The attempt as the paper's page takes it.
  function shownAttempt(attempt) {
    if (!attempt) return null
    const { grades, ...rest } = attempt
    return { ...rest, ...(grades ? { grades } : {}) }
  }

  async function getPaper({ examId, paperId }) {
    const exam = await entry(examId)
    const paper = await readPaper(examId, paperId)
    const attempt = await readAttempt(examId, paperId)
    const course = await linkedCourse(exam)
    const answered = Object.values(attempt?.answers ?? {}).flatMap(answer => answer?.pictures ?? [])
    return {
      exam,
      course: course ? { id: course.id, title: course.title } : null,
      paper,
      attempt: shownAttempt(attempt),
      pictures: answered.length ? (await pictures.list(answered)).pictures.filter(Boolean) : [],
      job: jobs.running(`exam/grade:${paperId}`),
    }
  }

  // What the learner has put down so far, and the clock. Saved as they go.
  // On screen the clock is stored stopped (a page left or closed resumes
  // paused); a paper written on paper keeps running while the page is
  // away (running: since when, so time goes on). timeUp: the clock reached
  // the time allowed, so the answers as they are now are kept for the score
  // within time.
  async function saveAttempt({ examId, paperId, mode, clockMs, running = false, answers, timeUp = false }) {
    await entry(examId)
    const paper = await readPaper(examId, paperId)
    const given = answers && typeof answers === 'object' ? Object.entries(answers).slice(0, EXAM_LIMITS.paperQuestions) : []
    const cleaned = {}
    for (const [itemId, value] of given) {
      const found = findPaperItem(paper, itemId)
      if (!found || !value || typeof value !== 'object') continue
      const ids = Array.isArray(value.pictures) ? value.pictures.filter(id => isId(id, 'pic')) : []
      if (ids.length > QUESTION_PICTURES || new Set(ids).size !== ids.length || (ids.length && !isOpenItem(found.item))) throw new TutorError('invalid', 'Invalid answer pictures')
      if (ids.length) await pictures.claimPaper(ids, { examId, paperId, key: itemKey({ kind: 'paper', paperId, itemId }) })
      cleaned[itemId] = { response: cleanAnswer(found.item, value.response), pictures: ids, flagged: value.flagged === true }
    }
    let saved = null
    await store.updateJson(store.paths.examAttempt(examId, paperId), null, current => {
      if (current?.handedInAt) throw new TutorError('handed-in', 'This paper has been handed in')
      const next = current ?? { paperId, startedAt: stamp(), mode: 'screen', clock: { ms: 0 }, answers: {}, timeUp: null }
      if (mode === 'screen' || mode === 'paper') next.mode = mode
      const ms = Math.round(Number(clockMs))
      if (Number.isFinite(ms)) next.clock = { ms: Math.min(MAX_CLOCK_MS, Math.max(next.clock?.ms ?? 0, ms)), ...(running && next.mode === 'paper' ? { since: now().getTime() } : {}) }
      next.answers = { ...next.answers, ...cleaned }
      if (timeUp && !next.timeUp) next.timeUp = { ms: next.clock.ms, at: stamp(), answers: JSON.parse(JSON.stringify(next.answers)) }
      next.savedAt = stamp()
      saved = next
      return next
    })
    return { attempt: shownAttempt(saved) }
  }

  // An open answer marked by the model against its scoring points. Photos
  // too blurry to read leave it unread (a clearer photo grades it again),
  // and a marking that fails leaves it to be tried again: neither counts as
  // a blank answer.
  async function gradeOpen(paper, found, answer, { examId, signal }) {
    const { item } = found
    const key = itemKey({ kind: 'paper', paperId: paper.id, itemId: item.id })
    // Marking goes on for an exam taken off the plan meanwhile.
    const exam = await entry(examId).catch(() => ({ title: '' }))
    const learner = await teaching(exam, { course: await linkedCourse(exam), subject: paper.structure?.subject, query: item.prompt, few: true })
    // doubt: what the first look was not sure about. The second one is taken
    // by the teach model, thinking.
    const look = async (doubt = '') => {
      const purpose = doubt ? 'teach' : 'quick'
      let input = {}
      if (answer.pictures?.length) {
        const { views, images, refs } = await pictures.forAnswer(answer.pictures, { purpose, key, examId, signal })
        input = { views, refs, attachments: images.length ? { images, requireImages: true } : {} }
        if (!answer.response && refs.every(ref => ref.seen === 'none')) return { input, marked: { unreadable: true } }
      }
      const marked = await generateJson(llm, {
        purpose,
        ...(doubt ? { effort: 'low' } : {}),
        ...input.attachments,
        prompt: gradePaperPrompt({ item: askedItem(found), response: answer.response ?? '', views: input.views, language: paper.language, doubt, learner }),
        maxTokens: 3000,
        signal,
        normalize: raw => {
          if (raw?.unreadable === true) return { unreadable: true }
          if (!Array.isArray(raw?.awarded)) throw new Error('give "awarded": the points earned on each scoring point, in order')
          const unsure = text(raw.unsure, 300)
          return {
            awarded: item.scoring.map((row, index) => Math.min(row.points, Math.max(0, Math.round((Number(raw.awarded[index]) || 0) * 2) / 2))),
            feedback: text(raw.feedback, 1200),
            errorTag: text(raw.errorTag, 80),
            misconception: raw.misconception === true,
            ...(item.kind === 'work' ? { wrongStep: text(raw.wrongStep, 400), why: text(raw.why, 400), fix: text(raw.fix, 400) } : {}),
            ...(unsure ? { unsure } : {}),
          }
        },
      })
      return { input, marked }
    }
    try {
      let { input, marked } = await look()
      if (marked.unsure) {
        const first = { input, marked }
        ;({ input, marked } = await look(marked.unsure).then(again => (again.marked.unreadable ? first : again), error => { if (signal?.aborted) throw error; return first }))
      }
      for (const ref of input.refs ?? []) await pictures.remember(ref.id, { graded: ref.seen })
      const shown = input.refs ? { pictures: input.refs } : {}
      if (marked.unreadable) return gradeOf(item, 0, { unreadable: true, ...shown })
      return gradeOf(item, openPoints(item, marked.awarded), { ...marked, ...shown })
    } catch (error) {
      if (signal?.aborted) throw error
      if (error?.code === 'picture-missing' || error?.code === 'answer-unread') return gradeOf(item, 0, { unreadable: true })
      return gradeOf(item, 0, { failed: true })
    }
  }

  function gradeAnswer(paper, found, answer, options) {
    const { item } = found
    if (!isOpenItem(item)) return gradeOf(item, objectivePoints(item, answer?.response, paper.structure?.rules))
    if (!answer?.response && !answer?.pictures?.length) return gradeOf(item, 0, { blank: true })
    return gradeOpen(paper, found, answer, options)
  }

  const keep = (exam, course, paper, found, answer, grade) => papers.keep({ record: lessons.record, exam, course, paperId: paper.id, found, answer, grade, at: stamp() })

  // Hand the paper in and mark it: questions with a key at once, open ones
  // by the model, a few at a time. With time up before it was handed in,
  // the answers as they were then are marked too (only those changed
  // since need marking again), for the score within time.
  function handIn({ examId, paperId }) {
    return jobs.start('exam/grade', async api => {
      const exam = await entry(examId)
      const paper = await readPaper(examId, paperId)
      let attempt = null
      await store.updateJson(store.paths.examAttempt(examId, paperId), null, current => {
        const next = current ?? { paperId, startedAt: stamp(), mode: 'screen', clock: { ms: 0 }, answers: {}, timeUp: null }
        if (!next.handedInAt) next.handedInAt = stamp()
        attempt = next
        return next
      })
      if (attempt.grades) return { attempt: shownAttempt(attempt) }
      const course = await linkedCourse(exam)
      const questions = paperQuestions(paper)
      const open = questions.filter(found => isOpenItem(found.item)).length
      let done = 0
      api.progress(0, open, 'grading')
      const grades = {}
      await pool(questions, WORKERS, async found => {
        grades[found.item.id] = await gradeAnswer(paper, found, attempt.answers?.[found.item.id], { examId, signal: api.signal })
        if (isOpenItem(found.item)) api.progress(++done, open, 'grading')
      })
      let withinTime = null
      if (attempt.timeUp) {
        const timed = { ...grades }
        await pool(questions, WORKERS, async found => {
          const then = attempt.timeUp.answers?.[found.item.id]
          const last = attempt.answers?.[found.item.id]
          if (sameAnswer(then?.response, last?.response) && sameAnswer(then?.pictures ?? [], last?.pictures ?? [])) return
          timed[found.item.id] = await gradeAnswer(paper, found, then, { examId, signal: api.signal })
        })
        withinTime = { grades: timed, score: paperScore(paper, timed) }
      }
      for (const found of questions) grades[found.item.id] = await keep(exam, course, paper, found, attempt.answers?.[found.item.id], grades[found.item.id])
      let saved = null
      await store.updateJson(store.paths.examAttempt(examId, paperId), null, current => {
        saved = { ...current, grades, score: paperScore(paper, grades), withinTime, gradedAt: stamp() }
        return saved
      })
      return { attempt: shownAttempt(saved) }
    }, { key: `exam/grade:${paperId}`, meta: { examId, paperId } })
  }

  // An open answer marked again: its photos were too blurry (pictureIds:
  // clearer ones) or its marking failed.
  function regrade({ examId, paperId, itemId, pictureIds }) {
    return jobs.start('exam/regrade', async api => {
      const exam = await entry(examId)
      const paper = await readPaper(examId, paperId)
      const found = findPaperItem(paper, itemId)
      if (!found || !isOpenItem(found.item)) throw notFound()
      const attempt = await readAttempt(examId, paperId)
      if (!attempt?.grades) throw new TutorError('not-graded', 'This paper has not been marked yet')
      let answer = attempt.answers?.[itemId] ?? { response: null, pictures: [] }
      if (pictureIds) {
        if (pictureIds.length > QUESTION_PICTURES) throw new TutorError('invalid', 'Invalid answer pictures')
        if (pictureIds.length) await pictures.claimPaper(pictureIds, { examId, paperId, key: itemKey({ kind: 'paper', paperId, itemId }) })
        answer = { ...answer, pictures: pictureIds }
      }
      const course = await linkedCourse(exam)
      const grade = await keep(exam, course, paper, found, answer, await gradeAnswer(paper, found, answer, { examId, signal: api.signal }))
      let saved = null
      await store.updateJson(store.paths.examAttempt(examId, paperId), null, current => {
        saved = rescored(paper, { ...current, answers: { ...current.answers, [itemId]: answer } }, itemId, grade)
        return saved
      })
      return { attempt: shownAttempt(saved) }
    }, { key: `exam/regrade:${paperId}:${itemId}`, meta: { examId, paperId } })
  }

  // ── the exam's own mistake book (an exam without a course) ────────────────

  async function mistakeRound({ examId }) {
    const exam = await entry(examId)
    const round = await papers.bookRound(examId)
    return { ...round, title: exam.title }
  }

  // An answer in a round of the exam's own mistakes.
  async function mistakeAnswer({ examId, source, response, pictureIds = [], score, correct, sig }) {
    await entry(examId)
    if (source?.kind !== 'paper' || source.examId !== examId) throw new TutorError('invalid', 'Invalid question')
    const key = itemKey(source)
    const refs = pictureIds.length ? await pictures.claimPaper(pictureIds, { examId, key }) : []
    const id = newId('evd')
    await papers.bookNote(examId, { source, response, ...(refs.length ? { pictures: refs } : {}), id, at: stamp(), score: Math.min(1, Math.max(0, Number(score) || 0)), correct: correct === true, ...(sig ? { sig } : {}) }, null)
    return { evidenceId: id }
  }

  // Such an answer, given by mistake, taken back. The photos it alone used
  // are free for another try.
  async function takeBack({ examId, evidenceId }) {
    await entry(examId)
    const photos = await papers.bookTakeBack(examId, evidenceId)
    if (photos.length) {
      const used = await pictures.retainedExam(examId)
      await pictures.release(photos.map(ref => ref.id).filter(id => !used.has(id)), owner => owner.examId === examId).catch(() => undefined)
    }
    return { mastery: {}, needs: {}, recommendation: null }
  }

  // ── around the exam ───────────────────────────────────────────────────────

  // The exams ahead that belong to a course, for its page.
  async function forCourse({ courseId, today }) {
    const plan = await store.readJson(store.paths.plan(), null)
    const day = /^\d{4}-\d{2}-\d{2}$/u.test(String(today ?? '')) ? today : toDay(now())
    const out = []
    for (const exam of (plan?.exams ?? []).filter(item => item.courseId === courseId && item.day >= day).sort((a, b) => a.day.localeCompare(b.day))) {
      const detail = await store.readJson(store.paths.exam(exam.id), null).catch(() => null)
      const list = await papersOf(exam.id)
      out.push({ ...exam, ready: Boolean(detail?.structure), papers: list.length })
    }
    return { exams: out }
  }

  // What the plan needs of each exam with a structure: its time allowed, its
  // topics and the days its papers were handed in.
  async function planInfo() {
    const plan = await store.readJson(store.paths.plan(), null)
    const out = []
    for (const exam of plan?.exams ?? []) {
      const detail = await store.readJson(store.paths.exam(exam.id), null).catch(() => null)
      if (!detail?.structure) continue
      const handedIn = []
      for (const paperId of await store.listIds(store.paths.examAttempts(exam.id), 'ppr')) {
        const attempt = await readAttempt(exam.id, paperId)
        if (attempt?.handedInAt) handedIn.push(toDay(new Date(attempt.handedInAt)))
      }
      out.push({ id: exam.id, title: exam.title, day: exam.day, courseId: exam.courseId ?? null, minutes: detail.structure.minutes, topics: detail.structure.topics ?? [], mapped: detail.structure.mapped === true, handedIn: handedIn.sort() })
    }
    return out
  }

  // The exam was taken off the plan: its papers, answers, photos and
  // mistakes go with it. Past papers stay in the library.
  async function removed({ examId, courseId }) {
    const ids = await store.listIds(store.paths.examPapers(examId), 'ppr')
    if (courseId && ids.length) await mistakes.dropPapers(courseId, ids).catch(() => false)
    await pictures.removeExam(examId)
    await store.removeDir(store.paths.examDir(examId))
  }

  return Object.freeze({ get, saveRequirements, structure, saveStructure, revise, applyProposal, discardProposal, createPaper, getPaper, saveAttempt, handIn, regrade, mistakeRound, mistakeAnswer, takeBack, forCourse, planInfo, removed })
}
