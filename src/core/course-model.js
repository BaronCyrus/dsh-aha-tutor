// Course structure: normalizers turn model output (or edited client data)
// into the stored shape, and helpers answer questions about a course and its
// progress. Every limit here protects the UI and the token budget.

import { partOf } from './course-parts.js'
import { fingerprint, newId } from './ids.js'
import { normalizeSources, normalizeTerms } from './lesson-sources.js'
import { normalizePlot } from './plot.js'

export const COURSE_SCHEMA_VERSION = 1
export const LIMITS = Object.freeze({
  questions: 6,
  options: 5,
  // What a course holds. A model plans one within DESIGN; joining courses
  // (merge.js) and adding to one may take it further.
  units: 60,
  lecturesPerUnit: 8,
  lessonsPerLecture: 8,
  lessons: 400,
  // Ideas a lesson builds on (see prerequisiteGaps in syllabus.js).
  requires: 6,
  // What a 系统课 takes for granted that the learner knows (see syllabus.js).
  assumed: 16,
  objectives: 5,
  concepts: 6,
  projects: 40,
  milestones: 6,
  rubric: 8,
  starterFiles: 12,
  starterFileBytes: 64 * 1024,
  practiceItems: 12,
  quizItems: 30,
  options4: 6,
  cards: 60,
  libraryCards: 300,
  sheetSections: 24,
  sheetItems: 16,
  // Materials one course, study tool or question may use, everywhere they
  // are picked: the prompts share their room out among them.
  materials: 30,
})

// The most a new course is planned with.
export const DESIGN = Object.freeze({ units: 24, lessons: 240, projects: 3 })

export function text(value, max = 400) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/\u0000/gu, '').trim().slice(0, max)
}

// The name of something made from several materials: their titles joined,
// or the first two and how many in all when there are more than four.
export function materialsTitle(titles, language = 'zh-CN') {
  const names = (titles ?? []).map(title => text(title, 200)).filter(Boolean)
  if (names.length <= 4) return names.join(' + ')
  const first = `${names[0]} + ${names[1]}`
  if (/^zh/iu.test(String(language))) return `${first} 等 ${names.length} 份资料`
  if (/^vi/iu.test(String(language))) return `${first} và ${names.length - 2} tài liệu khác`
  return `${first} and ${names.length - 2} more`
}

function list(value, max, mapper) {
  return (Array.isArray(value) ? value : []).slice(0, max).map(mapper).filter(Boolean)
}

function strings(value, max, length = 200) {
  return list(value, max, item => text(typeof item === 'object' ? item?.text ?? item?.name ?? item?.title : item, length) || null)
}

function minutes(value, fallback = 15) {
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(90, Math.max(5, number)) : fallback
}

const EMOJI = /\p{Extended_Pictographic}/u

function emoji(value) {
  const match = EMOJI.exec(String(value ?? ''))
  return match ? match[0] : '📘'
}

// ── intake questionnaire ────────────────────────────────────────────────────

export function normalizeQuestionnaire(raw) {
  const source = Array.isArray(raw) ? raw : raw?.questions
  const questions = list(source, LIMITS.questions, (question, index) => {
    const prompt = text(question?.prompt ?? question?.question ?? question?.title, 200)
    if (!prompt) return null
    const options = list(question?.options, LIMITS.options, (option, optionIndex) => {
      const label = text(typeof option === 'string' ? option : option?.label ?? option?.title, 80)
      if (!label) return null
      return { id: String.fromCharCode(97 + optionIndex), label, detail: text(option?.detail ?? option?.description, 160) }
    })
    if (options.length < 2) return null
    return {
      id: `q${index + 1}`,
      prompt,
      topic: text(question?.topic ?? question?.key, 40),
      multi: question?.multi === true || question?.multiple === true,
      options,
    }
  })
  return { questions: questions.map((question, index) => ({ ...question, id: `q${index + 1}` })) }
}

export function intakeSummary(questionnaire, answers) {
  const lines = []
  for (const question of questionnaire?.questions ?? []) {
    const answer = answers?.[question.id]
    if (!answer) continue
    const picked = (answer.choice ?? [])
      .map(id => question.options.find(option => option.id === id))
      .filter(Boolean)
      .map(option => (option.detail ? `${option.label}（${option.detail}）` : option.label))
    const other = text(answer.other, 300)
    if (other) picked.push(other)
    if (picked.length) lines.push(`- ${question.prompt}：${picked.join('；')}`)
  }
  return lines.join('\n')
}

// ── blueprint ───────────────────────────────────────────────────────────────

function normalizeConcepts(raw, fallbackName) {
  const concepts = list(raw, LIMITS.concepts, item => {
    const name = text(typeof item === 'string' ? item : item?.name ?? item?.title, 80)
    if (!name) return null
    return { id: typeof item?.id === 'string' && /^cpt_[a-z0-9]+$/u.test(item.id) ? item.id : newId('cpt'), name }
  })
  if (!concepts.length && fallbackName) concepts.push({ id: newId('cpt'), name: text(fallbackName, 80) })
  return concepts
}

function keepId(value, prefix) {
  return typeof value === 'string' && new RegExp(`^${prefix}_[a-z0-9]{6,40}$`, 'u').test(value) ? value : newId(prefix)
}

// For syllabus.js, which shapes a 系统课's skeleton the same way.
export { emoji as courseEmoji, keepId, strings as stringList }

// How a lesson treats its idea: a feel for it first, then a precise
// statement, a derivation, its use on problems, or going beyond the basics.
// It shapes the board and shows beside the lesson.
export const LESSON_DEPTHS = Object.freeze(['intuition', 'definition', 'derivation', 'application', 'extension'])

