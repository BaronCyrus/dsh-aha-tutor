import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ankiPackage, deckName, FIELDS, sha1, tagOf } from '../src/core/anki.js'
import { flattenLessons, normalizeItem } from '../src/core/course-model.js'
import { markupHtml } from '../src/core/markup-html.js'
import { itemSig, noteAnswer } from '../src/core/mistakes.js'
import { createCourses } from '../src/host/courses.js'
import { createExports } from '../src/host/exports.js'
import { createJobs } from '../src/host/jobs.js'
import { createMistakes } from '../src/host/mistakes.js'
import { createPapers } from '../src/host/papers.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { ankiDecks, deckFileName, figureName, figuresOf } from '../src/ui/anki.js'
import { en, format, zh } from '../src/ui/i18n.js'

// 「导出到 Anki」: what the cards say, the package they go in, and what the
// host hands over for it. That Anki itself takes the package was checked with
// its engine (26.11) by hand; here SQLite reads it back.

const { DatabaseSync } = await import('node:sqlite')
const t = (key, values) => format(zh[key] ?? key, values)
const tEn = (key, values) => format(en[key] ?? key, values)
const DAY = 86_400_000

// ── what a field says ──────────────────────────────────────────────────────

test('Markdown and formulas become what an Anki field shows', () => {
  const cases = [
    // Formulas in the marks Anki typesets, whatever marks they came in.
    ['改$i$：退回 $O(nm)$。', '改\\(i\\)：退回 \\(O(nm)\\)。'],
    ['$$\nE=\\frac{F}{q}\n$$\n其中 $q$ 是电荷量', '\\[E=\\frac{F}{q}\\]<p>其中 \\(q\\) 是电荷量</p>'],
    ['所以 $$x=1$$ 成立，\\(a\\) 与 \\[b\\]', '所以 \\[x=1\\] 成立，\\(a\\) 与 \\[b\\]'],
    ['$\\texttt{\\#include <assert.h>}$', '\\(\\texttt{\\#include &lt;assert.h&gt;}\\)'],
    ['$F = -kx$\n$F = -10$\n向左', '\\(F = -kx\\)<br>\\(F = -10\\)<br>向左'],
    // What only KaTeX knows is spelled out; a line break before an R is not one.
    ['$x\\in\\R$，$\\bm{v}$，$30\\degree$，$\\argmax_x f$，$\\Rightarrow$', '\\(x\\in\\mathbb{R}\\)，\\(\\boldsymbol{v}\\)，\\(30{}^{\\circ}\\)，\\(\\operatorname*{arg\\,max}_x f\\)，\\(\\Rightarrow\\)'],
    ['$$a\\\\R$$', '\\[a\\\\R\\]'],
    // Money is no formula.
    ['价格是 $5 和 $10，\\$3 也是', '价格是 $5 和 $10，$3 也是'],
    ['价格 $5，而 $x$ 是未知数，$n$2', '价格 $5，而 \\(x\\) 是未知数，\\(n\\)2'],
    // Styles, and what only looks like one.
    ['**令 $a=1$ 时**，这是*重点*内容，_斜_，~~划掉~~', '<b>令 \\(a=1\\) 时</b>，这是<i>重点</i>内容，<i>斜</i>，<s>划掉</s>'],
    ['2*3*4，a_b_c，$T =$ ____ s，____ 和 __x__', '2*3*4，a_b_c，\\(T =\\) ____ s，____ 和 <b>x</b>'],
    ['f*g* 是伴随', 'f*g* 是伴随'],
    ['*甲 **乙* 丙**，**甲 *乙* 丙**', '*甲 **乙* 丙**，**甲 *乙* 丙**'],
    ['**甲 *乙* 丙**', '<b>甲 <i>乙</i> 丙</b>'],
    // Code keeps its signs and its spaces.
    ['`a < b && *c*` 和 ``x`y``', '<code>a &lt; b &amp;&amp; *c*</code> 和 <code>x`y</code>'],
    ['```c\nif (a < b) {\n    return $1;\n}\n```\n完', '<pre><code>if (a &lt; b) {<br>    return $1;<br>}</code></pre><p>完</p>'],
    // Lists, tables, quotes, headings.
    ['- 一\n- 二\n  - 二之一\n\n    接着\n- 三', '<ul><li>一</li><li>二<ul><li><p>二之一</p><p>接着</p></li></ul></li><li>三</li></ul>'],
    ['步骤：\n2. 先\n3. 后\n\n4. 最后', '步骤：<ol start="2"><li>先</li><li>后</li><li>最后</li></ol>'],
    ['| 名 | 值 |\n|---|:-:|\n| $|x|$ | a\\|b |\n| 空 |', '<table><tr><th>名</th><th>值</th></tr><tr><td>\\(|x|\\)</td><td>a|b</td></tr><tr><td>空</td><td></td></tr></table>'],
    ['# 标题\n正文\n\n---\n> 引用 $a$\n> 第二行', '<div><b>标题</b></div><p>正文</p><hr><blockquote>引用 \\(a\\)<br>第二行</blockquote>'],
    ['第一段。\n\n第二段。', '<p>第一段。</p><p>第二段。</p>'],
    ['1.5 cm', '1.5 cm'],
    // Nothing in a text works as markup, or as one of Anki's own tags.
    ['<img src=x onerror=alert(1)> & "引号"', '&lt;img src=x onerror=alert(1)&gt; &amp; "引号"'],
    // A sign written out shows as the sign, but in code as it is written.
    ['a &lt; b &amp;&amp; c &copy; `&lt;`', 'a &lt; b &amp;&amp; c &amp;copy; <code>&amp;lt;</code>'],
    ['[sound:a.mp3] [latex]x[/latex] `[sound:b.mp3]` [anki:tts]', '&#91;sound:a.mp3] &#91;latex]x&#91;/latex] <code>&#91;sound:b.mp3]</code> &#91;anki:tts]'],
    ['\\[sound:a.mp3]x \\[1]', '&#91;sound:a.mp3]x &#91;1]'],
    ['$a[sound:b.mp3]$ $$sound: 3$$', '\\(a&#91;sound:b.mp3]\\) \\[ sound: 3\\]'],
    ['[资料](https://example.com/?a=1&b="2") [坏](javascript:alert) [坏](file:///etc) ![图](x.png)', '<a href="https://example.com/?a=1&amp;b=&quot;2&quot;">资料</a> [坏](javascript:alert) [坏](file:///etc) 图'],
    ['a\r\nb\tc', 'a<br>b    c'],
    ['', ''],
    [undefined, ''],
  ]
  for (const [source, html] of cases) assert.equal(markupHtml(source), html, JSON.stringify(source))
})

