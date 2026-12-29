// A SQLite database file, written in one go from rows, for a format that is
// one (an Anki deck, see core/anki.js). Only what such a file needs: tables
// and plain indexes over whole numbers, in a new file without free pages.
// The layout is that of https://www.sqlite.org/fileformat2.html.

const PAGE = 4096
const HEADER = 100
const LEAF = { table: 0x0d, index: 0x0a }
const INNER = { table: 0x05, index: 0x02 }
// How much of a row stays in its cell; the rest goes on overflow pages.
const MOST = { table: PAGE - 35, index: Math.floor(((PAGE - 12) * 64) / 255) - 23 }
const LEAST = Math.floor(((PAGE - 12) * 32) / 255) - 23

const utf8 = value => new TextEncoder().encode(value)

function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

// SQLite's variable-length number: seven bits a byte, the highest first.
function varint(value) {
  const bytes = [value % 128]
  for (let rest = Math.floor(value / 128); rest > 0; rest = Math.floor(rest / 128)) bytes.unshift((rest % 128) + 128)
  return bytes
}

function uint32(value) {
  return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]
}

// [serial type, bytes of a whole number]: the smallest that holds it.
const WHOLE = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 6], [6, 8]]

// A value as a record stores it: [serial type, bytes].
function stored(value) {
  if (value === null || value === undefined) return [0, []]
  if (typeof value === 'string') {
    const bytes = utf8(value)
    return [13 + bytes.length * 2, bytes]
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`a ${typeof value} cannot be stored`)
  const view = new DataView(new ArrayBuffer(8))
  if (!Number.isSafeInteger(value)) {
    view.setFloat64(0, value)
    return [7, new Uint8Array(view.buffer)]
  }
  if (value === 0 || value === 1) return [8 + value, []]
  const [type, size] = WHOLE.find(([, bytes]) => bytes === 8 || (value >= -(2 ** (bytes * 8 - 1)) && value < 2 ** (bytes * 8 - 1)))
  view.setBigInt64(0, BigInt(value))
  return [type, new Uint8Array(view.buffer).slice(8 - size)]
}

// A row as SQLite keeps it: the types of its values, then the values.
function record(values) {
  const cells = values.map(stored)
  const types = cells.flatMap(([type]) => varint(type))
  // The header counts its own length, which may itself need another byte.
  let size = types.length + 1
  while (varint(size).length + types.length !== size) size += 1
  return join([varint(size), types, ...cells.map(([, bytes]) => bytes)])
}

// What one page holds, its cells written from the end of the page back.
// right: the last child of an inner page. at: where the page's own header
// starts (after the file's, on the first page).
function writePage(page, { type, cells, right = null, at = 0 }) {
  const view = new DataView(page.buffer)
  const pointers = at + (right === null ? 8 : 12)
  if (pointers + cells.reduce((sum, cell) => sum + cell.length + 2, 0) > PAGE) throw new RangeError('more than a page holds')
  let content = PAGE
  cells.forEach((cell, index) => {
    content -= cell.length
    page.set(cell, content)
    view.setUint16(pointers + index * 2, content)
  })
  page[at] = type
  view.setUint16(at + 3, cells.length)
  view.setUint16(at + 5, content)
  if (right !== null) view.setUint32(at + 8, right)
}

// Cut a row of cells into runs that each fit on a page. between: a cell is
// left out between two runs, which goes up to the page above.
function runsOf(cells, room, between) {
  const runs = [[]]
  let used = 0
  cells.forEach((cell, index) => {
    const size = cell.length + 2
    if (used + size > room && runs.at(-1).length) {
      runs.push([])
      used = 0
      if (between) return
    }
    runs.at(-1).push(index)
    used += size
  })
  // The last cell went up and left nothing to its right: the one before it
  // goes up instead.
  if (runs.length > 1 && !runs.at(-1).length) runs.at(-1).push(runs.at(-2).pop() + 1)
  return runs
}

