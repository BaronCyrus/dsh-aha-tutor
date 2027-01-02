// Looking at a page of a material: the pages, slides or sections there are
// to turn to, the text that was read from one, which page a number named in
// a lesson means, whether a file picked again is the book a material was
// made from, and where a quote and the printed part of a page are.

import { pageMentions, squeeze } from './citations.js'
import { fixCjkRadicals } from './cjk.js'

// A page as lessons name it: the number printed on it, else its place in
// the file.
const nameOf = chunk => chunk.label ?? (chunk.page ? String(chunk.page) : '')

// ── where text lies ─────────────────────────────────────────────────────────

// The lines of text on a page with where each lies on it: [{ text, left, top,
// right, bottom }], in shares of the page. runs: pdf.js's text items as they
// are placed on the page shown, { str, x, y, width, size, eol }, y being the
// baseline, from the top. Words far apart are lines of their own: those of two
// columns, or options side by side.
export function lineBoxes(runs, { width, height }) {
  const lines = []
  let line = null
  const share = (value, whole) => Math.round(Math.min(1, Math.max(0, value / whole)) * 1000) / 1000
  const close = () => {
    if (line) lines.push({ text: line.text.replace(/\s+/gu, ' ').trim(), left: share(line.left, width), top: share(line.y - line.size * 0.85, height), right: share(line.right, width), bottom: share(line.y + line.size * 0.25, height) })
    line = null
  }
  for (const { str, x, y, width: wide, size, eol } of runs ?? []) {
    if (str.trim()) {
      const most = Math.max(line?.size ?? 0, size)
      if (line && (Math.abs(y - line.y) > Math.max(2, most * 0.6) || x - line.right > most * 4 || x < line.left - most)) close()
      line ??= { text: '', left: x, right: x, y, size }
      line.text += str
      line.right = Math.max(line.right, x + wide)
      line.size = Math.max(line.size, size)
    } else if (line) {
      line.text += str
    }
    if (eol) close()
  }
  close()
  return lines
}

// ── places to turn to ───────────────────────────────────────────────────────

// Where a chunk that is on no page stands: its slide, picture or section.
// Plain text has none of them, so each of its chunks is a place of its own.
function spotOf(chunk) {
  if (chunk.slide) return `slide ${chunk.slide}`
  if (chunk.picture) return `picture ${chunk.picture}`
  return chunk.section === undefined ? null : `section ${chunk.section}`
}

// The printed page numbers, by page. A page with nothing to read (a blank
// back, a full-page photo) has no chunk to carry its own: between two pages
// numbered in step, it is numbered in step too.
function pageLabels(count, chunks) {
  const labels = Array(count).fill('')
  const read = new Set()
  for (const chunk of chunks) {
    if (!chunk.page || chunk.page > count) continue
    read.add(chunk.page - 1)
    if (chunk.label) labels[chunk.page - 1] = String(chunk.label)
  }
  let last = -1
  for (let index = 0; index < count; index += 1) {
    if (!/^\d+$/u.test(labels[index])) continue
    const shift = index - Number(labels[index])
    if (last >= 0 && last - Number(labels[last]) === shift) {
      for (let gap = last + 1; gap < index; gap += 1) if (!labels[gap] && !read.has(gap)) labels[gap] = String(gap - shift)
    }
    last = index
  }
  return labels.some(Boolean) ? labels : null
}

// The first chunk of each slide; a slide without text starts where the next
// one does.
function slideStarts(count, chunks) {
  const starts = Array(count).fill(chunks.length + 1)
  chunks.forEach((chunk, index) => {
    if (chunk.slide >= 1 && chunk.slide <= count) starts[chunk.slide - 1] = Math.min(starts[chunk.slide - 1], index + 1)
  })
  for (let index = count - 2; index >= 0; index -= 1) starts[index] = Math.min(starts[index], starts[index + 1])
  return starts
}

