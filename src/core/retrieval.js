// Lightweight lexical retrieval over material chunks, so prompts carry the
// passages that matter instead of whole books. CJK text is indexed as
// character bigrams, Latin text as lowercased words; scoring is BM25.

import { clock } from './video.js'

const CJK_RUN = /[぀-ヿ㐀-䶿一-鿿가-힯]+/gu
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'_-]*/gu
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'be', 'with', 'as', 'by', 'at', 'it', 'this', 'that', 'from'])
// Numbered things a learner points at ("例2", "图3", "12页", "Example 4"):
// the word and its number are one token as well, so 例2 finds 例2, not 例1.
const CJK_NUMBER_AFTER = /([一-鿿])\s?(\d{1,4})/gu
const CJK_NUMBER_BEFORE = /(\d{1,4})\s?([一-鿿])/gu
const LATIN_NUMBERED = /\b(example|exercise|problem|question|figure|fig|table|section|chapter|unit|lesson|page)\.?\s?(\d{1,4})\b/gu

// Composed first: a PDF may write "ệ" as e plus combining marks, which the
// word pattern would cut, and a query typed composed would never match it.
export function tokenize(value) {
  const textValue = String(value ?? '').normalize('NFC').toLowerCase()
  const tokens = []
  for (const run of textValue.match(CJK_RUN) ?? []) {
    if (run.length === 1) tokens.push(run)
    for (let index = 0; index < run.length - 1; index += 1) tokens.push(run.slice(index, index + 2))
  }
  for (const word of textValue.replace(CJK_RUN, ' ').match(WORD) ?? []) {
    if (word.length > 1 && !STOP.has(word)) tokens.push(word)
  }
  for (const match of textValue.matchAll(CJK_NUMBER_AFTER)) tokens.push(`${match[1]}${match[2]}`)
  for (const match of textValue.matchAll(CJK_NUMBER_BEFORE)) tokens.push(`${match[1]}${match[2]}`)
  for (const match of textValue.matchAll(LATIN_NUMBERED)) tokens.push(`${match[1]}${match[2]}`)
  return tokens
}

export function buildIndex(chunks) {
  const docs = chunks.map(chunk => {
    const counts = new Map()
    const tokens = tokenize(chunk.text)
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
    return { chunk, counts, length: tokens.length }
  })
  const df = new Map()
  for (const doc of docs) for (const token of doc.counts.keys()) df.set(token, (df.get(token) ?? 0) + 1)
  const avg = docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, docs.length)
  return { docs, df, avg }
}

export function search(index, query, { limit = 6, k1 = 1.4, b = 0.75 } = {}) {
  const terms = [...new Set(tokenize(query))]
  if (!terms.length || !index.docs.length) return []
  const total = index.docs.length
  const scored = index.docs.map(doc => {
    let score = 0
    for (const term of terms) {
      const tf = doc.counts.get(term)
      if (!tf) continue
      const df = index.df.get(term) ?? 0
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5))
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.length / (index.avg || 1)))))
    }
    return { chunk: doc.chunk, score }
  })
  return scored.filter(entry => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
}

// Passages in the order given, as many as fit in maxChars; the first one that
// does not fit is cut when there is still room for a useful part of it.
export function fitPassages(passages, maxChars) {
  const result = []
  let used = 0
  for (const chunk of passages) {
    if (used + chunk.text.length > maxChars) {
      const room = maxChars - used
      if (room > 400) result.push({ ...chunk, text: `${chunk.text.slice(0, room)}…` })
      break
    }
    result.push(chunk)
    used += chunk.text.length
  }
  return result
}

// Pick passages for a prompt within a character budget. Without a query the
// first chunks (the material's beginning) are used. A query that matches
// nothing (a lesson in another language than the material, or in other
// words) gets excerpts from `around` instead (see samplePassages), each
// marked `sampled`; fallback 'none' leaves it empty.
export function selectPassages(chunks, query, { maxChars = 12000, limit = 12, fallback = 'sample', around } = {}) {
  if (!chunks?.length) return []
  if (!query) return fitPassages(chunks.slice(0, limit), maxChars)
  const hits = search(buildIndex(chunks), query, { limit }).map(entry => entry.chunk)
  if (hits.length || fallback === 'none') return fitPassages(hits, maxChars)
  return samplePassages(chunks, { maxChars, around }).map(chunk => ({ ...chunk, sampled: true }))
}