// ── the package ────────────────────────────────────────────────────────────

test('SHA-1 is SHA-1', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const bytes = Uint8Array.from({ length }, (_, index) => (index * 31) & 255)
    assert.equal(Buffer.from(sha1(bytes)).toString('hex'), createHash('sha1').update(bytes).digest('hex'), `${length} bytes`)
  }
})

test('names of decks and tags hold no separators of their own', () => {
  assert.equal(deckName(['开窍', '数据结构::上', ' 01  绪论\n', '']), '开窍::数据结构:上::01 绪论')
  assert.equal(deckName(['::', ':a:']), 'a')
  assert.equal(deckName([]), 'Aha Tutor')
  assert.equal(tagOf('电场 "强度"::定义'), '电场_强度:定义')
})

test('no deck file has a name Anki takes for a whole collection', () => {
  assert.equal(deckFileName('静电场: 第1/2章'), '静电场 第1 2章.apkg')
  assert.deepEqual(['collection', 'Collection', 'backup-2026', 'Backup', ''].map(deckFileName), ['aha-collection.apkg', 'aha-Collection.apkg', 'aha-backup-2026.apkg', 'aha-Backup.apkg', 'aha.apkg'])
})

async function opened(files, read) {
  const dir = await mkdtemp(join(tmpdir(), 'aha-anki-'))
  try {
    const path = join(dir, 'collection.anki2')
    await writeFile(path, files.find(file => file.name === 'collection.anki2').data)
    const database = new DatabaseSync(path)
    try {
      assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
      return read({
        notes: database.prepare('SELECT * FROM notes ORDER BY id').all().map(note => ({ ...note, fields: note.flds.split('\u001f') })),
        cards: database.prepare('SELECT * FROM cards ORDER BY id').all(),
        col: Object.fromEntries(Object.entries(database.prepare('SELECT * FROM col').get()).map(([key, value]) => [key, typeof value === 'string' ? JSON.parse(value) : value])),
        tables: database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map(row => row.name),
      })
    } finally {
      database.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const NOW = new Date(2026, 11, 29, 16, 0).getTime()
const MADE = NOW - 40 * DAY
const card = (id, more = {}) => ({ id, front: `正面 ${id}`, back: `背面 ${id}`, tags: [], createdAt: MADE, ...more })

test('the package is a deck Anki can read, with a note type of its own', async () => {
  const png = Uint8Array.of(137, 80, 78, 71)
  const files = ankiPackage({
    now: NOW,
    media: [{ name: 'aha-x.png', data: png }],
    decks: [
      { path: ['开窍', '静电场', '1 电场'], cards: [card('a', { extra: '补充', source: '出处', tags: ['开窍::电场', '开窍::电场', ''] }), card('b\u001f', { front: '12', back: '含\u001f分隔符' })] },
      { path: ['开窍', '静电场', '错题本'], cards: [card('c', { front: '<b>3.50</b>', changedAt: NOW }), card('a')] },
      { path: ['开窍', '空'], cards: [] },
    ],
  })
  assert.deepEqual(files.map(file => file.name), ['collection.anki2', 'media', '0'])
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files[1].data)), { 0: 'aha-x.png' })
  assert.equal(files[2].data, png)
  await opened(files, ({ notes, cards, col, tables }) => {
    assert.deepEqual(tables, ['cards', 'col', 'graves', 'notes', 'revlog'])
    assert.equal(col.ver, 11)
    // One of its own, so no note type of a certain name is needed.
    const [type] = Object.values(col.models)
    assert.deepEqual([type.flds.map(field => field.name), type.tmpls.length, type.type], [[...FIELDS], 1, 0])
    for (const field of FIELDS) assert.ok(`${type.tmpls[0].qfmt}${type.tmpls[0].afmt}`.includes(`{{${field}}}`), field)
    // The decks around a deck are there as well; an empty one is not lost.
    const names = Object.values(col.decks).map(deck => deck.name).sort()
    assert.deepEqual(names, ['Default', '开窍', '开窍::空', '开窍::静电场', '开窍::静电场::1 电场', '开窍::静电场::错题本'].sort())
    for (const [id, deck] of Object.entries(col.decks)) assert.equal(Number(id), deck.id)

    // The same card twice is one note, in the first deck.
    assert.equal(notes.length, 3)
    const [a, b, c] = notes
    assert.deepEqual(a.fields, ['正面 a', '背面 a', '补充', '出处'])
    assert.deepEqual([a.tags, b.tags], [' 开窍::电场 ', ''])
    assert.deepEqual(b.fields, ['12', '含分隔符', '', ''], 'no field can end another')
    // A note is sorted by its first field, a number as one.
    assert.deepEqual([a.sfld, b.sfld, c.sfld], ['正面 a', 12, 3.5])
    assert.equal(a.csum, Number.parseInt(createHash('sha1').update('正面 a').digest('hex').slice(0, 8), 16))
    assert.deepEqual([a.mid, a.mod, c.mod], [type.id, Math.floor(MADE / 1000), Math.floor(NOW / 1000)])
    assert.equal(new Set(notes.map(note => note.guid)).size, 3)
    assert.deepEqual(cards.map(entry => entry.nid), notes.map(note => note.id))
    assert.deepEqual(cards.map(entry => col.decks[entry.did].name), ['开窍::静电场::1 电场', '开窍::静电场::1 电场', '开窍::静电场::错题本'])
  })
})

