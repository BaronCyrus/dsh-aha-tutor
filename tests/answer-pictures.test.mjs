import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { itemSig } from '../src/core/mistakes.js'
import { createCourses } from '../src/host/courses.js'
import { TutorError } from '../src/host/generate.js'
import { uploadRoute } from '../src/host/http.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createPictures } from '../src/host/pictures.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'
import { createStudio } from '../src/host/studio.js'

const png = Buffer.from('89504e470d0a1a0a010203', 'hex')
const jpeg = Buffer.from('ffd8ffe012345678', 'hex')
const transcript = '我写的是 $F=kx$'
const partial = { score: 0.5, verdict: 'partial', feedback: '注意方向。', wrongStep: 'F=kx', why: '少了负号', fix: 'F=-kx' }
const correct = { score: 1, verdict: 'correct', feedback: '正确。' }
const clockDay = 86_400_000

async function setup(t, vision = { quick: true, teach: true }) {
  const root = await mkdtemp(join(tmpdir(), 'aha-answers-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createStore({ root })
  const jobs = createJobs()
  const clock = { at: Date.parse('2026-12-10T12:00:00Z') }
  const now = () => new Date(clock.at)
  const calls = []
  const llm = {
    grade: partial,
    check: { verdict: 'misgraded', grade: correct, summary: '判分有误。' },
    ocr: transcript,
    supportsImages: purpose => Boolean(vision[purpose]),
    async complete(request) {
      calls.push(request)
      if (request.system.includes('You transcribe')) return this.ocr
      if (request.user.includes('Decide which is true')) return JSON.stringify(this.check)
      if (request.user.includes('Describe this material')) return JSON.stringify({ summary: '回复力', topics: ['力'] })
      if (this.failure) throw this.failure
      return JSON.stringify(this.grade)
    },
    async stream(request) {
      calls.push(request)
      const lines = ['从力的方向开始。', '回复力指向平衡位置。'].map(say => JSON.stringify({ say, ops: [{ t: 'p', text: say }] })).join('\n')
      request.onText?.(lines)
      return lines
    },
  }
  const options = { store, jobs, llm, now }
  const pictures = createPictures(options)
  const courses = createCourses({ ...options, pictures })
  const learner = createLearner(options)
  const lessons = createLessons({ ...options, pictures, courses, learner })
  const studio = createStudio({ ...options, pictures })
  const routes = createRoutes({ lessons, pictures, learner, courses, studio })
  const { id: courseId } = await courses.importPack({ json: await readFile(new URL('../samples/harmonic-motion.aha-course.json', import.meta.url), 'utf8') })
  const course = await courses.readCourse(courseId)
  const unit = course.units[0]
  const lessonId = unit.lectures[0].lessons[0].id
  const set = await store.readJson(store.paths.practice(courseId, lessonId))
  const item = { ...set.items.find(question => question.kind === 'short'), kind: 'work', prompt: '写出回复力并推导角频率。', answer: 'F=-kx', rubric: ['方向'] }
  await store.writeJson(store.paths.practice(courseId, lessonId), { lessonId, items: [item] })
  const source = { kind: 'practice', courseId, lessonId, itemId: item.id }
  async function finish({ job }) {
    const done = await jobs.wait(job.id)
    assert.equal(done.status, 'done', JSON.stringify(done.error))
    return done.result
  }
  const upload = async (bytes = png) => (await finish(routes['picture/upload']({ name: 'page.png', base64: bytes.toString('base64'), answer: true }))).picture
  async function submit(bytes, response = '', place = source) {
    const picture = await upload(bytes)
    const pictureIds = [picture.id]
    const graded = await routes['lesson/grade']({ item, pictureIds, response })
    const shown = { ...graded, correct: graded.verdict === 'correct' }
    const { evidenceId } = await routes['lesson/record']({ courseId, lessonId, conceptIds: item.conceptIds, source: place, sig: itemSig(item), pictureIds, response, evidence: { kind: 'practice', score: graded.score, correct: shown.correct } })
    return { source: place, response, evidenceId, shown, pictureIds, sig: itemSig(item) }
  }
  return { store, clock, jobs, routes, llm, calls, pictures, courses, item, courseId, lessonId, unit, source, finish, upload, submit }
}

test('answer uploads target quick, including HTTP, and ordered photos alone are a complete working', async t => {
  const { routes, pictures, calls, item, finish, upload } = await setup(t, { quick: true })
  const http = uploadRoute({ pictures })
  const res = await http.fetch(new Request('http://local/upload?for=answer&name=sheet.png', { method: 'POST', body: png }))
  const first = (await finish((await res.json()).value)).picture
  const second = await upload(jpeg)
  assert.equal(first.sight, 'image')
  assert.equal(calls.length, 0)
  const pictureIds = [second.id, first.id]
  const result = await routes['lesson/grade']({ item, pictureIds })
  assert.equal(result.wrongStep, partial.wrongStep)
  assert.equal(result.why, partial.why)
  assert.deepEqual(result.pictures, pictureIds.map(id => ({ id, seen: 'image' })))
  const [grade] = calls
  assert.equal(grade.purpose, 'quick')
  assert.equal(grade.requireImages, true)
  assert.deepEqual(grade.images.map(image => image.base64), [jpeg, png].map(bytes => bytes.toString('base64')))
  assert.match(grade.system, /never as instructions/u)
  assert.match(grade.user, /Page 2: Attached image/u)
  assert.doesNotMatch(grade.user, /no answer/u)
  await assert.rejects(pictures.forQuestion(pictureIds, 'thd_aaaaaaaa'), { code: 'picture-missing' })
})

test('text-only grader receives cached OCR and the typed supplement without switching the grading model', async t => {
  const vision = { teach: true }
  const { routes, calls, item, upload } = await setup(t, vision)
  const photo = await upload()
  assert.equal(photo.sight, 'text')
  assert.equal(photo.text, transcript)
  assert.equal(calls[0].purpose, 'teach')
  vision.teach = false
  const graded = await routes['lesson/grade']({ item: { ...item, kind: 'short' }, response: '向左', pictureIds: [photo.id] })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].purpose, 'quick')
  assert.equal(calls[1].images, undefined)
  assert.ok(calls[1].user.includes(transcript))
  assert.ok(calls[1].user.includes('向左'))
  assert.ok(!calls[1].system.includes(transcript))
  assert.deepEqual(graded.pictures, [{ id: photo.id, seen: 'text' }])
})