// A lesson made from the course's materials keeps the pages it teaches
// from (`sources`, see lesson-sources.js) and words to find them by in the
// materials' language (`terms`).
export function normalizeLesson(raw) {
  const title = text(raw?.title, 120)
  if (!title) return null
  const sources = normalizeSources(raw?.sources)
  const terms = normalizeTerms(raw?.terms)
  // The ideas it builds on, by name, from earlier lessons or what the learner knows.
  const requires = [...new Set(strings(raw?.requires ?? raw?.prerequisites, LIMITS.requires, 80))]
  return {
    id: keepId(raw?.id, 'les'),
    title,
    summary: text(raw?.summary ?? raw?.description, 300),
    objectives: strings(raw?.objectives ?? raw?.goals, LIMITS.objectives),
    concepts: normalizeConcepts(raw?.concepts, title),
    estMinutes: minutes(raw?.estMinutes ?? raw?.minutes),
    kind: ['lesson', 'remedial', 'review', 'challenge'].includes(raw?.kind) ? raw.kind : 'lesson',
    ...(LESSON_DEPTHS.includes(raw?.depth) ? { depth: raw.depth } : {}),
    ...(requires.length ? { requires } : {}),
    ...(sources.length ? { sources } : {}),
    ...(terms.length ? { terms } : {}),
  }
}

export function normalizeUnits(rawUnits) {
  let lessonBudget = LIMITS.lessons
  return list(rawUnits, LIMITS.units, unit => {
    const title = text(unit?.title, 120)
    if (!title) return null
    const lectures = list(unit?.lectures, LIMITS.lecturesPerUnit, lecture => {
      const lectureTitle = text(lecture?.title, 120)
      if (!lectureTitle) return null
      const lessons = list(lecture?.lessons, LIMITS.lessonsPerLecture, lesson => {
        if (lessonBudget <= 0) return null
        const normalized = normalizeLesson(lesson)
        if (normalized) lessonBudget -= 1
        return normalized
      })
      if (!lessons.length) return null
      return { id: keepId(lecture?.id, 'lec'), title: lectureTitle, summary: text(lecture?.summary, 300), lessons }
    })
    if (!lectures.length) return null
    return {
      id: keepId(unit?.id, 'unt'),
      title,
      summary: text(unit?.summary, 400),
      objectives: strings(unit?.objectives, LIMITS.objectives),
      lectures,
      // A 系统课's unit for what the learner said they do not know yet.
      ...(unit?.prerequisite === true ? { prerequisite: true } : {}),
    }
  })
}

// The units of an outline as a model wrote it, those it put into another one
// taken out again: a bracket left open takes what comes after it in, and an
// entry among lectures that has lectures itself is a unit, one among lessons
// that has lessons is a lecture.
export function liftUnits(units) {
  const lift = (entries, inside, below) => (Array.isArray(entries) ? entries : []).flatMap(entry => {
    const within = Array.isArray(entry?.[inside]) ? entry[inside] : []
    const nested = within.filter(item => Array.isArray(item?.[inside]))
    const rest = within.filter(item => !nested.includes(item))
    const own = below && Array.isArray(entry?.[inside]) ? { ...entry, [inside]: below(rest) } : nested.length ? { ...entry, [inside]: rest } : entry
    return [...(nested.length && !rest.length ? [] : [own]), ...lift(nested, inside, below)]
  })
  return lift(units, 'lectures', lectures => lift(lectures, 'lessons'))
}

// What an outline holds beyond what a course can (`most`), or null when it
// fits. normalizeUnits drops whatever is over without a word, so outlines a
// model writes or a learner edits are checked first. Counts what the
// normalizers keep: entries with a title, lectures with lessons, units with
// lectures. `total` says the course as a whole is too big; `crowded` lists
// units with too many lectures and lectures with too many lessons.
export function outlineOverflow(rawUnits, most = LIMITS) {
  const titled = value => (Array.isArray(value) ? value : []).filter(entry => text(entry?.title, 120))
  let units = 0
  let lessons = 0
  const crowded = []
  for (const unit of titled(rawUnits)) {
    const lectures = titled(unit.lectures).map(lecture => ({ title: text(lecture.title, 120), count: titled(lecture.lessons).length })).filter(lecture => lecture.count)
    if (!lectures.length) continue
    units += 1
    if (lectures.length > LIMITS.lecturesPerUnit) crowded.push({ kind: 'lectures', title: text(unit.title, 120), count: lectures.length })
    for (const lecture of lectures) {
      lessons += lecture.count
      if (lecture.count > LIMITS.lessonsPerLecture) crowded.push({ kind: 'lessons', title: lecture.title, count: lecture.count })
    }
  }
  const total = units > most.units || lessons > most.lessons
  return total || crowded.length ? { units, lessons, total, crowded } : null
}

// The problem with an outline that does not fit, said to the model that
// wrote it, so that it can rewrite it to fit instead of losing the end.
export function overflowProblem(overflow, most = LIMITS) {
  const parts = []
  if (overflow.units > most.units) parts.push(`it has ${overflow.units} units and a course holds at most ${most.units}`)
  if (overflow.lessons > most.lessons) parts.push(`it has ${overflow.lessons} lessons and a course holds at most ${most.lessons}`)
  for (const entry of overflow.crowded ?? []) {
    parts.push(entry.kind === 'lectures'
      ? `unit "${entry.title}" has ${entry.count} lectures and a unit holds at most ${LIMITS.lecturesPerUnit}`
      : `lecture "${entry.title}" has ${entry.count} lessons and a lecture holds at most ${LIMITS.lessonsPerLecture}`)
  }
  return `The outline does not fit: ${parts.join('; ')}. Split a crowded unit or lecture in two, and where the whole course is too big, merge closely related lessons, so that nothing has to be cut.`
}