test('a card is the same card in every export, wherever it is exported from', async () => {
  const guids = (path, now, more) => opened(ankiPackage({ now, decks: [{ path, cards: [card('a', more), card('b')] }] }), ({ notes }) => notes.map(note => [note.guid, note.mod]))
  const first = await guids(['开窍', '静电场', '1 电场'], NOW)
  assert.deepEqual(await guids(['Aha Tutor', '静电场'], NOW + 90 * DAY), first, 'and no newer, so what the learner changed in Anki stays')
  const changed = await guids(['开窍', '静电场', '1 电场'], NOW, { back: '改过', changedAt: NOW })
  assert.equal(changed[0][0], first[0][0])
  assert.ok(changed[0][1] > first[0][1], 'a card that says something else now is newer')
})

test('how far a card has got goes along, by Anki\'s days', async () => {
  const at = ms => new Date(ms).toISOString()
  const states = [
    null,
    { ease: 2.5, intervalDays: 6, reps: 2, lapses: 0, dueAt: at(NOW + 3 * DAY) },
    // Missed last time: due at once, not in ten minutes' time.
    { ease: 1.3, intervalDays: 0, reps: 0, lapses: 3, dueAt: at(NOW + 600_000) },
    { ease: 2.84, intervalDays: 30, reps: 5, lapses: 1, dueAt: at(NOW - 12 * DAY) },
    // Over a thousand days late: it is due, whatever the day.
    { ease: 99, intervalDays: 1, reps: 1, lapses: 0, dueAt: at(NOW - 3000 * DAY) },
    { ease: 2.5, dueAt: 'never' },
    // At two in the morning on January 2 it is still the 1st for Anki.
    { ease: 2.5, intervalDays: 4, reps: 1, lapses: 0, dueAt: at(new Date(2027, 0, 2, 2, 0).getTime()) },
  ]
  const read = now => opened(ankiPackage({ now, decks: [{ path: ['x'], cards: states.map((srs, index) => card(`s${index}`, { srs })) }] }), ({ cards, col }) => {
    // The day it is for Anki, counted as its scheduler does: by the dates at
    // the place's own time then and now, one less before four in the morning.
    assert.equal(col.conf.creationOffset, new Date(col.crt * 1000).getTimezoneOffset())
    const dateAt = (ms, minutesWest) => Math.floor((ms / 60_000 - minutesWest) / 1440)
    const today = dateAt(now, new Date(now).getTimezoneOffset()) - dateAt(col.crt * 1000, col.conf.creationOffset) - (new Date(now).getHours() < 4 ? 1 : 0)
    return cards.map(entry => ({ kind: [entry.type, entry.queue], due: entry.type ? entry.due - today : entry.due, rest: [entry.ivl, entry.factor, entry.reps, entry.lapses], late: entry.due === 0 }))
  })
  const cards = await read(NOW)
  assert.deepEqual(cards.map(entry => entry.kind), [[0, 0], [2, 2], [2, 2], [2, 2], [2, 2], [0, 0], [2, 2]])
  assert.equal(cards[6].due, 3)
  assert.deepEqual(cards.slice(0, 4).map(entry => entry.due), [1, 3, 0, -12])
  assert.deepEqual([cards[4].late, cards[5].due], [true, 6], 'new cards keep their turn')
  assert.deepEqual(cards.map(entry => entry.rest), [[0, 0, 0, 0], [6, 2500, 2, 0], [1, 1300, 3, 3], [30, 2840, 6, 1], [1, 9000, 1, 0], [0, 0, 0, 0], [4, 2500, 1, 0]])
  // Three in the morning is still the day before for Anki.
  const night = new Date(2026, 11, 30, 3, 0).getTime()
  assert.equal((await read(night))[1].due, 3)
})

