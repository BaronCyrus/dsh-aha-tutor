import assert from 'node:assert/strict'
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { chunksAt, flowLines, lineBoxes, locatePage, materialPlaces, namedParts, pagesToCompare, placeName, placeOf, placeTyped, printedBox, quoteSpots, sameBook, widerBox } from '../src/core/pages.js'
import { createCourses } from '../src/host/courses.js'
import { MATERIAL_PATH, materialRoute, PDFJS_PATH, pdfjsRoute, uploadRoute } from '../src/host/http.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { ingestUrl, pdfjsRoot, pdfjsVersion, readPdfPages } from '../src/host/materials.js'
import { createOriginals, MAX_PART_BYTES } from '../src/host/originals.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'
import { namedPage } from '../src/ui/board/sidepanel.js'
import { PART, readPart } from '../src/ui/book.js'
import { buildPdf } from './pdf-builder.mjs'

// Looking at the page of a textbook a lesson names: which page that is, the
// file it is drawn from, and the page going with a raised hand.

// A book of six pages: a cover, then pages printed 1 to 5, page 4 (printed
// 3) a full-page picture with nothing to read.
const chunk = (n, page, label, text, more = {}) => ({ id: `c${n}`, page, ...(label ? { label } : {}), part: 1, text, ...more })
const bookChunks = [
  chunk(1, 1, null, '物理必修三'),
  chunk(2, 2, '1', '第一章 静电场。电荷在它的周围产生电场，电场对放入其中的电荷有力的作用。'),
  chunk(3, 3, '2', '电场强度用来描述电场的强弱和方向，它等于试探电荷所受的力与电荷量的比值。'),
  chunk(4, 5, '4', '电场线从正电荷出发，终止于负电荷。电场线越密的地方，电场越强。'),
  chunk(5, 6, '5', '练习：两个点电荷相距10厘米，求它们连线中点的电场强度的大小和方向。'),
]
const bookMeta = { id: 'mat_physics0001', title: '物理必修三', kind: 'pdf', pages: 6 }

test('a material has places to turn to: its pages, its slides or its sections', () => {
  const pages = materialPlaces(bookMeta, bookChunks)
  assert.deepEqual(pages, { unit: 'page', count: 6, labels: ['', '1', '2', '3', '4', '5'] }, 'a picture page between numbered ones is numbered too')
  assert.equal(materialPlaces({ pages: 3 }, [chunk(1, 1, null, 'a'), chunk(2, 3, null, 'b')]).labels, null, 'nothing printed')
  // A page that was read and has no number keeps none, and numbers that do
  // not run on are not made up.
  assert.deepEqual(materialPlaces({ pages: 5 }, [chunk(1, 1, '1', 'a'), chunk(2, 2, null, 'plate'), chunk(3, 3, '3', 'b'), chunk(4, 5, '9', 'c')]).labels, ['1', '', '3', '', '9'])
  assert.deepEqual(chunksAt(bookMeta, bookChunks, 3).map(entry => entry.id), ['c3'])
  assert.deepEqual(chunksAt(bookMeta, bookChunks, 4), [])

  const slides = [{ slide: 1, part: 1, text: 'a' }, { slide: 1, part: 2, text: 'b' }, { slide: 3, part: 1, text: 'c' }]
  const deck = materialPlaces({ slides: 4 }, slides)
  assert.deepEqual(deck, { unit: 'slide', count: 4, starts: [1, 3, 3, 4] })
  assert.deepEqual([1, 2, 3].map(number => placeOf(deck, { chunk: number })), [1, 1, 3], 'the slide a chunk is on')

  // Sections of a document: the same title twice in a row is two places.
  const written = [{ section: '小结', part: 1, text: 'x' }, { section: '小结', part: 2, text: 'y' }, { section: '小结', part: 1, text: 'z' }, { section: '附录', part: 1, text: 'w' }, { picture: 1, part: 1, text: 'v' }]
  const doc = materialPlaces({}, written)
  assert.deepEqual(doc, { unit: 'section', count: 4, titles: ['小结', '小结', '附录', ''], starts: [1, 3, 4, 5] })
  assert.deepEqual([1, 2, 3, 4, 5].map(number => placeOf(doc, { chunk: number })), [1, 1, 2, 3, 4])
  assert.equal(placeOf(doc, { section: '附录' }), 3)
  assert.deepEqual(chunksAt({}, written, 1).map(entry => entry.text), ['x', 'y'])
  assert.deepEqual([chunksAt({}, written, 4).length, chunksAt({}, written, 5), chunksAt({}, written, 0)], [1, [], []])
  // Plain text has no sections: each part of it is a place.
  assert.equal(materialPlaces({}, [{ part: 1, text: 'a' }, { part: 2, text: 'b' }]).count, 2)
  assert.deepEqual(materialPlaces({ kind: 'image' }, []), { unit: 'picture', count: 1 })

  // What names nothing there opens the beginning.
  for (const target of [{}, { place: 0 }, { place: 7 }, { place: 2.5 }, { section: '没有' }]) assert.equal(placeOf(pages, target), 1, JSON.stringify(target))
  assert.equal(placeOf(pages, { place: 6 }), 6)
  assert.deepEqual([placeName(pages, 3), placeName(pages, 1), placeName(doc, 3), placeName(deck, 2)], [{ unit: 'page', place: 3, label: '2' }, { unit: 'page', place: 1 }, { unit: 'section', place: 3, title: '附录' }, { unit: 'slide', place: 2 }])
})

test('a page number typed in is the one printed on the page, else its place in the file', () => {
  const places = { count: 8, labels: ['', 'i', 'ii', '1', '2', '3', '4', ''] }
  assert.deepEqual(['2', '第 2 页', 'p. 2', 'II', '8', '99', '0', '', '第', 'abc'].map(value => placeTyped(places, value)), [5, 5, 5, 3, 8, null, null, null, null, null])
  assert.equal(placeTyped({ count: 5, labels: null }, '4'), 4)
})

