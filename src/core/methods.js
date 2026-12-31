// 解题方法: how the learner goes about one kind of question: which questions
// it is for, its steps, the phrases that score and the traps. Distilled from
// their materials and courses by a model and looked over by them, or written
// by them (host/methods.js). A method belongs to a subject (core/subjects.js)
// and reaches only what is of that subject; one without a subject is for all
// of them. Pure functions over plain data.

import { text } from './course-model.js'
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
  sources: 8,
})
// The lists of a method, in the order they are read.
export const METHOD_LISTS = Object.freeze(['steps', 'phrases', 'pitfalls'])

const LIST_CHARS = { steps: METHOD_LIMITS.step, phrases: METHOD_LIMITS.phrase, pitfalls: METHOD_LIMITS.pitfall }

// "1.", "①", "第一步：", "Step 2:" or a bullet in front of an entry: the
// lists are numbered where they are shown. A number that belongs to the
// words ("3.14 …") stays.
const NUMBERING = /^(?:(?:step\s*)?\d{1,2}\s*(?:[、:：)）]|\.(?!\d))|[①-⑳]|[（(]\d{1,2}[)）]|第[一二三四五六七八九十]{1,3}步\s*[:：,，、]?|[-•·*]\s)\s*/iu

const oneLine = (value, max) => text(typeof value === 'string' ? value.replace(/\s+/gu, ' ') : '', max)

function entries(value, field) {
  const list = (Array.isArray(value) ? value : []).map(entry => oneLine(typeof entry === 'string' ? entry.trim().replace(NUMBERING, '') : '', LIST_CHARS[field])).filter(Boolean)
  return [...new Set(list)].slice(0, METHOD_LIMITS[field])
}

// What a method says, in the shape it is kept in; null when it names no
// question to go about or no way to do it.
export function normalizeMethod(raw) {
  const title = oneLine(raw?.title, METHOD_LIMITS.title)
  const method = { title, when: oneLine(raw?.when, METHOD_LIMITS.when), ...Object.fromEntries(METHOD_LISTS.map(field => [field, entries(raw?.[field], field)])) }
  return title && (method.steps.length || method.phrases.length) ? method : null
}

// Where a method was distilled from: { materialId, title } of each material,
// the title kept for when the material is gone.
export function cleanSources(value) {
  const sources = new Map()
  for (const source of Array.isArray(value) ? value : []) {
    if (typeof source?.materialId === 'string' && /^mat_[a-z0-9]{6,40}$/u.test(source.materialId)) sources.set(source.materialId, { materialId: source.materialId, title: text(source.title, 160) })
  }
  return [...sources.values()].slice(0, METHOD_LIMITS.sources)
}

const contentOf = method => ({ title: method.title, when: method.when, ...Object.fromEntries(METHOD_LISTS.map(field => [field, method[field]])) })
const sameContent = (a, b) => JSON.stringify(contentOf(a)) === JSON.stringify(contentOf(b))

// What changed between two versions of a method, for the learner to look
// over: { title, when } as { from, to } or null, and each list's entries
// that came and went (moved: the same ones in another order).
export function methodDiff(before, after) {
  const field = key => (before[key] === after[key] ? null : { from: before[key], to: after[key] })
  const lists = Object.fromEntries(METHOD_LISTS.map(key => {
    const added = after[key].filter(entry => !before[key].includes(entry))
    const removed = before[key].filter(entry => !after[key].includes(entry))
    return [key, { added, removed, moved: !added.length && !removed.length && JSON.stringify(before[key]) !== JSON.stringify(after[key]) }]
  }))
  return { title: field('title'), when: field('when'), ...lists }
}

// ── in a prompt ─────────────────────────────────────────────────────────────

const numbered = list => list.map((entry, index) => `(${index + 1}) ${entry}`).join(' ')