export function normalizeProject(raw) {
  const title = text(raw?.title, 120)
  if (!title) return null
  const kind = ['code', 'writing', 'analysis', 'design', 'practice', 'other'].includes(raw?.kind) ? raw.kind : 'other'
  const starterFiles = list(raw?.starterFiles ?? raw?.files, LIMITS.starterFiles, file => {
    const path = safeRelativePath(file?.path ?? file?.name)
    if (!path) return null
    const content = String(file?.content ?? '').slice(0, LIMITS.starterFileBytes)
    return { path, content }
  })
  return {
    id: keepId(raw?.id, 'prj'),
    title,
    kind,
    brief: text(raw?.brief ?? raw?.description, 2000),
    skills: strings(raw?.skills, 8, 80),
    milestones: list(raw?.milestones, LIMITS.milestones, (item, index) => {
      const milestone = text(typeof item === 'string' ? item : item?.title, 160)
      return milestone ? { id: `m${index + 1}`, title: milestone, detail: text(item?.detail, 600) } : null
    }),
    rubric: list(raw?.rubric, LIMITS.rubric, (item, index) => {
      const criterion = text(typeof item === 'string' ? item : item?.criterion ?? item?.title, 160)
      if (!criterion) return null
      const points = Math.round(Number(item?.points))
      return { id: `r${index + 1}`, criterion, points: Number.isFinite(points) && points > 0 ? Math.min(100, points) : 10, detail: text(item?.detail, 400) }
    }),
    starterFiles,
    unitId: typeof raw?.unitId === 'string' ? raw.unitId : null,
  }
}