test('a page a lesson names is looked for in the lesson’s own pages first', () => {
  const other = { meta: { id: 'mat_workbook001', pages: 9, title: '练习册' }, chunks: Array.from({ length: 9 }, (_, index) => chunk(index + 1, index + 1, null, `第${index + 1}组`)) }
  const book = { meta: bookMeta, chunks: bookChunks }
  assert.deepEqual(locatePage('2', [other, book]), { materialId: 'mat_physics0001', place: 3 }, 'a printed number before a place in a file')
  assert.deepEqual(locatePage('2', [other, book], [{ materialId: 'mat_workbook001', first: 1, last: 4, page: 1, end: 4 }]), { materialId: 'mat_workbook001', place: 2 })
  assert.deepEqual(locatePage('6', [other, book], [{ materialId: 'mat_physics0001', first: 2, last: 3, page: 2, end: 3 }]), { materialId: 'mat_workbook001', place: 6 }, 'only one has it')
  // The cover has no printed number: it goes by its place.
  assert.deepEqual(locatePage('1', [book]), { materialId: 'mat_physics0001', place: 2 })
  // Numbering that starts again in every chapter: the stretch taught decides.
  const twice = { meta: { id: 'mat_chapters001', pages: 4 }, chunks: [chunk(1, 1, '1', 'a'), chunk(2, 2, '2', 'b'), chunk(3, 3, '1', 'c'), chunk(4, 4, '2', 'd')] }
  assert.equal(locatePage('2', [twice], [{ materialId: 'mat_chapters001', first: 3, last: 4, page: 3, end: 4 }]).place, 4)
  assert.equal(locatePage('2', [twice]).place, 2)
  assert.deepEqual([locatePage('77', [book]), locatePage('', [book]), locatePage('2', []), locatePage('2', [{ meta: { id: 'mat_notes000001' }, chunks: [{ text: 'x' }] }])], [null, null, null, null])
})

test('the page the teacher named last, up to where the lesson is', () => {
  const steps = [
    { id: 's1', say: '你好。', ops: [] },
    { id: 's2', say: '翻到课本第12页。再看第14页的图。', ops: [{ t: 'p', text: '见第12页' }] },
    { id: 's3', say: '想一想。', ops: [{ t: 'p', text: '先想' }, { t: 'list', items: ['图在第15–16页'] }] },
    { id: 's4', say: 'See page 18.', ops: [] },
  ]
  const at = (index, sentence = 9, op = 9) => namedPage(steps, { index, sentence, op })
  assert.equal(at(0), null)
  assert.equal(at(1, 0, 0), '12', 'the second page is not said yet')
  assert.equal(at(1, 1, 0), '14')
  assert.equal(at(2, 0, 0), '14', 'nothing new so far')
  assert.equal(at(2, 0, 1), '15', 'written on the board; a range opens at its first page')
  assert.equal(at(3), '18')
  assert.equal(at(99), '18')
  assert.equal(namedPage([], {}), null)
})

test('text is cut at the pages it names', () => {
  assert.deepEqual(namedParts('见课本第12页的例2，以及 pp. 30-31。'), [{ text: '见课本', name: null }, { text: '第12页', name: '12' }, { text: '的例2，以及 ', name: null }, { text: 'pp. 30-31', name: '30' }, { text: '。', name: null }])
  assert.deepEqual(namedParts('第3页'), [{ text: '第3页', name: '3' }])
  assert.equal(namedParts('共3页，没有页码'), null)
  assert.equal(namedParts(undefined), null)
})

test('a file picked again is the same book when its pages say the same', () => {
  const long = (seed, size = 400) => Array.from({ length: size }, (_, index) => String.fromCodePoint(0x4e00 + ((seed * 7919 + index * 31) % 20000))).join('')
  const chunks = Array.from({ length: 30 }, (_, index) => chunk(index + 1, index + 1, null, long(index + 1)))
  const pages = pagesToCompare(chunks)
  assert.ok(pages.length === 10 && pages[0] === 1 && pages.at(-1) === 30, 'spread over the book')
  assert.deepEqual(pagesToCompare([chunk(1, 1, null, '短'), chunk(2, 2, null, long(2))]), [2], 'a page with a word on it says too little')
  const file = change => pages.map(page => ({ page, text: change(long(page), page) }))
  // Other line breaks, spaces and a running head make no difference.
  assert.equal(sameBook(chunks, file(text => `书名 第一章\n${text.replace(/(.{20})/gu, '$1\n ')}`)), 'same')
  // Look-alike characters of some fonts neither.
  const plain = '力是物体对物体的作用力的三要素是大小方向作用点在受力分析时要先画重力再画弹力最后画摩擦力这样不会漏掉'
  assert.equal(sameBook([chunk(1, 1, null, plain)], [{ page: 1, text: plain.replaceAll('力', '⼒') }]), 'same')
  assert.equal(sameBook(chunks, file((text, page) => long(page + 100))), 'different')
  assert.equal(sameBook(chunks, file((text, page) => (page > 20 ? long(page + 100) : text))), 'same', 'a few pages replaced')
  // A scan has no text to compare.
  assert.equal(sameBook(chunks, file(() => '')), 'unknown')
  assert.equal(sameBook(chunks, []), 'unknown')
})

test('a quote is found on a page across the pieces its text is in', () => {
  const runs = ['电场强度 E 是', '描述电场', '', '强弱的物理量。', '它有方向']
  assert.deepEqual(quoteSpots(runs, '电场强度E是描述电场强弱'), [{ run: 0, from: 0, to: 8 }, { run: 1, from: 0, to: 4 }, { run: 3, from: 0, to: 2 }])
  assert.deepEqual(quoteSpots(runs, '“描述电场，强弱的”'), [{ run: 1, from: 0, to: 4 }, { run: 3, from: 0, to: 3 }], 'punctuation does not count')
  // A long quote whose end was changed is found by its first half.
  assert.deepEqual(quoteSpots(['电荷在它的周围产生电场，电场对放入其中的电荷有力的作用'], '电荷在它的周围产生电场，电场对放入其中的电荷没有作用力')[0], { run: 0, from: 0, to: 14 })
  assert.deepEqual([quoteSpots(runs, '电场'), quoteSpots(runs, '磁感应强度的方向'), quoteSpots([], '电场强度E是描述'), quoteSpots(runs, undefined)], [[], [], [], []], 'too short, or not there')
  // One character of a formula font is two code units.
  assert.deepEqual(quoteSpots(['与 𝑛2 成正比的次数'], '与n2成正比'), [{ run: 0, from: 0, to: 9 }])
})

