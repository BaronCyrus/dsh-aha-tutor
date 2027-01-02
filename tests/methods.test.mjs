import assert from 'node:assert/strict'
import { test } from 'node:test'

import { asNew, cleanMethods, foldMethods, foundMethods, lineDiff, METHOD_LIMITS, methodDiff, methodIndex, methodParts, methodsText, methodText, normalizeMethod, pickMethods, startingWith, suggestions } from '../src/core/methods.js'

const method = (title, more = {}) => ({ id: `mth_${title.length}aaaaaa`, title, when: `${title}适用的题`, steps: ['看时间', '圈关键词'], phrases: [], pitfalls: [], subject: 'history', on: true, sources: [], createdAt: '2026-12-01', updatedAt: '2026-12-01', ...more })
const chunksOf = (chars, size = 1000) => Array.from({ length: Math.ceil(chars / size) }, (_, index) => ({ id: `c${index + 1}`, text: '方'.repeat(Math.min(size, chars - index * size)) }))

// ── a method ────────────────────────────────────────────────────────────────

test('a method keeps its words, numbered nowhere and said once', () => {
  assert.deepEqual(normalizeMethod({
    title: '  历史选择题\n四步法 ',
    when: '材料型单选题',
    steps: ['第一步：看时间', '2. 圈出主语', '③ 排除绝对化的说法', '- 回扣材料', '回扣材料', '', 7, null],
    phrases: ['小农经济', '小农经济', '生产力'],
    pitfalls: ['（1）因果倒置'],
  }), { title: '历史选择题 四步法', when: '材料型单选题', steps: ['看时间', '圈出主语', '排除绝对化的说法', '回扣材料'], phrases: ['小农经济', '生产力'], pitfalls: ['因果倒置'] })
  // A number that belongs to the words stays.
  assert.deepEqual(normalizeMethod({ title: 'x', steps: ['3.14 取两位小数', '2 倍角公式', '10% 以内算接近'] }).steps, ['3.14 取两位小数', '2 倍角公式', '10% 以内算接近'])
  // Phrases alone make an answer template; a name alone makes nothing.
  assert.equal(normalizeMethod({ title: '原因类答题术语', phrases: ['根本原因'] }).steps.length, 0)
  for (const nothing of [null, 'x', {}, { title: '只有名字' }, { steps: ['没有名字'] }, { title: 'x', steps: 'not a list' }]) assert.equal(normalizeMethod(nothing), null)
  const long = normalizeMethod({ title: '长'.repeat(200), steps: Array.from({ length: 50 }, (_, index) => `步骤${index}${'长'.repeat(900)}`) })
  assert.deepEqual([long.title.length, long.steps.length, long.steps[0].length], [METHOD_LIMITS.title, METHOD_LIMITS.steps, METHOD_LIMITS.step])
})

test('what is in the file is brought into shape, and what is no method is left out', () => {
  assert.deepEqual(cleanMethods(null), { methods: [], found: null })
  const { methods, found } = cleanMethods({ methods: [
    { ...method('甲'), subject: 3, on: 'yes', sources: [{ materialId: 'mat_aaaaaa1', title: '讲义' }, { materialId: '../x' }], extra: 1 },
    { ...method('乙'), id: 'mth_x' }, { ...method('丙'), steps: [] }, null, 'x',
    { ...method('丁'), on: false },
  ], found: { items: [] } })
  assert.deepEqual(methods.map(entry => [entry.title, entry.subject, entry.on, entry.sources.length, entry.extra]), [['甲', null, true, 1, undefined], ['丁', 'history', false, 0, undefined]])
  assert.equal(found, null, 'nothing waits in an empty distilling')
})

test('what changed in a method is told line by line', () => {
  const before = normalizeMethod({ title: '四步法', when: '单选', steps: ['看时间', '圈词'], phrases: ['a', 'b'], pitfalls: ['x'] })
  const same = { added: [], removed: [], changed: [], moved: false }
  assert.deepEqual(methodDiff(before, before), { title: null, when: null, steps: same, phrases: same, pitfalls: same })
  assert.deepEqual(methodDiff(before, { ...before, title: '五步法', steps: ['看时间', '排除', '圈词'], phrases: ['b', 'a'], pitfalls: [] }), {
    title: { from: '四步法', to: '五步法' }, when: null,
    steps: { ...same, added: ['排除'] }, phrases: { ...same, moved: true }, pitfalls: { ...same, removed: ['x'] },
  })
  // A line written another way is one change, whatever else came and went.
  const steps = list => methodDiff({ ...before, steps: ['圈出材料的时间和地点', '看材料在说谁', '回扣'] }, { ...before, steps: list }).steps
  assert.deepEqual(steps(['圈出材料的时间和地点，有几个都圈', '看清材料在说谁', '最后检查']), { added: ['最后检查'], removed: ['回扣'], changed: [{ from: '圈出材料的时间和地点', to: '圈出材料的时间和地点，有几个都圈' }, { from: '看材料在说谁', to: '看清材料在说谁' }], moved: false })
  assert.deepEqual(steps(['看材料在说谁', '圈出材料的时间', '回扣']).changed, [{ from: '圈出材料的时间和地点', to: '圈出材料的时间' }])
  assert.deepEqual(steps([]), { ...same, removed: ['圈出材料的时间和地点', '看材料在说谁', '回扣'] })
})