// ── what the host hands over ───────────────────────────────────────────────

const ITEMS = [
  { kind: 'choice', prompt: '看图，$E$ 指向哪边？', options: ['左', '右 $x$'], answer: 1, explanation: '正电荷受力的方向。', svg: '<svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>' },
  { kind: 'multi', prompt: '哪些对？', options: ['甲', '乙', '丙'], answer: [0, 2], explanation: '' },
  { kind: 'number', prompt: '多大？', answer: 16, unit: 'N/C', explanation: '代入。' },
  { kind: 'blank', prompt: '$E=$ ____', answer: ['$F/q$', 'F/q'], explanation: '' },
  { kind: 'order', prompt: '排好顺序', options: ['求和', '列式'], answer: [1, 0], explanation: '' },
  { kind: 'work', prompt: '证明。', answer: '由定义：\n\n$$E=F/q$$', explanation: '看定义。' },
  { kind: 'short', prompt: '为什么？', answer: '', explanation: '只有解析。' },
]

async function setup(body) {
  const root = await mkdtemp(join(tmpdir(), 'aha-files-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'aha-tutor') })
    const mistakes = createMistakes({ store })
    const papers = createPapers({ store })
    // No model: nothing is written for an export.
    const courses = createCourses({ store, llm: {}, jobs, mistakes })
    const exporter = createExports({ store, courses, mistakes, papers })
    const { id: courseId } = await courses.importPack({ json: await readFile(new URL('../samples/bayes-thinking.aha-course.json', import.meta.url), 'utf8') })
    const course = await courses.readCourse(courseId)
    await body({ store, courses, mistakes, exporter, course, courseId, lessons: flattenLessons(course).map(({ lesson }) => lesson) })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

const iso = ms => new Date(ms).toISOString()
// The questions as mistakes, each in its own place; the last but one is
// resolved since.
function bookOf(sources) {
  let book = []
  sources.forEach((source, index) => {
    const item = normalizeItem(ITEMS[index % ITEMS.length], index, [])
    const answer = { key: `key${index}`, sig: itemSig(item), source, lessonId: source.lessonId ?? null, unitId: source.unitId ?? null, conceptIds: [], response: { choice: 'a', multi: ['b'], order: ['a', 'b'], number: '15' }[item.kind] ?? '不知道', score: 0, correct: false }
    book = noteAnswer(book, { ...answer, id: `evd_first000${index}`, at: iso(NOW - (20 - index) * DAY) }, item)
    if (index === 1) book = noteAnswer(book, { ...answer, id: 'evd_again0001', at: iso(NOW - 2 * DAY) })
    if (index === 5) book = noteAnswer(book, { ...answer, id: 'evd_right0005', at: iso(NOW - DAY), score: 1, correct: true })
  })
  return book
}

test('a course\'s cards and mistakes, a unit\'s, a library deck\'s and an exam\'s', () => setup(async ({ store, courses, mistakes, exporter, course, courseId, lessons }) => {
  const [first, second] = course.units
  const cards = [{ id: 'c1', front: '什么是 $P(A)$？', back: '概率', tag: '概率 论' }, { id: 'c2', front: '再问', back: '再答' }]
  const srs = { c2: { id: 'c2', ease: 2.5, intervalDays: 6, reps: 2, lapses: 0, dueAt: iso(NOW + DAY) }, c9: { id: 'c9' } }
  const book = bookOf([
    { kind: 'check', lessonId: lessons[0].id }, { kind: 'practice', lessonId: lessons[1].id }, { kind: 'quiz', unitId: first.id },
    { kind: 'drill', conceptId: lessons[0].concepts[0].id }, { kind: 'paper', examId: 'exm_bayes00001', paperId: 'ppr_bayes00001' }, { kind: 'practice', lessonId: lessons[0].id }, { kind: 'practice', lessonId: 'les_gone000001' },
  ])
  assert.deepEqual(await exporter.anki({ courseId, missed: 'all' }), { title: course.title, units: course.units.length, decks: [], mistakes: [] }, 'nothing yet, and nothing is made')

  await store.writeJson(store.paths.unitCards(courseId, second.id), { unitId: second.id, cards, srs, createdAt: iso(MADE) })
  await store.writeJson(store.paths.cards(courseId), { cards: [{ id: 'c1', front: '旧', back: '卡' }], srs: {} })
  await store.writeJson(store.paths.mistakes(courseId), { items: book })
  await store.writeJson(store.paths.plan(), { exams: [{ id: 'exm_bayes00001', title: '期末', day: '2027-01-20', courseId }, { id: 'exm_alone00001', title: '月考', day: '2027-01-10', courseId: null }] })

  const all = await exporter.anki({ courseId, missed: 'all' })
  assert.deepEqual(all.decks.map(deck => [deck.id, deck.unit, deck.createdAt]), [[second.id, { n: 2, title: second.title }, MADE], [courseId, undefined, null]])
  assert.deepEqual(all.decks[0].cards, [{ id: 'c1', front: '什么是 $P(A)$？', back: '概率', tag: '概率 论', srs: null }, { id: 'c2', front: '再问', back: '再答', tag: '', srs: srs.c2 }])
  // A mistake whose lesson is gone has left the book.
  assert.deepEqual(all.mistakes.map(missed => missed.place), [
    { kind: 'check', name: lessons[0].title }, { kind: 'practice', name: lessons[1].title }, { kind: 'quiz', name: first.title },
    { kind: 'drill', name: lessons[0].concepts[0].name }, { kind: 'paper', name: '期末' }, { kind: 'practice', name: lessons[0].title },
  ])
  const [, twice] = all.mistakes
  assert.deepEqual([twice.wrong, twice.createdAt, twice.wrongAt, twice.changedAt, twice.answered], [2, NOW - 19 * DAY, NOW - 2 * DAY, NOW - 2 * DAY, 'B. 乙'])
  assert.deepEqual(Object.keys(all.mistakes[0].item).sort(), ['answer', 'explanation', 'kind', 'options', 'prompt', 'svg'], 'only what a card shows')
  assert.deepEqual(all.mistakes.map(missed => missed.resolved), [false, false, false, false, false, true])
  assert.equal((await exporter.anki({ courseId, missed: 'open' })).mistakes.length, 5)
  // A check that fixes the question leaves it the same card, a newer one.
  const { item: before } = book[1]
  await mistakes.fixed(courseId, { key: 'key1', before, item: { ...before, prompt: '哪些对？（改过）', fixed: { was: {}, at: iso(NOW) } } })
  const fixed = (await exporter.anki({ courseId, missed: 'open' })).mistakes[1]
  assert.deepEqual([fixed.id, fixed.item.prompt, fixed.changedAt], [twice.id, '哪些对？（改过）', NOW])
  assert.deepEqual((await exporter.anki({ courseId })).mistakes, [])
  assert.deepEqual((await exporter.anki({ courseId, cards: false, missed: 'open' })).decks, [])

  // One unit has its deck alone.
  const unit = await exporter.anki({ courseId, unitId: second.id, missed: 'all' })
  assert.deepEqual([unit.decks.map(deck => deck.id), unit.mistakes], [[second.id], []])
  assert.deepEqual((await exporter.anki({ courseId, unitId: first.id })).decks, [], 'not written yet')

  await store.writeJson(store.paths.item('decks', 'dck_bayes00001'), { id: 'dck_bayes00001', kind: 'cards', title: '讲义', cards, srs, createdAt: iso(MADE) })
  const library = await exporter.anki({ deckId: 'dck_bayes00001' })
  assert.deepEqual([library.title, library.units, library.decks.map(deck => [deck.id, deck.cards.length]), library.mistakes], ['讲义', 0, [['dck_bayes00001', 2]], []])
  await store.writeJson(store.paths.examMistakes('exm_alone00001'), { items: bookOf([{ kind: 'paper', examId: 'exm_alone00001', paperId: 'ppr_alone00001' }]) })
  const exam = await exporter.anki({ examId: 'exm_alone00001', missed: 'open' })
  assert.deepEqual([exam.title, exam.decks, exam.mistakes.map(missed => missed.place)], ['月考', [], [{ kind: 'paper', name: '月考' }]])
  for (const missing of [{ deckId: 'dck_gone000001' }, { examId: 'exm_gone000001' }, { courseId: 'crs_gone000001' }]) await assert.rejects(exporter.anki(missing), error => error.code === 'not-found', JSON.stringify(missing))

  // The course page says how many cards there are, the old deck's too.
  assert.deepEqual([(await courses.get({ courseId })).ready.cards.old, (await courses.get({ courseId })).ready.cards.units[second.id].total], [1, 2])

  // As decks: the units in their order, the mistakes beside them.
  const name = figureName(all.mistakes[0].item)
  const decks = ankiDecks(t, all, { drawn: new Map([[name, 420]]) })
  assert.deepEqual(decks.map(deck => deck.path), [['开窍', course.title, `2 ${second.title}`], ['开窍', course.title, '全课程闪卡'], ['开窍', course.title, '错题本']])
  assert.deepEqual(decks[0].cards[0], { id: `${second.id}|${MADE}|c1`, front: '什么是 \\(P(A)\\)？', back: '概率', source: `${course.title} · 第 2 单元 ${second.title}`, tags: ['开窍::概率_论'], createdAt: MADE, srs: null })
  assert.deepEqual(decks[0].cards[1].tags, [])
  assert.deepEqual(ankiDecks(t, unit)[0], decks[0], 'the same card from the unit\'s page')
  assert.deepEqual(ankiDecks(t, library)[0].path, ['开窍', '讲义'])
  assert.deepEqual(ankiDecks(tEn, exam).map(deck => deck.path), [['Aha Tutor', '月考', 'Mistake notebook']])
  assert.ok(ankiDecks(t, exam)[0].cards[0].source.startsWith('月考 · 模拟卷 · 错 1 次'), 'its own exam is not named twice')
  // With ten units or more the numbers keep the decks in order.
  assert.equal(ankiDecks(t, { ...unit, units: 12 })[0].path[2], `02 ${second.title}`)
}))

test('a figure printed on a paper goes along as a part of its page', () => {
  const scan = { paperId: 'epr_printed001', areas: [{ page: 2, left: 0.1, top: 0.2, right: 0.9, bottom: 0.4, tall: 1.4 }], about: '一个正方体' }
  const item = { ...normalizeItem(ITEMS[1], 0, []), scan, key: { from: 'teacher' } }
  const name = figureName(item)
  assert.match(name, /^aha-[0-9a-f]{24}\.jpg$/u)
  assert.equal(figureName({ ...item, scan: { ...scan, about: '换了说法', areas: [{ ...scan.areas[0], tall: 1.5 }] } }), name, 'the same part of the same page')
  assert.notEqual(figureName({ ...item, scan: { ...scan, areas: [{ ...scan.areas[0], page: 3 }] } }), name)
  assert.equal(figureName({ ...item, scan: { ...scan, areas: [] } }), null)
  const missed = [{ id: 'm1', item, place: { kind: 'original', name: '第一讲' }, answered: '', wrong: 1, createdAt: MADE, changedAt: NOW }, { id: 'm2', item: { ...item, scan: undefined }, place: { kind: 'variant', name: '' }, answered: '', wrong: 1, createdAt: MADE, changedAt: NOW }]
  assert.deepEqual(figuresOf(missed), [{ name, svg: undefined, plot: undefined, scan }])
  const [{ cards }] = ankiDecks(t, { title: '周测', units: 1, decks: [], mistakes: missed }, { drawn: new Map([[name, 450]]) })
  assert.ok(cards[0].front.includes(`<p><img src="${name}" width="450"></p>`))
  assert.deepEqual(cards.map(card => card.source), ['周测 · 卷子原题 · 第一讲 · 错 1 次', '周测 · 变式题 · 错 1 次'])
})

test('a mistake\'s card: the question as asked on the front, the key and why on the back', () => {
  const missed = ITEMS.map((raw, index) => ({ id: `m${index}`, item: normalizeItem(raw, index, []), place: { kind: 'check', name: '第一讲' }, answered: index ? '乙 $y$' : '', wrong: 2, createdAt: MADE, changedAt: NOW }))
  const value = { title: '静电场', units: 3, decks: [], mistakes: [...missed, { ...missed[0], id: 'again' }] }
  assert.deepEqual(figuresOf(value.mistakes), [{ name: figureName(missed[0].item), svg: ITEMS[0].svg, plot: undefined }], 'the same figure once')
  assert.match(figureName(missed[0].item), /^aha-[0-9a-f]{24}\.png$/u)
  assert.equal(figureName(missed[1].item), null)
  const [{ cards }] = ankiDecks(t, value, { drawn: new Map([[figureName(missed[0].item), 420]]) })
  const [choice, multi, number, blank, order, work, short] = cards
  assert.equal(choice.front, `看图，\\(E\\) 指向哪边？<p><img src="${figureName(missed[0].item)}" width="420"></p><div>A. 左</div><div>B. 右 \\(x\\)</div>`)
  assert.equal(choice.back, '<div>B. 右 \\(x\\)</div>')
  assert.equal(choice.extra, '<div><b>解析</b></div><div>正电荷受力的方向。</div>')
  assert.equal(choice.source, '静电场 · 课堂小测 · 第一讲 · 错 2 次')
  assert.deepEqual([choice.id, choice.tags, choice.createdAt, choice.changedAt], ['m0', ['开窍::错题本'], MADE, NOW])
  assert.ok(multi.front.includes('多选题') && multi.back === '<div>A. 甲</div><div>C. 丙</div>')
  assert.equal(multi.extra, '<div>上次答：乙 \\(y\\)</div>')
  assert.equal(number.back, '16 N/C')
  assert.equal(blank.back, '\\(F/q\\) / F/q')
  assert.equal(order.back, '<ol><li>列式</li><li>求和</li></ol>')
  assert.equal(work.back, '由定义：\\[E=F/q\\]')
  assert.deepEqual([short.back, short.extra], ['只有解析。', '<div>上次答：乙 \\(y\\)</div>'], 'an answer in any case')
  // A figure that could not be drawn is said so.
  assert.ok(ankiDecks(t, value)[0].cards[0].front.includes('（这张图没画出来）'))
  // Anki takes no card without a front.
  const odd = ankiDecks(t, { title: 'x', units: 0, decks: [{ id: 'dck_x', createdAt: 1, cards: [{ id: 'c1', front: '![](a.png)', back: 'b', tag: '', srs: null }] }], mistakes: [] })
  assert.equal(odd[0].cards[0].front, '![](a.png)')
})

test('the route takes one place to export from, and nothing else', async () => {
  const seen = []
  const routes = createRoutes({ exporter: { anki: request => { seen.push(request); return {} } } })
  const id = prefix => `${prefix}_abcdef123`
  await routes['export/anki']({ courseId: id('crs'), unitId: id('unt'), missed: 'all', cards: true })
  await routes['export/anki']({ courseId: id('crs'), missed: 'everything', cards: false })
  await routes['export/anki']({ deckId: id('dck') })
  await routes['export/anki']({ examId: id('exm'), missed: 'open' })
  assert.deepEqual(seen.map(({ missed, cards }) => [missed, cards]), [['all', true], ['none', false], ['none', true], ['open', true]])
  assert.deepEqual([seen[0].unitId, seen[2].deckId, seen[3].examId], [id('unt'), id('dck'), id('exm')])
  for (const bad of [{}, { courseId: '../x' }, { unitId: id('unt') }, { deckId: id('crs') }, { examId: 7 }]) assert.throws(() => routes['export/anki'](bad), error => error.code === 'invalid', JSON.stringify(bad))
})