test('the text of a page flows in paragraphs, not in the lines it was printed in', () => {
  const page = ['2.1 库仑定律', '真空中两个静止的点电荷之间的相互作用力，与它们的电荷量的乘积成正比，与它', '们的距离的二次方成反比，作用力的方向在它们的连线上，这个规律叫作库仑定律', '，它是电磁学的基本定律之一。', '例1 两个点电荷。', '解：先画出受力图。'].join('\n')
  assert.equal(flowLines(page), '2.1 库仑定律\n真空中两个静止的点电荷之间的相互作用力，与它们的电荷量的乘积成正比，与它们的距离的二次方成反比，作用力的方向在它们的连线上，这个规律叫作库仑定律，它是电磁学的基本定律之一。\n例1 两个点电荷。\n解：先画出受力图。')
  assert.equal(flowLines('The quick brown fox jumps over the lazy dog and goes on\nto the next line because the page is only this wide so\nit ends here.\nShort'), 'The quick brown fox jumps over the lazy dog and goes on to the next line because the page is only this wide so it ends here.\nShort')
  assert.equal(flowLines('电场强度是矢量它的方向与正电荷受力的方向相同。\n磁感应强度也是矢量方向由小磁针的指向来定。\n短行\n电场强度是矢量它的方向与正电荷受力的方向相反'), '电场强度是矢量它的方向与正电荷受力的方向相同。\n磁感应强度也是矢量方向由小磁针的指向来定。\n短行\n电场强度是矢量它的方向与正电荷受力的方向相反', 'a full line that ends its sentence ends the paragraph')
  assert.equal(flowLines('床前明月光\n疑是地上霜\n举头望明月'), '床前明月光\n疑是地上霜\n举头望明月', 'short lines are left alone')
  assert.equal(flowLines(''), '')
})

test('the lines of a page are found with where they lie, columns apart', () => {
  const page = { width: 600, height: 800 }
  const run = (str, x, y, width, more = {}) => ({ str, x, y, width, size: 10, eol: false, ...more })
  assert.deepEqual(lineBoxes([run('1. 已知', 60, 100, 40), run(' ', 100, 100, 3), run('A', 103, 98, 8, { size: 12 }), run(' 是集合', 112, 100, 40, { eol: true }), run('A. 甲', 60, 120, 30), run('B. 乙', 300, 120, 30, { eol: true })], page), [
    { text: '1. 已知 A 是集合', left: 0.1, top: 0.112, right: 0.253, bottom: 0.129 },
    { text: 'A. 甲', left: 0.1, top: 0.139, right: 0.15, bottom: 0.153 },
    { text: 'B. 乙', left: 0.5, top: 0.139, right: 0.55, bottom: 0.153 },
  ])
  // A raised figure belongs to its line; the next line and a word further left do not.
  assert.deepEqual(lineBoxes([run('x', 60, 100, 6), run('2', 66, 96, 4, { size: 6 }), run('下一行', 60, 116, 30), run('回到左边', 20, 116, 40)], page).map(({ text }) => text), ['x2', '下一行', '回到左边'])
  // What hangs over the edge of the page ends there.
  assert.deepEqual(lineBoxes([run('宽', -20, 2, 900)], page), [{ text: '宽', left: 0, top: 0, right: 1, bottom: 0.006 }])
  assert.deepEqual([lineBoxes([], page), lineBoxes(undefined, page), lineBoxes([run('  ', 10, 10, 5)], page)], [[], [], []])
})

test('the margins of a page are left out, a page without any is shown whole', () => {
  const [width, height] = [100, 140]
  const paper = (shade = 255) => { const data = new Uint8ClampedArray(width * height * 4).fill(255); for (let at = 0; at < data.length; at += 4) data[at] = data[at + 1] = data[at + 2] = shade; return data }
  const ink = (data, left, top, right, bottom, shade = 0) => { for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const at = (y * width + x) * 4; data[at] = data[at + 1] = data[at + 2] = shade } return data }
  const round = box => Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value * 1000) / 1000]))
  assert.deepEqual(round(printedBox(ink(paper(), 14, 20, 86, 126), width, height)), { left: 0.125, top: 0.128, right: 0.875, bottom: 0.915 })
  assert.deepEqual(round(printedBox(ink(paper(240), 14, 20, 86, 126, 60), width, height)), { left: 0.125, top: 0.128, right: 0.875, bottom: 0.915 }, 'yellowed paper too')
  // A single word in the middle is not blown up to the width of the page.
  assert.deepEqual(round(printedBox(ink(paper(), 48, 60, 52, 64), width, height)), { left: 0.2, top: 0.2, right: 0.8, bottom: 0.8 })
  const whole = { left: 0, top: 0, right: 1, bottom: 1 }
  assert.deepEqual(printedBox(paper(), width, height), whole, 'an empty page')
  assert.deepEqual(printedBox(ink(paper(), 0, 0, 100, 140, 120), width, height), whole, 'a photo to the edges')
  assert.deepEqual(printedBox(ink(ink(paper(), 14, 20, 86, 126), 0, 0, 3, 140), width, height), { ...whole, top: 0, bottom: 1, right: printedBox(ink(paper(), 14, 20, 86, 126), width, height).right }, 'a dark edge of a scan stays in sight')
  assert.deepEqual(printedBox(new Uint8ClampedArray(8), width, height), whole)
  // The width shown covers every page seen so far, so the text keeps its size.
  const seen = widerBox({ left: 0.12, right: 0.9, top: 0.1, bottom: 0.9 }, widerBox({ left: 0.15, right: 0.85, top: 0.2, bottom: 0.5 }, null))
  assert.deepEqual(seen, { left: 0.12, right: 0.9, top: 0.1, bottom: 0.9 })
  assert.deepEqual(widerBox({ left: 0.2, right: 0.7, top: 0.3, bottom: 0.4 }, seen), { left: 0.12, right: 0.9, top: 0.3, bottom: 0.4 })
})

// ── on the host ─────────────────────────────────────────────────────────────

const roots = []
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }) })

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)])

