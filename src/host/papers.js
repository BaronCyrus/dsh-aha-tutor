// Mock papers as their exams keep them (see host/exams.js), for the parts
// of the tutor that work on one question at a time: where a question of a
// paper is (for a check of it, an explanation, a mistake book), how a
// check's outcome reaches the paper's grades, where a marked answer is kept,
// and the mistake book of an exam without a course (the same rules as a
// course's, core/mistakes.js).

import { itemKey } from '../core/evidence-log.js'
import { askedItem, findPaperItem, gradeOf, isOpenItem, objectivePoints, paperScore, roundHalf, sameAnswer } from '../core/exam.js'
import { newId } from '../core/ids.js'
import { dropAnswer, dueMistakes, fixMistakes, itemSig, listMistakes, MISTAKE_ROUND, mistakeState, noteAnswer } from '../core/mistakes.js'
import { TutorError } from './generate.js'

export { askedItem }

// The grade of every question of an attempt, and its score, after one
// question's grade changed; the grades at the moment time was up follow
// where that answer had not changed since.
export function rescored(paper, attempt, itemId, grade) {
  const grades = { ...attempt.grades, [itemId]: grade }
  const next = { ...attempt, grades, score: paperScore(paper, grades) }
  if (attempt.withinTime?.grades) {
    const same = sameAnswer(attempt.timeUp?.answers?.[itemId]?.response, attempt.answers?.[itemId]?.response) && sameAnswer(attempt.timeUp?.answers?.[itemId]?.pictures, attempt.answers?.[itemId]?.pictures)
    const timed = same ? { ...attempt.withinTime.grades, [itemId]: grade } : attempt.withinTime.grades
    next.withinTime = { grades: timed, score: paperScore(paper, timed) }
  }
  return next
}