// The places of a material, counted from 1: { unit: 'page' | 'slide' |
// 'section' | 'picture', count }, with the number printed on each page
// (labels, null when none is), and for slides and sections the first chunk
// of each (starts; chunks are counted from 1, as a lesson's sources count
// them) and the titles of the sections (titles).
export function materialPlaces(meta, chunks) {
  const list = chunks ?? []
  if (meta?.kind === 'image') return { unit: 'picture', count: 1 }
  if (meta?.pages) return { unit: 'page', count: meta.pages, labels: pageLabels(meta.pages, list) }
  if (meta?.slides) return { unit: 'slide', count: meta.slides, starts: slideStarts(meta.slides, list) }
  const titles = []
  const starts = []
  let before = null
  list.forEach((chunk, index) => {
    const spot = spotOf(chunk)
    // Two sections of the same title in a row are two places: the second
    // one's text starts again from its first part.
    if (spot === null || spot !== before || chunk.part === 1) {
      titles.push(chunk.section ?? '')
      starts.push(index + 1)
    }
    before = spot
  })
  return { unit: 'section', count: starts.length, titles, starts }
}

// The chunks on one place of a material.
export function chunksAt(meta, chunks, place) {
  const list = chunks ?? []
  const { unit, starts } = materialPlaces(meta, list)
  if (unit === 'picture') return list
  if (unit === 'page') return list.filter(chunk => chunk.page === place)
  if (unit === 'slide') return list.filter(chunk => chunk.slide === place)
  return place >= 1 && place <= starts.length ? list.slice(starts[place - 1] - 1, (starts[place] ?? list.length + 1) - 1) : []
}

// The place a target names in a material: its place itself, one of its
// chunks (an outline entry or a lesson's source without pages; `key`: what it
// is in a course used as a material, whose chunks move), or a section's
// title. The first place when it names nothing that is there.
export function placeOf(places, { place, chunk: given, key, section } = {}) {
  const inside = value => Number.isInteger(value) && value >= 1 && value <= places.count
  if (inside(place)) return place
  const chunk = places.keys?.[key] ?? given
  if (Number.isInteger(chunk) && places.starts) {
    const after = places.starts.findIndex(start => start > chunk)
    return Math.max(1, after < 0 ? places.starts.length : after)
  }
  if (section && places.titles) {
    // A citation keeps the first 80 characters of a section's title.
    const at = places.titles.findIndex(title => title === section || title.slice(0, 80) === section)
    if (at >= 0) return at + 1
  }
  return 1
}

// What a place is called, for the reader's own words: { unit, place }, with
// the number printed on a page (label) or a section's title (title). about:
// it holds the words a page has on its video, not what is said in it.
export function placeName(places, place) {
  const label = places.labels?.[place - 1]
  const title = places.titles?.[place - 1]
  return { unit: places.unit, place, ...(label ? { label } : {}), ...(title ? { title } : {}), ...(place <= places.about ? { about: true } : {}) }
}

// What the learner typed to turn to a page: the number printed on it, or
// else its place in the file. null when there is no such page.
export function placeTyped(places, value) {
  const typed = /^(?:第|pp?|page)?([0-9]+|[ivxlcdm]+)页?$/u.exec(squeeze(value))?.[1]
  if (!typed) return null
  const printed = places.labels?.findIndex(label => label.toLowerCase() === typed) ?? -1
  if (printed >= 0) return printed + 1
  const number = Number(typed)
  return number >= 1 && number <= places.count ? number : null
}

// ── which page a lesson means ───────────────────────────────────────────────