test('a line written another way shows what was taken out and put in', () => {
  assert.deepEqual(lineDiff('圈出时间', '圈出时间，有几个都圈'), { start: '圈出时间', was: '', is: '，有几个都圈', end: '' })
  assert.deepEqual(lineDiff('先看时间再看地点', '先看主语再看地点'), { start: '先看', was: '时间', is: '主语', end: '再看地点' })
  assert.deepEqual(lineDiff('read the source twice', 'read the sources twice'), { start: 'read the ', was: 'source', is: 'sources', end: ' twice' }, 'words are not cut')
  assert.deepEqual(lineDiff('', '单选题'), { start: '', was: '', is: '单选题', end: '' })
  assert.deepEqual(lineDiff('啊啊', '啊啊啊'), { start: '啊啊', was: '', is: '啊', end: '' })
  for (const [from, to] of [['甲乙丙', '丙乙甲'], ['aXa', 'aa'], ['𠮷一', '𠮷二一'], ['a', '']]) {
    const { start, was, is, end } = lineDiff(from, to)
    assert.deepEqual([start + was + end, start + is + end], [from, to])
  }
})

// ── in a prompt ─────────────────────────────────────────────────────────────

test('a prompt is told the methods of the subject at hand, and those for every subject', () => {
  const all = [method('历史甲'), method('政治乙', { subject: 'politics' }), method('通用丙', { subject: null }), method('关掉的', { on: false })]
  const titles = options => pickMethods(all, options).map(entry => entry.title)
  assert.deepEqual(titles({ subjects: ['history'] }), ['历史甲', '通用丙'])
  assert.deepEqual(titles({ subjects: ['history', 'politics'] }), ['历史甲', '政治乙', '通用丙'])
  assert.deepEqual(titles({ subjects: [] }), ['通用丙'], 'a course of no subject takes none of any other')
  assert.deepEqual(titles({ subjects: null }), ['历史甲', '政治乙', '通用丙'], 'nobody can tell: all of them, for the model to choose')
  assert.deepEqual(pickMethods(undefined, { subjects: ['history'] }), [])
  assert.equal(methodText({ ...method('四步法'), when: '单选题', phrases: ['小农经济', '生产力'], pitfalls: ['因果倒置'] }, 'K2'), '[K2] 四步法\nFor: 单选题\nSteps: (1) 看时间 (2) 圈关键词\nPhrases that score: 小农经济; 生产力\nWatch out: (1) 因果倒置')
  assert.equal(methodsText([]), '')
  assert.equal(methodIndex(all), '- 历史甲 (history): 历史甲适用的题\n- 政治乙 (politics): 政治乙适用的题\n- 通用丙: 通用丙适用的题')
  assert.match(methodIndex(Array.from({ length: 200 }, (_, index) => method(`方法${index}`)), { maxChars: 500 }), /… and \d+ more$/u)
})

test('of more methods than fit, those that match go first, then the latest', () => {
  const many = Array.from({ length: 40 }, (_, index) => method(`第${index}种`, { when: index === 7 ? '中外历史对比的选择题' : '别的题', updatedAt: `2026-12-${String(1 + (index % 28)).padStart(2, '0')}` }))
  const picked = pickMethods(many, { subjects: ['history'], query: '中外历史对比' })
  assert.equal(picked[0].title, '第7种')
  assert.equal(picked.length, 12)
  assert.ok(picked.slice(1).every(entry => entry.updatedAt >= '2026-12-17'), 'then the latest')
  // One question to mark gets a few; a method longer than the room is passed over, not cut.
  assert.equal(pickMethods(many, { subjects: ['history'], query: '中外历史对比', few: true }).length, 5)
  const heavy = method('很长的', { steps: Array.from({ length: 10 }, (_, index) => `${index}${'步'.repeat(290)}`), updatedAt: '2027-01-01' })
  assert.deepEqual(pickMethods([heavy, ...many.slice(0, 6)], { subjects: ['history'], few: true }).map(entry => entry.title).includes('很长的'), false)
})

// ── distilling ──────────────────────────────────────────────────────────────