// A model that sees pictures or not, answers a raised hand with two steps,
// and knows nothing else.
function fakeLlm({ sees = false } = {}) {
  const calls = []
  return {
    calls,
    supportsImages: () => sees,
    async complete(request) { calls.push(request); return '{}' },
    async stream(request) {
      calls.push(request)
      const full = ['课本第2页的图画的是试探电荷。', '第9页没有这张图。', '第3页是一张照片。'].map(say => JSON.stringify({ say, ops: [{ t: 'p', text: say }] })).join('\n')
      request.onText?.(full)
      return full
    },
  }
}

async function setup(options) {
  const root = await mkdtemp(join(tmpdir(), 'aha-pages-'))
  roots.push(root)
  const store = createStore({ root: join(root, 'data') })
  const llm = fakeLlm(options)
  const jobs = createJobs()
  const originals = createOriginals({ store, jobs })
  const studio = createStudio({ store, llm, jobs, originals })
  const ended = async started => { for (let i = 0; i < 1500 && jobs.get(started.id).status === 'running'; i += 1) await new Promise(resolve => setTimeout(resolve, 2)); return jobs.get(started.id) }
  const finish = async started => { const job = await ended(started); assert.equal(job.status, 'done', `${job.kind}: ${job.error?.code}`); return job.result }
  const fails = async started => { const job = await ended(started); assert.equal(job.status, 'failed'); return job.error.code }
  const upload = async (name, bytes) => (await finish(studio.upload({ name, bytes }))).material
  return { root, store, llm, jobs, originals, studio, finish, fails, upload }
}

// A textbook of `count` pages printed 1, 2, … after a cover.
const physics = n => [`电场强度的第${n}节讲的是第${n}种情形，先看定义再看例题，最后做练习。`, `例${n} 两个点电荷相距${n + 2}厘米，求它们连线中点的电场强度是多少，方向朝哪里。`]
const chemistry = n => [`有机化学基础第${n}课介绍烃的衍生物，同学们要会写它们的结构简式和官能团。`, `实验${n} 把铜丝在酒精灯上加热到红热，再插入乙醇里，观察铜丝颜色的变化并闻气味。`]
const textbook = (count = 6, lines = physics) => buildPdf({
  title: '物理必修三',
  pages: [{ lines: [{ text: '物理必修三', y: 500, size: 30 }] }, ...Array.from({ length: count - 1 }, (_, index) => ({ lines: [
    ...lines(index + 1).map((text, row) => ({ text, y: 700 - row * 40 })),
    { text: String(index + 1), x: 290, y: 40, size: 10 },
  ] }))],
})
const fileOf = (store, id) => access(store.paths.materialBlob(id)).then(() => true, () => false)

test('a PDF keeps its file, and its pages are read from it a stretch at a time', async () => {
  const { store, originals, upload, studio } = await setup()
  const bytes = textbook()
  const material = await upload('物理必修三.pdf', bytes)
  assert.deepEqual(material.original, { bytes: bytes.length })
  assert.deepEqual(await readFile(store.paths.materialBlob(material.id)), Buffer.from(bytes))
  assert.deepEqual(await originals.places({ id: material.id }), { id: material.id, title: '物理必修三', kind: 'pdf', unit: 'page', count: 6, labels: ['', '1', '2', '3', '4', '5'], original: { bytes: bytes.length }, pdfjs: pdfjsVersion() })
  assert.match((await originals.placeText({ id: material.id, place: 3 })).text, /^电场强度的第2节/u)
  assert.equal((await originals.placeText({ id: material.id, place: 99 })).text, '')

  const route = materialRoute({ originals })
  const get = query => route.fetch(new Request(`http://dsh.test${MATERIAL_PATH}?${query}`))
  const part = await get(`id=${material.id}&from=100&to=228`)
  assert.equal(part.status, 200)
  assert.equal(Buffer.from(await part.arrayBuffer()).equals(Buffer.from(bytes).subarray(100, 228)), true)
  // Never as a page or a PDF of its own.
  assert.deepEqual([part.headers.get('content-type'), part.headers.get('x-content-type-options'), part.headers.get('content-security-policy'), part.headers.get('cache-control')], ['application/octet-stream', 'nosniff', "default-src 'none'", 'no-store'])
  assert.equal((await (await get(`id=${material.id}&from=${bytes.length - 10}&to=${bytes.length + 90}`)).arrayBuffer()).byteLength, 10, 'cut at the end of the file')
  for (const query of ['', `id=${material.id}`, `id=${material.id}&from=5&to=5`, `id=${material.id}&from=9&to=3`, `id=${material.id}&from=-1&to=3`, `id=${material.id}&from=0&to=${MAX_PART_BYTES + 1}`, 'id=mat_nothere0001&from=0&to=9', 'id=../../meta.json&from=0&to=9', `id=${material.id}/meta.json&from=0&to=9`]) assert.equal((await get(query)).status, 404, query)

  // A photo was always kept: it comes whole, as what it is.
  const photo = await upload('板书.png', PNG)
  const seen = await get(`id=${photo.id}`)
  assert.deepEqual([seen.status, seen.headers.get('content-type'), (await seen.arrayBuffer()).byteLength], [200, 'image/png', PNG.length])
  assert.equal(photo.original, undefined, 'it cannot be deleted from under its material')
  assert.deepEqual(await originals.places({ id: photo.id }), { id: photo.id, title: '板书', kind: 'image', unit: 'picture', count: 1, original: { bytes: PNG.length } })

  // Anything else is its text.
  const notes = await upload('笔记.md', Buffer.from('# 静电场\n\n电荷周围有电场。\n\n# 磁场\n\n电流周围有磁场。'))
  assert.equal(await fileOf(store, notes.id), false)
  assert.deepEqual(await originals.places({ id: notes.id }), { id: notes.id, title: '静电场', kind: 'markdown', unit: 'section', count: 2, titles: ['静电场', '磁场'], starts: [1, 2], original: null })
  assert.equal((await get(`id=${notes.id}&from=0&to=9`)).status, 404)
  // Deleted, a material takes its file along.
  await studio.removeMaterial({ id: material.id })
  assert.equal(await fileOf(store, material.id), false)
  assert.equal((await get(`id=${material.id}&from=0&to=9`)).status, 404)
})

