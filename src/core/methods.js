// 解题方法: how the learner goes about one kind of question: which questions
// it is for, its steps, the phrases that score and the traps. Distilled from
// their materials and courses by a model and looked over by them, or written
// by them (host/methods.js). A method belongs to a subject (core/subjects.js)
// and reaches only what is of that subject; one without a subject is for all
// of them. It knows where it is from, down to the page, the lesson or the
// time, and what it said before each change to it, so that every change can be
// undone. Pure functions over plain data.

import { courseOfMaterial } from './course-material.js'
import { text } from './course-model.js'
import { fingerprint } from './ids.js'
import { materialPlaces, placeName, placeOf } from './pages.js'
import { buildIndex, documentParts, search } from './retrieval.js'

export const METHOD_LIMITS = Object.freeze({
  // Methods kept in all, materials one distilling reads and what it suggests.
  kept: 300,
  materials: 60,
  found: 60,
  title: 60,
  when: 240,
  steps: 10,
  step: 300,
  phrases: 24,
  phrase: 60,
  pitfalls: 8,
  pitfall: 240,
  // The materials it is from, and the places in each.
  sources: 8,
  places: 4,
  // Its earlier versions, and the words on what changed one.
  past: 20,
  why: 400,
  question: 120,
})
// The lists of a method, in the order they are read.
export const METHOD_LISTS = Object.freeze(['steps', 'phrases', 'pitfalls'])

const LIST_CHARS = { steps: METHOD_LIMITS.step, phrases: METHOD_LIMITS.phrase, pitfalls: METHOD_LIMITS.pitfall }

// "1.", "①", "第一步：", "Step 2:" or a bullet in front of an entry: the
// lists are numbered where they are shown. A number that belongs to the
// words ("3.14 …") stays.
const NUMBERING = /^(?:(?:step\s*)?\d{1,2}\s*(?:[、:：)）]|\.(?!\d))|[①-⑳]|[（(]\d{1,2}[)）]|第[一二三四五六七八九十]{1,3}步\s*[:：,，、]?|[-•·*]\s)\s*/iu

const oneLine = (value, max) => text(typeof value === 'string' ? value.replace(/\s+/gu, ' ') : '', max)

// All of it, so that an entry brought into shape again stays as it is.
function unnumbered(value) {
  const rest = value.trim().replace(NUMBERING, '')
  return rest === value.trim() ? rest : unnumbered(rest)
}

function entries(value, field) {
  const list = (Array.isArray(value) ? value : []).map(entry => oneLine(typeof entry === 'string' ? unnumbered(entry) : '', LIST_CHARS[field])).filter(Boolean)
  return [...new Set(list)].slice(0, METHOD_LIMITS[field])
}

// What a method says, in the shape it is kept in; null when it names no
// question to go about or no way to do it.
export function normalizeMethod(raw) {
  const title = oneLine(raw?.title, METHOD_LIMITS.title)
  const method = { title, when: oneLine(raw?.when, METHOD_LIMITS.when), ...Object.fromEntries(METHOD_LISTS.map(field => [field, entries(raw?.[field], field)])) }
  return title && (method.steps.length || method.phrases.length) ? method : null
}

// Places in a material as pages.js calls them (placeName): a page with the
// number printed on it, a slide, a section or a stretch of a video by its
// title. key: the lesson, in a course used as a material, whose places move as
// more of it is taught.
const PLACE_UNITS = ['page', 'slide', 'section', 'picture']
function cleanPlaces(value) {
  const places = new Map()
  for (const raw of Array.isArray(value) ? value : []) {
    const place = Number(raw?.place)
    if (!PLACE_UNITS.includes(raw?.unit) || !Number.isInteger(place) || place < 1 || place > 1_000_000) continue
    const key = /^les_[a-z0-9]{6,40}$/u.test(raw.key) ? raw.key : ''
    const [label, title] = [text(raw.label, 16), oneLine(raw.title, 120)]
    places.set(key || `${raw.unit}:${place}`, { unit: raw.unit, place, ...(label ? { label } : {}), ...(title ? { title } : {}), ...(key ? { key } : {}) })
  }
  return [...places.values()].slice(0, METHOD_LIMITS.places)
}

// Where a method was distilled from: { materialId, title, places } of each
// material, the title kept for when the material is gone. places: where in it,
// left out when nobody knows (before 2.5.0 it was not asked).
export function cleanSources(value) {
  const sources = new Map()
  for (const source of Array.isArray(value) ? value : []) {
    if (typeof source?.materialId !== 'string' || !/^mat_[a-z0-9]{6,40}$/u.test(source.materialId)) continue
    const places = cleanPlaces([...(sources.get(source.materialId)?.places ?? []), ...(Array.isArray(source.places) ? source.places : [])])
    sources.set(source.materialId, { materialId: source.materialId, title: text(source.title, 160), ...(places.length ? { places } : {}) })
  }
  return [...sources.values()].slice(0, METHOD_LIMITS.sources)
}