// The page some words name ("12"), among the materials of a course or a
// question: { materialId, place }, or null when no page has that name.
// Several can: a page of the lesson's own stretch (`sources`) comes first,
// then one of the books it teaches from, and a printed number before a
// place in the file that happens to be the same number.
export function locatePage(name, materials, sources = []) {
  const wanted = String(name ?? '').trim()
  let best = null
  for (const { meta, chunks } of materials ?? []) {
    if (!wanted || !meta?.pages) continue
    const own = (sources ?? []).filter(source => source.materialId === meta.id)
    for (const chunk of chunks ?? []) {
      if (!chunk.page || nameOf(chunk) !== wanted) continue
      const taught = own.some(source => source.page && chunk.page >= source.page && chunk.page <= (source.end ?? source.page))
      const score = (taught ? 4 : own.length ? 2 : 0) + (chunk.label ? 1 : 0)
      if (!best || score > best.score) best = { score, materialId: meta.id, place: chunk.page }
    }
  }
  return best ? { materialId: best.materialId, place: best.place } : null
}

// ── the same book again ─────────────────────────────────────────────────────

const PROBE = 10
const PROBES = 30
// Fewer characters than this say too little to compare.
const COMPARABLE = 40

// The pages worth comparing with a file picked again: up to `max` of those
// with enough text, spread over the book.
export function pagesToCompare(chunks, max = 10) {
  const lengths = new Map()
  for (const chunk of chunks ?? []) if (chunk.page) lengths.set(chunk.page, (lengths.get(chunk.page) ?? 0) + squeeze(chunk.text).length)
  const pages = [...lengths].filter(([, length]) => length >= COMPARABLE).map(([page]) => page)
  if (pages.length <= max) return pages
  return Array.from({ length: max }, (_, index) => pages[Math.round((index * (pages.length - 1)) / (max - 1))])
}

// Whether the pages of a file say what the material's do: 'same',
// 'different', or 'unknown' when they have no text to compare (a scan).
// pages: [{ page, text }] of the file.
export function sameBook(chunks, pages) {
  let compared = 0
  let agree = 0
  for (const { page, text } of pages ?? []) {
    const old = squeeze((chunks ?? []).filter(chunk => chunk.page === page).map(chunk => chunk.text).join(' '))
    const now = squeeze(fixCjkRadicals(text))
    if (old.length < COMPARABLE || now.length < COMPARABLE) continue
    const step = Math.max(PROBE, Math.floor(old.length / PROBES))
    let probes = 0
    let found = 0
    for (let at = 0; at + PROBE <= old.length; at += step) {
      probes += 1
      if (now.includes(old.slice(at, at + PROBE))) found += 1
    }
    compared += 1
    if (found >= probes / 2) agree += 1
  }
  if (!compared) return 'unknown'
  return agree >= compared / 2 ? 'same' : 'different'
}

// ── on the page itself ──────────────────────────────────────────────────────

// Where a quote is in the text of a page, given as the runs a PDF writes it
// in: [{ run, from, to }] (characters of each run), or [] when it is not
// there. Spaces, punctuation and line breaks do not count; a long quote is
// also found by one half of it, as when it was checked (locateQuote).
export function quoteSpots(runs, quote) {
  const wanted = squeeze(fixCjkRadicals(quote))
  if (wanted.length < 6) return []
  let text = ''
  const from = []
  ;(runs ?? []).forEach((run, index) => {
    let at = 0
    for (const char of String(run ?? '')) {
      for (const letter of squeeze(fixCjkRadicals(char))) {
        text += letter
        from.push([index, at, at + char.length])
      }
      at += char.length
    }
  })
  const half = wanted.length >= 20 ? Math.ceil(wanted.length / 2) : 0
  const probe = [wanted, ...(half ? [wanted.slice(0, half), wanted.slice(-half)] : [])].find(value => text.includes(value))
  if (!probe) return []
  const start = text.indexOf(probe)
  const spots = []
  for (const [run, first, end] of from.slice(start, start + probe.length)) {
    const last = spots.at(-1)
    if (last?.run === run) last.to = Math.max(last.to, end)
    else spots.push({ run, from: first, to: end })
  }
  return spots
}