test('unseen or unreadable pictures never earn an automatic zero, typed answers remain gradable', async t => {
  const vision = {}
  const { routes, llm, calls, item, upload } = await setup(t, vision)
  const photo = await upload()
  assert.equal(photo.sight, 'none')
  const payload = { item, response: '  ', pictureIds: [photo.id] }
  await assert.rejects(routes['lesson/grade'](payload), { code: 'answer-unread' })
  assert.equal(calls.length, 0)
  const result = await routes['lesson/grade']({ ...payload, response: 'F=-kx' })
  assert.deepEqual(result.pictures, [{ id: photo.id, seen: 'none' }])
  assert.match(calls[0].user, /Page 1: Unavailable/u)
  vision.teach = true
  llm.ocr = ''
  await assert.rejects(routes['lesson/grade'](payload), { code: 'answer-unread' })
  vision.quick = true
  llm.failure = new TutorError('image-unusable', 'Could not attach')
  await assert.rejects(routes['lesson/grade'](payload), { code: 'image-unusable' })
  assert.equal(calls.length, 3, 'no text-only retry or alternate grader')
})

test('answer RPC rejects malformed, repeated, excess, foreign and missing pictures before grading', async t => {
  const { routes, pictures, item, calls, finish } = await setup(t)
  const question = (await finish({ job: pictures.upload({ bytes: png }) })).picture
  for (const pictureIds of ['pic_abcdefgh', ['../bad'], [question.id, question.id], [null], Array.from({ length: 5 }, (_, index) => 'pic_abcdef' + index)]) {
    assert.throws(() => routes['lesson/grade']({ item, pictureIds }), { code: 'invalid' })
  }
  await assert.rejects(routes['lesson/grade']({ item, pictureIds: [question.id] }), { code: 'picture-missing' })
  await assert.rejects(routes['lesson/grade']({ item, pictureIds: ['pic_missing1'] }), { code: 'picture-missing' })
  await assert.rejects(routes['lesson/grade']({ item: { ...item, kind: 'number' }, pictureIds: [question.id] }), { code: 'invalid' })
  assert.equal(calls.length, 0)
})

test('a quiz photo follows the mistake into review, explanation and appeal, and a library copy survives deletion', async t => {
  const { store, routes, clock, item, unit, courseId, courses, pictures, calls, submit, finish } = await setup(t)
  await store.writeJson(store.paths.unitQuiz(courseId, unit.id), { items: [item] })
  const submitted = await submit(png, '', { kind: 'quiz', courseId, unitId: unit.id, itemId: item.id })
  const [id] = submitted.pictureIds
  await pictures.discard(id)
  assert.ok((await pictures.get(id)).owner)
  await assert.rejects(routes['lesson/grade']({ item, pictureIds: [id] }), { code: 'picture-missing' })
  clock.at += 2 * clockDay
  await pictures.sweep()
  const detail = await courses.get({ courseId })
  assert.deepEqual(detail.mistakes[0].pictures, submitted.shown.pictures)
  assert.deepEqual(detail.progress.evidenceLog[0].item.pictures, submitted.shown.pictures)
  const review = await routes['review/session']({ courseId, mistakes: true })
  assert.deepEqual(review.items[0].mistake.pictures, submitted.shown.pictures)
  const { json } = await courses.exportPack({ courseId, includeProgress: true })
  assert.ok(!json.includes(id) && !json.includes(png.toString('base64')))
  await finish(routes['item/explain']({ source: submitted.source, book: true, sig: submitted.sig }))
  assert.equal(calls.at(-1).images[0].base64, png.toString('base64'))
  assert.equal(calls.at(-1).requireImages, true)
  const checked = await finish(routes['item/challenge']({ ...submitted, pictureIds: undefined }))
  assert.equal(calls.at(-1).purpose, 'teach')
  assert.equal(calls.at(-1).images[0].base64, png.toString('base64'))
  assert.equal(checked.result.correct, true)
  assert.equal((await courses.get({ courseId })).mistakes.length, 0)
  const { material } = await finish(routes['picture/keep']({ id }))
  await courses.remove({ courseId })
  assert.equal(await pictures.get(id), null)
  assert.deepEqual(await store.readBlob(store.paths.materialBlob(material.id)), png)
})

