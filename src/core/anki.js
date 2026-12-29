// An Anki deck package (.apkg): a ZIP with a small database of notes and
// cards (core/sqlite-file.js) and the pictures they show. The database is in
// Anki's older format (schema 11), which every version of Anki on computers
// and phones opens, and which newer ones turn into their own.
//
// The cards come with their own note type, so they look the same everywhere
// and need no note type of a certain name. The same card gets the same id in
// every export: Anki then updates the note it has, and leaves how far the
// learner has got with it alone.

import { addDays, daysBetween, parseDay, toDay } from './planner.js'
import { buildSqlite } from './sqlite-file.js'

const utf8 = value => new TextEncoder().encode(value)
const SEPARATOR = '\u001f'
const DAY_START_HOUR = 4
// Days between the made-up start of the collection and today, so that cards
// long overdue still have a day in it.
const DAYS_BACK = 1000

// ── ids that stay the same ─────────────────────────────────────────────────

// SHA-1, by which Anki also finds notes that say the same.
export function sha1(bytes) {
  const length = bytes.length
  const view = new DataView(new ArrayBuffer(Math.ceil((length + 9) / 64) * 64))
  new Uint8Array(view.buffer).set(bytes)
  view.setUint8(length, 0x80)
  view.setUint32(view.byteLength - 8, Math.floor(length / 0x20000000))
  view.setUint32(view.byteLength - 4, (length * 8) >>> 0)
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  const words = new Int32Array(80)
  const turn = (value, by) => (value << by) | (value >>> (32 - by))
  for (let start = 0; start < view.byteLength; start += 64) {
    for (let index = 0; index < 80; index += 1) words[index] = index < 16 ? view.getInt32(start + index * 4) : turn(words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16], 1)
    let [a, b, c, d, e] = state
    for (let index = 0; index < 80; index += 1) {
      const [mix, add] = index < 20 ? [(b & c) | (~b & d), 0x5a827999] : index < 40 ? [b ^ c ^ d, 0x6ed9eba1] : index < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6]
      const next = (turn(a, 5) + mix + e + add + words[index]) | 0
      ;[e, d, c, b, a] = [d, c, turn(b, 30), a, next]
    }
    ;[a, b, c, d, e].forEach((value, index) => { state[index] = (state[index] + value) | 0 })
  }
  const out = new DataView(new ArrayBuffer(20))
  state.forEach((value, index) => out.setInt32(index * 4, value))
  return new Uint8Array(out.buffer)
}

export const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

// The first `count` bytes of a text's fingerprint as a whole number.
const numberOf = (text, count) => sha1(utf8(text)).slice(0, count).reduce((sum, byte) => sum * 256 + byte, 0)

const guidOf = id => `aha-${hex(sha1(utf8(id))).slice(0, 20)}`
const deckIdOf = name => 1_600_000_000_000 + (numberOf(name, 6) % 100_000_000_000)

// ── the note type ──────────────────────────────────────────────────────────

export const FIELDS = Object.freeze(['Front', 'Back', 'Extra', 'Source'])
// Changes with the note type below (in seconds), so that Anki takes the new
// one. Its fields can never change: Anki would keep two note types.
const NOTE_TYPE = Object.freeze({ id: 1_798_588_800_417, name: 'Aha Tutor 开窍', changedAt: 1_798_588_800 })

const FRONT = '<div class="aha">{{Front}}</div>'
const BACK = `{{FrontSide}}
<hr id="answer">
<div class="aha">{{Back}}</div>
{{#Extra}}<div class="aha aha-extra">{{Extra}}</div>{{/Extra}}
{{#Source}}<div class="aha aha-source">{{Source}}</div>{{/Source}}`
const CSS = `.card { font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei UI", "Noto Sans CJK SC", "Noto Sans", sans-serif; font-size: 20px; line-height: 1.6; color: #1f2328; background: #ffffff; }
.aha { max-width: 42em; margin: 0 auto; padding: 0 8px; text-align: left; overflow-wrap: break-word; }
.aha p, .aha ul, .aha ol, .aha pre, .aha blockquote, .aha table { margin: .5em 0; }
.aha ul, .aha ol { padding-left: 1.5em; }
.aha img { max-width: 100%; height: auto; border-radius: 8px; }
.aha code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .9em; }
.aha pre { padding: .6em .8em; overflow-x: auto; border-radius: 8px; background: rgba(127, 127, 127, .14); }
.aha table { border-collapse: collapse; }
.aha th, .aha td { padding: .25em .6em; border: 1px solid rgba(127, 127, 127, .45); }
.aha blockquote { padding-left: .8em; border-left: 3px solid rgba(127, 127, 127, .45); }
#answer { max-width: 42em; margin: 1em auto; border: 0; border-top: 1px solid rgba(127, 127, 127, .45); }
.aha-extra { margin-top: 1em; font-size: .9em; }
.aha-source { margin-top: 1.2em; font-size: .75em; color: #6e7781; }
.card.nightMode, .nightMode .card, .night_mode .card, .card.night_mode { color: #e6edf3; background: #1c1f24; }
.nightMode .aha-source, .night_mode .aha-source { color: #9198a1; }`

