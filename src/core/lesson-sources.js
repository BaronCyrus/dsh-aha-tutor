// Lessons bound to the pages of the course's materials. Course design sees
// each material's outline with references ("M1.3" is the third entry of the
// first material) and names, for every lesson, the entries it teaches from;
// here those references become the chunks and pages they stand for, so a
// lesson reads its own pages first.
//
// A lesson's source: { materialId, first, last, title, page, end, label,
// endLabel }: chunk numbers first–last (1-based, inclusive) of the material,
// the outline entry's title, and the pages they are on (in the file, and as
// printed). One of a course or of an exam paper used as a material also has
// `key`, what the entry is in that course, or which question of the paper (see
// placedSource in contents.js).

import { contentsTree, namedEntry, placedSource, takesAll } from './contents.js'

// perLesson: the contents entries a lesson keeps of those it names. taught:
// how many it can name and still teach each of them, the most course design
// is asked for (3 in a 系统课, whose lessons go deeper). perUnit: the entries
// one unit of a 系统课's skeleton covers. questions: the questions of papers a
// lesson may be for besides, which are no more to read for it.
export const SOURCE_LIMITS = Object.freeze({ perLesson: 8, taught: 4, perUnit: 24, questions: 24, span: 4000, terms: 6 })

const MATERIAL_ID = /^mat_[a-z0-9]{6,40}$/u
const ENTRY_KEY = /^(?:unt|lec|les|qst)_[a-z0-9]{6,40}$/u
const isQuestion = source => source.key?.startsWith('qst_') === true
const text = (value, max) => (value === null || value === undefined ? '' : String(value).replace(/\u0000/gu, '').trim().slice(0, max))
const count = value => {
  const number = Math.round(Number(value))
  return Number.isFinite(number) && number >= 1 && number <= 1_000_000 ? number : null
}

// A source as stored on a lesson, checked; null when it is not one.
export function normalizeSource(raw) {
  const materialId = typeof raw?.materialId === 'string' && MATERIAL_ID.test(raw.materialId) ? raw.materialId : null
  const first = count(raw?.first)
  const last = count(raw?.last)
  if (!materialId || !first || !last || last < first || last - first > SOURCE_LIMITS.span) return null
  const page = count(raw?.page)
  const end = count(raw?.end)
  const label = text(raw?.label, 16)
  const endLabel = text(raw?.endLabel, 16)
  return {
    materialId,
    first,
    last,
    title: text(raw?.title, 120),
    ...(ENTRY_KEY.test(raw?.key) ? { key: raw.key } : {}),
    ...(page ? { page, end: end && end >= page ? end : page } : {}),
    ...(page && label ? { label } : {}),
    ...(page && endLabel ? { endLabel } : {}),
  }
}

export function normalizeSources(raw, max = SOURCE_LIMITS.perLesson) {
  const seen = new Set()
  const sources = []
  const room = { entries: max, questions: SOURCE_LIMITS.questions }
  for (const item of Array.isArray(raw) ? raw : []) {
    const source = normalizeSource(item)
    const kind = source && isQuestion(source) ? 'questions' : 'entries'
    // A question is known by its key: its passages move as the paper changes.
    const key = source ? (kind === 'questions' ? `${source.materialId}:${source.key}` : `${source.materialId}:${source.first}:${source.last}`) : ''
    if (!source || seen.has(key) || !room[kind]) continue
    seen.add(key)
    sources.push(source)
    room[kind] -= 1
  }
  return sources
}

// Words to find a lesson's passages with, in the language of its materials.
export function normalizeTerms(raw) {
  const terms = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，;；、]/u) : [])
    .map(term => text(typeof term === 'string' ? term : '', 40))
    .filter(Boolean)
  return [...new Set(terms)].slice(0, SOURCE_LIMITS.terms)
}

// The references course design sees: "M<n>" for the n-th material and
// "M<n>.<k>" for the k-th entry of its outline. materials: [{ meta, chunks }]
// in the course's order.
export function sourceIndex(materials) {
  return (materials ?? []).map(({ meta, chunks }, index) => ({ ref: `M${index + 1}`, meta, entries: contentsTree(meta?.outline).nodes, chunks: chunks ?? [] }))
}

const pageOf = chunk => chunk.label ?? (chunk.page ? String(chunk.page) : null)

// The pages "12-14" names, as printed (or the page order where nothing is
// printed); a long run names its ends.
function pagesNamed(value) {
  const match = /^\s*(?:pp?\.?\s*)?([0-9ivxlcdm]{1,6})\s*(?:[-–—~～至到]\s*([0-9ivxlcdm]{1,6}))?\s*页?\s*$/iu.exec(String(value ?? ''))
  if (!match) return null
  const [from, to] = [match[1].toLowerCase(), (match[2] ?? match[1]).toLowerCase()]
  if (/^\d+$/u.test(from) && /^\d+$/u.test(to) && Number(to) >= Number(from) && Number(to) - Number(from) <= 200) {
    return new Set(Array.from({ length: Number(to) - Number(from) + 1 }, (_, index) => String(Number(from) + index)))
  }
  return new Set([from, to])
}