// Excerpts from one stretch of a document, within maxChars: `around` is that
// stretch as fractions of the document ([0.2, 0.3] starts a fifth of the way
// in), the whole of it by default. A stretch shorter than the budget grows
// on both sides until the budget is filled; a longer one is sampled evenly.
// A course made from a book mostly follows it, so a lesson's place in the
// course is where its pages most likely are.
export function samplePassages(chunks, { maxChars = 12000, samples = 16, around } = {}) {
  if (!chunks?.length) return []
  const size = chunk => chunk.text.length
  if (chunks.reduce((sum, chunk) => sum + size(chunk), 0) <= maxChars) return chunks.slice()
  const [start, end] = Array.isArray(around) ? around.map(value => Math.min(1, Math.max(0, Number(value) || 0))) : [0, 1]
  let from = Math.min(chunks.length - 1, Math.floor(Math.min(start, end) * chunks.length))
  let to = Math.max(from + 1, Math.ceil(Math.max(start, end) * chunks.length))
  let used = chunks.slice(from, to).reduce((sum, chunk) => sum + size(chunk), 0)
  // Excerpts of at least 400 characters, to be of use.
  if (used > maxChars) return fitPassages(spreadPassages(chunks.slice(from, to), { maxChars, samples: Math.max(2, Math.min(samples, Math.floor(maxChars / 400))) }), maxChars)
  while (used < maxChars && (from > 0 || to < chunks.length)) {
    if (to < chunks.length) used += size(chunks[to++])
    if (used < maxChars && from > 0) used += size(chunks[--from])
  }
  return fitPassages(chunks.slice(from, to), maxChars)
}

// Excerpts spread evenly over a whole document within a character budget:
// the opening (often the contents) plus samples from every later part, so a
// description of the material covers all of it, not just its first pages.
export function spreadPassages(chunks, { maxChars = 12000, samples = 16 } = {}) {
  if (!chunks?.length) return []
  const total = chunks.reduce((sum, chunk) => sum + chunk.text.length, 0)
  if (total <= maxChars) return chunks.slice()
  const count = Math.min(chunks.length, Math.max(2, samples))
  const share = Math.max(200, Math.floor(maxChars / count))
  const picked = []
  for (let index = 0; index < count; index += 1) {
    // A material of one long chunk is that chunk, cut to size.
    const at = count === 1 ? 0 : Math.round((index * (chunks.length - 1)) / (count - 1))
    if (picked.at(-1) !== at) picked.push(at)
  }
  return picked.map(at => {
    const chunk = chunks[at]
    return chunk.text.length > share ? { ...chunk, text: `${chunk.text.slice(0, share)}…` } : chunk
  })
}

// Consecutive parts of roughly `partChars` characters each (at most
// `maxParts`), for reading a long document part by part. A part longer than
// `maxPartChars` (only in very long documents) is sampled evenly.
export function documentParts(chunks, { partChars = 20000, maxParts = 24, maxPartChars = 40000 } = {}) {
  if (!chunks?.length) return []
  const total = Math.max(1, chunks.reduce((sum, chunk) => sum + chunk.text.length, 0))
  const count = Math.min(maxParts, Math.max(1, Math.ceil(total / partChars)))
  const parts = Array.from({ length: count }, () => [])
  let seen = 0
  for (const chunk of chunks) {
    parts[Math.min(count - 1, Math.floor((seen / total) * count))].push(chunk)
    seen += chunk.text.length
  }
  return parts.filter(part => part.length).map(part => {
    const size = part.reduce((sum, chunk) => sum + chunk.text.length, 0)
    return size > maxPartChars ? spreadPassages(part, { maxChars: maxPartChars, samples: 24 }) : part
  })
}