test('short materials are read together, long ones in parts, never more than there may be', () => {
  const videos = Array.from({ length: 20 }, (_, index) => ({ id: `mat_video${index}`, title: `视频${index}`, chunks: chunksOf(6000) }))
  const parts = methodParts(videos)
  assert.equal(parts.length, 5, 'four videos of 6,000 characters to a part')
  assert.deepEqual(parts[1].documents.map(document => document.title), ['视频4', '视频5', '视频6', '视频7'])
  // Passages are numbered through the part, and know what they are.
  assert.deepEqual(parts[1].passages.map(({ source, of, nth }) => `${source} ${of} ${nth}`).filter((line, index) => index % 6 === 0 || index === 23), ['[1] 视频4 0 1', '[7] 视频5 1 1', '[13] 视频6 2 1', '[19] 视频7 3 1', '[24] 视频7 3 6'])
  const mixed = methodParts([{ title: '教材', chunks: chunksOf(100_000) }, { title: '讲义', chunks: chunksOf(3000) }, { title: '空的', chunks: [] }])
  assert.equal(mixed.reduce((sum, part) => sum + part.chars, 0), 103_000, 'all of it is read')
  assert.ok(mixed.every(part => part.chars <= 24_000))
  assert.equal(mixed.at(-1).documents.at(-1).title, '讲义')
  for (const [count, chars] of [[60, 20_000], [3, 900_000], [60, 100], [1, 50]]) {
    const all = methodParts(Array.from({ length: count }, (_, index) => ({ title: `${index}`, chunks: chunksOf(chars) })))
    assert.ok(all.length >= 1 && all.length <= 16, `${count} × ${chars} → ${all.length}`)
    assert.equal(new Set(all.flatMap(part => part.documents)).size, count, 'none is left out')
  }
  assert.deepEqual(methodParts([]), [])
})

test('a found method says which materials it is from, and where in them', () => {
  const book = { id: 'mat_aaaaaa1', title: '讲义', meta: { id: 'mat_aaaaaa1', kind: 'pdf', pages: 30 }, chunks: [{ text: '封面', page: 1 }, { text: '一', page: 12, label: '10' }, { text: '二', page: 12, label: '10' }, { text: '三', page: 13, label: '11' }] }
  const video = { id: 'mat_bbbbbb2', title: '视频', meta: { id: 'mat_bbbbbb2', kind: 'subtitles' }, chunks: [{ text: '开场', section: '0:00–2:00', part: 1 }, { text: '讲方法', section: '2:00–4:10', part: 1 }] }
  const course = { id: 'mat_crshistory1', title: '先秦史', meta: { id: 'mat_crshistory1', kind: 'course', outline: { entries: [{ title: '西周', level: 1, key: 'unt_a00001', first: 1, last: 3 }, { title: '分封制', level: 3, key: 'les_a00001', first: 1, last: 2 }, { title: '宗法制', level: 3, key: 'les_a00002', first: 3, last: 3 }] } }, chunks: [{ text: '一', section: '分封制', part: 1 }, { text: '二', section: '分封制', part: 2 }, { text: '三', section: '宗法制', part: 1 }] }
  const plain = { id: 'mat_cccccc3', title: '笔记', meta: { id: 'mat_cccccc3', kind: 'text' }, chunks: [{ text: '一' }, { text: '二' }] }
  const [part] = methodParts([book, video, course, plain])
  const found = (raw, options = {}) => foundMethods({ methods: raw }, part, { most: 12, subjectOf: (entry, from) => from.map(document => document.title).join('+'), ...options })
  const said = { title: '甲', steps: ['一'] }
  const sources = where => found([{ ...said, in: where }])[0].sources
  assert.deepEqual(sources([2, 3, 4]), [{ materialId: 'mat_aaaaaa1', title: '讲义', places: [{ unit: 'page', place: 12, label: '10' }, { unit: 'page', place: 13, label: '11' }] }], 'pages as they are printed, each once')
  assert.deepEqual(sources('[6]'), [{ materialId: 'mat_bbbbbb2', title: '视频', places: [{ unit: 'section', place: 2, title: '2:00–4:10' }] }], 'a stretch of a video')
  assert.deepEqual(sources([8, 9]), [{ materialId: 'mat_crshistory1', title: '先秦史', places: [{ unit: 'section', place: 1, title: '分封制', key: 'les_a00001' }, { unit: 'section', place: 2, title: '宗法制', key: 'les_a00002' }] }], 'the lessons of a course, by their ids')
  assert.deepEqual(sources([11, 2]).map(({ materialId, places }) => [materialId, places[0].place]), [['mat_cccccc3', 2], ['mat_aaaaaa1', 12]], 'two materials, in the order the model names them')
  // Nowhere that is there: all it was read from, and no place.
  for (const nowhere of [['x', 99], undefined, null, [], 0]) assert.deepEqual(sources(nowhere), [book, video, course, plain].map(({ id, title }) => ({ materialId: id, title })), JSON.stringify(nowhere))
  assert.deepEqual(found([{ ...said, in: [1] }, { ...said, title: '乙', in: [1, 6] }, { title: '没有步骤' }]).map(entry => [entry.title, entry.subject]), [['甲', '讲义'], ['乙', '讲义+视频']])
  assert.equal(foundMethods([said], part, { most: 12, subjectOf: () => null }).length, 1, 'a bare list will do')
  assert.equal(foundMethods({ nothing: true }, part, { most: 12, subjectOf: () => null }), null)
  assert.deepEqual(foundMethods({ methods: [] }, part, { most: 12, subjectOf: () => null }), [])
})