// The part of a page that is printed on, as shares of its width and height
// ({ left, top, right, bottom }), from a small picture of it (RGBA bytes).
// The margins around it can be left out, so the text shows larger; at most
// `most` of the width or height on each side. A scan with dark edges, or an
// empty page, is shown whole.
export const WHOLE_PAGE = Object.freeze({ left: 0, top: 0, right: 1, bottom: 1 })
export function printedBox(data, width, height, { most = 0.2, pad = 0.015 } = {}) {
  if (!(width > 8) || !(height > 8) || !(data?.length >= width * height * 4)) return WHOLE_PAGE
  // The paper is the colour of most of the page's edge.
  const shades = new Map()
  const shadeAt = (x, y) => {
    const at = (y * width + x) * 4
    return data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11
  }
  for (let x = 0; x < width; x += 1) for (const y of [0, height - 1]) shades.set(Math.round(shadeAt(x, y) / 8), (shades.get(Math.round(shadeAt(x, y) / 8)) ?? 0) + 1)
  for (let y = 0; y < height; y += 1) for (const x of [0, width - 1]) shades.set(Math.round(shadeAt(x, y) / 8), (shades.get(Math.round(shadeAt(x, y) / 8)) ?? 0) + 1)
  const paper = [...shades].sort((a, b) => b[1] - a[1])[0][0] * 8
  const columns = new Uint32Array(width)
  const rows = new Uint32Array(height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (Math.abs(shadeAt(x, y) - paper) < 28) continue
      columns[x] += 1
      rows[y] += 1
    }
  }
  const first = counts => counts.findIndex(count => count > 0)
  const last = counts => counts.findLastIndex(count => count > 0)
  if (first(columns) < 0) return WHOLE_PAGE
  const near = (value, side) => Math.min(most, Math.max(0, value / side - pad))
  return {
    left: near(first(columns), width),
    top: near(first(rows), height),
    right: 1 - near(width - 1 - last(columns), width),
    bottom: 1 - near(height - 1 - last(rows), height),
  }
}

// Boxes seen so far on pages of one book: left and right cover them all, so
// the text keeps its size from page to page.
export function widerBox(box, seen) {
  return seen ? { ...box, left: Math.min(box.left, seen.left), right: Math.max(box.right, seen.right) } : box
}

// The text of a PDF page in paragraphs. It is read line by line, and a line
// that fills the width of the page goes on in the next one, unless it ends a
// sentence.
const wide = char => /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uff60]/u.test(char)
const widthOf = line => [...line].reduce((sum, char) => sum + (wide(char) ? 2 : 1), 0)
export function flowLines(text) {
  const lines = String(text ?? '').split('\n')
  const full = lines.map(widthOf).sort((a, b) => b - a)[Math.floor(lines.length * 0.2)] ?? 0
  if (lines.length < 3 || full < 30) return lines.join('\n')
  return lines.reduce((out, line, index) => {
    if (!index) return line
    const before = lines[index - 1].trimEnd()
    if (!line.trim() || widthOf(before) < full * 0.85 || /[。！？：；.!?:;…]["'”’』」）)\]]*$/u.test(before)) return `${out}\n${line}`
    return wide(before.at(-1) ?? '') || wide(line.trimStart()[0] ?? '') ? `${out}${line.trimStart()}` : `${out} ${line.trimStart()}`
  }, '')
}

// ── page numbers in text ────────────────────────────────────────────────────

// Text cut at the pages it names: [{ text, name }], name being the page to
// open ("12", the first of a range), or null between them. null when the
// text names no page.
export function namedParts(text) {
  const value = String(text ?? '')
  const mentions = pageMentions(value)
  if (!mentions.length) return null
  const parts = []
  let at = 0
  for (const mention of mentions) {
    if (mention.start > at) parts.push({ text: value.slice(at, mention.start), name: null })
    parts.push({ text: value.slice(mention.start, mention.end), name: mention.ends[0] })
    at = mention.end
  }
  if (at < value.length) parts.push({ text: value.slice(at), name: null })
  return parts
}
