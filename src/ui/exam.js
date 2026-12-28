// Exam prep in the browser: what the exam page and a mock paper's page
// show — the answer sheet, the clock, section headings, the structure
// table's edits and the report — worked out without React so it can be
// tested.

import { isOpenItem, paperQuestions, roundHalf, SECTION_KINDS, splitPoints, structureTotals, UNWRITTEN_KINDS } from '../core/exam.js'
import { daysBetween } from '../core/planner.js'

const CHINESE = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII']
const pad = value => String(value).padStart(2, '0')

// A section's mark on the paper: 一、 in Chinese, I. otherwise.
export function sectionMark(index, language = 'zh-CN') {
  return String(language).startsWith('zh') ? `${CHINESE[index] ?? index + 1}、` : `${ROMAN[index] ?? index + 1}. `
}

// Whether the learner has put anything down for a question.
export function isAnswered(answer) {
  if (!answer) return false
  if (answer.pictures?.length) return true
  const response = answer.response
  if (Array.isArray(response)) return response.length > 0
  return typeof response === 'string' ? response.trim().length > 0 : response !== null && response !== undefined
}

// The answer sheet: every question's number, and whether it is answered or
// flagged to come back to.
export function answerSheet(paper, answers = {}) {
  return paperQuestions(paper).map(({ item, sectionId }) => ({ id: item.id, number: item.number, sectionId, answered: isAnswered(answers[item.id]), flagged: answers[item.id]?.flagged === true }))
}

export function sheetCounts(sheet) {
  return { answered: sheet.filter(entry => entry.answered).length, empty: sheet.filter(entry => !entry.answered).length, flagged: sheet.filter(entry => entry.flagged).length }
}