const from = (materialId, title = materialId) => [{ materialId, title }]
const F = [
  { ...normalizeMethod({ title: '选择题四步', when: '单选', steps: ['看时间', '圈词'] }), subject: 'history', sources: from('mat_aaaaaa1') },
  { ...normalizeMethod({ title: '材料题三段式', when: '材料题', steps: ['概括', '分析'], phrases: ['根本原因'] }), subject: 'history', sources: from('mat_aaaaaa1') },
  { ...normalizeMethod({ title: '四步解选择', when: '选择题', steps: ['看时间', '排除'] }), subject: 'history', sources: from('mat_bbbbbb2') },
]
const KEPT = [{ ...method('材料三段式'), id: 'mth_kept001', when: '材料题', steps: ['概括', '分析'], sources: from('mat_cccccc3') }]

test('found methods that say the same are one; those that add to a kept one are a change to it', () => {
  const { known, missing } = foldMethods(startingWith(KEPT), F, { methods: [
    { from: ['F1', 'F3'], title: '选择题四步法', when: '单选题', steps: ['看时间', '圈词', '排除', '回扣'] },
    { into: 'K1', from: ['F2'], title: '材料三段式', steps: ['概括', '分析', '用术语'], phrases: ['根本原因'], why: '补了一个得分术语' },
  ] })
  assert.deepEqual(missing, [])
  const items = suggestions(known)
  assert.deepEqual(items.map(item => [item.key, item.id, item.method.title, item.sources.map(source => source.materialId)]), [['s1', 'mth_kept001', '材料三段式', ['mat_cccccc3', 'mat_aaaaaa1']], ['s2', null, '选择题四步法', ['mat_aaaaaa1', 'mat_bbbbbb2']]])
  assert.deepEqual([items[0].method.when, items[0].method.phrases, items[0].why], ['材料题', ['根本原因'], '补了一个得分术语'], 'what the answer leaves out stays as it was')
  assert.deepEqual(items[0].before.steps, ['概括', '分析'])
  assert.deepEqual(KEPT[0].steps, ['概括', '分析'], 'nothing is changed in place')
})

test('a found method the answer forgets is kept as found; one already covered is not shown', () => {
  const { known, missing } = foldMethods(startingWith(KEPT), F, { methods: [{ from: ['F1'] }], covered: ['F2'] })
  assert.deepEqual(missing, ['F3'])
  assert.deepEqual(suggestions(known).map(item => item.method.title), ['选择题四步', '四步解选择'])
  // A change that changes nothing is none either.
  assert.deepEqual(suggestions(foldMethods(startingWith(KEPT), F.slice(1, 2), { methods: [{ into: 'K1', from: ['F1'], title: '材料三段式', when: '材料题', steps: ['概括', '分析'] }] }).known), [])
  // Whatever comes back, no found method is lost or shown twice.
  for (const raw of [null, {}, [], { methods: 'x', covered: 3 }, { methods: [{ from: ['F9', 'K1', null] }, { into: 'K7', from: ['f1'] }, { from: 'F1' }, { from: ['[F2]', '3'] }, null] }]) {
    const all = foldMethods(startingWith(KEPT), F, raw).known
    const items = suggestions(all)
    assert.equal(new Set(items.map(item => item.key)).size, items.length)
    assert.ok(items.length >= 2 && items.length <= 3, JSON.stringify(raw))
  }
})

test('methods found later fold into the new ones as well', () => {
  const first = foldMethods([], F.slice(0, 2), { methods: [{ from: ['F1'] }, { from: ['F2'] }] }).known
  const second = foldMethods(first, F.slice(2), { methods: [{ into: 'K1', from: ['F1'], title: '选择题四步', when: '单选', steps: ['看时间', '圈词', '排除'] }] }).known
  assert.deepEqual(suggestions(second).map(item => [item.id, item.method.title, item.method.steps.length, item.sources.length]), [[null, '选择题四步', 3, 2], [null, '材料题三段式', 2, 1]])
  assert.equal(asNew(F)[0].before, null)
})
