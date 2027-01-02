// The real host of papers to learn from, over a folder of its own and a model
// that answers by what it is asked. The readings are the real ones beside this
// file (math-1-2.jsonl, …), from DeepSeek-V4.1-Flash on 2027-01-02.

import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { flattenLessons } from '../../../src/core/course-model.js'
import { createCourses } from '../../../src/host/courses.js'
import { createFiling } from '../../../src/host/filing.js'
import { createJobs } from '../../../src/host/jobs.js'
import { createLearner } from '../../../src/host/learner.js'
import { createLessons } from '../../../src/host/lessons.js'
import { createMistakes } from '../../../src/host/mistakes.js'
import { createStore } from '../../../src/host/store.js'
import { createPaperShelf } from '../../../src/host/test-paper-shelf.js'
import { createTestPapers } from '../../../src/host/test-papers.js'

export const fixture = name => readFileSync(new URL(`${name}.jsonl`, import.meta.url), 'utf8')
export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')
export const PDF = 'mat_mathpdf001'
export const PHOTO = 'mat_photo00001'
export const NOTES = 'mat_answers001'

// The ids a prompt of keys asks for: [{ id, number }].
export const askedIn = user => [...user.matchAll(/^id (q\d+) \(第(\d+)题/gmu)].map(([, id, number]) => ({ id, number }))
export const RIGHT = { 1: 'B', 2: 'B', 3: 'B', 4: 'B', 5: 'C', 6: 'C', 7: ['A', 'B', 'D'], 8: ['A', 'B', 'C'], 9: ['A', 'B', 'C'], 10: -160, 11: 0.5, 12: '通项与和', 13: '过程', 14: '过程', 15: '过程', 16: '过程' }
export const keyFor = ({ id, number }) => ({ id, kind: number === '10' || number === '11' ? 'number' : Number(number) >= 13 ? 'work' : Number(number) === 12 ? 'short' : Number(number) >= 7 ? 'multi' : 'choice', answer: RIGHT[number], explanation: `第${number}题的讲解`, hints: [`第${number}题的提示`], rubric: ['要点'], difficulty: 2 })
export const IDEAS = { subject: '数学', ideas: [
  { name: '集合的运算', questions: [1] }, { name: '复数的运算与模', questions: [2] }, { name: '导数与函数的单调性', module: '导数', questions: [3, 16] }, { name: '向量', questions: [4] }, { name: '排列组合', questions: [5] }, { name: '三角函数的图象', questions: [6] },
  { name: '不等式的性质', questions: [7] }, { name: '三次函数', questions: [8] }, { name: '立体几何', questions: [9, 14] }, { name: '二项式定理', questions: [10] }, { name: '三角恒等变换', questions: [11] }, { name: '数列', questions: [12] }, { name: '解三角形', questions: [13] }, { name: '独立性检验', questions: [15] }, { name: '恒成立问题', questions: [16] },
], asks: [{ q: 3, task: '求多项式与指数函数之积的单调递减区间' }, { q: 16, task: '讨论含参函数的单调性，并求参数使不等式恒成立的范围' }] }
export const VARIANTS = { items: [1, 2, 3].map(n => ({ kind: 'choice', prompt: `变式${n}`, options: ['对的', '错一', '错二', '错三'], answer: 0, hints: ['想想'], explanation: '因为', difficulty: 2 })) }

// What the model says, by what it is asked. said: replaces an answer.
export function answers(said = {}) {
  return request => {
    const { system, user } = request
    const pick = (name, usual) => (said[name] ? said[name](request, usual) : usual())
    if (/transcribe exam papers/u.test(system)) return pick('read', () => (/page 3/u.test(user) ? fixture('math-3') : fixture('math-1-2')))
    if (/List the ideas a learner has to have/u.test(user)) return pick('ideas', () => IDEAS)
    if (/Work out every question/u.test(user)) return pick('keys', () => ({ keys: askedIn(user).map(keyFor) }))
    if (/variants of the question/u.test(user)) return pick('variants', () => VARIANTS)
    if (/Design the course blueprint/u.test(user)) return pick('blueprint', () => ({}))
    return pick('other', () => ({}))
  }
}

export async function setup(t, said) {
  const root = await mkdtemp(join(tmpdir(), 'aha-test-paper-'))
  const store = createStore({ root: join(root, 'data') })
  const real = createJobs()
  const started = []
  const jobs = { ...real, start: (...args) => { const job = real.start(...args); started.push(job.id); return job } }
  // Until nothing is at work any more, in the background either.
  const idle = async () => { for (let at = 0; at < started.length; at += 1) await jobs.wait(started[at]) }
  const calls = []
  let clock = Date.parse('2027-01-02T09:00:00Z')
  const now = () => new Date(clock)
  let reply = answers(said)
  const model = async request => { calls.push(request); const value = await reply(request); return typeof value === 'string' ? value : JSON.stringify(value) }
  const llm = { sees: true, supportsImages: () => llm.sees, complete: model, stream: async request => { const text = await model(request); request.onText?.(text); return text } }
  const filing = createFiling({ store, llm, jobs })
  const mistakes = createMistakes({ store })
  const learner = createLearner({ store, llm, mistakes, now })
  const courses = createCourses({ store, llm, jobs, mistakes, filing, learner, now })
  const shelf = createPaperShelf({ store, now })
  const lessons = createLessons({ store, llm, jobs, courses, learner, mistakes, testPapers: shelf, now })
  const papers = createTestPapers({ store, llm, jobs, shelf, courses, filing, mistakes, now })
  t.after(async () => { jobs.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }) })
  await store.writeJson(store.paths.material(PDF), { id: PDF, title: '高三数学周测（五）.pdf', kind: 'pdf', pages: 3 })
  await store.writeBlob(store.paths.materialBlob(PDF), Buffer.from('%PDF'))
  await store.writeJson(store.paths.materialChunks(PDF), [{ id: 'c1', text: '1. 已知集合', page: 1 }])
  await store.writeJson(store.paths.material(PHOTO), { id: PHOTO, title: '卷子照片', kind: 'image' })
  await store.writeJson(store.paths.material(NOTES), { id: NOTES, title: '答案', kind: 'text', filing: { subject: 'history', genre: 'notes', own: ['subject'] } })
  await store.writeJson(store.paths.materialChunks(NOTES), [{ id: 'c1', text: '答案：1. A 2. B' }])
  const wait = async started => {
    const job = await jobs.wait(started.id)
    if (job.status !== 'done') throw Object.assign(new Error(job.error?.message), { code: job.error?.code })
    return job.result
  }
  const draw = async (paperId, pages = [1, 2, 3], lines = []) => { for (const n of pages) await papers.savePage({ paperId, n, image: JPEG, width: 1200, height: 1700, lines }) }
  // A paper read, with its model calls behind it.
  const readPaper = async () => {
    const { paperId } = await papers.create({ materialIds: [PDF] })
    await draw(paperId)
    await wait(papers.read({ paperId }))
    calls.length = 0
    return paperId
  }
  const ids = async (paperId, ...numbers) => { const paper = await shelf.read(paperId); return numbers.map(number => paper.questions.find(question => question.number === number).id) }
  const round = async options => { const first = await papers.round(options); return first.job ? wait(first.job) : first }
  const states = async (paperId, ...numbers) => { const { paper } = await papers.get({ paperId }); return numbers.map(number => paper.questions.find(question => question.number === number).state) }
  return { store, jobs, idle, calls, llm, courses, shelf, lessons, papers, mistakes, learner, filing, wait, draw, readPaper, ids, round, states, said: next => { reply = answers(next) }, pass: ms => { clock += ms } }
}
export const DAY = 86_400_000