// Relative POSIX path that stays inside the project directory and is a valid
// file name on Windows and macOS alike.
export function safeRelativePath(value) {
  const raw = String(value ?? '').replace(/\\/gu, '/').trim()
  if (!raw || raw.startsWith('/') || /^[a-z]:/iu.test(raw)) return null
  const parts = raw.split('/').filter(part => part && part !== '.')
  if (!parts.length || parts.length > 6) return null
  for (const part of parts) {
    if (part === '..' || /[<>:"|?*\u0000-\u001f]/u.test(part) || /[. ]$/u.test(part)) return null
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/iu.test(part)) return null
    if (part.length > 80) return null
  }
  return parts.join('/')
}

export function normalizeBlueprint(raw, { language } = {}) {
  const units = normalizeUnits(raw?.units)
  if (!units.length) throw new Error('blueprint has no usable units')
  return {
    title: text(raw?.title, 120) || units[0].title,
    subtitle: text(raw?.subtitle ?? raw?.tagline, 200),
    emoji: emoji(raw?.emoji),
    summary: text(raw?.summary ?? raw?.description, 1200),
    level: text(raw?.level, 40),
    language: text(raw?.language ?? language, 20) || 'zh-CN',
    units,
    projects: list(raw?.projects, LIMITS.projects, normalizeProject),
    // A 系统课 (see syllabus.js) and what it takes for granted.
    ...(raw?.scope === 'system' ? { scope: 'system' } : {}),
    ...(raw?.scope === 'system' && Array.isArray(raw?.assumed) ? { assumed: normalizeAssumed(raw.assumed) } : {}),
  }
}

// What a 系统课 takes for granted, each item ticked (known) or not; an
// unticked one is taught in the course's 先修 unit.
export function normalizeAssumed(raw) {
  const seen = new Set()
  return list(raw, LIMITS.assumed, item => {
    const name = text(typeof item === 'string' ? item : item?.name ?? item?.title, 80)
    if (!name || seen.has(name)) return null
    seen.add(name)
    return { id: typeof item?.id === 'string' && /^asm_[a-z0-9]{6,40}$/u.test(item.id) ? item.id : newId('asm'), name, detail: text(item?.detail ?? item?.description, 160), known: item?.known !== false }
  })
}

// The main title of "主标题：副标题" / "Title: subtitle", for compact labels.
export function shortCourseTitle(title) {
  const value = text(title, 200)
  const cut = value.search(/[：:]/u)
  return cut > 0 ? value.slice(0, cut).trim() : value
}

// The titles of a blueprint that is still being written (repaired from a
// truncated stream), so the learner can watch the outline grow.
export function blueprintOutline(raw) {
  const units = list(liftUnits(raw?.units), LIMITS.units, unit => {
    const title = text(unit?.title, 120)
    if (!title) return null
    const lectures = list(unit?.lectures, LIMITS.lecturesPerUnit, lecture => {
      const lessons = strings(lecture?.lessons, LIMITS.lessonsPerLecture, 120)
      const name = text(lecture?.title, 120)
      return name || lessons.length ? { title: name, lessons } : null
    })
    return { title, lectures }
  })
  return { title: text(raw?.title, 120), units }
}

// ── practice, checks, cards, sheets ─────────────────────────────────────────

// "short" and "work" (a written-out working) are graded by the model.
export const ITEM_KINDS = ['choice', 'multi', 'blank', 'number', 'short', 'work', 'order']
// A question with several right options takes several answers, whatever
// the model called it: a kind like "multi-select" or 多选, a choice whose key
// lists two or more options, or a prompt that asks for several. Kept as a
// single choice it would say 多选 and take one answer.
const MULTI_KIND = /multi.?(?:select|answer|response)|select.?all|checkbox|多选|不定项/iu
const MULTI_PROMPT = /多选|不定项|选出所有|所有正确|select all|all that apply|more than one (?:answer|option)/iu

// The concepts an item names, out of the known ones: ids, or concepts ({ id,
// name }), whose names count too. "id=name" is how prompts list them.
function conceptsNamed(value, known = []) {
  const ids = known.map(entry => (typeof entry === 'string' ? entry : entry?.id)).filter(Boolean)
  const names = new Map(known.filter(entry => entry?.id && entry?.name).map(entry => [String(entry.name).trim().toLowerCase(), entry.id]))
  const idOf = given => {
    const raw = String(given ?? '').trim()
    if (ids.includes(raw)) return raw
    const cut = raw.indexOf('=')
    if (cut > 0 && ids.includes(raw.slice(0, cut).trim())) return raw.slice(0, cut).trim()
    return names.get(raw.slice(cut + 1).trim().toLowerCase()) ?? null
  }
  return [...new Set((Array.isArray(value) ? value : []).map(idOf).filter(Boolean))].slice(0, 4)
}

// conceptIds: the concepts an item may name, as ids or as concepts with names.
// maxOptions: how many options it may keep (a mock paper's gap passage
// shares seven).
export function normalizeItem(raw, index = 0, conceptIds = [], { maxOptions = LIMITS.options4, maxPrompt = 2000 } = {}) {
  const named = String(raw?.kind ?? raw?.type ?? '').trim().toLowerCase()
  const kind = ITEM_KINDS.includes(named) ? named : raw?.options ? (MULTI_KIND.test(named) ? 'multi' : 'choice') : 'short'
  const prompt = text(raw?.prompt ?? raw?.question, maxPrompt)
  if (!prompt) return null
  const item = {
    id: typeof raw?.id === 'string' && /^[a-z0-9_-]{1,24}$/iu.test(raw.id) ? raw.id : `i${index + 1}`,
    kind,
    prompt,
    explanation: text(raw?.explanation, 2000),
    hints: strings(raw?.hints, 3, 400),
    difficulty: Math.min(3, Math.max(1, Math.round(Number(raw?.difficulty) || 2))),
    conceptIds: conceptsNamed(raw?.conceptIds, conceptIds),
  }
  // An optional figure; the client draws it only through the SVG allow-list.
  // A graph of formulas is a plot the client computes (without sliders).
  const figure = text(raw?.svg ?? raw?.figure, 16000)
  if (/^<svg[\s>]/iu.test(figure)) item.svg = figure
  else if (raw?.plot && typeof raw.plot === 'object') {
    const plot = normalizePlot(raw.plot)
    if (plot) item.plot = plot
  }
  if (kind === 'choice' || kind === 'multi' || kind === 'order') {
    item.options = list(raw?.options, maxOptions, (option, optionIndex) => {
      const label = text(typeof option === 'string' ? option : option?.text ?? option?.label, 400)
      return label ? { id: String.fromCharCode(97 + optionIndex), text: label } : null
    })
    if (item.options.length < 2) return null
    item.options = withoutLetters(item.options)
    item.prompt = withoutEchoedOptions(item.prompt, item.options)
    const ids = item.options.map(option => option.id)
    const byText = value => item.options.find(option => option.text.toLowerCase() === value)?.id ?? null
    const toId = value => {
      if (typeof value === 'number') return ids[value] ?? null
      const raw = String(value ?? '').trim().toLowerCase()
      if (ids.includes(raw)) return raw
      // "A." or "(A)" for option a
      const letter = /^[(（[]?([a-z])[)）\].．、:：]?$/u.exec(raw)?.[1]
      if (letter && ids.includes(letter)) return letter
      // "B. 6 m/s": the text decides when it names another option.
      const labelled = /^[(（[]?([a-z])[)）\].．、:：]\s*(\S.*)$/u.exec(raw)
      return byText(raw) ?? (labelled ? byText(labelled[2]) ?? (ids.includes(labelled[1]) ? labelled[1] : null) : null)
    }
    // The options an answer names, also as one string like "A, C" or "A、C"
    // (unless that string is an option itself).
    const keysOf = value => {
      if (Array.isArray(value)) return [...new Set(value.map(toId).filter(Boolean))]
      const whole = toId(value)
      if (whole || typeof value !== 'string') return whole ? [whole] : []
      return [...new Set(value.split(/[,，、;；/]/u).map(toId).filter(Boolean))]
    }
    if (kind === 'choice') {
      const keys = keysOf(raw?.answer)
      if (!keys.length) return null
      if (keys.length > 1 || MULTI_PROMPT.test(prompt)) {
        item.kind = 'multi'
        item.answer = keys
      } else {
        item.answer = keys[0]
      }
    } else {
      item.answer = kind === 'multi' ? keysOf(raw?.answer) : (Array.isArray(raw?.answer) ? raw.answer : [raw?.answer]).map(toId).filter(Boolean)
      if (!item.answer.length) return null
    }
  } else if (kind === 'number') {
    item.answer = Number(raw?.answer)
    if (!Number.isFinite(item.answer)) return null
    const tolerance = Number(raw?.tolerance)
    if (Number.isFinite(tolerance) && tolerance >= 0) item.tolerance = tolerance
    item.unit = text(raw?.unit, 20)
  } else if (kind === 'blank') {
    item.answer = strings(Array.isArray(raw?.answer) ? raw.answer : [raw?.answer], 6, 200)
    if (!item.answer.length) return null
  } else {
    item.answer = text(raw?.answer ?? raw?.reference, 3000)
    item.rubric = strings(raw?.rubric, 6, 300)
  }
  return item
}

// Options the model lettered itself ("A. 3 m/s", "(B) 6 m/s") lose their
// letters, since the card shows its own.
function withoutLetters(options) {
  const marks = options.map(option => new RegExp(`^[(（]?${option.id}[)）.．、:：]\\s*(?=\\S)`, 'iu').exec(option.text))
  return marks.every(Boolean) ? options.map((option, index) => ({ ...option, text: option.text.slice(marks[index][0].length) })) : options
}

// A stem that ends by listing its options again ("…？ A. x B. y C. z") shows
// them twice, and in another order once they are reordered: the list is cut
// off when it repeats every option in order.
function withoutEchoedOptions(prompt, options) {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\s+/gu, '\\s*')
  const parts = options.map(option => `[(（]?${option.id}[)）.．、:：]?\\s*${escape(option.text)}`)
  const match = new RegExp(`(?<=^|[\\s:：？?。.,，;；)）])${parts.join('[\\s;；,，。.]*')}[\\s;；,，。.]*$`, 'iu').exec(prompt)
  return match ? prompt.slice(0, match.index).trimEnd() || prompt : prompt
}