test('a file that cannot be kept does not lose the material; a PDF from the web keeps its own', async () => {
  const { store, originals, studio, finish } = await setup()
  const full = { ...store, writeBlob: async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }) } }
  const jobs = createJobs()
  const cramped = createStudio({ store: full, llm: fakeLlm(), jobs, originals: createOriginals({ store: full, jobs }) })
  const started = cramped.upload({ name: 'a.pdf', bytes: textbook(3) })
  for (let i = 0; i < 1500 && jobs.get(started.id).status === 'running'; i += 1) await new Promise(resolve => setTimeout(resolve, 2))
  const { material } = jobs.get(started.id).result
  assert.equal(material.original, undefined)
  assert.equal((await originals.places({ id: material.id })).original, null, 'its text is there')
  const photo = cramped.upload({ name: 'a.png', bytes: PNG })
  for (let i = 0; i < 1500 && jobs.get(photo.id).status === 'running'; i += 1) await new Promise(resolve => setTimeout(resolve, 2))
  assert.equal(jobs.get(photo.id).status, 'failed', 'a photo is nothing without its picture')

  const bytes = textbook(4)
  const read = await ingestUrl('https://example.com/book.pdf', { fetchImpl: async () => new Response(bytes, { headers: { 'content-type': 'application/pdf' } }) })
  assert.deepEqual([read.kind, read.pages, Buffer.from(read.bytes).equals(Buffer.from(bytes))], ['url', 4, true])
  assert.equal((await ingestUrl('https://example.com/', { fetchImpl: async () => new Response('<html><body><p>一段网页文字，讲的是电场。</p></body></html>', { headers: { 'content-type': 'text/html' } }) })).bytes, undefined)
  assert.ok(studio && finish)
})

test('an older PDF is given its file back when it is the same book', async () => {
  const { store, originals, upload, finish, fails, llm } = await setup()
  const bytes = textbook()
  const material = await upload('物理必修三.pdf', bytes)
  // As a version before this one left it.
  await store.removeFile(store.paths.materialBlob(material.id))
  await store.updateJson(store.paths.material(material.id), null, ({ original, ...meta }) => meta)
  assert.equal((await originals.places({ id: material.id })).original, null)
  const before = llm.calls.length

  assert.equal(await fails(originals.attach({ id: material.id, bytes: textbook(5) })), 'original-pages')
  assert.equal(await fails(originals.attach({ id: material.id, bytes: textbook(6, chemistry) })), 'original-other')
  assert.equal(await fails(originals.attach({ id: material.id, bytes: Buffer.from('not a pdf at all') })), 'unreadable')
  assert.equal(await fileOf(store, material.id), false)
  const { material: whole } = await finish(originals.attach({ id: material.id, base64: Buffer.from(bytes).toString('base64') }))
  assert.equal(whole.original.bytes, bytes.length)
  assert.deepEqual((await originals.places({ id: material.id })).original, { bytes: bytes.length })
  assert.equal(llm.calls.length, before, 'no model read it')
  // A scan of the book has no text to compare: its number of pages decides.
  await finish(originals.attach({ id: material.id, bytes: buildPdf({ pages: Array.from({ length: 6 }, () => ({ lines: [] })) }) }))

  // Only the file goes; the text and what was made from it stay.
  const { material: light } = await originals.drop({ id: material.id })
  assert.deepEqual([light.original, light.pages, await fileOf(store, material.id)], [null, 6, false])
  assert.match((await originals.placeText({ id: material.id, place: 2 })).text, /第1节/u)

  const notes = await upload('a.md', Buffer.from('# 一\n\n文字'))
  assert.equal(await fails(originals.attach({ id: notes.id, bytes })), 'invalid')
  assert.equal(await fails(originals.attach({ id: 'mat_nothere0001', bytes })), 'not-found')
  assert.equal(await fileOf(store, 'mat_nothere0001'), false)
  await assert.rejects(originals.drop({ id: (await upload('b.png', PNG)).id }), { code: 'invalid' })
  await assert.rejects(originals.drop({ id: 'mat_nothere0001' }), { code: 'not-found' })
  assert.throws(() => originals.attach({ id: material.id }), { code: 'invalid' })
})

test('a material deleted while its file is checked gets none', async () => {
  const { store, jobs, upload, studio } = await setup()
  const bytes = textbook()
  const material = await upload('a.pdf', bytes)
  // Deleted once it was read, before its file is kept.
  const slow = { ...store, readJson: async (path, ...rest) => { const value = await store.readJson(path, ...rest); if (path === store.paths.materialChunks(material.id)) await studio.removeMaterial({ id: material.id }); return value } }
  const job = createOriginals({ store: slow, jobs }).attach({ id: material.id, bytes })
  for (let i = 0; i < 1500 && jobs.get(job.id).status === 'running'; i += 1) await new Promise(resolve => setTimeout(resolve, 2))
  assert.equal(jobs.get(job.id).error.code, 'not-found')
  assert.deepEqual(await readdir(store.paths.materials()), [])
})

test('some pages of a PDF are read, and only as many as there are asked for', async () => {
  const { count, pages } = await readPdfPages(textbook(), { pages: total => [2, total] })
  assert.equal(count, 6)
  assert.deepEqual(pages.map(({ page, text }) => [page, text.split('\n').length]), [[2, 3], [6, 3]])
  assert.deepEqual(await readPdfPages(textbook(2)), { count: 2, pages: [] })
})

