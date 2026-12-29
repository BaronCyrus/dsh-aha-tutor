import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { buildSqlite } from '../src/core/sqlite-file.js'

// The database file of an Anki deck is written by hand, so SQLite itself
// (Node's own, still marked experimental) reads each one back and checks it.

const { DatabaseSync } = await import('node:sqlite')

let dir
let files = 0
before(async () => { dir = await mkdtemp(join(tmpdir(), 'aha-sqlite-')) })
after(async () => { await rm(dir, { recursive: true, force: true }) })

async function opened(content, read) {
  files += 1
  const path = join(dir, `${files}.db`)
  await writeFile(path, buildSqlite(content))
  const database = new DatabaseSync(path)
  try {
    assert.deepEqual(database.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok'])
    return await read(database)
  } finally {
    database.close()
  }
}

const A = { name: 'a', key: 0, sql: 'CREATE TABLE a (id integer primary key, n integer, r real, t text)' }
const ON_N = { name: 'on_n', table: 'a', sql: 'CREATE INDEX on_n ON a (n)', columns: [1] }
const rowsOf = database => {
  const all = database.prepare('SELECT id, n, r, t FROM a ORDER BY id')
  all.setReadBigInts(true)
  return all.all().map(row => [Number(row.id), row.n === null ? null : Number(row.n), row.r, row.t])
}

test('numbers of every size, text and nothing read back as they went in', async () => {
  const edges = [0, 1, 2, -1, 127, 128, -128, -129, 32_767, 32_768, -32_769, 8_388_607, 8_388_608, -8_388_609, 2_147_483_647, 2_147_483_648, -2_147_483_649, 140_737_488_355_327, 140_737_488_355_328, -140_737_488_355_329, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]
  const rows = edges.map((n, index) => [1_798_531_200_000 + index * 5, n, index / 7 + 0.1, ['', '中文 é 🙂', 'a\u001fb\nc', null][index % 4]])
  // The rows may come in any order.
  await opened({ tables: [{ ...A, rows: [...rows].reverse() }], indexes: [ON_N] }, database => {
    assert.deepEqual(rowsOf(database), rows)
    assert.deepEqual(database.prepare('SELECT n FROM a INDEXED BY on_n WHERE n < -200 ORDER BY n').all().length, 5)
  })
  // So many columns that a row's own header is longer than one byte can say.
  for (const count of [125, 126, 127, 200]) {
    const wide = Array.from({ length: count }, (_, index) => index - 5)
    await opened({ tables: [{ name: 'w', sql: `CREATE TABLE w (${wide.map((_, index) => `c${index}`).join(',')})`, rows: [wide] }] }, database => assert.deepEqual(Object.values(database.prepare('SELECT * FROM w').get()), wide))
  }
  assert.throws(() => buildSqlite({ tables: [{ name: 'w', sql: `CREATE TABLE w (${'x'.repeat(4000)})`, rows: [] }] }), RangeError)
  for (const value of [Number.NaN, Infinity, true, {}, 5n]) assert.throws(() => buildSqlite({ tables: [{ ...A, rows: [[1, value, 0, '']] }] }), TypeError)
})

test('a row longer than a page goes on on other pages', async () => {
  // Around the length that still fits, and well over several pages.
  const lengths = [...Array.from({ length: 60 }, (_, index) => 4020 + index), 8160, 8190, 20_000, 300_000]
  const rows = lengths.map((length, index) => [index + 1, length, 0.5, 'x'.repeat(length)])
  await opened({ tables: [{ ...A, rows }], indexes: [ON_N] }, database => assert.deepEqual(rowsOf(database), rows))
})

test('any number of rows makes a table and an index that find each of them', async () => {
  // An index page holds some 400 of these, a page above the leaves 340 links:
  // the counts around where another page or level begins.
  const around = (count, by) => Array.from({ length: by * 2 + 1 }, (_, index) => count - by + index)
  for (const count of [0, 1, 2, 3, ...around(400, 45), ...around(820, 30), 5000]) {
    const rows = Array.from({ length: count }, (_, index) => [index + 1, (index * 7919) % 10_007, 1.5, ''])
    await opened({ tables: [{ ...A, rows }], indexes: [ON_N] }, database => {
      assert.equal(database.prepare('SELECT count(*) AS c FROM a INDEXED BY on_n WHERE n >= 0').get().c, count, `${count} rows`)
    })
  }
  for (const count of around(341, 2)) {
    const rows = Array.from({ length: count }, (_, index) => [1_798_531_200_000 + index, index, 1.5, 'x'.repeat(3000)])
    await opened({ tables: [{ ...A, rows }] }, database => assert.equal(database.prepare('SELECT count(*) AS c, max(id) AS last FROM a').get().last, rows.at(-1)[0]))
  }
})

test('three levels deep, with a second table and an index over several columns', async () => {
  const rows = Array.from({ length: 140_000 }, (_, index) => [index * 3 + 1, index % 97, 1.5, `${index}`])
  const plain = Array.from({ length: 700 }, (_, index) => [index % 5, `b${index}`])
  await opened({
    tables: [{ ...A, rows }, { name: 'b', sql: 'CREATE TABLE b (x integer, y text)', rows: plain }, { name: 'c', sql: 'CREATE TABLE c (z integer)', rows: [] }],
    indexes: [{ ...ON_N, sql: 'CREATE INDEX on_n ON a (n, id)', columns: [1, 0] }, { name: 'on_z', table: 'c', sql: 'CREATE INDEX on_z ON c (z)', columns: [0] }],
  }, database => {
    assert.equal(database.prepare('SELECT count(*) AS c FROM a INDEXED BY on_n WHERE n = 5').get().c, rows.filter(row => row[1] === 5).length)
    assert.equal(database.prepare('SELECT t FROM a WHERE id = ?').get(300_001).t, '100000')
    assert.deepEqual(database.prepare('SELECT x, y FROM b').all().map(row => [row.x, row.y]), plain)
    assert.equal(database.prepare('SELECT count(*) AS c FROM c').get().c, 0)
    // It is a database like any other from here on.
    database.exec("INSERT INTO a VALUES (NULL, 5, 0.5, 'new'); DELETE FROM a WHERE n = 6; VACUUM")
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  })
})