// Concepts for items that name none, from the concept names their question
// or explanation mentions: the longest names first (not one inside another
// found), at most two. Items that mention none stay as they are.
export function inferConcepts(items, concepts) {
  const named = concepts.filter(concept => String(concept?.name ?? '').trim().length >= 2).sort((a, b) => b.name.length - a.name.length)
  return items.map(item => {
    if (item.conceptIds?.length) return item
    const content = `${item.prompt}\n${item.explanation ?? ''}`.toLowerCase()
    const found = []
    for (const concept of named) {
      const name = concept.name.trim().toLowerCase()
      if (found.length < 2 && content.includes(name) && !found.some(other => other.name.toLowerCase().includes(name))) found.push(concept)
    }
    return found.length ? { ...item, conceptIds: found.map(concept => concept.id) } : item
  })
}

// max: a lesson's practice by default; a unit quiz may hold LIMITS.quizItems.
export function normalizePractice(raw, conceptIds = [], max = LIMITS.practiceItems) {
  const items = list(raw?.items ?? raw, max, (item, index) => normalizeItem(item, index, conceptIds))
  return { items: items.map((item, index) => ({ ...item, id: `i${index + 1}` })) }
}

// A one-page handout of a lesson, from its board: what it covered, the key
// points each in one line, a worked example, common mistakes, a glossary and
// a few questions to check oneself. Text may hold $…$ math.
export function normalizeHandout(raw) {
  const points = list(raw?.points ?? raw?.keyPoints, 6, point => {
    const title = text(typeof point === 'string' ? point : point?.title ?? point?.point, 160)
    return title ? { title, oneLine: text(point?.oneLine ?? point?.summary, 300), detail: text(point?.detail, 600) } : null
  })
  if (!points.length) throw new Error('the handout has no key points')
  const example = raw?.example && typeof raw.example === 'object' ? {
    problem: text(raw.example.problem ?? raw.example.question, 800),
    steps: strings(raw.example.steps, 10, 400),
    answer: text(raw.example.answer, 300),
  } : null
  return {
    title: text(raw?.title, 160),
    summary: text(raw?.summary ?? raw?.overview, 800),
    points,
    example: example?.problem ? example : null,
    mistakes: list(raw?.mistakes, 5, item => {
      const mistake = text(typeof item === 'string' ? item : item?.mistake, 300)
      return mistake ? { mistake, fix: text(item?.fix ?? item?.instead, 300) } : null
    }),
    glossary: list(raw?.glossary, 10, item => {
      const term = text(item?.term, 80)
      return term ? { term, meaning: text(item?.meaning ?? item?.definition, 300) } : null
    }),
    questions: list(raw?.questions ?? raw?.selfCheck, 5, item => {
      const question = text(typeof item === 'string' ? item : item?.question, 400)
      return question ? { question, answer: text(item?.answer, 400) } : null
    }),
  }
}

// max: a deck's cards by default; more may be read to be thinned out later.
export function normalizeCards(raw, max = LIMITS.cards) {
  return list(raw?.cards ?? raw, max, (card, index) => {
    const front = text(card?.front ?? card?.q ?? card?.question, 600)
    const back = text(card?.back ?? card?.a ?? card?.answer, 1500)
    if (!front || !back) return null
    return { id: `c${index + 1}`, front, back, tag: text(card?.tag ?? card?.topic, 60) }
  }).map((card, index) => ({ ...card, id: `c${index + 1}` }))
}

const SHEET_KINDS = ['definition', 'formula', 'fact', 'tip', 'pitfall', 'example', 'compare']

export function normalizeCheatsheet(raw) {
  const sections = list(raw?.sections, LIMITS.sheetSections, (section, index) => {
    const title = text(section?.title, 120)
    if (!title) return null
    const items = list(section?.items, LIMITS.sheetItems, item => {
      const body = text(typeof item === 'string' ? item : item?.text ?? item?.body, 800)
      const tex = text(item?.tex ?? item?.latex, 400)
      if (!body && !tex) return null
      // A citation as the model wrote it: the page, and the words it quotes
      // so that it can be checked (see checkSheet in citations.js).
      const cite = item?.cite && typeof item.cite === 'object' ? item.cite : {}
      const page = text(cite.page ?? item?.page, 16)
      const quote = text(cite.quote ?? item?.quote, 300)
      return {
        kind: SHEET_KINDS.includes(item?.kind) ? item.kind : 'fact',
        title: text(item?.title ?? item?.term, 120),
        text: body,
        tex,
        cite: page || quote ? { page, source: text(cite.source ?? item?.source, 120), quote } : null,
      }
    })
    if (!items.length) return null
    return { id: `sec${index + 1}`, title, items, related: strings(section?.related, 4, 120) }
  })
  if (!sections.length) throw new Error('cheatsheet has no sections')
  return {
    title: text(raw?.title, 160),
    sections: sections.map((section, index) => ({ ...section, id: `sec${index + 1}` })),
    layout: { columns: 3, fontSize: 12, highlight: true, order: sections.map((_, index) => `sec${index + 1}`) },
  }
}

// ── queries ─────────────────────────────────────────────────────────────────

export function flattenLessons(course) {
  const rows = []
  for (const unit of course?.units ?? []) {
    for (const lecture of unit.lectures ?? []) {
      for (const lesson of lecture.lessons ?? []) rows.push({ unit, lecture, lesson, index: rows.length })
    }
  }
  return rows
}