// What a method says, without what is kept about it.
export const contentOf = method => ({ title: method.title, when: method.when, ...Object.fromEntries(METHOD_LISTS.map(field => [field, method[field]])) })
const sameContent = (a, b) => JSON.stringify(contentOf(a)) === JSON.stringify(contentOf(b))

// What a board or a browser keeps of a method to tell whether it has changed
// since. Never its words: course packs carry the boards.
export const methodMark = method => fingerprint(JSON.stringify(contentOf(method)))

// What changed between two versions of a method, for the learner to look
// over: { title, when } as { from, to } or null, and each list's entries that
// came and went, or were written another way (changed: { from, to }; moved:
// the same ones in another order).
export function methodDiff(before, after) {
  const field = key => (before[key] === after[key] ? null : { from: before[key], to: after[key] })
  const lists = Object.fromEntries(METHOD_LISTS.map(key => {
    const added = after[key].filter(entry => !before[key].includes(entry))
    const removed = before[key].filter(entry => !after[key].includes(entry))
    const moved = !added.length && !removed.length && JSON.stringify(before[key]) !== JSON.stringify(after[key])
    const changed = removed.flatMap(from => {
      const [best] = added.map(to => ({ to, alike: alikeness(from, to) })).filter(({ alike }) => alike >= 0.5).sort((a, b) => b.alike - a.alike)
      if (best) added.splice(added.indexOf(best.to), 1)
      return best ? [{ from, to: best.to }] : []
    })
    return [key, { added, removed: removed.filter(entry => !changed.some(({ from }) => from === entry)), changed, moved }]
  }))
  return { title: field('title'), when: field('when'), ...lists }
}

// How much of the shorter of two texts is in the other, by pairs of letters.
function alikeness(a, b) {
  const pairs = value => new Set(Array.from({ length: Math.max(0, value.length - 1) }, (_, at) => value.slice(at, at + 2)))
  const [one, two] = [pairs(a), pairs(b)]
  return [...one].filter(pair => two.has(pair)).length / Math.max(1, Math.min(one.size, two.size))
}

// Where two versions of a line differ: what they begin and end with alike, and
// what stands between in each: { start, was, is, end }. Words in Latin letters
// are not cut.
export function lineDiff(from, to) {
  const parts = value => value.match(/[\p{Script=Latin}\p{N}]+|[\s\S]/gu) ?? []
  const [a, b] = [parts(from), parts(to)]
  let start = 0
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start += 1
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1
  const text = (list, first, last) => list.slice(first, last).join('')
  return { start: text(b, 0, start), was: text(a, start, a.length - end), is: text(b, start, b.length - end), end: text(b, b.length - end) }
}

// ── earlier versions ────────────────────────────────────────────────────────

// What changed a method: the learner by hand, a distilling that added to it, a
// question it did not work for, or going back to what it was.
export const METHOD_CHANGES = Object.freeze(['edit', 'distill', 'question', 'back'])

// A method that says `next` from now on. What it said before, and where that
// was from, goes to the front of `past` with how it came to change: { n, at,
// how, why, question, to, was }, n counting its changes. why: what the teacher
// said of the change; question: the question that led to it; to: the change it
// was taken back to before. Nothing is kept when it says what it did.
export function changeMethod(method, next, { how, at, why = '', question = '', to }) {
  const changed = { ...method, ...contentOf({ ...method, ...next }), sources: cleanSources(next.sources ?? method.sources), updatedAt: at }
  if (sameContent(method, changed)) return changed
  const past = method.past ?? []
  const entry = { n: (past[0]?.n ?? 0) + 1, at, how, ...(why ? { why: text(why, METHOD_LIMITS.why) } : {}), ...(question ? { question: clipped(question) } : {}), ...(to ? { to } : {}), was: { ...contentOf(method), sources: method.sources ?? [] } }
  return { ...changed, past: [entry, ...past].slice(0, METHOD_LIMITS.past) }
}

// The start of a question, to say which one it was.
function clipped(value) {
  const line = String(value).replace(/\s+/gu, ' ').trim()
  return line.length > METHOD_LIMITS.question ? `${line.slice(0, METHOD_LIMITS.question - 1)}…` : line
}