export function createPapers({ store }) {
  const notFound = () => new TutorError('not-found', 'Not found')
  const bookPath = examId => store.paths.examMistakes(examId)
  const itemsOf = value => (Array.isArray(value?.items) ? value.items : [])

  async function examEntry(examId) {
    const plan = await store.readJson(store.paths.plan(), null)
    return (plan?.exams ?? []).find(exam => exam.id === examId) ?? null
  }

  function replaceItem(paper, itemId, next) {
    for (const section of paper.sections ?? []) {
      section.entries = (section.entries ?? []).map(entry => {
        if (entry.kind === 'group') return { ...entry, parts: entry.parts.map(part => (part.id === itemId ? next : part)) }
        return entry.id === itemId ? next : entry
      })
    }
    return paper
  }

  // A fix of a question keeps what the paper gave it: its number, points,
  // scoring points and topic; a question on a passage keeps the passage
  // apart from its own prompt.
  function fixedPart(found, next) {
    const { item, group } = found
    let prompt = next.prompt
    if (group?.stem && typeof prompt === 'string' && prompt.startsWith(group.stem)) prompt = prompt.slice(group.stem.length).trim() || item.prompt
    const figure = group && ((group.svg && next.svg === group.svg) || (group.plot && JSON.stringify(next.plot) === JSON.stringify(group.plot)))
    const { svg, plot, ...rest } = next
    return {
      ...rest,
      prompt,
      ...(figure ? {} : { ...(svg ? { svg } : {}), ...(plot ? { plot } : {}) }),
      id: item.id,
      number: item.number,
      points: item.points,
      ...(item.scoring ? { scoring: item.scoring } : {}),
      ...(item.topic ? { topic: item.topic } : {}),
    }
  }

  // Where a paper keeps a question: the question as asked (with its
  // passage), the paper, the exam's materials, and save(change), which
  // rewrites it there and returns it as asked.
  async function place(source) {
    const path = store.paths.examPaper(source.examId, source.paperId)
    const paper = await store.readJson(path, null)
    const found = paper ? findPaperItem(paper, source.itemId) : null
    if (!found) throw notFound()
    const exam = await examEntry(source.examId)
    const detail = await store.readJson(store.paths.exam(source.examId), null)
    const save = async change => {
      let saved = null
      await store.updateJson(path, null, value => {
        const hit = value ? findPaperItem(value, source.itemId) : null
        if (!hit) throw notFound()
        const stored = fixedPart(hit, change(askedItem(hit)))
        saved = askedItem({ ...hit, item: stored })
        return replaceItem(value, source.itemId, stored)
      })
      return saved
    }
    return {
      item: askedItem(found),
      paper,
      exam,
      language: paper.language ?? 'zh-CN',
      scope: `${exam?.title ?? ''} — mock paper ${paper.n ?? 1}`.trim(),
      materialIds: [...new Set([...(detail?.requirements?.materialIds ?? []), ...(detail?.requirements?.sampleIds ?? [])])],
      save,
    }
  }

  // A check of a paper's question fixed it or graded the answer to it
  // again: the attempt's grade follows (a question graded by its key is
  // graded again by the fixed key; an open one takes the new grade as its
  // share of the points), and so does the exam's own mistake book. change:
  // { before, item, verdict, fixed, result, response }.
  async function checked(source, change) {
    const paper = await store.readJson(store.paths.examPaper(source.examId, source.paperId), null)
    const found = paper ? findPaperItem(paper, source.itemId) : null
    if (!found) return null
    const stored = found.item
    let updated = null
    let settled = false
    await store.updateJson(store.paths.examAttempt(source.examId, source.paperId), null, attempt => {
      const old = attempt?.grades?.[source.itemId]
      if (!old) return attempt
      const answer = attempt.answers?.[source.itemId] ?? {}
      let grade
      if (isOpenItem(stored)) {
        // Only a new grade of the answer handed in changes the paper's.
        if (!change.result || (change.evidenceId ?? null) !== (old.evidenceId ?? null)) return attempt
        // One the marker was not sure about is settled now.
        const { unsure, ...known } = old
        settled = Boolean(unsure)
        grade = gradeOf(stored, roundHalf((Number(change.result.score) || 0) * stored.points), { ...known, feedback: change.result.feedback ?? old.feedback ?? '', checked: change.verdict })
      } else {
        grade = gradeOf(stored, objectivePoints(stored, answer.response, paper.structure?.rules), { ...old, checked: change.verdict })
      }
      updated = rescored(paper, attempt, source.itemId, grade)
      return updated
    })
    const exam = await examEntry(source.examId)
    if (exam && !exam.courseId && (change.fixed || change.result)) {
      const key = itemKey(source)
      const answers = change.result && change.evidenceId ? [{ id: change.evidenceId, at: change.at, response: change.response, score: change.result.score, correct: change.result.correct }] : []
      await bookUpdate(source.examId, entries => fixMistakes(entries, { key, before: change.before, item: change.item, fixed: change.fixed, verdict: change.verdict, answers, place: { source: bookSource(source), lessonId: null, unitId: null, conceptIds: change.item.conceptIds ?? [] } }))
    }
    // It was kept nowhere while nobody was sure; it counts from now on.
    if (exam && updated && settled) {
      const kept = await keep({ record: change.record, exam, course: change.course, paperId: source.paperId, found, answer: updated.answers?.[source.itemId], grade: updated.grades[source.itemId], at: change.at })
      if (kept.evidenceId) await store.updateJson(store.paths.examAttempt(source.examId, source.paperId), null, attempt => (updated = rescored(paper, attempt, source.itemId, { ...attempt.grades[source.itemId], evidenceId: kept.evidenceId })))
    }
    return updated ? { score: updated.score, grade: updated.grades[source.itemId] } : null
  }

  // A marked answer goes where its exam keeps answers: toward the linked
  // course's mastery and mistake book (record: lessons.record), or the
  // exam's own book. One without a settled grade (photos nobody could read,
  // a marking that failed or that the marker was not sure about) waits.
  async function keep({ record, exam, course, paperId, found, answer, grade, at }) {
    if (grade.unreadable || grade.failed || grade.unsure || grade.evidenceId) return grade
    const source = { kind: 'paper', examId: exam.id, paperId, itemId: found.item.id }
    const asked = askedItem(found)
    const sig = itemSig(asked)
    const conceptIds = found.item.conceptIds ?? []
    const score = grade.max ? grade.points / grade.max : 0
    if (course) {
      const recorded = await record({
        courseId: course.id,
        conceptIds,
        evidence: { kind: 'quiz', score, correct: grade.correct, partial: grade.partial, question: sig, itemKind: found.item.kind, ...(grade.errorTag ? { errorTag: grade.errorTag } : {}) },
        item: { source: { ...source, courseId: course.id }, response: answer?.response ?? '', sig, pictureIds: answer?.pictures ?? [] },
      }).catch(() => null)
      return recorded?.evidenceId ? { ...grade, evidenceId: recorded.evidenceId } : grade
    }
    const id = newId('evd')
    await bookNote(exam.id, { source, response: answer?.response ?? '', ...(grade.pictures?.length ? { pictures: grade.pictures } : {}), id, at, score, correct: grade.correct, conceptIds }, asked)
    return { ...grade, evidenceId: id }
  }

  // ── the mistake book of an exam without a course ──────────────────────────

  const bookSource = source => ({ kind: 'paper', examId: source.examId, paperId: source.paperId, itemId: source.itemId })

  async function bookRead(examId) {
    return itemsOf(await store.readJson(bookPath(examId), null))
  }

  async function bookUpdate(examId, change) {
    if (!change(await bookRead(examId))) return false
    let changed = false
    await store.updateJson(bookPath(examId), null, value => {
      const next = change(itemsOf(value))
      changed = Boolean(next)
      return { items: next ?? itemsOf(value) }
    })
    return changed
  }

  // An answer to a question of one of the exam's papers (see noteAnswer):
  // { source, response, pictures, id, at, score, correct, conceptIds }.
  async function bookNote(examId, answer, item) {
    const key = itemKey(answer.source)
    const sig = answer.sig ?? itemSig(item)
    return bookUpdate(examId, entries => noteAnswer(entries, { ...answer, key, sig, source: bookSource(answer.source), lessonId: null, unitId: null }, item))
  }

  // An answer in a round of the exam's own mistakes, taken back (id: its
  // evidence id). Returns its photos.
  async function bookTakeBack(examId, id) {
    const attempt = (await bookRead(examId)).flatMap(entry => entry.attempts).find(entry => entry.id === id)
    await bookUpdate(examId, entries => dropAnswer(entries, id))
    return attempt?.pictures ?? []
  }

  async function bookList(examId) {
    return listMistakes(await bookRead(examId))
  }

  // The exam's mistakes due again, as questions to redo (at most a round).
  async function bookRound(examId, now = Date.now()) {
    const due = dueMistakes(await bookRead(examId), now)
    return {
      items: due.slice(0, MISTAKE_ROUND).map(entry => {
        const state = mistakeState(entry)
        return { item: entry.item, source: { ...entry.source }, sig: entry.sig, mistake: { wrong: state.wrong, lastWrongAt: state.lastWrongAt, ...(state.pictures ? { pictures: state.pictures } : {}) } }
      }),
      more: Math.max(0, due.length - MISTAKE_ROUND),
    }
  }

  // A question as the exam's book keeps it (key and sig), when its paper
  // keeps another in its place now. Null when not in the book.
  async function bookPlace(examId, key, sig) {
    const entry = (await bookRead(examId)).find(item => item.key === key && item.sig === sig)
    if (!entry) return null
    const save = async change => {
      let saved = null
      await store.updateJson(bookPath(examId), null, value => {
        const items = itemsOf(value)
        const index = items.findIndex(item => item.key === key && item.sig === sig)
        if (index < 0) throw notFound()
        saved = change(items[index].item)
        items[index] = { ...items[index], item: saved, sig: itemSig(saved) }
        return { items }
      })
      return saved
    }
    return { item: entry.item, save }
  }

  return Object.freeze({ place, checked, keep, examEntry, bookRead, bookNote, bookTakeBack, bookList, bookRound, bookPlace, bookUpdate })
}