function sourceOf(entry, material, from, to) {
  const chunks = material.chunks.slice(from - 1, to)
  const firstChunk = chunks.find(chunk => chunk.page)
  const lastChunk = [...chunks].reverse().find(chunk => chunk.page)
  return normalizeSource({
    materialId: material.meta.id,
    first: from,
    last: to,
    title: entry?.title ?? '',
    key: entry?.key,
    page: firstChunk?.page,
    end: lastChunk?.page,
    label: firstChunk?.label,
    endLabel: lastChunk?.label,
  })
}

// One reference as the model wrote it: "M1.3", "M1.3:12-14" (some of the
// entry's pages, as printed), "M1:12-14" (pages of the material), or a
// source in the stored shape (kept when its material is a course
// material). null when it names nothing that exists.
export function resolveSource(value, index) {
  if (value && typeof value === 'object') {
    const source = normalizeSource(value)
    const material = source && index.find(item => item.meta?.id === source.materialId)
    return material && source.last <= material.chunks.length ? source : null
  }
  const match = /^\s*\[?\s*M(\d{1,2})(?:\.(\d{1,3}))?\s*\]?\s*(?::\s*(.+))?$/iu.exec(String(value ?? ''))
  if (!match) return null
  const material = index[Number(match[1]) - 1]
  if (!material?.chunks.length) return null
  const entry = match[2] ? material.entries[Number(match[2]) - 1] : null
  if (match[2] && !entry?.first) return null
  let [from, to] = entry ? [entry.first, entry.last] : [1, material.chunks.length]
  const pages = match[3] ? pagesNamed(match[3]) : null
  if (pages) {
    const inside = []
    for (let number = from; number <= to; number += 1) if (pages.has(String(pageOf(material.chunks[number - 1]) ?? '').toLowerCase())) inside.push(number)
    if (inside.length) [from, to] = [inside[0], inside.at(-1)]
    else if (!entry) return null
  } else if (!entry) {
    return null
  }
  return sourceOf(entry, material, from, to)
}

// A lesson or a skeleton's unit as the model wrote it, with "src" (or
// "sources") resolved into sources.
function bound(item, index, max) {
  const wanted = [item.src, item.sources, item.source].flatMap(value => (Array.isArray(value) ? value : value ? [value] : []))
  const { src, source, ...rest } = item
  return { ...rest, sources: normalizeSources(wanted.map(value => resolveSource(value, index)).filter(Boolean), max) }
}

// A lesson as the model wrote it, with its sources and its "terms".
export function bindLesson(lesson, index) {
  if (!lesson || typeof lesson !== 'object') return lesson
  return { ...bound(lesson, index), terms: normalizeTerms(lesson.terms) }
}

// Every lesson of a blueprint as the model wrote it (see bindLesson).
// Returns a copy.
export function bindBlueprint(raw, index) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.units)) return raw
  return {
    ...raw,
    units: raw.units.map(unit => ({
      ...unit,
      lectures: Array.isArray(unit?.lectures) ? unit.lectures.map(lecture => ({ ...lecture, lessons: Array.isArray(lecture?.lessons) ? lecture.lessons.map(lesson => bindLesson(lesson, index)) : lecture?.lessons })) : unit?.lectures,
    })),
  }
}

// The units of a 系统课's skeleton as the model wrote it, each with the
// contents entries it covers as sources. before: the skeleton it revises: a
// unit it kept (by id) without naming entries keeps the ones it had.
export function bindSkeleton(raw, index, before) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.units)) return raw
  const old = new Map((before?.units ?? []).map(unit => [unit.id, unit.sources]))
  return { ...raw, units: raw.units.map(unit => {
    if (!unit || typeof unit !== 'object') return unit
    const named = bound(unit, index, SOURCE_LIMITS.perUnit)
    return unit.src === undefined && unit.sources === undefined ? { ...named, sources: old.get(unit.id) ?? [] } : named
  }) }
}

// Some sources as references, the way resolveSource reads them: "M1.3", or
// "M1.3:12-14" for some of an entry's pages. A source that names no entry
// of the materials is left out.
export function sourceRefs(sources, index) {
  return (sources ?? []).map(source => {
    const at = index.findIndex(item => item.meta?.id === source.materialId)
    const entry = at < 0 ? null : namedEntry(contentsTree(index[at].meta.outline), source)
    if (!entry) return null
    const pages = source.key || takesAll(source, entry) || !source.page ? '' : `:${source.label ?? source.page}-${source.endLabel ?? source.end}`
    return `M${at + 1}.${entry.n}${pages}`
  }).filter(Boolean)
}