// The method as it was before its change number n; null when that is no
// longer kept. That is a change as well, and can be taken back like any other.
export function takenBack(method, n, at) {
  const entry = method.past?.find(change => change.n === n)
  return entry ? changeMethod(method, entry.was, { how: 'back', to: n, at }) : null
}

// Its changes, the latest first, each with what it made of the method (`is`).
export const changesOf = method => (method.past ?? []).map((entry, index, all) => ({ ...entry, is: index ? all[index - 1].was : { ...contentOf(method), sources: method.sources ?? [] } }))

function cleanPast(value) {
  const past = []
  for (const raw of Array.isArray(value) ? value : []) {
    const was = normalizeMethod(raw?.was)
    if (!was || !METHOD_CHANGES.includes(raw.how) || !Number.isInteger(raw.n) || raw.n < 1 || (past.length && raw.n >= past.at(-1).n)) continue
    const [why, question] = [text(raw.why, METHOD_LIMITS.why), text(raw.question, METHOD_LIMITS.question)]
    past.push({ n: raw.n, at: raw.at ?? null, how: raw.how, ...(why ? { why } : {}), ...(question ? { question } : {}), ...(Number.isInteger(raw.to) ? { to: raw.to } : {}), was: { ...was, sources: cleanSources(raw.was.sources) } })
  }
  return past.slice(0, METHOD_LIMITS.past)
}

// ── in a prompt ─────────────────────────────────────────────────────────────

const numbered = list => list.map((entry, index) => `(${index + 1}) ${entry}`).join(' ')

// Where the learner has a method from, for the teacher to say it in words: the
// first of its materials, and the lesson when that is a course. Never a page:
// "page 12" said in class is a page of the course's own books. own: the
// courses that are the one at hand, by their ids.
function fromWords({ sources = [] }, own = []) {
  const [first] = sources
  if (!first) return 'they wrote it themselves'
  const course = courseOfMaterial(first.materialId)
  if (!course) return JSON.stringify(first.title)
  const lesson = first.places?.find(place => place.key)?.title
  return `${own.includes(course) ? 'this very course' : `their course ${JSON.stringify(first.title)}`}${lesson ? `, the lesson ${JSON.stringify(lesson)}` : ''}`
}

// A method as a prompt gives it. label: what the prompt calls it by. own, when
// given, has it say where the learner has the method from (fromWords).
export function methodText(method, label = '', { own } = {}) {
  return [
    `${label ? `[${label}] ` : ''}${method.title}`,
    own ? `From: ${fromWords(method, own)}` : '',
    method.when ? `For: ${method.when}` : '',
    method.steps.length ? `Steps: ${numbered(method.steps)}` : '',
    method.phrases.length ? `Phrases that score: ${method.phrases.join('; ')}` : '',
    method.pitfalls.length ? `Watch out: ${numbered(method.pitfalls)}` : '',
  ].filter(Boolean).join('\n')
}

// What methods there are, a line each, for a tutor that looks one up when it
// needs it (src/agent.js). Those switched off are left out.
export function methodIndex(methods, { maxChars = 3000 } = {}) {
  const lines = methods.filter(method => method.on !== false).map(method => `- ${method.title}${method.subject ? ` (${method.subject})` : ''}${method.when ? `: ${method.when}` : ''}`)
  let used = 0
  const fit = lines.findIndex(line => (used += line.length + 1) > maxChars)
  return fit < 0 ? lines.join('\n') : [...lines.slice(0, fit), `- … and ${lines.length - fit} more`].join('\n')
}

export const methodsText = (methods, options) => methods.map((method, index) => methodText(method, String(index + 1), options)).join('\n\n')

// How many methods a prompt is given, and how long they may be in all. Where
// the subject is not known (a photo of a question, with no word about it),
// as good as all of them: only the model can tell what it is. One question
// to grade gets a few.
const ROOM = Object.freeze({
  known: { count: 12, chars: 5000 },
  unknown: { count: 60, chars: 12_000 },
  few: { count: 5, chars: 2500 },
})

// The methods that are of some subjects, with those for every subject; all of
// them when none is known.
export const methodsOf = (methods, subjects) => methods.filter(method => !subjects?.length || !method.subject || subjects.includes(method.subject))