test('the browser gets the files of the installed pdf.js, and nothing beside them', async () => {
  const route = pdfjsRoute()
  const get = query => route.fetch(new Request(`http://dsh.test${PDFJS_PATH}?${query}`))
  const version = pdfjsVersion()
  const library = await get(`v=${version}&f=legacy/build/pdf.min.mjs`)
  assert.deepEqual([library.status, library.headers.get('content-type'), library.headers.get('cache-control')], [200, 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable'])
  assert.equal(Buffer.from(await library.arrayBuffer()).equals(await readFile(join(pdfjsRoot(), 'legacy', 'build', 'pdf.min.mjs'))), true)
  assert.equal((await get('v=1.0.0&f=legacy/build/pdf.worker.min.mjs')).headers.get('cache-control'), 'no-store', 'another version is not kept')
  // One of each kind pdf.js asks for, by the names it has.
  for (const [folder, pattern] of [['cmaps', /\.bcmap$/u], ['standard_fonts', /\.(?:pfb|ttf)$/u], ['wasm', /\.wasm$/u], ['iccs', /\.icc$/u]]) {
    for (const name of (await readdir(join(pdfjsRoot(), folder))).filter(file => pattern.test(file))) assert.equal((await get(`v=${version}&f=${folder}/${name}`)).status, 200, `${folder}/${name}`)
  }
  assert.equal((await get(`v=${version}&f=wasm/openjpeg.wasm`)).headers.get('content-type'), 'application/wasm')
  for (const name of ['', 'package.json', 'legacy/build/pdf.mjs', 'legacy/build/pdf.sandbox.min.mjs', 'cmaps/../package.json', '../package.json', 'cmaps/..%2f..%2fpackage.json', 'cmaps/LICENSE', 'cmaps/none.bcmap', 'legacy\\build\\pdf.min.mjs', '/etc/passwd', 'wasm/openjpeg_nowasm_fallback.js']) assert.equal((await get(`v=${version}&f=${encodeURIComponent(name)}`)).status, 404, name)
})

test('a large stretch comes in parts, a failed one is asked for again', async () => {
  globalThis.document = { baseURI: 'dsh-app://app/index.html' }
  try {
    const file = Uint8Array.from({ length: PART + 1000 }, (_, index) => index % 251)
    const asked = []
    const serve = async address => {
      const url = new URL(address)
      asked.push(`${url.protocol}//${url.host}${url.pathname}`)
      const [from, to] = [Number(url.searchParams.get('from')), Number(url.searchParams.get('to'))]
      return new Response(file.slice(from, to))
    }
    assert.ok(PART <= MAX_PART_BYTES, 'no part is larger than the host gives')
    const data = await readPart('mat_physics0001', 7, PART + 507, { fetchImpl: serve })
    assert.equal(Buffer.from(data).equals(Buffer.from(file.slice(7, PART + 507))), true)
    assert.deepEqual(asked, Array(2).fill('dsh-app://app/api/aha-tutor/material'))
    let tries = 0
    const shaky = async address => { tries += 1; if (tries === 1) throw new TypeError('Failed to fetch'); return serve(address) }
    assert.equal((await readPart('mat_physics0001', 0, 10, { fetchImpl: shaky })).length, 10)
    assert.equal(tries, 2)
    let gone = 0
    await assert.rejects(readPart('mat_physics0001', 0, 10, { fetchImpl: async () => { gone += 1; return new Response('', { status: 404 }) } }), { code: 'original-gone' })
    assert.equal(gone, 1, 'a file that is not there is not asked for twice')
    await assert.rejects(readPart('mat_physics0001', 0, 10, { fetchImpl: async () => new Response(new Uint8Array(4)) }), { code: 'original-unread' }, 'half a stretch is not one')
  } finally {
    delete globalThis.document
  }
})

test('the upload route gives a material its file back', async () => {
  const taken = []
  const route = uploadRoute({ studio: { upload: () => { taken.push('library'); return { id: 'job_a' } } }, pictures: {}, originals: { attach: ({ id, bytes }) => { taken.push([id, bytes.length]); return { id: 'job_b' } } } })
  const send = (query, body) => route.fetch(new Request(`http://dsh.test/api/aha-tutor/upload?${query}`, { method: 'POST', body, duplex: 'half' }))
  assert.deepEqual(await (await send('for=original&material=mat_physics0001', Buffer.from('%PDF-1.7'))).json(), { ok: true, value: { job: { id: 'job_b' } } })
  for (const query of ['for=original', 'for=original&material=../x', 'for=original&material=pic_abcdefgh']) assert.equal((await send(query, Buffer.from('%PDF-1.7'))).status, 400, query)
  assert.deepEqual(taken, [['mat_physics0001', 8]])
})

// ── in a lesson ─────────────────────────────────────────────────────────────

const COURSE = 'crs_electric001'
const LESSON = 'les_electric001'
const THREAD = 'thd_electric001'

async function classOf(options) {
  const parts = await setup(options)
  const { store, llm, jobs } = parts
  const write = async (meta, chunks) => {
    await store.writeJson(store.paths.material(meta.id), { createdAt: '2026-12-01T00:00:00Z', ...meta })
    await store.writeJson(store.paths.materialChunks(meta.id), chunks)
  }
  await write(bookMeta, bookChunks)
  await write({ id: 'mat_slides00001', title: '复习课', kind: 'pptx', slides: 2 }, [{ id: 'c1', slide: 1, part: 1, text: '复习电场' }, { id: 'c2', slide: 2, part: 1, text: '复习磁场' }])
  await write({ id: 'mat_photo000001', title: '板书照片', kind: 'image', mime: 'image/png', chars: 0 }, [])
  await store.writeBlob(store.paths.materialBlob('mat_photo000001'), PNG)
  const source = { materialId: bookMeta.id, first: 2, last: 3, title: '静电场', page: 2, end: 3, label: '1', endLabel: '2' }
  const lesson = { id: LESSON, title: '电场强度', objectives: ['说清定义'], concepts: [{ id: 'cpt_field000001', name: '电场强度' }], sources: [source] }
  await store.writeJson(store.paths.course(COURSE), { id: COURSE, status: 'ready', title: '静电场', language: 'zh-CN', materialIds: ['mat_slides00001', bookMeta.id, 'mat_deleted0001'], units: [{ id: 'unt_electric001', title: '一', lectures: [{ id: 'lec_electric001', title: '一', lessons: [lesson, { ...lesson, id: 'les_electric002', sources: [] }] }] }] })
  await store.writeJson(store.paths.board(COURSE, LESSON), { title: '电场强度', pagesChecked: true, steps: [{ id: 's1', say: '见课本第1页。', ops: [{ id: 'o1', t: 'p', text: '第1页' }] }] })
  await store.writeJson(store.paths.item('assist', THREAD), { id: THREAD, title: '电场', language: 'zh-CN', materialIds: [bookMeta.id], turns: [{ mode: 'explain', request: '什么是电场', board: { pagesChecked: true, steps: [{ id: 's1', say: '看书。', ops: [] }] } }] })
  const learner = createLearner({ store, llm })
  const courses = createCourses({ store, llm, jobs, learner })
  const lessons = createLessons({ store, llm, jobs, courses, learner })
  return { ...parts, courses, lessons }
}

test('the books beside a board: the lesson’s own first, open where it starts', async () => {
  const { originals, store, jobs, studio } = await classOf()
  assert.deepEqual(await originals.books({ scope: { kind: 'course', courseId: COURSE, lessonId: LESSON } }), {
    books: [{ id: bookMeta.id, title: '物理必修三', paged: true }, { id: 'mat_slides00001', title: '复习课', paged: false }],
    start: { materialId: bookMeta.id, place: 2 },
  }, 'a deleted one is left out')
  assert.equal((await originals.books({ scope: { kind: 'course', courseId: COURSE } })).start, null)
  assert.deepEqual(await originals.books({ scope: { kind: 'materials', ids: ['mat_slides00001'] } }), { books: [{ id: 'mat_slides00001', title: '复习课', paged: false }], start: null })
  assert.equal((await originals.books({ scope: { kind: 'thread', id: THREAD } })).books.length, 1)
  assert.deepEqual(await originals.books({ scope: { kind: 'thread', id: 'thd_nothere0001' } }), { books: [], start: null })
  // Picked for a question whose answer is still being written.
  const fresh = 'thd_writing00001'
  const job = studio.assist({ request: '电场是什么', materialIds: [bookMeta.id], newThreadId: fresh })
  assert.equal(await store.readJson(store.paths.item('assist', fresh), null), null)
  assert.equal((await originals.books({ scope: { kind: 'thread', id: fresh, jobId: job.id } })).books[0]?.id, bookMeta.id)
  assert.deepEqual((await originals.books({ scope: { kind: 'thread', id: 'thd_other000001', jobId: job.id } })).books, [], 'that job is another thread’s')
  for (let i = 0; i < 1500 && jobs.get(job.id).status === 'running'; i += 1) await new Promise(resolve => setTimeout(resolve, 2))
  assert.equal(jobs.get(job.id).status, 'done')
  await assert.rejects(originals.books({ scope: { kind: 'course', courseId: 'crs_nothere0001' } }), { code: 'not-found' })

  assert.deepEqual(await originals.locate({ scope: { kind: 'course', courseId: COURSE, lessonId: LESSON }, name: '2' }), { materialId: bookMeta.id, place: 3 })
  assert.equal(await originals.locate({ scope: { kind: 'course', courseId: COURSE }, name: '88' }), null)
})

test('a book’s page numbers are read once, however often a lesson names a page', async () => {
  const { store, jobs, studio } = await classOf()
  const read = []
  const originals = createOriginals({ store: { ...store, readJson: (path, ...rest) => { read.push(path); return store.readJson(path, ...rest) } }, jobs })
  const scope = { kind: 'course', courseId: COURSE, lessonId: LESSON }
  for (const [name, place] of [['2', 3], ['4', 5], ['1', 2], ['2', 3]]) assert.deepEqual(await originals.locate({ scope, name }), { materialId: bookMeta.id, place }, name)
  assert.equal(read.filter(path => path === store.paths.materialChunks(bookMeta.id)).length, 1)
  assert.equal(read.filter(path => path === store.paths.materialChunks('mat_slides00001')).length, 0, 'slides have no page numbers')
  // One taken off the library is not found any more.
  await studio.removeMaterial({ id: bookMeta.id })
  assert.equal(await originals.locate({ scope, name: '2' }), null)
})

test('a lesson whose source has no pages opens where its part begins', async () => {
  const { originals, store } = await classOf()
  await store.updateJson(store.paths.course(COURSE), null, course => { course.units[0].lectures[0].lessons[0].sources = [{ materialId: 'mat_slides00001', first: 2, last: 2, title: '复习磁场' }]; return course })
  const { books, start } = await originals.books({ scope: { kind: 'course', courseId: COURSE, lessonId: LESSON } })
  assert.deepEqual([books[0].id, start], ['mat_slides00001', { materialId: 'mat_slides00001', chunk: 2 }])
  assert.equal(placeOf(await originals.places({ id: 'mat_slides00001' }), start), 2)
})

test('a hand raised over an open page takes that page along', async () => {
  const image = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(30, 5)]).toString('base64')
  const scope = { kind: 'lesson', courseId: COURSE, lessonId: LESSON }
  const seeing = await classOf({ sees: true })
  const { aside, steps } = await seeing.finish(seeing.lessons.ask({ scope, question: '这个图什么意思？', page: { materialId: bookMeta.id, place: 5, image } }))
  const [call] = seeing.llm.calls
  assert.deepEqual(call.images, [{ mime: 'image/jpeg', base64: image }])
  assert.match(call.user, /the learner has page 4 of "物理必修三" open/u)
  assert.match(call.user, /The attached picture is what they see/u)
  const passages = /<source_passages>([\s\S]*?)<\/source_passages>/u.exec(call.user)[1]
  assert.ok(passages.indexOf('电场线从正电荷出发') >= 0, 'its text too, although the lesson is on other pages')
  assert.ok(passages.includes('电场强度用来描述'), 'beside the lesson’s own pages')
  // The answer may name the pages it was given; the others are left out.
  assert.deepEqual(steps.map(step => step.say), ['课本第2页的图画的是试探电荷。', '书上没有这张图。', '书上是一张照片。'])
  // The kept question remembers where it was asked.
  assert.deepEqual(aside.page, { materialId: bookMeta.id, unit: 'page', place: 5, label: '4' })
  assert.deepEqual((await seeing.lessons.get({ courseId: COURSE, lessonId: LESSON })).asides[0].page, aside.page)

  // A page that is all picture: no text, but it may be named.
  const photographed = await seeing.finish(seeing.lessons.ask({ scope, question: '这是什么？', page: { materialId: bookMeta.id, place: 4, image } }))
  assert.match(seeing.llm.calls.at(-1).user, /the learner has page 3 of/u)
  assert.equal(photographed.steps.at(-1).say, '第3页是一张照片。')
  // A photo in the library goes as it is.
  await seeing.finish(seeing.lessons.ask({ scope, question: '这是什么？', page: { materialId: 'mat_photo000001', place: 1, image } }))
  assert.deepEqual(seeing.llm.calls.at(-1).images, [{ mime: 'image/png', base64: PNG.toString('base64') }])
  assert.match(seeing.llm.calls.at(-1).user, /the learner has the photo of "板书照片" open/u)
  const slide = await seeing.finish(seeing.lessons.ask({ scope, question: '这张讲什么？', page: { materialId: 'mat_slides00001', place: 2 } }))
  assert.deepEqual([seeing.llm.calls.at(-1).images, slide.aside.page], [undefined, { materialId: 'mat_slides00001', unit: 'slide', place: 2 }])

  // A model that cannot see pictures gets the text, and is told so.
  const blind = await classOf({ sees: false })
  await blind.finish(blind.lessons.ask({ scope, question: '这个图什么意思？', page: { materialId: bookMeta.id, place: 5, image } }))
  assert.equal(blind.llm.calls[0].images, undefined)
  assert.match(blind.llm.calls[0].user, /You have its text only/u)
  assert.ok(blind.llm.calls[0].user.includes('电场线从正电荷出发'))

  // Without an open page, or with one that is not there, all is as before.
  for (const page of [undefined, { materialId: bookMeta.id, place: 77 }, { materialId: 'mat_nothere0001', place: 1 }]) {
    const { aside: plain } = await blind.finish(blind.lessons.ask({ scope, question: '为什么？', page }))
    assert.equal('page' in plain, false)
    assert.ok(!blind.llm.calls.at(-1).user.includes('Beside the board'))
  }
  // In an instant-help thread as well.
  await blind.finish(blind.lessons.ask({ scope: { kind: 'thread', id: THREAD, turn: 0 }, question: '这句呢？', page: { materialId: bookMeta.id, place: 3 } }))
  assert.match(blind.llm.calls.at(-1).user, /the learner has page 2 of "物理必修三" open/u)
})