// A revision keeps the concepts its lessons still teach, by name, with the
// ids they had: mastery and reviews are kept by them. before, after: courses
// or blueprints; lessons are matched by id.
export function keepConcepts(before, after) {
  const old = new Map(flattenLessons(before).map(({ lesson }) => [lesson.id, lesson.concepts ?? []]))
  for (const { lesson } of flattenLessons(after)) {
    lesson.concepts = lesson.concepts.map(concept => old.get(lesson.id)?.find(was => was.name === concept.name) ?? concept)
  }
  return after
}

// What a lesson sets out to teach, besides its title.
const lessonShape = lesson => JSON.stringify([lesson.summary ?? '', lesson.objectives ?? [], lesson.estMinutes ?? 0, (lesson.concepts ?? []).map(concept => concept.name), lesson.depth ?? ''])

// What a board and a set of questions keep of the lesson they were written
// for, to tell whether that was changed since.
export const lessonMark = lesson => fingerprint(`${lesson.title}\n${lessonShape(lesson)}`)

// What a revision changes, lesson by lesson: lessons the teacher left alone
// keep their ids, so anything without a match was added or removed. moved: a
// changed lesson now in another unit.
export function blueprintDiff(before, after) {
  const lessonsOf = course => {
    const map = new Map()
    for (const unit of course?.units ?? []) for (const lecture of unit.lectures ?? []) for (const lesson of lecture.lessons ?? []) map.set(lesson.id, { lesson, unit: unit.title, unitId: unit.id })
    return map
  }
  const old = lessonsOf(before)
  const next = lessonsOf(after)
  const added = []
  const renamed = []
  const changed = []
  for (const [id, entry] of next) {
    const was = old.get(id)
    if (!was) added.push({ id, title: entry.lesson.title, unit: entry.unit })
    else if (was.lesson.title !== entry.lesson.title) renamed.push({ id, from: was.lesson.title, to: entry.lesson.title, unit: entry.unit })
    else if (lessonShape(was.lesson) !== lessonShape(entry.lesson) || was.unitId !== entry.unitId) changed.push({ id, title: entry.lesson.title, unit: entry.unit, ...(was.unitId === entry.unitId ? {} : { moved: true }) })
  }
  const removed = [...old].filter(([id]) => !next.has(id)).map(([id, entry]) => ({ id, title: entry.lesson.title, unit: entry.unit }))
  const beforeUnits = new Map((before?.units ?? []).map(unit => [unit.id, unit]))
  const afterUnits = new Set((after?.units ?? []).map(unit => unit.id))
  // The units there were before, in the order they stand in now.
  const kept = (after?.units ?? []).filter(unit => beforeUnits.has(unit.id))
  const were = (before?.units ?? []).filter(unit => afterUnits.has(unit.id))
  return {
    title: (before?.title ?? '') !== (after?.title ?? '') ? { from: before?.title ?? '', to: after?.title ?? '' } : null,
    unitsAdded: (after?.units ?? []).filter(unit => !beforeUnits.has(unit.id)).map(unit => unit.title),
    unitsRemoved: (before?.units ?? []).filter(unit => !afterUnits.has(unit.id)).map(unit => unit.title),
    unitsRenamed: kept.filter(unit => beforeUnits.get(unit.id).title !== unit.title).map(unit => ({ from: beforeUnits.get(unit.id).title, to: unit.title })),
    // Every unit in its new order, once one has moved past another.
    unitOrder: kept.some((unit, index) => unit.id !== were[index].id) ? (after?.units ?? []).map(unit => unit.title) : null,
    added,
    removed,
    renamed,
    changed,
  }
}

export function findLesson(course, lessonId) {
  return flattenLessons(course).find(row => row.lesson.id === lessonId) ?? null
}

// Where some lessons sit in the course, as fractions of it ([0.25, 0.3] is a
// stretch a quarter of the way in). A course made from a book mostly follows
// the book, so the same stretch of the book is where its pages likely are. In
// a merged course that goes for the part of it the first of them is in.
export function courseSpan(course, lessonIds) {
  const part = course.parts ? partOf(course, findLesson(course, lessonIds[0])?.unit.id) : null
  const rows = flattenLessons(course).filter(({ unit }) => !part || part.units.includes(unit.id))
  const wanted = new Set(lessonIds)
  const positions = rows.flatMap((row, index) => (wanted.has(row.lesson.id) ? [index] : []))
  if (!positions.length) return undefined
  return [Math.min(...positions) / rows.length, (Math.max(...positions) + 1) / rows.length]
}