// The methods for what is at hand, those that are switched off left out.
// subjects: what it is of, null when nobody can tell. query: words to pick by
// when there are more than fit; without a match the latest go first. few: for
// one question to grade.
export function pickMethods(methods, { subjects = null, query = '', few = false } = {}) {
  const usable = (methods ?? []).filter(method => method.on !== false && (!method.subject || !subjects || subjects.includes(method.subject)))
  const most = few ? ROOM.few : subjects ? ROOM.known : ROOM.unknown
  const size = method => methodText(method).length + 8
  if (usable.length <= most.count && usable.reduce((sum, method) => sum + size(method), 0) <= most.chars) return usable
  const latest = [...usable].sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  const hits = search(buildIndex(latest.map(method => ({ text: methodText(method), method }))), query, { limit: latest.length }).map(({ chunk }) => chunk.method)
  const picked = []
  let used = 0
  for (const method of [...hits, ...latest.filter(entry => !hits.includes(entry))]) {
    if (picked.length === most.count) break
    if (used + size(method) > most.chars) continue
    picked.push(method)
    used += size(method)
  }
  return picked
}

// ── distilling ──────────────────────────────────────────────────────────────

// The materials ({ title, chunks, … }) in parts, one model call each: a long
// one in several, short ones (the transcripts of a dozen videos) together.
// More than fits in maxParts makes every part bigger. A part's passages are
// numbered, for the model to say where a method is from; each knows which of
// the part's `documents` it is of and which of its chunks it is (nth).
export function methodParts(documents, { partChars = 24_000, maxParts = 16 } = {}) {
  const sizeOf = chunks => chunks.reduce((sum, chunk) => sum + chunk.text.length, 0)
  const readable = documents.filter(document => document.chunks?.length && sizeOf(document.chunks) > 0)
    .map(document => [document, document.chunks.map((chunk, index) => ({ ...chunk, nth: index + 1 }))])
  const pack = room => {
    const parts = []
    let part = null
    for (const [document, all] of readable) {
      for (const chunks of documentParts(all, { partChars: room, maxParts })) {
        const chars = sizeOf(chunks)
        if (!part || part.chars + chars > room) parts.push(part = { documents: [], passages: [], chars: 0 })
        if (!part.documents.includes(document)) part.documents.push(document)
        for (const chunk of chunks) part.passages.push({ ...chunk, of: part.documents.indexOf(document), source: `[${part.passages.length + 1}] ${document.title}` })
        part.chars += chars
      }
    }
    return parts
  }
  let room = partChars
  let parts = pack(room)
  while (parts.length > maxParts) parts = pack(room *= 1.25)
  return parts
}

// What the place a passage is on is called, and in a course the lesson it is
// of. document: { meta, chunks } of its material, whose places are worked out
// once.
const known = new WeakMap()
function placeOfPassage(document, { nth, page }) {
  const { meta, chunks } = document
  const places = known.get(document) ?? materialPlaces(meta, chunks)
  known.set(document, places)
  const place = places.unit === 'page' ? page : placeOf(places, { chunk: nth })
  if (!place) return null
  const lesson = courseOfMaterial(meta?.id) ? meta.outline?.entries?.find(entry => entry.level === 3 && nth >= entry.first && nth <= entry.last) : null
  return { ...placeName(places, place), ...(lesson ? { key: lesson.key, title: lesson.title } : {}) }
}

// A part's answer: the methods found in it, each with where it is from ("in":
// the numbers of its passages; without any that are there, the part's
// materials) and its subject: that of its materials when they share one, else
// what the model says (subjectOf(raw)).
export function foundMethods(raw, part, { most, subjectOf }) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.methods) ? raw.methods : null
  if (!list) return null
  return list.map(entry => {
    const method = normalizeMethod(entry)
    if (!method) return null
    const named = (Array.isArray(entry.in) ? entry.in : [entry.in]).map(value => part.passages[Number(/\d+/u.exec(String(value ?? ''))?.[0]) - 1]).filter(Boolean)
    const sources = named.length
      ? named.map(passage => ({ document: part.documents[passage.of], places: [placeOfPassage(part.documents[passage.of], passage)] }))
      : part.documents.map(document => ({ document }))
    return { ...method, subject: subjectOf(entry, [...new Set(sources.map(({ document }) => document))]), sources: cleanSources(sources.map(({ document, places }) => ({ materialId: document.id, title: document.title, places }))) }
  }).filter(Boolean).slice(0, most)
}

// What a distilling works on: the methods the learner has, each as it is and
// as it is to be, then the new ones. `id` and `before` are those of a method
// the learner has.
export const startingWith = kept => kept.map(method => ({ id: method.id, before: contentOf(method), method: contentOf(method), subject: method.subject ?? null, sources: method.sources ?? [], why: '' }))
export const asNew = found => found.map(({ subject, sources, ...method }) => ({ id: null, before: null, method: contentOf(method), subject, sources, why: '' }))