// Several documents ({ title, chunks }) in parts, for reading them one part
// at a time: each document is split on its own, so a part never mixes two,
// and the parts are shared out by size, maxParts in all (one each at least).
// With more documents than maxParts, short ones are read together instead,
// as many as fit in about partChars: such a part is `mixed`, titled by all
// of them, and each of its passages names its own document (`source`).
export function materialParts(documents, { partChars = 20000, maxParts = 24 } = {}) {
  const sizeOf = chunks => chunks.reduce((sum, chunk) => sum + chunk.text.length, 0)
  const sized = documents
    .map(document => ({ title: document.title, chunks: document.chunks ?? [], chars: sizeOf(document.chunks ?? []) }))
    .filter(document => document.chars > 0)
  const total = sized.reduce((sum, document) => sum + document.chars, 0)
  const own = (document, count) => documentParts(document.chunks, { partChars, maxParts: count }).map(passages => ({ title: document.title, passages, chars: sizeOf(passages) }))
  if (sized.length <= maxParts) {
    const spare = maxParts - sized.length
    return sized.flatMap(document => own(document, 1 + Math.floor((document.chars / total) * spare)))
  }
  const parts = []
  let group = []
  let size = 0
  const flush = () => {
    if (group.length === 1) parts.push(...own(group[0], 1))
    else if (group.length) parts.push({ title: group.map(document => document.title).join(' + '), mixed: true, passages: group.flatMap(document => document.chunks.map(chunk => ({ ...chunk, source: document.title }))), chars: size })
    group = []
    size = 0
  }
  for (const document of sized) {
    if (size && size + document.chars > partChars) flush()
    group.push(document)
    size += document.chars
    if (size >= partChars) flush()
  }
  flush()
  return parts
}

// Where a passage is, as the reader of the material would name it: the
// page number printed on it (its label) when there is one.
function locationOf(passage) {
  if (passage?.page) return `p.${passage.label ?? passage.page}`
  if (passage?.slide) return `slide ${passage.slide}`
  if (passage?.picture && !passage.section) return `picture ${passage.picture}`
  return passage?.section ?? ''
}

// "p.12–p.40": where a run of passages starts and ends.
export function passageRange(passages) {
  // Of a video: from where the first stretch starts to where the last ends.
  if (passages?.[0]?.at !== undefined && passages.at(-1).to !== undefined) return `${clock(passages[0].at)}–${clock(passages.at(-1).to)}`
  const first = locationOf(passages?.[0])
  const last = locationOf(passages?.at(-1))
  return first && last && first !== last ? `${first}–${last}` : first || last
}

// An empty sourceTitle labels each passage with its location only.
export function formatPassages(passages, sourceTitle) {
  return passages.map(passage => {
    const where = locationOf(passage)
    const label = [sourceTitle ?? passage.source ?? 'source', where].filter(Boolean).join(' · ') || 'excerpt'
    return `<<${label}>>\n${passage.text}`
  }).join('\n\n')
}

// A short excerpt of `text` around the place that best matches `query`: the
// window holding the most query terms, cut at about `width` characters.
// Markdown emphasis, code ticks, headings and table bars are left out.
export function snippetOf(text, query, { width = 140 } = {}) {
  const value = String(text ?? '')
    .replace(/\*\*|__|`/gu, '')
    .replace(/^#{1,6}\s+/gmu, '')
    .replace(/\s*\|\s*(?:\|\s*)*/gu, ' · ')
    .replace(/\s+/gu, ' ')
    .replace(/^ · | · $/gu, '')
    .trim()
  if (value.length <= width) return value
  const lower = value.toLowerCase()
  const terms = [...new Set(tokenize(query))]
  const hits = []
  for (const term of terms) for (let at = lower.indexOf(term); at !== -1 && hits.length < 200; at = lower.indexOf(term, at + term.length)) hits.push(at)
  if (!hits.length) return `${value.slice(0, width)}…`
  hits.sort((a, b) => a - b)
  let best = hits[0]
  let bestCount = 0
  for (const start of hits) {
    const count = hits.filter(at => at >= start && at < start + width).length
    if (count > bestCount) {
      best = start
      bestCount = count
    }
  }
  const from = Math.max(0, Math.min(best - Math.round(width / 4), value.length - width))
  return `${from > 0 ? '…' : ''}${value.slice(from, from + width)}${from + width < value.length ? '…' : ''}`
}