// A method as a prompt gives it. label: what the prompt calls it by.
export function methodText(method, label = '') {
  return [
    `${label ? `[${label}] ` : ''}${method.title}`,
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

export const methodsText = methods => methods.map((method, index) => methodText(method, String(index + 1))).join('\n\n')

// How many methods a prompt is given, and how long they may be in all. Where
// the subject is not known (a photo of a question, with no word about it),
// as good as all of them: only the model can tell what it is. One question
// to grade gets a few.
const ROOM = Object.freeze({
  known: { count: 12, chars: 5000 },
  unknown: { count: 60, chars: 12_000 },
  few: { count: 5, chars: 2500 },
})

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
// More than fits in maxParts makes every part bigger. A part's passages name
// their material by its number in `documents`, for the model to say where a
// method is from.
export function methodParts(documents, { partChars = 24_000, maxParts = 16 } = {}) {
  const sizeOf = chunks => chunks.reduce((sum, chunk) => sum + chunk.text.length, 0)
  const readable = documents.filter(document => document.chunks?.length && sizeOf(document.chunks) > 0)
  const pack = room => {
    const parts = []
    let part = null
    for (const document of readable) {
      for (const chunks of documentParts(document.chunks, { partChars: room, maxParts })) {
        const chars = sizeOf(chunks)
        if (!part || part.chars + chars > room) parts.push(part = { documents: [], passages: [], chars: 0 })
        if (!part.documents.includes(document)) part.documents.push(document)
        part.passages.push(...chunks.map(chunk => ({ ...chunk, source: `[${part.documents.indexOf(document) + 1}] ${document.title}` })))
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

// A part's answer: the methods found in it, each with the materials it is
// from ("in": their numbers) and its subject: that of its materials when they
// share one, else what the model says (subjectOf(raw)).
export function foundMethods(raw, part, { most, subjectOf }) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.methods) ? raw.methods : null
  if (!list) return null
  return list.map(entry => {
    const method = normalizeMethod(entry)
    if (!method) return null
    const named = (Array.isArray(entry.in) ? entry.in : [entry.in]).map(value => part.documents[Math.round(Number(value)) - 1]).filter(Boolean)
    const from = named.length ? [...new Set(named)] : part.documents
    return { ...method, subject: subjectOf(entry, from), sources: cleanSources(from.map(document => ({ materialId: document.id, title: document.title }))) }
  }).filter(Boolean).slice(0, most)
}

// What a distilling works on: the methods the learner has, each as it is and
// as it is to be, then the new ones. `id` and `before` are those of a method
// the learner has.
export const startingWith = kept => kept.map(method => ({ id: method.id, before: contentOf(method), method: contentOf(method), subject: method.subject ?? null, sources: method.sources ?? [], why: '' }))
export const asNew = found => found.map(({ subject, sources, ...method }) => ({ id: null, before: null, method: contentOf(method), subject, sources, why: '' }))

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
    const said = normalizeMethod({ ...(into >= 0 ? next[into].method : found[from[0]]), ...Object.fromEntries(Object.entries({ title: entry.title, when: entry.when, steps: entry.steps, phrases: entry.phrases, pitfalls: entry.pitfalls }).filter(([, value]) => (Array.isArray(value) ? value.length : Boolean(value)))) })
    if (into >= 0) next[into] = { ...next[into], method: said ?? next[into].method, sources, why: text(entry.why, 200) || next[into].why }
    else next.push({ id: null, before: null, method: said ?? contentOf(found[from[0]]), subject: found[from[0]].subject, sources, why: '' })
  }
  const missing = found.map((method, index) => index).filter(index => !spoken.has(index))
  return { known: [...next, ...asNew(missing.map(index => found[index]))], missing: missing.map(index => `F${index + 1}`) }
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
    return { id: entry.id, ...method, subject: typeof entry.subject === 'string' && entry.subject ? entry.subject : null, on: entry.on !== false, sources: cleanSources(entry.sources), createdAt: entry.createdAt ?? null, updatedAt: entry.updatedAt ?? entry.createdAt ?? null }
  }).filter(Boolean)
  const found = Array.isArray(raw?.found?.items) && raw.found.items.length ? raw.found : null
  return { methods, found }
}