// A time as a clock shows it: 05:07, or 1:05:07 past an hour.
export function clockText(ms) {
  const total = Math.max(0, Math.floor(Math.abs(Number(ms) || 0) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${pad(minutes)}:${pad(total % 60)}`
}

// What the clock of a paper shows: time left, or time over once it is up.
export function clockView(elapsedMs, minutes) {
  const limit = minutes * 60_000
  const left = limit - elapsedMs
  return { left: Math.max(0, left), over: Math.max(0, -left), up: left <= 0, text: left > 0 ? clockText(left) : `+${clockText(-left)}`, low: left > 0 && left <= Math.min(5 * 60_000, limit / 10) }
}

// How many questions a written section has, what each is worth when all
// are worth the same (null otherwise), and its points in all.
export function sectionPoints(section) {
  const items = (section.entries ?? []).flatMap(entry => (entry.kind === 'group' ? entry.parts : [entry]))
  const points = items.map(item => item.points)
  return { count: items.length, each: points.length && points.every(value => value === points[0]) ? points[0] : null, total: roundHalf(points.reduce((sum, value) => sum + value, 0)) }
}

// The numbers of the questions on a passage: "21–24", or "21".
export function groupRange(group) {
  const numbers = group.parts.map(part => part.number)
  return numbers.length > 1 ? `${numbers[0]}–${numbers.at(-1)}` : numbers[0] ?? ''
}

// Lines of room under an open question on the printed paper, by its points.
export function answerLines(item) {
  if (!isOpenItem(item)) return 0
  return Math.min(24, Math.max(3, Math.round(item.points * (item.kind === 'work' ? 1.5 : 1))))
}

// ── the structure table ────────────────────────────────────────────────────

// The table's rows: each section with its subtotal, and the totals.
export function structureRows(structure) {
  const rows = (structure?.sections ?? []).map(section => ({
    ...section,
    unwritten: UNWRITTEN_KINDS.includes(section.kind),
    uniform: section.points.every(value => value === section.points[0]),
    subtotal: roundHalf(section.points.reduce((sum, value) => sum + value, 0)),
  }))
  return { rows, ...structureTotals(structure ?? { sections: [] }) }
}

const clampCount = value => Math.min(40, Math.max(1, Math.round(Number(value)) || 1))
const clampPoints = value => Math.min(60, Math.max(0.5, Math.round((Number(value) || 0) * 2) / 2 || 0.5))

// A section edited in the table: its kind, title, count, points (one
// number for all its questions, or a list), passages. The points follow
// a new count: a uniform section keeps its points each, a listed one
// keeps its first ones and repeats its last.
export function editSection(structure, index, patch) {
  const sections = structure.sections.map((section, at) => {
    if (at !== index) return section
    const next = { ...section, ...patch }
    if (!SECTION_KINDS.includes(next.kind)) next.kind = section.kind
    next.count = clampCount(next.count)
    let points = patch.points !== undefined ? patch.points : section.points
    if (!Array.isArray(points)) points = Array(next.count).fill(clampPoints(points))
    points = points.map(clampPoints)
    next.points = Array.from({ length: next.count }, (_, at2) => points[at2] ?? points.at(-1))
    if (next.kind === 'reading' || next.kind === 'cloze') next.passages = Math.min(next.count, Math.max(1, Math.round(Number(next.passages)) || 1))
    else delete next.passages
    delete next.guessed
    return next
  })
  return { ...structure, sections, guessed: { ...structure.guessed, sections: false, points: false } }
}

// A section's points shared out again to add up to `total`.
export function sectionTotal(structure, index, total) {
  const section = structure.sections[index]
  return editSection(structure, index, { points: splitPoints(Math.max(0.5 * section.count, Number(total) || 0), section.points) })
}

export function addSection(structure, kind = 'choice', title = '') {
  const sections = [...structure.sections, { id: `s${structure.sections.length + 1}`, title, kind, count: 5, points: Array(5).fill(kind === 'work' ? 10 : 3) }]
  return { ...structure, sections: sections.map((section, at) => ({ ...section, id: `s${at + 1}` })) }
}

export function removeSection(structure, index) {
  return { ...structure, sections: structure.sections.filter((_, at) => at !== index).map((section, at) => ({ ...section, id: `s${at + 1}` })) }
}

export function moveSection(structure, index, delta) {
  const target = index + delta
  if (target < 0 || target >= structure.sections.length) return structure
  const sections = [...structure.sections]
  ;[sections[index], sections[target]] = [sections[target], sections[index]]
  return { ...structure, sections: sections.map((section, at) => ({ ...section, id: `s${at + 1}` })) }
}

// The learner changed a setting the teacher had guessed: it is theirs now.
export function settled(structure, key, patch) {
  return { ...structure, ...patch, guessed: { ...structure.guessed, [key]: false } }
}

// ── the report ─────────────────────────────────────────────────────────────

// A handed-in paper as its report shows it: the score (and within time),
// the time used, each section's rate, the topics that lost most, the
// questions not fully right, those the marker was not sure about (their
// points count, but they are kept nowhere until the teacher checks them),
// and those still to be marked (photos too blurry, a marking that failed).
export function reportView(paper, attempt) {
  const grades = attempt?.grades ?? {}
  const score = attempt?.score ?? { points: 0, max: paper.total, sections: [], topics: [] }
  const minutes = paper.structure?.minutes ?? 0
  const usedMs = attempt?.clock?.ms ?? 0
  const questions = paperQuestions(paper)
  return {
    points: score.points,
    max: score.max,
    fullTotal: paper.fullTotal,
    unwritten: (paper.sections ?? []).filter(section => section.unwritten).map(section => ({ title: section.title, kind: section.kind, points: section.points })),
    withinTime: attempt?.withinTime?.score && attempt.withinTime.score.points !== score.points ? attempt.withinTime.score.points : null,
    usedMs,
    overMs: Math.max(0, usedMs - minutes * 60_000),
    mode: attempt?.mode ?? 'screen',
    sections: score.sections.map(section => ({ ...section, rate: section.max ? section.points / section.max : 0 })),
    topics: score.topics.filter(topic => topic.lost > 0).slice(0, 3),
    missed: questions.filter(({ item }) => grades[item.id] && !grades[item.id].correct && !grades[item.id].unreadable && !grades[item.id].failed && !grades[item.id].unsure).map(({ item }) => item.id),
    unsure: questions.filter(({ item }) => grades[item.id]?.unsure).map(({ item }) => item.id),
    pending: questions.filter(({ item }) => grades[item.id]?.unreadable || grades[item.id]?.failed).map(({ item }) => item.id),
  }
}

// The concept to practise for a topic that lost points: the one most of its
// missed questions test, else the topic's first.
export function topicToPractise(paper, attempt, topicId) {
  const missed = new Map()
  for (const { item, group } of paperQuestions(paper)) {
    const grade = attempt?.grades?.[item.id]
    if ((item.topic ?? group?.topic) !== topicId || !grade || grade.correct) continue
    for (const id of item.conceptIds ?? []) missed.set(id, (missed.get(id) ?? 0) + 1)
  }
  return [...missed].sort((a, b) => b[1] - a[1])[0]?.[0] ?? paper.structure?.topics?.find(topic => topic.id === topicId)?.conceptIds?.[0] ?? null
}

// Days from today to the exam (0 on the day, negative after it).
export function daysLeft(examDay, today) {
  return examDay && today ? daysBetween(today, examDay) : null
}

// Where the review round before an exam stands (see host/learner.js
// roundView): nothing of it learned yet (none), all reviewed (done), not
// started (before) or under way (now).
export function roundPhase(round, today) {
  if (!round?.total) return 'none'
  if (round.done >= round.total) return 'done'
  return round.start > today ? 'before' : 'now'
}

// What does not fit before the exam, and the study time that would do.
export function roundShort(t, round) {
  if (round?.fits === undefined) return ''
  return `${t('examRoundShort', { fits: round.fits })}${round.neededWeeklyMinutes ? t('examRoundMinutes', { minutes: round.neededWeeklyMinutes }) : ''}`
}

// What a proposed structure changes, line by line: the time, the level,
// the rules, each section added, removed or changed (kind, title, count,
// points, passages), and topics added or removed.
export function structureDiff(before, after) {
  const lines = []
  if (!before || !after) return lines
  if (before.minutes !== after.minutes) lines.push({ kind: 'minutes', from: before.minutes, to: after.minutes })
  if (before.level !== after.level) lines.push({ kind: 'level', from: before.level, to: after.level })
  if (before.rules?.multi !== after.rules?.multi) lines.push({ kind: 'multi', from: before.rules?.multi, to: after.rules?.multi })
  if (before.rules?.calculator !== after.rules?.calculator) lines.push({ kind: 'calculator', from: before.rules?.calculator, to: after.rules?.calculator })
  const mix = value => `${value?.easy ?? 0}/${value?.medium ?? 0}/${value?.hard ?? 0}`
  if (mix(before.mix) !== mix(after.mix)) lines.push({ kind: 'mix', from: mix(before.mix), to: mix(after.mix) })
  const label = section => section.title || section.kind
  const count = Math.max(before.sections.length, after.sections.length)
  for (let index = 0; index < count; index += 1) {
    const was = before.sections[index]
    const now = after.sections[index]
    if (!was) lines.push({ kind: 'section-added', index, title: label(now), count: now.count, points: now.points.reduce((sum, value) => sum + value, 0) })
    else if (!now) lines.push({ kind: 'section-removed', index, title: label(was) })
    else {
      const changes = ['kind', 'title', 'count', 'passages'].filter(key => (was[key] ?? null) !== (now[key] ?? null))
      if (JSON.stringify(was.points) !== JSON.stringify(now.points)) changes.push('points')
      if (changes.length) lines.push({ kind: 'section-changed', index, title: label(now), changes, from: was, to: now })
    }
  }
  const names = list => new Set((list ?? []).map(topic => topic.name))
  const old = names(before.topics)
  const fresh = names(after.topics)
  const added = [...fresh].filter(name => !old.has(name))
  const removed = [...old].filter(name => !fresh.has(name))
  if (added.length) lines.push({ kind: 'topics-added', names: added })
  if (removed.length) lines.push({ kind: 'topics-removed', names: removed })
  return lines
}