// A revision keeps the sources of a lesson it left as it was (same id and
// title), after any it named for it. before, after: blueprints.
export function keepSources(before, after) {
  const old = new Map()
  for (const unit of before?.units ?? []) for (const lecture of unit.lectures ?? []) for (const lesson of lecture.lessons ?? []) old.set(lesson.id, lesson)
  for (const unit of after?.units ?? []) {
    for (const lecture of unit.lectures ?? []) {
      for (const lesson of lecture.lessons ?? []) {
        const was = old.get(lesson.id)
        if (!was || was.title !== lesson.title) continue
        const sources = normalizeSources([...(lesson.sources ?? []), ...(was.sources ?? [])])
        if (sources.length) lesson.sources = sources
        if (!lesson.terms?.length && was.terms?.length) lesson.terms = was.terms
      }
    }
  }
  return after
}

// Units for a prompt without their lessons' sources and terms: the model
// names pages by reference, and a revision keeps those of unchanged lessons.
export function stripSources(units) {
  return (units ?? []).map(unit => ({ ...unit, lectures: (unit.lectures ?? []).map(lecture => ({ ...lecture, lessons: (lecture.lessons ?? []).map(({ sources, terms, ...lesson }) => lesson) })) }))
}

// A lesson's sources by the pages they are on, for showing them: those whose
// pages follow each other in a material are one stretch.
export function pageStretches(sources) {
  const stretches = []
  for (const source of sources ?? []) {
    const last = stretches.at(-1)
    if (!last?.page || last.materialId !== source.materialId || !(source.page >= last.page && source.page <= last.end + 1)) stretches.push({ ...source })
    else if (source.end > last.end) Object.assign(last, { end: source.end, endLabel: source.endLabel })
  }
  return stretches
}

// Every source of some lessons, for passages on all of them.
export function sourcesOf(lessons) {
  return (lessons ?? []).flatMap(lesson => lesson?.sources ?? [])
}

// The words to find some lessons' passages by: their titles, objectives and
// concepts, and their terms in the materials' language.
export function lessonQuery(lessons) {
  return (lessons ?? []).map(lesson => [lesson.title, ...(lesson.objectives ?? []), ...(lesson.concepts ?? []).map(concept => concept.name), ...(lesson.terms ?? [])].join(' ')).join(' ')
}

// The letters and digits of a text, without case, accents, spaces and marks
// (a PDF has its own dashes and spaces), and where each stands in it.
function lettersOf(value) {
  let letters = ''
  const at = []
  let index = 0
  for (const char of value) {
    for (const letter of char.normalize('NFKD').toLowerCase().match(/[\p{L}\p{N}]/gu) ?? []) {
      letters += letter
      for (let unit = 0; unit < letter.length; unit += 1) at.push(index)
    }
    index += char.length
  }
  return { letters, at }
}

// The start of the first line of a text that begins with a title (heading),
// or that has it anywhere; -1 when none does. title: its letters.
function titleLine(title, text, heading) {
  const { letters, at } = lettersOf(text)
  for (let found = letters.indexOf(title); found >= 0; found = letters.indexOf(title, found + 1)) {
    const line = text.lastIndexOf('\n', at[found]) + 1
    if (!heading || !/[\p{L}\p{N}]/u.test(text.slice(line, at[found]))) return line
  }
  return -1
}

// The end of a section that stands on the page after chunk number `last`: all
// before the first title of the contents that begins there, as [index, chunk].
// A chunk cut at that title says where (`until`). Nothing when the page does
// not have the title: no one knows then where the section ends.
function restAfter(last, chunks, outline) {
  const page = chunks[last]?.page
  const next = page && page !== chunks[last - 1]?.page && outline?.entries?.find(entry => entry.page === page)
  const title = next ? lettersOf(next.title).letters : ''
  if (!title) return []
  const parts = []
  for (let index = last; chunks[index]?.page === page; index += 1) parts.push([index, chunks[index]])
  for (const heading of [true, false]) {
    const lines = parts.map(([, chunk]) => titleLine(title, chunk.text, heading))
    const part = lines.findIndex(line => line >= 0)
    if (part < 0) continue
    const [index, chunk] = parts[part]
    const text = chunk.text.slice(0, lines[part]).trim()
    return [...parts.slice(0, part), ...(text ? [[index, { ...chunk, text, until: lines[part] }]] : [])]
  }
  return []
}

// The chunks of a material a lesson's sources stand for, in order, each
// stretch read to its end: a section often ends on the page where the next
// one begins, and that page is the next one's. outline: the material's.
export function boundChunks(sources, materialId, chunks, outline) {
  const own = (sources ?? []).filter(source => source.materialId === materialId).map(source => placedSource(source, outline)).filter(Boolean)
  const picked = new Map()
  for (const { first, last } of own) for (let index = first - 1; index < Math.min(last, chunks.length); index += 1) picked.set(index, chunks[index])
  for (const { last } of own) for (const [index, chunk] of restAfter(last, chunks, outline)) if (!picked.has(index)) picked.set(index, chunk)
  return [...picked].sort(([a], [b]) => a - b).map(([, chunk]) => chunk)
}
