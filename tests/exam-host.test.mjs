import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { findPaperItem } from '../src/core/exam.js'
import { toDay } from '../src/core/planner.js'
import { createCourses } from '../src/host/courses.js'
import { createExams } from '../src/host/exams.js'
import { createJobs } from '../src/host/jobs.js'
import { createLearner } from '../src/host/learner.js'
import { createLessons } from '../src/host/lessons.js'
import { createMistakes } from '../src/host/mistakes.js'
import { createPapers } from '../src/host/papers.js'
import { createPictures } from '../src/host/pictures.js'
import { createResearch } from '../src/host/research.js'
import { createRoutes } from '../src/host/rpc.js'
import { createStore } from '../src/host/store.js'

// Exam prep on the host: an exam's requirements become the structure of
// its paper, mock papers are written to it and checked, the learner's
// attempt is kept with its clock and what they had when time was up, and
// the marking feeds the linked course or the exam's own mistake book.

const STRUCTURE = {
  subject: '数学',
  grade: '八年级',
  minutes: 60,
  sections: [
    { title: '选择题', kind: 'choice', count: 2, points: 3 },
    { title: '多选题', kind: 'multi', count: 1, points: 6 },
    { title: '阅读材料', kind: 'reading', count: 2, points: 2, passages: 1 },
    { title: '解答题', kind: 'work', count: 1, points: 10 },
    { title: '作文', kind: 'essay', count: 1, points: 30 },
  ],
  mix: { easy: 70, medium: 20, hard: 10 },
  rules: { multi: 'proportional', calculator: false },
  topics: [{ name: '加法', weight: 3, conceptIds: ['CONCEPT'] }, { name: '证明', weight: 2 }],
  guessed: ['mix'],
}

const blueprint = {
  title: '加法与证明',
  emoji: '➕',
  summary: '加法和简单证明。',
  level: 'beginner',
  units: [{ title: '加法', lectures: [{ title: '加法', lessons: [{ title: '认识加法', objectives: ['会算加法'], concepts: ['加法'], estMinutes: 10 }] }] }],
  projects: [],
}