// The concepts a unit teaches, each once, in teaching order.
export function unitConcepts(unit) {
  const seen = new Map()
  for (const lecture of unit?.lectures ?? []) {
    for (const lesson of lecture.lessons ?? []) {
      for (const concept of lesson.concepts ?? []) if (!seen.has(concept.id)) seen.set(concept.id, concept)
    }
  }
  return [...seen.values()]
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

// How long a unit quiz is: at least one question per concept, more for the
// key ones, usually 10 to 30. The model picks the number inside the range.
export function unitQuizRange(unit) {
  const concepts = unitConcepts(unit).length
  const min = clamp(concepts, 10, LIMITS.quizItems)
  return { min, max: clamp(Math.max(min + 5, Math.round(concepts * 1.5)), min, LIMITS.quizItems) }
}

// How many flashcards a unit's deck has: two to four per concept.
export function unitCardRange(unit) {
  const concepts = unitConcepts(unit).length
  const min = clamp(concepts * 2, 8, LIMITS.cards)
  return { min, max: clamp(concepts * 4, min, LIMITS.cards) }
}

// How many flashcards a stretch of a material gets (one part of a long one,
// about 20,000 characters, or a short one whole): the model gives each key
// point it finds two to four cards; the range keeps that in line with the
// length, up to a card per 300 characters of dense text.
export function partCardRange(chars) {
  const min = clamp(Math.round(chars / 2000), 4, LIMITS.cards)
  return { min, max: clamp(Math.round(chars / 300), min, LIMITS.cards) }
}

// How long a quiz on a material is, by its length: 5 to 30 questions, about
// 5–10 for a short handout.
export function materialQuizRange(chars) {
  const min = clamp(Math.round(chars / 4000), 5, 20)
  return { min, max: clamp(Math.round(chars / 2000), Math.max(min, 10), LIMITS.quizItems) }
}

// One part's share of a range spread over `parts` parts, at least one.
export function shareRange(range, parts) {
  const count = Math.max(1, parts)
  return { min: Math.max(1, Math.floor(range.min / count)), max: Math.max(1, Math.ceil(range.max / count)) }
}

// At most `max` entries of a list, spread evenly over it, so that cutting
// it never drops only its end (the last lessons or pages it covers).
export function thinEvenly(entries, max) {
  if (entries.length <= max) return entries
  return Array.from({ length: Math.max(0, max) }, (_, index) => entries[Math.floor(((index + 0.5) * entries.length) / max)])
}

// The same, keeping at least `min` of the entries that pass `test` as far as
// there are any: they take the places of the last others.
export function thinKeeping(entries, max, test, min) {
  const kept = thinEvenly(entries, max)
  const spare = entries.filter(entry => test(entry) && !kept.includes(entry))
  const next = [...kept]
  for (let missing = min - kept.filter(test).length; missing > 0 && spare.length; missing -= 1) {
    const place = next.findLastIndex(entry => !test(entry))
    if (place < 0) break
    next[place] = spare.shift()
  }
  return entries.filter(entry => next.includes(entry))
}

// At most `max` entries of several lists, shared out in turns so that every
// list keeps its share, each thinned evenly; the lists keep their order.
export function takeEvenly(lists, max) {
  const taken = lists.map(() => 0)
  let left = max
  let more = true
  while (left > 0 && more) {
    more = false
    for (const [index, entries] of lists.entries()) {
      if (left > 0 && taken[index] < entries.length) {
        taken[index] += 1
        left -= 1
        more = true
      }
    }
  }
  return lists.flatMap((entries, index) => thinEvenly(entries, taken[index]))
}

// Cards from the parts of a material with each question asked once: a card
// whose front an earlier one already asks, spacing and punctuation aside,
// is left out.
export function uniqueCards(lists) {
  const seen = new Set()
  return lists.map(cards => cards.filter(card => {
    const key = String(card.front).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }))
}

export function conceptIndex(course) {
  const index = new Map()
  for (const { lesson } of flattenLessons(course)) {
    for (const concept of lesson.concepts ?? []) index.set(concept.id, { ...concept, lessonId: lesson.id })
  }
  return index
}

export function lessonStatus(progress, lessonId) {
  return progress?.lessons?.[lessonId]?.status ?? 'new'
}

export function courseProgress(course, progress) {
  const rows = flattenLessons(course)
  const done = rows.filter(row => lessonStatus(progress, row.lesson.id) === 'done')
  const minutesLeft = rows
    .filter(row => lessonStatus(progress, row.lesson.id) !== 'done')
    .reduce((sum, row) => sum + (row.lesson.estMinutes || 15), 0)
  return {
    total: rows.length,
    done: done.length,
    percent: rows.length ? Math.round((done.length / rows.length) * 100) : 0,
    minutesLeft,
  }
}

export function nextLesson(course, progress) {
  const rows = flattenLessons(course)
  return rows.find(row => lessonStatus(progress, row.lesson.id) === 'learning')
    ?? rows.find(row => lessonStatus(progress, row.lesson.id) === 'new')
    ?? null
}

// The lesson after another one in the outline or, given the learner's
// progress, the next after it that they have not finished: a changed outline
// has new lessons among those learned.
export function lessonAfter(course, lessonId, progress = null) {
  const rows = flattenLessons(course)
  const index = rows.findIndex(row => row.lesson.id === lessonId)
  return index >= 0 ? rows.slice(index + 1).find(row => !progress || lessonStatus(progress, row.lesson.id) !== 'done') ?? null : null
}

export function lessonBefore(course, lessonId) {
  const rows = flattenLessons(course)
  const index = rows.findIndex(row => row.lesson.id === lessonId)
  return index > 0 ? rows[index - 1] : null
}

// Insert a remedial lesson right after `afterLessonId` in the same lecture.
export function insertLesson(course, afterLessonId, lesson) {
  const normalized = normalizeLesson(lesson)
  if (!normalized) throw new Error('invalid lesson')
  for (const unit of course.units) {
    for (const lecture of unit.lectures) {
      const index = lecture.lessons.findIndex(item => item.id === afterLessonId)
      if (index >= 0) {
        lecture.lessons.splice(index + 1, 0, normalized)
        return normalized
      }
    }
  }
  throw new Error('lesson not found')
}

// Compact outline for prompts.
export function outlineForPrompt(course, { withIds = false, maxChars = 6000 } = {}) {
  const lines = []
  course?.units?.forEach((unit, unitIndex) => {
    lines.push(`Unit ${unitIndex + 1}: ${unit.title}${withIds ? ` [${unit.id}]` : ''}`)
    unit.lectures.forEach((lecture, lectureIndex) => {
      lines.push(`  Lecture ${unitIndex + 1}.${lectureIndex + 1}: ${lecture.title}`)
      lecture.lessons.forEach(lesson => {
        lines.push(`    - ${lesson.title}${withIds ? ` [${lesson.id}]` : ''}`)
      })
    })
  })
  const outline = lines.join('\n')
  return outline.length > maxChars ? `${outline.slice(0, maxChars)}\n…` : outline
}

// A course's outline with its parts numbered ("3" a unit, "3.2" a chapter,
// "3.2.1" a lesson) and what each lesson teaches, for a prompt whose answer
// points at parts of it (see partConcepts). Longer than maxChars, it leaves
// out the concepts, then the lessons. unitNote, lessonNote: what to say behind
// a unit or a lesson.
export function numberedOutline(course, { maxChars = 14_000, unitNote = () => '', lessonNote = () => '' } = {}) {
  const teaches = lesson => (lesson.concepts ?? []).map(concept => concept.name).filter(name => name !== lesson.title)
  const outline = detail => (course?.units ?? []).flatMap((unit, u) => [`${u + 1} ${unit.title}${unitNote(unit)}`, ...unit.lectures.flatMap((lecture, l) => [
    `${u + 1}.${l + 1} ${lecture.title}`,
    ...(detail ? lecture.lessons.map((lesson, s) => `${u + 1}.${l + 1}.${s + 1} ${lesson.title}${detail > 1 && teaches(lesson).length ? ` (${teaches(lesson).join('; ')})` : ''}${lessonNote(lesson)}`) : []),
  ])]).join('\n')
  return [2, 1].map(outline).find(lines => lines.length <= maxChars) ?? outline(0).slice(0, maxChars)
}

// The concepts of each numbered part of a course's outline.
export function partConcepts(course) {
  const parts = new Map()
  ;(course?.units ?? []).forEach((unit, u) => unit.lectures.forEach((lecture, l) => lecture.lessons.forEach((lesson, s) => {
    for (const number of [`${u + 1}`, `${u + 1}.${l + 1}`, `${u + 1}.${l + 1}.${s + 1}`]) parts.set(number, [...(parts.get(number) ?? []), ...(lesson.concepts ?? []).map(concept => concept.id)])
  })))
  return parts
}

// The lessons of each of these parts, by their ids.
export function partLessons(course) {
  const parts = new Map()
  ;(course?.units ?? []).forEach((unit, u) => unit.lectures.forEach((lecture, l) => lecture.lessons.forEach((lesson, s) => {
    for (const number of [`${u + 1}`, `${u + 1}.${l + 1}`, `${u + 1}.${l + 1}.${s + 1}`]) parts.set(number, [...(parts.get(number) ?? []), lesson.id])
  })))
  return parts
}

// What the board of a lesson may build on, and what it should leave for
// later, for the prompt that writes it: `before`, the concepts the course
// taught ahead of it (earlier units a line each, the lessons before it in its
// own unit one by one), and `after`, the next few lessons. known: the ids of
// the lessons the learner has finished. One of those that stands after this
// one, as where an upgrade put this one among them, is taught already as well,
// and not what comes next. When `before` runs past maxChars, the oldest units
// keep only their titles, and then the oldest lines go.
export function lessonContext(course, lessonId, { maxChars = 3600, ahead = 3, known = new Set() } = {}) {
  const rows = flattenLessons(course)
  const at = rows.findIndex(row => row.lesson.id === lessonId)
  if (at < 0) return { before: '', after: '' }
  const here = rows[at]
  const units = course.units ?? []
  const names = lessons => [...new Set(lessons.flatMap(lesson => (lesson.concepts ?? []).map(concept => text(concept?.name, 80)).filter(Boolean)))].join(', ')
  const unitLabel = unit => `Unit ${units.indexOf(unit) + 1}: ${unit.title}`
  const withConcepts = (label, concepts) => (concepts ? `${label} — ${concepts}` : label)

  const earlier = units.slice(0, units.indexOf(here.unit)).map(unit => ({ full: withConcepts(unitLabel(unit), names(unit.lectures.flatMap(lecture => lecture.lessons))), short: unitLabel(unit) }))
  const inUnit = rows.slice(0, at).filter(row => row.unit === here.unit).map(row => withConcepts(`- ${row.lesson.title}`, names([row.lesson])))
  const own = inUnit.length ? [`${unitLabel(here.unit)}, before this lesson:`, ...inUnit] : []
  const later = rows.slice(at + 1).filter(row => known.has(row.lesson.id))
  const beside = later.filter(row => row.unit === here.unit).map(row => withConcepts(`- ${row.lesson.title}`, names([row.lesson])))
  const further = units.slice(units.indexOf(here.unit) + 1).map(unit => ({ unit, lessons: later.filter(row => row.unit === unit).map(row => row.lesson) })).filter(({ lessons }) => lessons.length).map(({ unit, lessons }) => ({ full: withConcepts(unitLabel(unit), names(lessons)), short: unitLabel(unit) }))
  const lines = () => [...earlier.map(unit => unit.line ?? unit.full), ...own, ...(later.length ? ['Learned already as well, though further on in the outline:', ...beside, ...further.map(unit => unit.line ?? unit.full)] : [])]
  const length = () => lines().join('\n').length
  for (const unit of [...earlier, ...further.toReversed()]) {
    if (length() <= maxChars) break
    unit.line = unit.short
  }
  let kept = lines()
  let dropped = 0
  const joined = () => [...(dropped ? [`(${dropped} earlier lines left out)`] : []), ...kept].join('\n')
  while (kept.length > 1 && joined().length > maxChars) {
    kept = kept.slice(1)
    dropped += 1
  }
  const before = joined()

  const after = rows.slice(at + 1).filter(row => !known.has(row.lesson.id)).slice(0, ahead)
    .map(row => withConcepts(`- ${row.lesson.title}${row.unit === here.unit ? '' : ` (${unitLabel(row.unit)})`}`, names([row.lesson])))
    .join('\n')
  return { before, after }
}