const noteType = () => ({
  id: NOTE_TYPE.id,
  name: NOTE_TYPE.name,
  type: 0,
  mod: NOTE_TYPE.changedAt,
  usn: -1,
  sortf: 0,
  did: null,
  tmpls: [{ name: 'Card 1', ord: 0, qfmt: FRONT, afmt: BACK, bqfmt: '', bafmt: '', did: null }],
  flds: FIELDS.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] })),
  css: CSS,
  latexPre: '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
  latexPost: '\\end{document}',
  tags: [],
  vers: [],
  req: [[0, 'any', [0]]],
})

// ── decks ──────────────────────────────────────────────────────────────────

// A part of a deck's name: "::" would start a deck inside it.
const part = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/:{2,}/gu, ':').replace(/\s+/gu, ' ').trim().replace(/^:|:$/gu, '').trim().slice(0, 100).trim()

export function deckName(path) {
  return path.map(part).filter(Boolean).join('::') || 'Aha Tutor'
}

// A tag has no spaces; "::" makes a tag inside another.
export const tagOf = value => part(value).replace(/\s+/gu, '_').replace(/"/gu, '')

const deck = (id, name, changedAt) => ({
  id, name, mod: changedAt, usn: -1, collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0,
  lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0],
})

const deckOptions = () => ({
  id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
  new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
  rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
  lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
})

// ── cards ──────────────────────────────────────────────────────────────────

// The day a moment counts for: Anki's day begins at four in the morning.
const dayOf = ms => toDay(new Date(ms - DAY_START_HOUR * 3_600_000))

// How far a card has got (see core/srs.js) as Anki keeps it; place: its turn
// among the new ones. A card missed last time is due at once.
function progressOf(srs, place, dayNumber) {
  const due = Date.parse(srs?.dueAt ?? '')
  if (!Number.isFinite(due)) return { type: 0, queue: 0, due: place, ivl: 0, factor: 0, reps: 0, lapses: 0 }
  const whole = (value, least) => Math.max(least, Math.round(Number(value) || 0))
  return { type: 2, queue: 2, due: Math.max(0, dayNumber(due)), ivl: whole(srs.intervalDays, 1), factor: Math.min(9000, whole((Number(srs.ease) || 2.5) * 1000, 1300)), reps: whole(srs.reps + srs.lapses, 1), lapses: whole(srs.lapses, 0) }
}

// The first field without its markup, which a note is sorted by. The column
// is a number's, so one that reads as a number is kept as one.
function sortValue(html) {
  const text = html.replace(/<[^>]*>/gu, '').trim()
  return /^[+-]?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/u.test(text) ? Number(text) : text
}

const checksum = html => Number.parseInt(hex(sha1(utf8(html.replace(/<[^>]*>/gu, '')))).slice(0, 8), 16)