test('a long open page is given whole, before the lesson’s own', async () => {
  const { store, lessons, llm, finish } = await classOf()
  const long = `开头${'这一页很长，讲了很多内容。'.repeat(200)}结尾`
  await store.writeJson(store.paths.materialChunks(bookMeta.id), [...bookChunks.slice(0, 3), ...[long.slice(0, 1500), long.slice(1500)].map((text, index) => ({ id: `c${index + 4}`, page: 5, label: '4', part: index + 1, text })), bookChunks[4]])
  await finish(lessons.ask({ scope: { kind: 'lesson', courseId: COURSE, lessonId: LESSON }, question: '这页讲什么？', page: { materialId: bookMeta.id, place: 5 } }))
  const passages = /<source_passages>([\s\S]*?)<\/source_passages>/u.exec(llm.calls[0].user)[1]
  assert.ok(passages.includes('开头') && passages.includes('结尾') && passages.includes('电场强度用来描述'))
})

test('requests about pages are checked before they reach a service', async () => {
  const seen = []
  const note = name => request => { seen.push([name, request]); return { id: 'job_x' } }
  const routes = createRoutes({ originals: { books: note('books'), locate: note('locate'), places: note('places'), placeText: note('text'), attach: note('attach'), drop: note('drop') }, lessons: { ask: note('ask') } })
  const course = { kind: 'lesson', courseId: COURSE, lessonId: LESSON, jobId: 'job_abcdefgh', extra: 1 }
  routes['material/books']({ scope: course })
  routes['material/locate']({ scope: { kind: 'thread', id: THREAD, jobId: 'job_abcdefgh' }, name: '12'.repeat(20) })
  routes['material/locate']({ scope: { kind: 'materials', ids: [bookMeta.id, '../x', 5] }, name: 12 })
  routes['material/places']({ id: bookMeta.id })
  routes['material/place-text']({ id: bookMeta.id, place: 3 })
  assert.deepEqual(seen.splice(0), [
    ['books', { scope: { kind: 'course', courseId: COURSE, lessonId: LESSON } }],
    ['locate', { scope: { kind: 'thread', id: THREAD, jobId: 'job_abcdefgh' }, name: '12'.repeat(8) }],
    ['locate', { scope: { kind: 'materials', ids: [bookMeta.id] }, name: '12' }],
    ['places', { id: bookMeta.id }],
    ['text', { id: bookMeta.id, place: 3 }],
  ])
  for (const [endpoint, payload] of [
    ['material/books', {}], ['material/books', { scope: { kind: 'short', id: 'sht_abcdefgh' } }], ['material/books', { scope: { kind: 'lesson', courseId: '../x' } }], ['material/books', { scope: { kind: 'thread', id: THREAD, jobId: 'x' } }],
    ['material/places', { id: 'pic_abcdefgh' }], ['material/place-text', { id: bookMeta.id, place: 0 }], ['material/place-text', { id: bookMeta.id, place: '3' }], ['material/drop-original', { id: 7 }], ['material/attach-original', { id: '..' }],
    ['lesson/ask', { scope: course, question: 'x', page: { materialId: 'x', place: 1 } }], ['lesson/ask', { scope: course, question: 'x', page: { materialId: bookMeta.id, place: 1.5 } }],
  ]) assert.throws(() => routes[endpoint](payload), { code: 'invalid' }, `${endpoint} ${JSON.stringify(payload)}`)

  // The picture of a page is a JPEG of a sensible size, or it stays behind.
  const ask = image => { routes['lesson/ask']({ scope: course, question: 'x', page: { materialId: bookMeta.id, place: 2, image } }); return seen.pop()[1].page }
  const jpeg = '/9j/4AAQSkZJRg=='
  assert.deepEqual(ask(jpeg), { materialId: bookMeta.id, place: 2, image: jpeg })
  for (const image of [undefined, 7, 'iVBORw0KGgo=', '/9j/<script>', `/9j/${'A'.repeat(4_000_001)}`]) assert.deepEqual(ask(image), { materialId: bookMeta.id, place: 2 })
  routes['lesson/ask']({ scope: course, question: 'x' })
  assert.equal(seen.pop()[1].page, undefined)
})