// tables:  [{ name, sql, rows, key }]: rows as arrays in the columns' order;
//          key: which column is the INTEGER PRIMARY KEY, whose value is the
//          row's id (none: the rows are numbered)
// indexes: [{ name, table, sql, columns }]: columns by their place in the
//          table, all whole numbers
// → the file's bytes. The list of tables and indexes must fit on its first
// page.
export function buildSqlite({ tables, indexes = [] }) {
  const pages = [new Uint8Array(PAGE)]
  const add = () => {
    pages.push(new Uint8Array(PAGE))
    return pages.length
  }

  // A row's bytes as its cell holds them: whole, or the start of it and the
  // page the rest is on.
  function kept(payload, tree) {
    if (payload.length <= MOST[tree]) return [payload]
    const even = LEAST + ((payload.length - LEAST) % (PAGE - 4))
    const here = even <= MOST[tree] ? even : LEAST
    const first = add()
    let page = first
    for (let from = here; from < payload.length; from += PAGE - 4) {
      const more = from + PAGE - 4 < payload.length
      const next = more ? add() : 0
      pages[page - 1].set(uint32(next), 0)
      pages[page - 1].set(payload.subarray(from, from + PAGE - 4), 4)
      page = next
    }
    return [payload.subarray(0, here), uint32(first)]
  }

  function put(content) {
    const number = add()
    writePage(pages[number - 1], content)
    return number
  }

  // A table's rows are all on its leaves; the pages above name the last id
  // under each child.
  function tableTree(rows) {
    const cells = rows.map(({ id, payload }) => join([varint(payload.length), varint(id), ...kept(payload, 'table')]))
    let level = runsOf(cells, PAGE - 8, false).map(run => ({ page: put({ type: LEAF.table, cells: run.map(index => cells[index]) }), last: rows[run.at(-1)]?.id ?? 0 }))
    while (level.length > 1) {
      const links = level.map(({ page, last }) => join([uint32(page), varint(last)]))
      const runs = runsOf(links, PAGE - 12, false)
      // A page above has two children at least.
      if (runs.length > 1 && runs.at(-1).length < 2) runs.at(-1).unshift(runs.at(-2).pop())
      level = runs.map(run => ({ page: put({ type: INNER.table, cells: run.slice(0, -1).map(index => links[index]), right: level[run.at(-1)].page }), last: level[run.at(-1)].last }))
    }
    return level[0].page
  }

  // An index's entries are on every level: the ones between two pages are on
  // the page above them.
  function indexTree(entries) {
    const cells = entries.map(values => {
      const payload = record(values)
      return join([varint(payload.length), ...kept(payload, 'index')])
    })
    let runs = runsOf(cells, PAGE - 8, true)
    let children = runs.map(run => put({ type: LEAF.index, cells: run.map(index => cells[index]) }))
    let up = runs.slice(1).map(run => cells[run[0] - 1])
    while (children.length > 1) {
      const links = up.map((cell, index) => join([uint32(children[index]), cell]))
      runs = runsOf(links, PAGE - 12, true)
      const below = children
      const between = up
      children = runs.map(run => put({ type: INNER.index, cells: run.map(index => links[index]), right: below[run.at(-1) + 1] }))
      up = runs.slice(1).map(run => between[run[0] - 1])
    }
    return children[0]
  }

  const byName = new Map()
  const schema = []
  for (const { name, sql, rows, key = null } of tables) {
    const kept = rows.map((values, index) => ({ id: key === null ? index + 1 : values[key], values })).sort((a, b) => a.id - b.id)
    byName.set(name, kept)
    // The key is the row's id, so the row itself has nothing in its place.
    const root = tableTree(kept.map(({ id, values }) => ({ id, payload: record(values.map((value, index) => (index === key ? null : value))) })))
    schema.push(['table', name, name, root, sql])
  }
  for (const { name, table, sql, columns } of indexes) {
    const entries = byName.get(table).map(({ id, values }) => [...columns.map(column => values[column]), id])
    entries.sort((a, b) => a.reduce((order, value, index) => order || value - b[index], 0))
    schema.push(['index', name, table, indexTree(entries), sql])
  }

  const first = pages[0]
  writePage(first, { type: LEAF.table, at: HEADER, cells: schema.map((values, index) => {
    const payload = record(values)
    return join([varint(payload.length), varint(index + 1), payload])
  }) })
  const view = new DataView(first.buffer)
  first.set(utf8('SQLite format 3\0'), 0)
  view.setUint16(16, PAGE)
  // Read and written without a log; the shares of a page are fixed numbers.
  first.set([1, 1, 0, 64, 32, 32], 18)
  view.setUint32(24, 1)
  view.setUint32(28, pages.length)
  view.setUint32(40, 1)
  view.setUint32(44, 4)
  // Text is UTF-8.
  view.setUint32(56, 1)
  view.setUint32(92, 1)
  view.setUint32(96, 3_045_000)
  return join(pages)
}