// decks: [{ path: [names from the outside in], cards: [{ id: what stays the
//        same about it, front, back, extra, source: HTML, tags, createdAt,
//        changedAt: ms, srs: how far it has got }] }]
// media: [{ name, data }]: the pictures the cards show by name
// → the package's files, [{ name, data }], for a ZIP (see ui/zip.js).
export function ankiPackage({ decks, media = [], now = Date.now() }) {
  const seconds = Math.floor(now / 1000)
  const today = dayOf(now)
  const start = addDays(today, -DAYS_BACK)
  const created = parseDay(start)
  created.setHours(DAY_START_HOUR)
  const dayNumber = ms => daysBetween(start, dayOf(ms))

  const kept = { 1: deck(1, 'Default', 0) }
  const ids = new Map()
  const deckId = name => {
    if (!ids.has(name)) {
      let id = deckIdOf(name)
      while (kept[id]) id += 1
      ids.set(name, id)
      kept[id] = deck(id, name, seconds)
    }
    return ids.get(name)
  }

  const notes = []
  const cards = []
  const taken = new Set()
  const seen = new Set()
  for (const { path, cards: list } of decks) {
    const name = deckName(path)
    // The decks around this one, which Anki lists it under.
    name.split('::').forEach((_, depth, names) => deckId(names.slice(0, depth + 1).join('::')))
    for (const card of list) {
      const guid = guidOf(card.id)
      if (seen.has(guid)) continue
      seen.add(guid)
      let id = Math.max(1, Math.floor(Number(card.createdAt) || now))
      while (taken.has(id)) id += 1
      taken.add(id)
      const changed = Math.floor((Number(card.changedAt) || Number(card.createdAt) || now) / 1000)
      const fields = [card.front, card.back, card.extra ?? '', card.source ?? ''].map(value => String(value ?? '').replaceAll(SEPARATOR, ''))
      const tags = [...new Set((card.tags ?? []).map(String).filter(Boolean))]
      notes.push([id, guid, NOTE_TYPE.id, changed, -1, tags.length ? ` ${tags.join(' ')} ` : '', fields.join(SEPARATOR), sortValue(fields[0]), checksum(fields[0]), 0, ''])
      const { type, queue, due, ivl, factor, reps, lapses } = progressOf(card.srs, notes.length, dayNumber)
      cards.push([id, id, deckId(name), 0, changed, -1, type, queue, due, ivl, factor, reps, lapses, 0, 0, 0, 0, ''])
    }
  }

  const conf = {
    activeDecks: [1], curDeck: 1, curModel: String(NOTE_TYPE.id), newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, nextPos: notes.length + 1, sortType: 'noteFld', sortBackwards: false, addToCur: true,
    schedVer: 2, rollover: DAY_START_HOUR, creationOffset: created.getTimezoneOffset(),
  }
  const database = buildSqlite({
    tables: [
      { name: 'col', key: 0, sql: TABLES.col, rows: [[1, Math.floor(created.getTime() / 1000), now, now, 11, 0, 0, 0, JSON.stringify(conf), JSON.stringify({ [NOTE_TYPE.id]: noteType() }), JSON.stringify(kept), JSON.stringify({ 1: deckOptions() }), '{}']] },
      { name: 'notes', key: 0, sql: TABLES.notes, rows: notes },
      { name: 'cards', key: 0, sql: TABLES.cards, rows: cards },
      { name: 'revlog', key: 0, sql: TABLES.revlog, rows: [] },
      { name: 'graves', sql: TABLES.graves, rows: [] },
    ],
    indexes: INDEXES,
  })
  return [
    { name: 'collection.anki2', data: database },
    // The pictures go in under numbers, and this says what they are called.
    { name: 'media', data: utf8(JSON.stringify(Object.fromEntries(media.map(({ name }, index) => [index, name])))) },
    ...media.map(({ data }, index) => ({ name: String(index), data })),
  ]
}

const columns = (...list) => list.map(entry => `  ${entry}`).join(',\n')
const numbers = (...names) => names.map(name => `${name} integer not null`)

const TABLES = {
  col: `CREATE TABLE col (\n${columns('id integer primary key', ...numbers('crt', 'mod', 'scm', 'ver', 'dty', 'usn', 'ls'), 'conf text not null', 'models text not null', 'decks text not null', 'dconf text not null', 'tags text not null')}\n)`,
  notes: `CREATE TABLE notes (\n${columns('id integer primary key', 'guid text not null', ...numbers('mid', 'mod', 'usn'), 'tags text not null', 'flds text not null', ...numbers('sfld', 'csum', 'flags'), 'data text not null')}\n)`,
  cards: `CREATE TABLE cards (\n${columns('id integer primary key', ...numbers('nid', 'did', 'ord', 'mod', 'usn', 'type', 'queue', 'due', 'ivl', 'factor', 'reps', 'lapses', 'left', 'odue', 'odid', 'flags'), 'data text not null')}\n)`,
  revlog: `CREATE TABLE revlog (\n${columns('id integer primary key', ...numbers('cid', 'usn', 'ease', 'ivl', 'lastIvl', 'factor', 'time', 'type'))}\n)`,
  graves: `CREATE TABLE graves (\n${columns(...numbers('usn', 'oid', 'type'))}\n)`,
}

const INDEXES = [
  { name: 'ix_notes_usn', table: 'notes', sql: 'CREATE INDEX ix_notes_usn on notes (usn)', columns: [4] },
  { name: 'ix_cards_usn', table: 'cards', sql: 'CREATE INDEX ix_cards_usn on cards (usn)', columns: [5] },
  { name: 'ix_revlog_usn', table: 'revlog', sql: 'CREATE INDEX ix_revlog_usn on revlog (usn)', columns: [2] },
  { name: 'ix_cards_nid', table: 'cards', sql: 'CREATE INDEX ix_cards_nid on cards (nid)', columns: [1] },
  { name: 'ix_cards_sched', table: 'cards', sql: 'CREATE INDEX ix_cards_sched on cards (did, queue, due)', columns: [2, 7, 8] },
  { name: 'ix_revlog_cid', table: 'revlog', sql: 'CREATE INDEX ix_revlog_cid on revlog (cid)', columns: [1] },
  { name: 'ix_notes_csum', table: 'notes', sql: 'CREATE INDEX ix_notes_csum on notes (csum)', columns: [8] },
]