// A method as a model writes it anew: what it leaves out, or empties, stays as
// it was.
const saidOver = (method, raw) => normalizeMethod({ ...method, ...Object.fromEntries(['title', 'when', ...METHOD_LISTS].map(field => [field, raw[field]]).filter(([, value]) => (Array.isArray(value) ? value.length : Boolean(value)))) })

// Found methods folded into `known` as a model says (raw.methods: { into:
// "K2" or nothing, from: ["F1", "F4"], and what it says from now on, unless
// that is just F1; raw.covered: found ones a known one says already). A found
// one it does not speak of is kept as it is: better twice than lost.
// Returns { known, missing }: missing, the labels it did not speak of.
export function foldMethods(known, found, raw) {
  const next = known.map(entry => ({ ...entry }))
  const spoken = new Set()
  const at = (value, letter, list) => {
    const match = new RegExp(`^\\s*\\[?${letter}?(\\d{1,3})\\]?\\s*$`, 'iu').exec(String(value ?? ''))
    return match && list[Number(match[1]) - 1] ? Number(match[1]) - 1 : -1
  }
  for (const value of Array.isArray(raw?.covered) ? raw.covered : []) if (at(value, 'F', found) >= 0) spoken.add(at(value, 'F', found))
  for (const entry of Array.isArray(raw?.methods) ? raw.methods : []) {
    const from = [...new Set((Array.isArray(entry?.from) ? entry.from : [entry?.from]).map(value => at(value, 'F', found)))].filter(index => index >= 0 && !spoken.has(index))
    const into = entry?.into === undefined || entry.into === null || entry.into === '' ? -1 : at(entry.into, 'K', known)
    if (!from.length) continue
    for (const index of from) spoken.add(index)
    const sources = cleanSources([...(into >= 0 ? next[into].sources : []), ...from.flatMap(index => found[index].sources)])
    const said = saidOver(into >= 0 ? next[into].method : found[from[0]], entry)
    if (into >= 0) next[into] = { ...next[into], method: said ?? next[into].method, sources, why: text(entry.why, 200) || next[into].why }
    else next.push({ id: null, before: null, method: said ?? contentOf(found[from[0]]), subject: found[from[0]].subject, sources, why: '' })
  }
  const missing = found.map((method, index) => index).filter(index => !spoken.has(index))
  return { known: [...next, ...asNew(missing.map(index => found[index]))], missing: missing.map(index => `F${index + 1}`) }
}

// What a teacher who tried a method on a question says of it (raw): 'change',
// with what the method should say from now on, 'holds' when it works as it is,
// or 'other' when the question is not of its kind. What the answer leaves out
// stays as it was; a change that changes nothing is none. null when the answer
// says neither.
export const TRIED = Object.freeze(['change', 'holds', 'other'])
export function triedMethod(method, raw) {
  const reason = text(raw?.reason, METHOD_LIMITS.why)
  if (!TRIED.includes(raw?.verdict) || !reason) return null
  const said = raw.verdict === 'change' ? saidOver(contentOf(method), raw) : null
  const changed = said && !sameContent(method, said)
  return { verdict: changed ? 'change' : raw.verdict === 'other' ? 'other' : 'holds', reason, method: changed ? said : null, same: raw.verdict === 'change' && !changed }
}

// What there is to look over in the end: the new methods and the changes to
// those the learner has.
export function suggestions(known) {
  return known
    .filter(entry => !entry.id || !sameContent(entry.before, entry.method))
    .slice(0, METHOD_LIMITS.found)
    .map((entry, index) => ({ key: `s${index + 1}`, ...entry }))
}

// ── as kept ─────────────────────────────────────────────────────────────────

// methods.json in its shape, whatever is in the file: { methods, found }.
// found: a distilling not looked over yet: its suggestions, the materials it
// read, those it could not, and when.
export function cleanMethods(raw) {
  const methods = (Array.isArray(raw?.methods) ? raw.methods : []).map(entry => {
    const method = normalizeMethod(entry)
    if (!method || typeof entry.id !== 'string' || !/^mth_[a-z0-9]{6,40}$/u.test(entry.id)) return null
    const past = cleanPast(entry.past)
    return { id: entry.id, ...method, subject: typeof entry.subject === 'string' && entry.subject ? entry.subject : null, on: entry.on !== false, sources: cleanSources(entry.sources), createdAt: entry.createdAt ?? null, updatedAt: entry.updatedAt ?? entry.createdAt ?? null, ...(past.length ? { past } : {}) }
  }).filter(Boolean)
  const found = Array.isArray(raw?.found?.items) && raw.found.items.length ? raw.found : null
  return { methods, found }
}