const section = (user, label) => user.includes(`<section>\n${label}`)
const between = (user, tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`, 'u').exec(user)?.[1] ?? ''

// A model for exam prep (and the course it may belong to): it keeps every
// prompt, and writes sections, checks and marks the way a test can follow.
// marks and settle, when given, take over marking an open answer and
// grading one its markers were not sure about.
function examLlm({ unified = false, concept = () => null, marks, settle } = {}) {
  const prompts = []
  const answer = request => {
    const { system, user } = request
    prompts.push(user)
    if (settle && system?.includes('were not sure how to grade')) return JSON.stringify(settle(request))
    if (user.includes('multiple-choice questions whose answers')) return JSON.stringify({ questions: [{ prompt: '基础？', options: ['零基础', '学过'] }] })
    if (user.includes('Design the course blueprint')) return JSON.stringify(blueprint)
    if (user.includes('For EACH lesson write')) return JSON.stringify({ lessons: {} })
    if (user.includes('Decide whether this is a unified exam')) return JSON.stringify({ unified, queries: ['2027 北京中考 数学 试卷结构'] })
    if (user.includes("Set out the structure of this exam's paper")) {
      const id = concept()
      return JSON.stringify({ ...STRUCTURE, topics: STRUCTURE.topics.map(({ conceptIds: _ids, ...topic }) => ({ ...topic, ...(id ? { covers: ['1.1.1'] } : {}) })) })
    }
    if (user.includes('Apply the request to the structure')) return JSON.stringify(self.revised ?? { ...STRUCTURE, minutes: 90, guessed: [] })
    if (user.includes('Solve each question yourself, then compare with its key')) {
      if (section(user, '选择题')) return JSON.stringify({ fixes: [{ id: 'c1', problem: '答案标错了', item: { kind: 'choice', prompt: '$1+1=$？', options: ['1', '2', '3', '4'], answer: 1, explanation: '$1+1=2$。' } }, { id: 'c9', item: {} }] })
      return JSON.stringify({ fixes: [] })
    }
    if (user.includes('"awarded":[')) {
      const given = between(user, 'learner_working') || between(user, 'learner_answer')
      const own = marks?.({ ...request, given, again: user.includes('<first_grader>') })
      if (own) return JSON.stringify(own)
      if (user.includes('<question>\n证明')) return JSON.stringify({ awarded: given.includes('交换律') ? [6, 4] : [0, 0], feedback: '看过了。', errorTag: given.includes('交换律') ? '' : '没有思路' })
      return JSON.stringify({ awarded: given.includes('小明') ? [1, 1] : [0, 0], feedback: '看过了。' })
    }
    if (system?.includes('The learner thinks a practice question, its answer key or the grading of their answer is wrong')) {
      return JSON.stringify({ verdict: 'wrong', summary: '题目应当问哪个是 1。', explanation: '改正了。', item: { kind: 'choice', prompt: '下列哪个等于 1？', options: ['1', '2', '3', '4'], answer: 0, explanation: '就是 1。' } })
    }
    if (user.includes('Return {"items":[…]}')) {
      const ids = concept() ? [concept()] : []
      if (section(user, '选择题')) return JSON.stringify({ items: [{ kind: 'choice', prompt: '第 2 题', options: ['1', '2', '3', '4'], answer: 1, difficulty: 2, topic: 't1', conceptIds: ids }, { kind: 'choice', prompt: '$1+1=$？', options: ['1', '2', '3', '4'], answer: 0, difficulty: 1, topic: 't1', conceptIds: ids }] })
      if (section(user, '多选题')) return JSON.stringify({ items: [{ kind: 'multi', prompt: '选出所有偶数（可多选）', options: ['2', '4', '6', '7'], answer: [0, 1, 2], topic: 't1', conceptIds: ids }] })
      if (section(user, '阅读材料')) return JSON.stringify({ items: [{ kind: 'group', stem: '材料：小明有 3 个苹果。', topic: 't1', parts: [{ kind: 'choice', prompt: '小明有几个苹果？', options: ['3', '4'], answer: 0 }, { kind: 'short', prompt: '概括材料。', answer: '小明有苹果。', scoring: [{ text: '说出小明', points: 1 }, { text: '说出苹果', points: 1 }] }] }] })
      if (section(user, '解答题')) return JSON.stringify({ items: [{ kind: 'work', prompt: '证明 $a+b=b+a$。', answer: '由交换律，证毕。', scoring: [{ text: '用交换律', points: 6 }, { text: '结论', points: 4 }], topic: 't2', conceptIds: ids }] })
    }
    return '{}'
  }
  const self = {
    // What a request to change the structure is answered with, when set.
    revised: null,
    prompts,
    asked: marker => prompts.filter(user => user.includes(marker)),
    supportsImages: () => false,
    async complete(request) { return answer(request) },
    async stream(request) {
      const full = answer(request)
      for (const piece of full.match(/[\s\S]{1,31}/gu) ?? []) request.onText(piece)
      return full
    },
  }
  return self
}

async function finish(jobs, started) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const job = jobs.get(started.id)
    if (job.status !== 'running') {
      if (job.status !== 'done') throw Object.assign(new Error(`job ${job.kind} ${job.status}: ${job.error?.message}`), { code: job.error?.code })
      return job.result
    }
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error('job timed out')
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])

async function withExam({ unified = false, course: withCourse = false, web, fetchImpl, examIn = 10, model, marks, settle } = {}, run) {
  const root = await mkdtemp(join(tmpdir(), 'aha-exam-'))
  const jobs = createJobs()
  try {
    const store = createStore({ root: join(root, 'data') })
    let conceptId = null
    const llm = model ?? examLlm({ unified, concept: () => conceptId, marks, settle })
    const mistakes = createMistakes({ store })
    let exams = null
    const learner = createLearner({ store, llm, mistakes, examInfo: () => exams.planInfo(), examRemoved: change => exams.removed(change) })
    // Pictures age as the test says (see later()).
    let shift = 0
    const pictures = createPictures({ store, llm, jobs, now: () => new Date(Date.now() + shift) })
    const research = createResearch({ getWeb: () => web, llm, fetchImpl })
    const courses = createCourses({ store, llm, jobs, research, mistakes, pictures })
    const papers = createPapers({ store })
    const lessons = createLessons({ store, llm, jobs, courses, learner: { noteLesson: async () => undefined }, mistakes, pictures, papers })
    exams = createExams({ store, llm, jobs, courses, lessons, pictures, research, mistakes, papers })
    let course = null
    if (withCourse) {
      const { courseId } = await finish(jobs, courses.startCraft({ goal: '加法' }))
      await finish(jobs, courses.submitIntake({ courseId, answers: {} }))
      course = (await finish(jobs, courses.confirm({ courseId }))).course
      conceptId = course.units[0].lectures[0].lessons[0].concepts[0].id
    }
    const today = toDay(new Date())
    const day = toDay(new Date(Date.now() + examIn * 24 * 60 * 60_000))
    const { exams: list } = await learner.addExam({ title: '期末考试', day, courseId: course?.id })
    const later = ms => { shift += ms }
    await run({ store, llm, jobs, exams, learner, lessons, pictures, mistakes, course, conceptId, examId: list[0].id, today, day, later })
  } finally {
    jobs.dispose()
    await rm(root, { recursive: true, force: true })
  }
}

// The option of a question that says `text`.
const optionOf = (item, text) => item.options.find(option => option.text === text).id

async function sitPaper({ exams, jobs, examId }) {
  const made = await finish(jobs, exams.createPaper({ examId }))
  const { paper } = await exams.getPaper({ examId, paperId: made.paperId })
  const q = id => findPaperItem(paper, id).item
  return { paperId: made.paperId, paper, q }
}

test('an exam without a course: requirements, a structure, a checked paper, a timed attempt and its marks', async () => {
  await withExam({}, async ({ store, llm, jobs, exams, learner, pictures, examId, today, day }) => {
    const shown = await exams.saveRequirements({ examId, text: '期末考试：第 1–3 章。\r\n选择题和解答题。', pictureIds: [], materialIds: [], sampleIds: [] })
    assert.equal(shown.requirements.text, '期末考试：第 1–3 章。\n选择题和解答题。')
    assert.equal(shown.structure, null)

    const { structure } = await finish(jobs, exams.structure({ examId }))
    assert.equal(structure.minutes, 60)
    assert.equal(structure.guessed.mix, true)
    assert.equal(llm.asked('Decide whether this is a unified exam').length, 0, 'with requirements, nothing is looked up')
    assert.match(llm.asked("Set out the structure of this exam's paper")[0], /<requirements>\n期末考试：第 1–3 章。/u)

    const { paperId, paper, q } = await sitPaper({ exams, jobs, examId })
    assert.equal(paper.n, 1)
    assert.equal(paper.total, 26)
    assert.equal(paper.fullTotal, 56)
    assert.equal(paper.checked.fixed, 1, 'the checker corrected one key and ignored a fix of a question that does not exist')
    assert.equal(q('q1').prompt, '$1+1=$？', 'easiest first')
    assert.equal(q('q1').answer, optionOf(q('q1'), '2'), 'the corrected key')
    assert.equal(q('q1').points, 3)
    assert.deepEqual(paper.sections.map(entry => [entry.id, entry.unwritten === true]), [['s1', false], ['s2', false], ['s3', false], ['s4', false], ['s5', true]])
    assert.equal(paper.sections[2].entries[0].stem, '材料：小明有 3 个苹果。')
    assert.deepEqual(q('q6').scoring, [{ text: '用交换律', points: 6 }, { text: '结论', points: 4 }])

    // Answers as the learner goes, then time runs out, then one more.
    await exams.saveAttempt({
      examId,
      paperId,
      mode: 'screen',
      clockMs: 30_000,
      answers: {
        q1: { response: optionOf(q('q1'), '2') },
        q2: { response: optionOf(q('q2'), '1'), flagged: true },
        q3: { response: [optionOf(q('q3'), '2'), optionOf(q('q3'), '4')] },
        q4: { response: optionOf(q('q4'), '3') },
        q5: { response: '小明有苹果' },
        q6: { response: '不知道' },
        q99: { response: 'x' },
      },
    })
    await exams.saveAttempt({ examId, paperId, clockMs: 3_600_000, timeUp: true })
    const { attempt: late } = await exams.saveAttempt({ examId, paperId, clockMs: 3_000, answers: { q6: { response: '由交换律可得，证毕。' } } })
    assert.equal(late.clock.ms, 3_600_000, 'the clock never runs back')
    assert.equal(late.timeUp.answers.q6.response, '不知道')
    assert.equal(late.answers.q99, undefined)
    assert.equal(late.answers.q2.flagged, true)

    const { attempt } = await finish(jobs, exams.handIn({ examId, paperId }))
    assert.equal(attempt.score.points, 21)
    assert.equal(attempt.score.max, 26)
    assert.equal(attempt.withinTime.score.points, 11, 'the working written after time was up does not count within time')
    assert.deepEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].map(id => attempt.grades[id].points), [3, 0, 4, 2, 2, 10])
    assert.equal(llm.asked('"awarded":[').length, 3, 'two open answers, and the one changed after time was up marked again')
    await assert.rejects(exams.saveAttempt({ examId, paperId, answers: {} }), { code: 'handed-in' })

    const view = await exams.get({ examId })
    assert.deepEqual(view.papers.map(entry => [entry.n, entry.status, entry.score.points, entry.withinTime]), [[1, 'graded', 21, 11]])
    assert.deepEqual(view.mistakes.map(row => row.source.itemId).sort(), ['q2', 'q3'], 'answers not fully right go to the exam\'s own book')

    // The plan: the paper handed in today fills the first mock slot.
    const plan = await learner.plan({ today })
    const ticked = plan.calendar.find(entry => entry.day === today).items.find(item => item.kind === 'mock')
    assert.deepEqual([ticked.n, ticked.checked, ticked.minutes], [1, 'auto', 60])
    const next = plan.plan.days.flatMap(entry => entry.items.map(item => ({ ...item, day: entry.day }))).filter(item => item.kind === 'mock')
    assert.deepEqual(next.map(item => [item.n, item.day]), [[2, toDay(new Date(new Date(`${day}T00:00:00`).getTime() - 2 * 24 * 60 * 60_000))]])

    // The exam's own mistakes as a round, and an answer in it.
    const round = await exams.mistakeRound({ examId })
    assert.equal(round.items.length, 0, 'due from the day after')
    const [row] = view.mistakes.filter(entry => entry.source.itemId === 'q2')
    await exams.mistakeAnswer({ examId, source: row.source, response: optionOf(q('q2'), '2'), score: 1, correct: true, sig: row.sig })
    const book = await store.readJson(store.paths.examMistakes(examId), null)
    assert.equal(book.items.find(entry => entry.source.itemId === 'q2').attempts.length, 2)

    // One given by mistake, with a photo, is taken back: the book is as it was, and the photo is free again.
    const photo = (await finish(jobs, pictures.upload({ name: 'work.png', bytes: PNG, answer: true }))).picture.id
    const slip = await exams.mistakeAnswer({ examId, source: row.source, response: optionOf(q('q2'), '1'), pictureIds: [photo], score: 0, correct: false, sig: row.sig })
    assert.equal((await store.readJson(store.paths.examMistakes(examId), null)).items.find(entry => entry.source.itemId === 'q2').attempts.length, 3)
    for (let call = 0; call < 2; call += 1) await exams.takeBack({ examId, evidenceId: slip.evidenceId })
    assert.deepEqual(await store.readJson(store.paths.examMistakes(examId), null), book)
    assert.equal((await store.readJson(store.paths.picture(photo), null)).owner, null)
    await assert.rejects(exams.takeBack({ examId: 'exm_nosuchexam', evidenceId: slip.evidenceId }), { code: 'not-found' })

    // Taken off the plan, the exam leaves nothing behind.
    await learner.removeExam({ id: examId })
    assert.equal(await store.exists(store.paths.examDir(examId)), false)
    assert.equal((await pictures.list([])).pictures.length, 0)
  })
})

test('answer photos belong to the exam: kept while an answer uses them, removed with the exam', async () => {
  await withExam({}, async ({ store, jobs, exams, learner, pictures, examId, later }) => {
    await exams.saveRequirements({ examId, text: '期末', pictureIds: [], materialIds: [], sampleIds: [] })
    await finish(jobs, exams.structure({ examId }))
    const { paperId } = await sitPaper({ exams, jobs, examId })
    const upload = async () => (await finish(jobs, pictures.upload({ name: 'work.png', bytes: PNG, answer: true }))).picture.id
    const kept = await upload()
    const dropped = await upload()
    await assert.rejects(exams.saveAttempt({ examId, paperId, answers: { q1: { response: 'a', pictures: [kept] } } }), { code: 'invalid' }, 'a question with a key takes no photos')
    await exams.saveAttempt({ examId, paperId, answers: { q6: { response: '由交换律，证毕。', pictures: [kept, dropped] } } })
    assert.deepEqual((await pictures.get(kept)).owner, { examId, paperId, key: `paper:${paperId}:q6` })
    await assert.rejects(exams.saveAttempt({ examId, paperId, answers: { q5: { response: '小明', pictures: [kept] } } }), { code: 'picture-missing' }, 'a photo put to one question is not taken for another')
    await exams.saveAttempt({ examId, paperId, answers: { q6: { response: '由交换律，证毕。', pictures: [kept] } } })
    later(25 * 60 * 60_000)
    await pictures.sweep()
    assert.ok(await pictures.get(kept), 'an answer still uses it')
    assert.equal(await pictures.get(dropped), null, 'taken off the answer, it goes')
    const { attempt } = await finish(jobs, exams.handIn({ examId, paperId }))
    assert.equal(attempt.grades.q6.points, 10)
    assert.deepEqual(attempt.grades.q6.pictures, [{ id: kept, seen: 'none' }])
    assert.equal((await pictures.get(kept)).graded, 'none')
    await learner.removeExam({ id: examId })
    assert.equal(await pictures.get(kept), null)
    assert.equal(await store.exists(store.paths.examDir(examId)), false)
  })
})

// The proof question's marker cannot tell what 「交换一下」 means.
const ASKS = '你说的“交换一下”是交换什么？'
const askingMarks = looks => ({ purpose, effort, user, given, again }) => {
  if (!given.includes('交换一下')) return null
  looks.push({ purpose, effort: effort ?? null, again, told: between(user, 'first_grader') })
  if (again && given.includes('第二遍')) return { reading: '交换 a 和 b', unsure: '', awarded: [6, 4], feedback: '说清楚了。' }
  if (again && given.includes('出错')) throw new Error('model down')
  return { reading: '两种读法', unsure: ASKS, awarded: [6, 0], feedback: '应该写出交换律。', errorTag: '没说清' }
}

test('an open answer the marker is not sure about counts toward the total, and nowhere else until the teacher checks it', async () => {
  for (const [course, score] of [[true, 1], [true, 0.4], [false, 0.4]]) {
    const looks = []
    const settled = []
    const settle = request => { settled.push(request); return { verdict: 'right', summary: '题目没有错。', explanation: '你说的是交换加数。', grade: { score, verdict: score === 1 ? 'correct' : 'partial', feedback: '按交换加数来判。' } } }
    await withExam({ course, marks: askingMarks(looks), settle }, async ({ store, jobs, exams, lessons, mistakes, course: linked, examId }) => {
      await exams.saveRequirements({ examId, text: '期末考试', pictureIds: [], materialIds: [], sampleIds: [] })
      await finish(jobs, exams.structure({ examId }))
      const { paperId, paper, q } = await sitPaper({ exams, jobs, examId })
      const proof = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].find(id => q(id).kind === 'work')
      const key = `paper:${paperId}:${proof}`
      const kept = async () => (linked
        ? { logged: (await store.readJson(store.paths.progress(linked.id), null))?.evidenceLog?.filter(entry => entry.item?.key === key) ?? [], book: (await mistakes.read(linked.id)).filter(entry => entry.key === key) }
        : { logged: [], book: ((await store.readJson(store.paths.examMistakes(examId), null))?.items ?? []).filter(entry => entry.key === key) })

      await exams.saveAttempt({ examId, paperId, answers: { [proof]: { response: '把它们交换一下就行' } } })
      const { attempt } = await finish(jobs, exams.handIn({ examId, paperId }))
      const grade = attempt.grades[proof]
      assert.deepEqual([grade.points, grade.max, grade.unsure, grade.evidenceId], [6, 10, ASKS, undefined])
      assert.equal(attempt.score.points, 6, 'its points count for now')
      assert.deepEqual(looks, [{ purpose: 'quick', effort: null, again: false, told: '' }, { purpose: 'teach', effort: 'low', again: true, told: ASKS }], 'a second look, thinking')
      assert.deepEqual(await kept(), { logged: [], book: [] })

      const source = { kind: 'paper', examId, paperId, itemId: proof, ...(linked ? { courseId: linked.id } : {}) }
      const result = await finish(jobs, lessons.challengeItem({ source, response: '把它们交换一下就行', shown: { score: 0.6, correct: false, partial: true, unscored: true, doubt: ASKS }, note: '交换两个加数' }))
      assert.match(between(settled[0].user, 'grading'), new RegExp(`No grade was settled.*${ASKS}`, 'u'))
      assert.equal(between(settled[0].user, 'learner_says'), '交换两个加数')
      assert.doesNotMatch(settled[0].user, /misgraded/u)
      assert.deepEqual([result.paper.grade.points, 'unsure' in result.paper.grade, typeof result.paper.grade.evidenceId], [score * 10, false, 'string'])
      const { attempt: after } = await exams.getPaper({ examId, paperId })
      assert.deepEqual(after.grades[proof], result.paper.grade, 'saved with the paper')
      assert.equal(after.score.points, score * 10)
      const { logged, book } = await kept()
      if (linked) assert.deepEqual(logged.map(entry => [entry.evidence.score, entry.evidence.correct, entry.evidence.partial]), [[score, score === 1, score < 1]])
      assert.equal(book.length, score === 1 ? 0 : 1, 'the mistake book takes it when it is not fully right')
      assert.ok(paper.id)
    })
  }
})

test('a mock paper is written and marked with the learner\'s methods for its subject, in the manner they asked for', async () => {
  await withExam({}, async ({ store, llm, jobs, exams, learner, examId }) => {
    const method = (id, title, subject) => ({ id, title, when: '', steps: ['先审题'], subject })
    await store.writeJson(store.paths.methods(), { methods: [method('mth_math0001', '数学五步', 'math'), method('mth_history1', '历史四步', 'history'), method('mth_general1', '通用一步', null)] })
    await learner.saveProfile({ preferences: { style: '错了直接说。' } })
    await exams.saveRequirements({ examId, text: '数学期末', pictureIds: [], materialIds: [], sampleIds: [] })
    await finish(jobs, exams.structure({ examId }))
    // The paper's structure says it is mathematics, which the exam's title does not.
    const saved = await store.readJson(store.paths.exam(examId), null)
    await store.writeJson(store.paths.exam(examId), { ...saved, structure: { ...saved.structure, subject: '数学' } })
    const { paperId, q } = await sitPaper({ exams, jobs, examId })
    for (const user of llm.asked('Spread the questions over the topics')) {
      assert.match(user, /<methods>\n\[1\] 数学五步[\s\S]*\[2\] 通用一步[\s\S]*its explanation and hints go by that method/u)
      assert.doesNotMatch(user, /历史四步/u)
    }
    const proof = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].find(id => q(id).kind === 'work')
    await exams.saveAttempt({ examId, paperId, answers: { [proof]: { response: '不会' } } })
    await finish(jobs, exams.handIn({ examId, paperId }))
    const marked = llm.asked('"awarded":[').at(-1)
    assert.match(marked, /<methods>\n\[1\] 数学五步[\s\S]*They never change the score[\s\S]*<teaching_style>\n错了直接说。/u)
  })
})

test('the second look settles a mark when it can, and the first one stands when it fails', async () => {
  const looks = []
  await withExam({ marks: askingMarks(looks) }, async ({ jobs, exams, examId }) => {
    await exams.saveRequirements({ examId, text: '期末考试', pictureIds: [], materialIds: [], sampleIds: [] })
    await finish(jobs, exams.structure({ examId }))
    for (const [response, expected] of [['交换一下，第二遍能看懂', [10, undefined, 'string']], ['交换一下，出错', [6, ASKS, 'undefined']]]) {
      const { paperId, q } = await sitPaper({ exams, jobs, examId })
      const proof = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].find(id => q(id).kind === 'work')
      await exams.saveAttempt({ examId, paperId, answers: { [proof]: { response } } })
      const { attempt } = await finish(jobs, exams.handIn({ examId, paperId }))
      const grade = attempt.grades[proof]
      assert.deepEqual([grade.points, grade.unsure, typeof grade.evidenceId], expected, response)
    }
  })
})

test('an exam of a course: marks count toward mastery and the course mistake book, and a check of a question fixes the paper\'s marks', async () => {
  await withExam({ course: true }, async ({ store, llm, jobs, exams, lessons, mistakes, course, conceptId, examId }) => {
    await exams.saveRequirements({ examId, text: '期末考试', pictureIds: [], materialIds: [], sampleIds: [] })
    const { structure } = await finish(jobs, exams.structure({ examId }))
    assert.deepEqual([structure.topics[0].conceptIds, structure.mapped], [[conceptId], true])
    const [asked] = llm.asked("Set out the structure of this exam's paper")
    assert.match(asked, /<what_it_covers>\nCourse: 加法与证明\n1 加法\n1\.1 加法\n1\.1\.1 认识加法 \(加法\)\n/u, 'topics point at the parts of the course by number')
    assert.match(asked, /"covers":\["…"\]/u)
    assert.ok(!asked.includes(conceptId), 'and never copy ids')
    assert.deepEqual((await exams.planInfo()).map(entry => [entry.topics.length, entry.mapped]), [[2, true]])
    const { paperId, q } = await sitPaper({ exams, jobs, examId })
    assert.deepEqual(q('q1').conceptIds, [conceptId])
    await exams.saveAttempt({ examId, paperId, answers: { q1: { response: optionOf(q('q1'), '2') }, q2: { response: optionOf(q('q2'), '1') } } })
    const { attempt } = await finish(jobs, exams.handIn({ examId, paperId }))
    assert.equal(attempt.score.points, 3)
    assert.ok(attempt.grades.q2.evidenceId, 'each answer is logged with the course')

    const progress = await store.readJson(store.paths.progress(course.id), null)
    assert.ok(progress.concepts[conceptId], 'the course concept took the answers')
    const logged = progress.evidenceLog.find(entry => entry.item?.key === `paper:${paperId}:q2`)
    assert.ok(logged)
    assert.deepEqual([logged.evidence.question, logged.evidence.itemKind], [logged.item.sig, 'choice'], 'with which question it was, and its kind')
    const book = await mistakes.list(await courses(store, course.id))
    assert.deepEqual(book.filter(row => row.source?.kind === 'paper').map(row => row.source.itemId).sort(), ['q2', 'q3', 'q4', 'q5', 'q6'])
    const view = await exams.get({ examId })
    assert.equal(view.course.id, course.id)
    assert.equal(view.mistakes.length, 5, 'the exam page lists its questions from the course book')

    // 「这题有问题？」 on question 2: the checker fixes it so the answer given is right.
    const source = { kind: 'paper', examId, paperId, itemId: 'q2', courseId: course.id }
    const result = await finish(jobs, lessons.challengeItem({ source, response: optionOf(q('q2'), '1'), shown: { score: 0, correct: false }, evidenceId: attempt.grades.q2.evidenceId }))
    assert.equal(result.verdict, 'wrong')
    assert.equal(result.paper.grade.points, 3)
    assert.equal(result.paper.score.points, 6)
    const { paper: fixed, attempt: after } = await exams.getPaper({ examId, paperId })
    assert.equal(findPaperItem(fixed, 'q2').item.prompt, '下列哪个等于 1？')
    assert.equal(findPaperItem(fixed, 'q2').item.points, 3, 'a fix keeps the paper\'s points')
    assert.equal(after.score.points, 6)

    // 「讲这题」 on a question on a passage starts from its passage.
    await finish(jobs, lessons.explainItem({ source: { kind: 'paper', examId, paperId, itemId: 'q5' }, response: '' })).catch(() => null)
    const explained = llm.prompts.at(-1)
    assert.match(explained, /材料：小明有 3 个苹果。\\n\\n概括材料。/u)

    // Taken off the plan, its questions leave the course book.
    await (await import('../src/host/learner.js')).createLearner({ store, examRemoved: change => exams.removed(change) }).removeExam({ id: examId })
    const left = await mistakes.list(await courses(store, course.id))
    assert.equal(left.filter(row => row.source?.kind === 'paper').length, 0)
  })
})

const courses = async (store, id) => store.readJson(store.paths.course(id), null)

test('a unified exam with no requirements is looked up on the web; a school test is not', async () => {
  const searched = []
  const web = { async search({ query }) { searched.push(query); return { sources: [{ url: 'https://exam.example.org/2027', title: '2027 年考试说明', snippet: '满分 120 分' }] } } }
  const fetchImpl = async () => new Response('<html><head><title>2027 年考试说明</title></head><body><article><h1>2027 年考试说明</h1><p>全卷满分 120 分，考试时间 120 分钟。选择题 10 题，每题 3 分。</p><p>解答题共 6 题。</p></article></body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
  await withExam({ unified: true, web, fetchImpl }, async ({ llm, jobs, exams, examId }) => {
    await finish(jobs, exams.structure({ examId }))
    assert.deepEqual(searched, ['2027 北京中考 数学 试卷结构'])
    const prompt = llm.asked("Set out the structure of this exam's paper")[0]
    assert.match(prompt, /<web_sources>\n2027 年考试说明 \(https:\/\/exam\.example\.org\/2027\)\n[\s\S]*全卷满分 120 分/u)
    const view = await exams.get({ examId })
    assert.deepEqual(view.research.sources, [{ url: 'https://exam.example.org/2027', title: '2027 年考试说明' }])
  })
  await withExam({ unified: false, web }, async ({ jobs, exams, examId }) => {
    searched.length = 0
    await finish(jobs, exams.structure({ examId }))
    assert.deepEqual(searched, [])
    assert.deepEqual((await exams.get({ examId })).research, { skipped: 'not-unified' })
  })
})

test('the learner edits the structure, or asks for a change and sees it first', async () => {
  await withExam({}, async ({ jobs, exams, examId }) => {
    await assert.rejects(finish(jobs, exams.createPaper({ examId })), { code: 'no-structure' })
    await exams.saveRequirements({ examId, text: '期末', pictureIds: [], materialIds: [], sampleIds: [] })
    const { structure } = await finish(jobs, exams.structure({ examId }))
    const edited = await exams.saveStructure({ examId, structure: { ...structure, minutes: 45, level: 'harder' } })
    assert.equal(edited.structure.minutes, 45)
    assert.equal(edited.structure.level, 'harder')
    await assert.rejects(exams.saveStructure({ examId, structure: { sections: [{ kind: 'essay', count: 1, points: 40 }] } }), { code: 'structure-empty' })
    const { proposal } = await finish(jobs, exams.revise({ examId, instruction: '考试时间改成 90 分钟' }))
    assert.equal(proposal.structure.minutes, 90)
    assert.equal((await exams.get({ examId })).structure.minutes, 45, 'nothing changes before it is applied')
    assert.equal((await exams.applyProposal({ examId })).structure.minutes, 90)
    assert.equal((await exams.get({ examId })).proposal, null)
  })
})

test('the browser\'s exam calls are checked before they reach the service', async () => {
  const calls = []
  const exams = new Proxy({}, { get: (_, name) => async args => { calls.push([name, args]); return {} } })
  const lessons = { challengeItem: args => { calls.push(['challengeItem', args]); return {} } }
  const routes = createRoutes({ exams, jobs: {}, learner: {}, lessons, courses: {}, studio: {}, folders: {}, pictures: {}, projects: {}, settings: {}, tts: {}, plugin: {}, info: () => ({}), speechInput: {} })
  const examId = 'exm_abcdef12'
  const paperId = 'ppr_abcdef12'
  await routes['paper/save']({ examId, paperId, clockMs: 5, answers: { q1: { response: ['a', 'zz', 1], pictures: ['pic_abcdef12', 'nope'], flagged: 'yes' }, 'bad id!': { response: 'x' }, q2: { response: 'x'.repeat(9000) } } })
  assert.deepEqual(calls.at(-1)[1].answers, { q1: { response: ['a'], pictures: ['pic_abcdef12'], flagged: false }, q2: { response: 'x'.repeat(8000), pictures: [], flagged: false } })
  await assert.rejects(async () => routes['paper/get']({ examId, paperId: 'ppr_x' }), { code: 'invalid' })
  await routes['exam/requirements']({ examId, text: 7, pictureIds: ['pic_abcdef12'], sampleIds: ['mat_abcdef12', 'mat_abcdef13', 'mat_abcdef14', 'mat_abcdef15'] })
  assert.deepEqual(calls.at(-1)[1], { examId, text: '', pictureIds: ['pic_abcdef12'], materialIds: [], sampleIds: ['mat_abcdef12', 'mat_abcdef13', 'mat_abcdef14'] })
  routes['item/challenge']({ source: { kind: 'paper', examId, paperId, itemId: 'q3', courseId: 'crs_abcdef12', extra: 1 }, response: 'a' })
  assert.deepEqual(calls.at(-1)[1].source, { kind: 'paper', examId, paperId, itemId: 'q3', courseId: 'crs_abcdef12' })
  assert.throws(() => routes['item/challenge']({ source: { kind: 'paper', examId, itemId: 'q3' } }), { code: 'invalid' })
  await assert.rejects(async () => routes['paper/regrade']({ examId, paperId, itemId: '../x' }), { code: 'invalid' })
})

test('a paper written on paper keeps its clock running while the page is away; on screen it stops', async () => {
  await withExam({}, async ({ jobs, exams, examId }) => {
    await exams.saveRequirements({ examId, text: '期末', pictureIds: [], materialIds: [], sampleIds: [] })
    await finish(jobs, exams.structure({ examId }))
    const first = await sitPaper({ exams, jobs, examId })
    const before = Date.now()
    const { attempt: onPaper } = await exams.saveAttempt({ examId, paperId: first.paperId, mode: 'paper', clockMs: 60_000, running: true })
    assert.equal(onPaper.clock.ms, 60_000)
    assert.ok(onPaper.clock.since >= before, 'running since now')
    const { attempt: paused } = await exams.saveAttempt({ examId, paperId: first.paperId, clockMs: 90_000, running: false })
    assert.deepEqual(paused.clock, { ms: 90_000 })
    const second = await sitPaper({ exams, jobs, examId })
    const { attempt: onScreen } = await exams.saveAttempt({ examId, paperId: second.paperId, mode: 'screen', clockMs: 5_000, running: true })
    assert.deepEqual(onScreen.clock, { ms: 5_000 }, 'on screen the clock is kept stopped')
  })
})

// A model whose sections repeat each other once, for an English exam.
function repeatingLlm() {
  const prompts = []
  const answer = ({ system, user }) => {
    prompts.push({ system, user })
    if (user.includes("Set out the structure of this exam's paper")) return JSON.stringify({ subject: '英语', language: 'en', minutes: 30, sections: [{ title: '一、单项选择', kind: 'choice', count: 1, points: 2 }, { title: '二、填空', kind: 'blank', count: 1, points: 2 }], topics: [{ name: 'Tenses' }] })
    if (user.includes('Solve each question yourself, then compare with its key')) return JSON.stringify({ fixes: [] })
    if (user.includes('Return {"items":[…]}')) {
      if (user.includes('<section>\n单项选择')) return JSON.stringify({ items: [{ kind: 'choice', prompt: 'Which word completes: She ___ to school every day?', options: ['go', 'goes', 'going', 'gone'], answer: 1 }] })
      if (user.includes('Which word completes: She ___ to school every day?')) return JSON.stringify({ items: [{ kind: 'blank', prompt: 'Fill in: They ___ (play) football now.', answer: ['are playing'] }] })
      return JSON.stringify({ items: [{ kind: 'blank', prompt: 'Which word completes: She ___ to school every day', answer: ['goes'] }] })
    }
    return '{}'
  }
  return {
    prompts,
    supportsImages: () => false,
    async complete(request) { return answer(request) },
    async stream(request) { const full = answer(request); request.onText?.(full); return full },
  }
}

test('a question repeating one before it is written again knowing the paper; an English exam is written in English', async () => {
  const llm = repeatingLlm()
  await withExam({ model: llm }, async ({ jobs, exams, examId }) => {
    await exams.saveRequirements({ examId, text: '英语小测：单项选择 1 题，填空 1 题。', pictureIds: [], materialIds: [], sampleIds: [] })
    const { structure } = await finish(jobs, exams.structure({ examId }))
    assert.equal(structure.language, 'en')
    assert.equal(structure.sections[0].title, '单项选择')
    const made = await finish(jobs, exams.createPaper({ examId }))
    const { paper } = await exams.getPaper({ examId, paperId: made.paperId })
    assert.equal(findPaperItem(paper, 'q2').item.prompt, 'Fill in: They ___ (play) football now.')
    assert.equal(paper.paperLanguage, 'en')
    assert.equal(paper.language, 'zh-CN')
    const sectionCalls = llm.prompts.filter(({ user }) => user.includes('Return {"items":[…]}'))
    assert.equal(sectionCalls.length, 3, 'two sections and one question written again')
    assert.match(sectionCalls.at(-1).user, /<earlier_questions>\n- Which word completes: She ___ to school every day\?/u)
    assert.match(sectionCalls[0].system, /Write the passages, questions and options in English, as this exam does\. Write explanations, hints and scoring points in (Simplified )?Chinese/u)
  })
})

test('changing the structure in words keeps what each topic covers', async () => {
  await withExam({ course: true }, async ({ store, llm, jobs, exams, conceptId, examId }) => {
    await exams.saveRequirements({ examId, text: '期末考试', pictureIds: [], materialIds: [], sampleIds: [] })
    const { structure } = await finish(jobs, exams.structure({ examId }))
    // Edited by the learner: the page sends the topics back as it got them.
    await exams.saveStructure({ examId, structure: { ...structure, topics: [...structure.topics, { id: 't3', name: '减法', weight: 1, conceptIds: [] }] } })
    const saved = (await store.readJson(store.paths.exam(examId), null)).structure
    assert.deepEqual([saved.mapped, saved.topics.map(topic => topic.conceptIds.length)], [true, [1, 1, 0]])
    // The model keeps a topic, renames one, drops one and adds one.
    llm.revised = { ...STRUCTURE, minutes: 90, topics: [{ id: 't1', name: '加法', weight: 3 }, { id: 't2', name: '证明题', weight: 2 }, { name: '加法的应用', weight: 1, covers: ['1'] }, '乘法'] }
    const { proposal } = await finish(jobs, exams.revise({ examId, instruction: '去掉减法，加上加法的应用和乘法，证明改叫证明题' }))
    assert.deepEqual(proposal.structure.topics.map(topic => [topic.name, topic.conceptIds]), [['加法', [conceptId]], ['证明题', [conceptId]], ['加法的应用', [conceptId]], ['乘法', []]])
    assert.equal(proposal.structure.mapped, true)
    const [asked] = llm.asked('Apply the request to the structure')
    assert.ok(!asked.includes('conceptIds') && !asked.includes(conceptId), 'the model is not asked to copy ids')
    assert.match(asked, /<course>\n1 加法\n1\.1 加法\n/u)
    // A structure from before stays marked as naming only some of its concepts.
    await store.writeJson(store.paths.exam(examId), { id: examId, structure: { ...saved, mapped: undefined } })
    assert.equal((await finish(jobs, exams.revise({ examId, instruction: '再改' }))).proposal.structure.mapped, undefined)
  })
})