export const lessonOf = (title, concept, numbers, more = {}) => ({ title, summary: '', objectives: ['会做'], concepts: [concept], requires: [], estMinutes: 20, depth: 'application', src: numbers, ...more })
// The reference a prompt gives a question of the paper by.
export const refOf = (user, number) => new RegExp(`\\[(M\\d+\\.\\d+)\\] 第${number}题`, 'u').exec(user)?.[1]

export async function withCourse(t) {
  const context = await setup(t)
  const { papers, readPaper, ids, said, wait, courses, store } = context
  const paperId = await readPaper()
  await papers.mark({ paperId, marks: Object.fromEntries((await ids(paperId, '1', '2', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15')).map(id => [id, 'can'])) })
  said({ blueprint: request => ({ title: '单调性与恒成立', subject: 'math', projects: [{ title: '不该有' }], units: [{ title: '导数', lectures: [{ title: '第一讲', lessons: [lessonOf('看导数的符号', '导数与函数的单调性', [refOf(request.user, 3)]), lessonOf('恒成立问题怎么转化', '恒成立问题', [refOf(request.user, 16)])] }] }] }) })
  const { courseId, job } = await papers.startCourse({ paperId })
  await wait(job)
  const lessonsOf = async () => flattenLessons(await courses.readCourse(courseId)).map(row => row.lesson)
  await store.updateJson(store.paths.course(courseId), null, course => ({ ...course, status: 'ready' }))
  context.calls.length = 0
  return { ...context, paperId, courseId, lessonsOf }
}
