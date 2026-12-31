import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import JSZip from 'jszip'

import { materialPassages, materialsSummary, materialTopics, passageText, readMaterials } from '../src/host/context.js'
import { createJobs } from '../src/host/jobs.js'
import { detectKind, extractTranscript, ingestFile, ingestUrl, readTranscript } from '../src/host/materials.js'
import { createOriginals } from '../src/host/originals.js'
import { createResearch } from '../src/host/research.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })

async function finish(jobs, started) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
      return job.result
    }
    await wait(2)
  }
  throw new Error('job timed out')
}

// A video's page as Bilibili writes it: little in the page itself, a list of
// other videos beside it, and its own description for search engines.
const videoHtml = ({ title = '选择题技巧·错误类型8', about = '一键三连！资料请加群', duration = 'PT00H07M59S', type = 'video.other', ld = true, body = '' } = {}) => `<!doctype html><html><head>
<title>${title}_哔哩哔哩_bilibili</title>
<meta property="og:type" content="${type}"><meta property="og:title" content="${title}_哔哩哔哩_bilibili">
<meta property="og:description" content="${about}, 视频播放量 4142、弹幕量 2, 视频作者 某老师, 相关视频：别的视频">
${ld ? `<script type="application/ld+json">{"@type":"WebPage"}</script><script type="application/ld+json">{"@graph":[{"@type":"VideoObject","name":"${title}","description":"${about}","duration":"${duration}"}]}</script><script type="application/ld+json">{broken</script>` : ''}
</head><body><article>${body || '<p>推荐视频一 02:55 推荐视频二 21:06</p>'.repeat(20)}</article></body></html>`
const page = html => async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
const PAGE = 'https://www.bilibili.com/video/BV1x/'

const SRT = `1
00:00:01,000 --> 00:00:04,000
做选择题先看时间

2
00:00:04,000 --> 00:00:09,000
再看题干里的限定词

3
00:04:10,000 --> 00:04:20,000
结论片面的选项要排除`

test('of a video page only its title, its intro and its length are read, not what else the page lists', async () => {
  const read = await ingestUrl(PAGE, { fetchImpl: page(videoHtml()) })
  assert.deepEqual([read.kind, read.title, read.video, read.chunks.map(chunk => chunk.text)], ['url', '选择题技巧·错误类型8', { seconds: 479 }, ['一键三连！资料请加群']])
  const bare = await ingestUrl(PAGE, { fetchImpl: page(videoHtml({ ld: false })) })
  assert.deepEqual([bare.title, bare.video, bare.chunks[0].text], ['选择题技巧·错误类型8', { seconds: null }, '一键三连！资料请加群'], 'without the description for search engines')
  const silent = await ingestUrl(PAGE, { fetchImpl: page(videoHtml({ about: '' }).replace(/, 视频播放量[^"]*/u, '')) })
  assert.equal(silent.chunks[0].text, '选择题技巧·错误类型8', 'a video without an intro still has its title')
})

test('a site not known for videos is taken at its word, unless the page has a text to read', async () => {
  const lecture = 'https://school.example/lesson/3'
  assert.deepEqual((await ingestUrl(lecture, { fetchImpl: page(videoHtml()) })).video, { seconds: 479 })
  assert.equal((await ingestUrl(lecture, { fetchImpl: page(videoHtml({ type: 'article' })) })).video, undefined)
  const long = await ingestUrl(lecture, { fetchImpl: page(videoHtml({ body: `<p>${'这一讲的完整文字稿，讲分封制与宗法制的关系。'.repeat(240)}</p>` })) })
  assert.equal(long.video, undefined)
  assert.ok(long.chars > 4000, 'its text is read like that of any page')
  assert.deepEqual((await ingestUrl(PAGE, { fetchImpl: page(videoHtml({ body: `<p>${'评论区的话。'.repeat(1200)}</p>` })) })).video, { seconds: 479 }, 'on a video site a long page is comments')
})

test('a video page that says nothing without its scripts is refused with its own reason', async () => {
  for (const html of ['<html><head><title>腾讯视频</title></head><body><p>全部 影视 推荐</p></body></html>', '<html><head></head><body><div id="root"></div></body></html>']) {
    await assert.rejects(ingestUrl('https://www.douyin.com/video/764', { fetchImpl: page(html) }), error => error.code === 'video-no-text')
  }
})

test('subtitle files are materials whose parts are stretches of time', async () => {
  for (const name of ['a.srt', 'A.VTT', 'a.ass', 'a.ssa']) assert.equal(detectKind(name, Buffer.from('x')), 'subtitles', name)
  const read = await ingestFile({ name: '错误类型8.srt', bytes: Buffer.from(SRT) })
  assert.deepEqual([read.kind, read.title, read.seconds], ['subtitles', '错误类型8', 260])
  assert.deepEqual(read.chunks.map(({ id, at, to, section, text }) => ({ id, at, to, section, text })), [
    { id: 'c1', at: 1, to: 9, section: '0:01–0:09', text: '做选择题先看时间 再看题干里的限定词' },
    { id: 'c2', at: 250, to: 260, section: '4:10–4:20', text: '结论片面的选项要排除' },
  ])
  const json = JSON.stringify({ body: [{ from: 1, to: 3, content: '同学们好' }] })
  assert.equal((await ingestFile({ name: 'BV1x.json', bytes: Buffer.from(json) })).kind, 'subtitles', 'as Bilibili keeps them')
  assert.equal((await ingestFile({ name: 'data.json', bytes: Buffer.from('{"a":[1,2]}') })).kind, 'text')
  assert.equal((await ingestFile({ name: 'plan.txt', bytes: Buffer.from('8:00 早读\n9:00 历史\n10:00 数学') })).kind, 'text', 'a timetable stays a text')
  await assert.rejects(ingestFile({ name: 'a.srt', bytes: Buffer.from('\n\n') }), error => error.code === 'transcript-empty')
})

test('transcripts come as subtitles, text or a Word document', async () => {
  assert.equal((await extractTranscript({ name: 'a.txt', bytes: Buffer.from('00:01\n甲\n00:05\n乙\n00:09\n丙') })).chunks[0].section, '0:01–0:10')
  const plain = readTranscript('没有时间的一段话。')
  assert.deepEqual(plain, { chunks: [{ part: 1, text: '没有时间的一段话。' }], seconds: null })
  const long = readTranscript(`00:01 ${'很长的一段话。'.repeat(400)}\n09:00 乙\n10:00 丙`)
  assert.deepEqual([...new Set(long.chunks.map(chunk => chunk.section))].length, 2)
  assert.deepEqual(long.chunks.slice(0, 2).map(chunk => [chunk.section, chunk.part]), [['0:01–9:00', 1], ['0:01–9:00', 2]], 'a part too long for one passage is one place still')

  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${['说话人 1 00:03', '先看时间', '说话人 1 00:20', '再看限定词', '说话人 1 00:40', '最后排除'].map(line => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`)
  const word = await extractTranscript({ name: '文字记录.docx', bytes: await zip.generateAsync({ type: 'nodebuffer' }) })
  assert.match(word.chunks[0].text, /先看时间.*再看限定词/su)
  assert.equal(word.chunks[0].at, 3)
  await assert.rejects(extractTranscript({ name: 'a.mp4', bytes: Buffer.from('x') }), error => error.code === 'transcript-type')
  await assert.rejects(extractTranscript({ name: 'a.json', bytes: Buffer.from('{"a":1}') }), error => error.code === 'transcript-empty')
})

async function setup(t, { html = videoHtml(), brief = { summary: '讲选择题怎么排除', topics: ['限定词'] } } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aha-video-'))
  const store = createStore({ root: join(root, 'data') })
  const jobs = createJobs()
  const calls = []
  const llm = {
    supportsImages: () => false,
    complete: async call => {
      calls.push(call.user)
      return JSON.stringify(typeof brief === 'function' ? await brief(call) : brief)
    },
    stream: async () => '{}',
  }
  const pages = new Map([[PAGE, html]])
  const readUrl = (url, options) => ingestUrl(url, { ...options, fetchImpl: async target => {
    if (target.hostname === 'b23.tv') return new Response(null, { status: 302, headers: { location: PAGE } })
    const found = pages.get(target.href)
    return found ? page(found)() : new Response('gone', { status: 404 })
  } })
  const studio = createStudio({ store, llm, jobs, readUrl })
  t.after(async () => {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  })
  return { store, jobs, studio, calls, pages, originals: createOriginals({ store, jobs }) }
}

test('a video page is saved without asking the model what the video may be about', async t => {
  const { jobs, studio, calls, originals } = await setup(t)
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  assert.deepEqual([material.kind, material.title, material.video, material.brief, material.transcript], ['url', '选择题技巧·错误类型8', { seconds: 479 }, null, undefined])
  assert.equal(calls.length, 0)
  const places = await originals.places({ id: material.id })
  assert.deepEqual([places.count, places.about], [1, 1])
})

test('importing several: a link for sharing that leads to a page the library has saves nothing', async t => {
  const { jobs, studio } = await setup(t)
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  const again = await finish(jobs, studio.addUrl({ url: 'https://b23.tv/abc', skipKnown: true }))
  assert.deepEqual([again.known, again.material.id], [true, material.id])
  assert.equal((await studio.listMaterials()).length, 1)
  await finish(jobs, studio.addUrl({ url: PAGE }))
  assert.equal((await studio.listMaterials()).length, 2, 'one page asked for by itself is read again, as before')
})

test('a transcript goes behind the words the page had, is described by the model, and can be replaced', async t => {
  const { store, jobs, studio, calls, originals } = await setup(t)
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  await store.updateJson(store.paths.material(material.id), null, meta => ({ ...meta, digest: { overview: '旧的' } }))
  const first = (await finish(jobs, studio.addTranscript({ id: material.id, name: '字幕.srt', base64: Buffer.from(SRT).toString('base64') }))).material
  assert.deepEqual(first.brief.topics, ['限定词'])
  assert.equal(first.digest, undefined, 'a digest of the old text goes with it')
  assert.deepEqual({ ...first.transcript, addedAt: null }, { after: 1, chars: 28, seconds: 260, name: '字幕.srt', addedAt: null })
  assert.equal(calls.length, 1)
  assert.match(calls[0], /4:10–4:20/u)
  let chunks = await store.readJson(store.paths.materialChunks(material.id))
  assert.deepEqual(chunks.map(chunk => [chunk.id, chunk.section, chunk.text]), [['c1', 'www.bilibili.com', '一键三连！资料请加群'], ['c2', '0:01–0:09', '做选择题先看时间 再看题干里的限定词'], ['c3', '4:10–4:20', '结论片面的选项要排除']])
  assert.equal(first.chars, chunks.reduce((sum, chunk) => sum + chunk.text.length, 0))

  const places = await originals.places({ id: material.id })
  assert.deepEqual([places.unit, places.count, places.titles], ['section', 3, ['www.bilibili.com', '0:01–0:09', '4:10–4:20']])
  assert.equal(places.about, 1, 'the first place is what the page says about the video')
  assert.equal((await originals.placeText({ id: material.id, place: 3 })).text, '结论片面的选项要排除')
  const { results } = await studio.searchMaterials({ query: '结论片面' })
  assert.deepEqual([results[0].time, results[0].chunk], ['4:10–4:20', 3])

  const second = (await finish(jobs, studio.addTranscript({ id: material.id, text: '换成粘贴的一份，没有时间。' }))).material
  assert.deepEqual([second.transcript.seconds, second.transcript.name, second.transcript.after], [null, null, 1])
  chunks = await store.readJson(store.paths.materialChunks(material.id))
  assert.deepEqual(chunks.map(chunk => chunk.text), ['一键三连！资料请加群', '换成粘贴的一份，没有时间。'], 'the first one is gone, the intro stays')
})

test('a transcript that cannot be used changes nothing', async t => {
  const { store, jobs, studio } = await setup(t)
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  const before = await store.readJson(store.paths.material(material.id))
  await assert.rejects(finish(jobs, studio.addTranscript({ id: material.id, text: '  \n ' })), error => error.code === 'transcript-empty')
  await assert.rejects(finish(jobs, studio.addTranscript({ id: material.id, name: 'a.pdf', base64: 'JVBERi0=' })), error => error.code === 'transcript-type')
  assert.throws(() => studio.addTranscript({ id: material.id }), error => error.code === 'invalid')
  assert.throws(() => studio.addTranscript({ id: material.id, text: '字'.repeat(1_000_001) }), error => error.code === 'transcript-too-long')
  assert.deepEqual(await store.readJson(store.paths.material(material.id)), before)
  await assert.rejects(finish(jobs, studio.addTranscript({ id: 'mat_missing001', text: '有字' })), error => error.code === 'not-found')
  const other = (await finish(jobs, studio.upload({ name: '讲义.md', bytes: Buffer.from('# 讲义\n正文') }))).material
  await assert.rejects(finish(jobs, studio.addTranscript({ id: other.id, text: '有字' })), error => error.code === 'invalid', 'only a video takes one')
})

test('a video deleted while its transcript is read is not written back', async t => {
  let release
  const { store, jobs, studio } = await setup(t, { brief: () => new Promise(resolve => { release = () => resolve({ summary: 'x', topics: [] }) }) })
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  const job = studio.addTranscript({ id: material.id, name: '字幕.srt', base64: Buffer.from(SRT).toString('base64') })
  for (let tries = 0; !release && tries < 500; tries += 1) await wait(2)
  assert.ok(release, 'the model was asked')
  await studio.removeMaterial({ id: material.id })
  release()
  await assert.rejects(finish(jobs, job), error => error.code === 'not-found')
  assert.equal(await store.readJson(store.paths.materialChunks(material.id), null), null)
  assert.deepEqual(await studio.listMaterials(), [])
})

test('nothing is made from a video nobody has heard; beside others it is left out by name', async t => {
  const { store, jobs, studio } = await setup(t, { brief: call => (/cheat sheet/iu.test(call.user) ? { title: '表', sections: [{ title: '一', items: [{ kind: 'fact', title: '限定词', text: '先看限定词' }] }] } : { summary: 's', topics: [] }) })
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  for (const make of [studio.makeSheet, studio.makeNotes, studio.makeCards, studio.makeQuiz]) await assert.rejects(finish(jobs, make({ materialIds: [material.id] })), error => error.code === 'video-intro-only')
  await assert.rejects(finish(jobs, studio.digest({ id: material.id })), error => error.code === 'video-intro-only')
  const notes = (await finish(jobs, studio.upload({ name: '讲义.md', bytes: Buffer.from('# 讲义\n先看限定词，再排除。') }))).material
  const made = await finish(jobs, studio.makeSheet({ materialIds: [material.id, notes.id] }))
  assert.deepEqual([made.leftOut, made.item.materialIds], [['选择题技巧·错误类型8'], [notes.id]])
  // Saved by an older version, which let the model guess from the intro.
  await store.writeJson(store.paths.material('mat_older00001'), { id: 'mat_older00001', title: '旧视频_哔哩哔哩_bilibili', kind: 'url', url: 'https://www.bilibili.com/video/BV1old/', chars: 9, brief: { summary: '本视频讲解了八种错误类型', topics: ['错误类型'] }, createdAt: new Date().toISOString() })
  await store.writeJson(store.paths.materialChunks('mat_older00001'), [{ id: 'c1', section: 'www.bilibili.com', text: '推荐视频一 推荐视频二' }])
  await assert.rejects(finish(jobs, studio.makeNotes({ materialIds: ['mat_older00001'] })), error => error.code === 'video-intro-only')
  assert.equal(materialTopics(await store.readJson(store.paths.material('mat_older00001'))), '')
})

test('a short is not made from a video link, told before or after it is opened', async t => {
  const { jobs, studio, pages, calls } = await setup(t)
  assert.throws(() => studio.makeShort({ url: PAGE }), error => error.code === 'video-link')
  pages.set('https://school.example/v', videoHtml())
  await assert.rejects(finish(jobs, studio.makeShort({ url: 'https://school.example/v' })), error => error.code === 'video-link')
  assert.equal(calls.length, 0)
})

const intro = { id: 'mat_intro00001', title: '错误类型8', kind: 'url', url: PAGE, video: { seconds: 479 }, brief: null }
const introChunks = [{ id: 'c1', section: 'www.bilibili.com', text: '一键三连！结论片面的题' }]
const said = { ...intro, id: 'mat_said000001', title: '错误类型9', transcript: { after: 1, chars: 28, seconds: 260 }, brief: { summary: '讲排除法', topics: ['排除法'] } }
const saidChunks = [{ id: 'c1', section: 'www.bilibili.com', text: '求关注' }, { id: 'c2', at: 1, to: 9, section: '0:01–0:09', part: 1, text: '做选择题先看时间' }, { id: 'c3', at: 250, to: 260, section: '4:10–4:20', part: 1, text: '结论片面的选项要排除' }]
const book = { id: 'mat_book000001', title: '课本', kind: 'markdown', brief: { summary: '讲分封制', topics: [] } }
const bookChunks = [{ id: 'c1', section: '第一课', text: '结论片面是常见错误。' }]

test('the teacher is told what was not heard, once, and that times are times', () => {
  const both = materialPassages([{ meta: intro, chunks: introChunks }, { meta: { ...intro, id: 'mat_intro00002', title: '错误类型7' }, chunks: introChunks }, { meta: said, chunks: saidChunks }, { meta: book, chunks: bookChunks }], { query: '结论片面的选项' })
  assert.equal(both.text.split('You do not know what is said in these videos').length, 2, 'said once for all of them')
  assert.match(both.text, /web pages of videos: "错误类型8", "错误类型7"\./u)
  assert.equal(both.text.split('is a time in a video or recording').length, 2)
  assert.match(both.text, /<<错误类型9 · 4:10–4:20>>\n结论片面的选项要排除/u)
  assert.ok(both.text.indexOf('<<课本') < both.text.indexOf('You do not know') && both.text.indexOf('You do not know') < both.text.indexOf('<<错误类型8'), 'the videos nobody heard come last, behind what is said of them')
  assert.equal(materialPassages([{ meta: book, chunks: bookChunks }], { query: '结论片面' }).text, '<<课本 · 第一课>>\n结论片面是常见错误。', 'nothing is added for other materials')
  const only = materialPassages([{ meta: intro, chunks: introChunks }], { query: '这个视频讲了什么方法' })
  assert.equal(only.sampled, true)
  assert.match(only.text, /You do not know what is said/u)
  assert.equal(passageText([{ meta: said, passages: [] }]), '')
  // Asked about one nobody heard, while only another one has words that fit.
  const aside = materialPassages([{ meta: { ...intro, title: '因果倒置怎么看' }, chunks: [{ id: 'c1', section: 'www.bilibili.com', text: '收藏起来慢慢看' }] }, { meta: said, chunks: saidChunks }], { query: '结论片面的选项要排除吗' })
  assert.match(aside.text, /<<错误类型9 · 4:10–4:20>>/u)
  assert.match(aside.text, /web pages of videos: "因果倒置怎么看"\. .*never take what another material says for what they say/u, 'it is known of all the same')
  assert.deepEqual(aside.passages.map(chunk => chunk.source), ['错误类型9'])
})

test('a course is designed knowing what each video is', () => {
  const summary = materialsSummary([{ meta: { ...intro, brief: { summary: '本视频讲解八种错误', topics: ['错误类型'] } }, chunks: introChunks }, { meta: said, chunks: saidChunks }, { meta: { id: 'mat_x', title: '录音', kind: 'subtitles', brief: null }, chunks: [] }, { meta: book, chunks: bookChunks }], { refs: true })
  assert.match(summary, /\[M1\] 错误类型8 \(the web page of a video, 7:59 long: only its title and the few words about it were read, not what is said in the video\)\n {2}Words about it: 一键三连！结论片面的题/u)
  assert.doesNotMatch(summary, /本视频讲解八种错误/u, 'what an older version had the model guess is not passed on')
  assert.match(summary, /\[M2\] 错误类型9 \(transcript of a video, 7:59 long\)\n {2}讲排除法/u)
  assert.match(summary, /\[M3\] 录音 \(transcript of a video or a talk\)/u)
  assert.match(summary, /\[M4\] 课本 \(markdown\)/u)
})

test('research reads no video pages, and goes on to the next result instead', async () => {
  const opened = []
  const research = createResearch({
    getWeb: () => ({ search: async () => ({ sources: [] }) }),
    llm: {},
    fetchImpl: async url => {
      opened.push(url.href)
      return page(url.hostname === 'school.example' ? videoHtml() : '<html><head><title>大纲</title></head><body><article><p>第一章 分封制。第二章 郡县制。</p></article></body></html>')()
    },
  })
  const read = await research.pages({ sources: [{ url: PAGE, title: '课程大纲视频' }, { url: 'https://school.example/v', title: '目录' }, { url: 'https://a.example/1', title: '教学大纲' }], count: 2 })
  assert.deepEqual(opened, ['https://school.example/v', 'https://a.example/1'])
  assert.deepEqual(read.map(entry => entry.url), ['https://a.example/1'])
})

test('the browser can add a transcript and import without repeating', async t => {
  const { jobs, studio } = await setup(t)
  const routes = createRoutes({ studio, jobs, folders: {}, courses: {}, lessons: {}, learner: {}, exams: {}, pictures: {}, originals: {}, prefs: {}, research: {} })
  const call = async (endpoint, payload) => {
    const answer = await routes[endpoint](payload)
    return answer.job ? finish(jobs, answer.job) : answer
  }
  const { material } = await call('material/url', { url: PAGE })
  assert.equal((await call('material/url', { url: PAGE, skipKnown: true })).known, true)
  assert.equal((await call('material/transcript', { id: material.id, text: '粘贴的文字稿' })).material.transcript.chars, 6)
  await assert.rejects(async () => call('material/transcript', { id: '../x', text: '有字' }), error => error.code === 'invalid')
})

test('a video material read back by a course holds its transcript', async t => {
  const { store, jobs, studio } = await setup(t)
  const { material } = await finish(jobs, studio.addUrl({ url: PAGE }))
  await finish(jobs, studio.addTranscript({ id: material.id, name: '字幕.srt', base64: Buffer.from(SRT).toString('base64') }))
  const [read] = await readMaterials(store, [material.id])
  const found = materialPassages([read], { query: '题干里的限定词怎么看', maxChars: 8000 })
  assert.match(found.text, /<<选择题技巧·错误类型8 · 0:01–0:09>>/u)
  assert.doesNotMatch(found.text, /You do not know what is said/u)
})