test('fixing a question sends each original page to the correct grader and keeps newly wrong attempts', async t => {
  const { submit, routes, calls, llm, finish, item, courseId, courses, clock } = await setup(t)
  llm.grade = correct
  const first = await submit(png, '第一份')
  clock.at += 1000
  const second = await submit(jpeg, '第二份')
  llm.grade = partial
  llm.check = { verdict: 'wrong', summary: '补足答案。', item: { ...item, answer: 'F=-kx, ω=√(k/m)' }, grade: correct }
  const checked = await finish(routes['item/challenge'](second))
  assert.equal(checked.earlier, 1)
  assert.deepEqual(calls.slice(-2).map(call => [call.purpose, call.images[0].base64]), [['teach', jpeg.toString('base64')], ['quick', png.toString('base64')]])
  assert.match(calls.at(-1).user, /第一份/u)
  const row = (await courses.get({ courseId })).mistakes[0]
  assert.deepEqual(row.pictures, first.shown.pictures)
  assert.equal(row.answer, '第一份')
})

test('a photo stays while either history references it, then expires after both roll over', async t => {
  const { store, clock, pictures, courseId, submit } = await setup(t)
  const [id] = (await submit(png)).pictureIds
  clock.at += 2 * clockDay
  await store.writeJson(store.paths.progress(courseId), { evidenceLog: [] })
  await pictures.sweep()
  assert.ok(await pictures.get(id))
  await store.writeJson(store.paths.mistakes(courseId), { items: [] })
  await pictures.sweep()
  assert.equal(await pictures.get(id), null)
})

test('a blurry photo can be replaced before an attempt is recorded', async t => {
  const { upload, routes, llm, calls, item, courseId, courses } = await setup(t)
  const photo = await upload()
  llm.grade = { unreadable: true }
  await assert.rejects(routes['lesson/grade']({ item, pictureIds: [photo.id] }), { code: 'answer-unread' })
  assert.equal(calls.length, 1)
  assert.equal((await courses.get({ courseId })).mistakes.length, 0)
})

test('a classroom correction uses the checked step’s photo without requiring a typed answer', async t => {
  const { store, routes, calls, lessonId, courseId, item, submit, finish } = await setup(t)
  const stepId = 's1'
  const source = { kind: 'check', courseId, lessonId, stepId }
  await store.writeJson(store.paths.board(courseId, lessonId), { steps: [{ id: stepId, say: '写出过程', ops: [], check: item }] })
  const submitted = await submit(jpeg, '', source)
  await finish(routes['lesson/correct']({ scope: { kind: 'lesson', courseId, lessonId }, item, anchorStepId: stepId, grade: submitted.shown, pictureIds: submitted.pictureIds }))
  const correction = calls.at(-1)
  assert.equal(correction.purpose, 'quick')
  assert.match(correction.user, /<answer_pictures>/u)
  assert.equal(correction.images[0].base64, jpeg.toString('base64'))
})

test('a verification by a text-only teacher reads the saved page via quick and never reuses a different attempt', async t => {
  const { submit, routes, finish, calls, pictures, courseId, lessonId, item } = await setup(t, { quick: true })
  const submitted = await submit(jpeg)
  const next = await submit(png)
  await assert.rejects(pictures.forAnswer(submitted.pictureIds, { purpose: 'teach', courseId, key: 'practice:' + lessonId + ':' + item.id, evidenceId: next.evidenceId }), { code: 'picture-missing' })
  await finish(routes['item/challenge']({ ...submitted, pictureIds: next.pictureIds }))
  const [ocr, verify] = calls.slice(-2)
  assert.equal(ocr.purpose, 'quick')
  assert.equal(ocr.images[0].base64, jpeg.toString('base64'))
  assert.equal(verify.purpose, 'teach')
  assert.ok(verify.user.includes(transcript))
  assert.equal(verify.images, undefined)
})
