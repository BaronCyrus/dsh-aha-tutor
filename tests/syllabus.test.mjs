import assert from 'node:assert/strict'
import { test } from 'node:test'

import { exportCoursePack, importCoursePack } from '../src/core/coursepack.js'
import { en, zh } from '../src/ui/i18n.js'
import { DESIGN, LIMITS, normalizeBlueprint, normalizeLesson } from '../src/core/course-model.js'
import {
  courseEstimate,
  courseMinutes,
  normalizeSkeleton,
  pendingUnits,
  plannedLessons,
  prerequisiteGaps,
  prerequisiteUnit,
  skeletonDiff,
  skeletonDiffIsEmpty,
  skeletonOverflow,
  unitLessonCap,
  withPrerequisites,
} from '../src/core/syllabus.js'

// 系统课: a skeleton of units the learner confirms, written out unit by unit,
// with what it takes for granted ticked or taught first.

const raw = {
  title: '数字电子技术',
  emoji: '🔌',
  level: 'beginner',
  assumed: [{ name: '欧姆定律', detail: '电压、电流、电阻' }, '二进制计数', { name: '欧姆定律' }, { name: '' }],
  units: [
    { title: '数制与编码', summary: '二进制、补码和常用编码', points: ['二进制', '补码', 'BCD 码', '补码'], lessons: 6 },
    { title: '逻辑代数', points: ['与或非', '卡诺图'], plannedLessons: '9' },
    { title: '', points: ['x'] },
    { title: '组合逻辑', points: ['译码器'], lessons: 99 },
  ],
  projects: [{ title: '做一个表决器', kind: 'design', brief: '三人表决', unitIndex: 1 }],
}

test('a skeleton keeps its units, their key points and planned lessons, and what it takes for granted', () => {
  const skeleton = normalizeSkeleton(raw, { language: 'zh-CN' })
  assert.deepEqual(skeleton.units.map(unit => [unit.title, unit.lessons]), [['数制与编码', 6], ['逻辑代数', 9], ['组合逻辑', 24]], 'untitled units go, counts are clamped')
  assert.deepEqual(skeleton.units[0].points, ['二进制', '补码', 'BCD 码'], 'each point once')
  assert.deepEqual(skeleton.assumed.map(item => [item.name, item.known]), [['欧姆定律', true], ['二进制计数', true]], 'ticked by default, each name once')
  assert.match(skeleton.assumed[0].id, /^asm_[a-z0-9]+$/u)
  assert.equal(skeleton.projects[0].unitId, skeleton.units[1].id, 'a project follows the unit it names')
  assert.equal(skeleton.language, 'zh-CN')
  assert.throws(() => normalizeSkeleton({ units: [{ title: '' }] }), /no usable units/u)
  // Ids survive a round trip through the editor.
  assert.deepEqual(normalizeSkeleton(skeleton).units.map(unit => unit.id), skeleton.units.map(unit => unit.id))
})

test('what the learner unticks is taught first, in a 先修 unit', () => {
  const skeleton = normalizeSkeleton(raw, { language: 'zh-CN' })
  assert.equal(prerequisiteUnit(skeleton), null, 'nothing unticked, no 先修 unit')
  assert.equal(plannedLessons(skeleton), 39)
  skeleton.assumed[0].known = false
  const unit = prerequisiteUnit(skeleton)
  assert.equal(unit.title, '先修知识')
  assert.deepEqual(unit.points, ['欧姆定律'])
  assert.equal(unit.prerequisite, true)
  assert.equal(unit.lessons, 2)
  const full = withPrerequisites(skeleton)
  assert.equal(full.units[0].prerequisite, true)
  assert.equal(full.units.length, 4)
  assert.equal(plannedLessons(skeleton), 41)
  // Once written into the skeleton, it keeps its id and is not added twice.
  const kept = withPrerequisites(full)
  assert.equal(kept.units[0].id, full.units[0].id)
  assert.equal(kept.units.filter(entry => entry.prerequisite).length, 1)
  assert.equal(prerequisiteUnit({ ...skeleton, language: 'en' }).title, 'Prerequisites')
})

test('a skeleton past what a course holds is caught before it is written out', () => {
  const skeleton = normalizeSkeleton({ units: Array.from({ length: DESIGN.units }, (_, index) => ({ title: `单元 ${index + 1}`, lessons: 10 })) })
  assert.equal(skeletonOverflow(skeleton), null, '24 units of 10 fit')
  skeleton.units[0].lessons = 11
  assert.deepEqual(skeletonOverflow(skeleton), { units: 24, lessons: 241 })
  skeleton.units[0].lessons = 10
  skeleton.assumed = [{ name: '微积分', known: false }]
  assert.equal(skeletonOverflow(skeleton).units, 25, 'the 先修 unit counts')
})

test('a change to the skeleton is shown unit by unit', () => {
  const before = normalizeSkeleton(raw, { language: 'zh-CN' })
  const after = structuredClone(before)
  after.units[0].title = '数制'
  after.units[1].lessons = 12
  after.units[2].points = ['译码器', '编码器']
  after.units.push({ id: 'unt_newunit123', title: '时序逻辑', lessons: 8, points: [], objectives: [], summary: '' })
  after.units.splice(0, 0)
  after.assumed.push({ id: 'asm_newitem123', name: '电容', known: true })
  const diff = skeletonDiff(before, after)
  assert.deepEqual(diff.renamed, [{ from: '数制与编码', to: '数制' }])
  assert.deepEqual(diff.resized, [{ title: '逻辑代数', from: 9, to: 12 }])
  assert.deepEqual(diff.changed, ['组合逻辑'])
  assert.deepEqual(diff.added, [{ title: '时序逻辑', lessons: 8 }])
  assert.deepEqual(diff.assumedAdded, ['电容'])
  assert.equal(skeletonDiffIsEmpty(diff), false)
  assert.equal(skeletonDiffIsEmpty(skeletonDiff(before, structuredClone(before))), true)
  const fewer = structuredClone(before)
  fewer.units.pop()
  assert.deepEqual(skeletonDiff(before, fewer).removed, ['组合逻辑'])
})

test('units are written out in order, each within what the course still holds', () => {
  const skeleton = normalizeSkeleton(raw, { language: 'zh-CN' })
  const course = { status: 'skeleton', skeleton, units: [] }
  assert.deepEqual(pendingUnits(course).map(unit => unit.title), ['数制与编码', '逻辑代数', '组合逻辑'])
  assert.equal(unitLessonCap(course, skeleton.units[0].id), 8, 'six planned and room for two more')
  assert.equal(unitLessonCap(course, skeleton.units[2].id), 30, 'a quarter more than 24')
  const written = normalizeBlueprint({ units: [{ id: skeleton.units[0].id, title: '数制与编码', lectures: [{ title: '进制', lessons: [{ title: '二进制' }, { title: '十六进制' }] }] }] })
  course.units = written.units
  assert.deepEqual(pendingUnits(course).map(unit => unit.title), ['逻辑代数', '组合逻辑'])
  // Estimates: lessons written so far, and 25 minutes for each planned one.
  assert.equal(courseMinutes(course), 30 + (9 + 24) * 25)
  // A course whose others plan nearly all of what it holds leaves this one little.
  const crowd = count => Array.from({ length: count }, (_, index) => ({ id: `unt_crowd${index}abcde`, title: `x${index}`, lessons: 24, points: [] }))
  const crowded = { status: 'skeleton', skeleton: { ...skeleton, units: [...skeleton.units, ...crowd(15), { id: 'unt_lastone12345', title: 'y', lessons: 2, points: [] }] }, units: [] }
  assert.equal(unitLessonCap(crowded, skeleton.units[0].id), LIMITS.lessons - (9 + 24 + 15 * 24 + 2), 'what is left: five')
  const full = { status: 'skeleton', skeleton: { ...skeleton, units: [...skeleton.units, ...crowd(16)] }, units: [] }
  assert.equal(unitLessonCap(full, skeleton.units[0].id), 1, 'never below one lesson')
})

test('a lesson that builds on an idea the course never taught is flagged', () => {
  const course = normalizeBlueprint({
    scope: 'system',
    assumed: [{ name: '欧姆定律', known: true }, { name: '电容', known: false }],
    units: [{ title: 'U', lectures: [{ title: 'L', lessons: [
      { title: '二进制补码', concepts: ['补码'], requires: ['二进制'] },
      { title: '加法器', concepts: ['全加器'], requires: ['补码', '异或', '欧姆定律'] },
      { title: '电容充放电', concepts: ['RC 电路'], requires: ['电容', 'RC 电路'] },
      { title: '溢出', concepts: ['溢出'], requires: ['二进制补码'] },
    ] }] }],
  })
  const [first, second, third, fourth] = course.units[0].lectures[0].lessons
  const gaps = prerequisiteGaps(course)
  assert.deepEqual(gaps[first.id], ['二进制'])
  assert.deepEqual(gaps[second.id], ['异或'], 'taught before (补码) or known (欧姆定律) is fine')
  assert.deepEqual(gaps[third.id], ['电容'], 'an unticked item is not known, and a lesson may build on what it teaches itself')
  assert.equal(gaps[fourth.id], undefined, 'an earlier lesson title counts as taught')
  assert.deepEqual(prerequisiteGaps({ units: [] }), {})
})

test('a unit\'s key points count as taught once it is over, and the 先修 unit teaches what was unticked', () => {
  // Units are written side by side, so a later unit may name an earlier
  // one's idea as the skeleton does, not as that unit's lessons do.
  const course = normalizeBlueprint({
    scope: 'system',
    assumed: [{ name: '欧姆定律', known: true }, { name: 'RC 一阶电路概念', known: false }],
    units: [
      { title: '先修知识', prerequisite: true, lectures: [{ title: 'L', lessons: [{ title: '电容充放电', concepts: ['时间常数'] }] }] },
      { title: '绪论', lectures: [{ title: 'L', lessons: [{ title: '类型约定', concepts: ['ElemType'], requires: ['存储结构：顺序、链式'] }] }] },
      { title: '线性表', lectures: [{ title: 'L', lessons: [{ title: '顺序表', concepts: ['顺序表'], requires: ['C 实现约定：ElemType 与 Status', '存储结构：顺序、链式', 'RC 一阶电路概念'] }] }] },
    ],
  })
  course.skeleton = { units: [
    { id: course.units[0].id, points: ['RC 一阶电路概念'] },
    { id: course.units[1].id, points: ['C 实现约定：ElemType 与 Status', '存储结构：顺序、链式'] },
    { id: course.units[2].id, points: ['顺序表'] },
  ] }
  const gaps = prerequisiteGaps(course)
  const [intro] = course.units[1].lectures[0].lessons
  const [list] = course.units[2].lectures[0].lessons
  assert.deepEqual(gaps[intro.id], ['存储结构：顺序、链式'], 'a unit\'s own points are not taught before its lessons')
  assert.equal(gaps[list.id], undefined, 'earlier units\' points and the unticked items the 先修 unit taught')
})

test('a course\'s length at the learner\'s pace, and when a deadline is too close', () => {
  assert.deepEqual(courseEstimate({ minutes: 3000, weeklyMinutes: 180 }), { minutes: 3000, hours: 50, weekly: 180, weeks: 17, late: false, neededWeekly: null })
  const late = courseEstimate({ minutes: 3000, weeklyMinutes: 180, deadline: '2027-01-31', today: '2026-12-21' })
  assert.equal(late.late, true)
  assert.equal(late.neededWeekly, 500, '3000 minutes over the 42 days (6 weeks) left')
  assert.equal(courseEstimate({ minutes: 3000, weeklyMinutes: 180, deadline: '2027-01-30', today: '2026-12-21' }).neededWeekly, 520, 'rounded up to ten')
  assert.equal(courseEstimate({ minutes: 600, weeklyMinutes: 300, deadline: '2027-06-30', today: '2026-12-21' }).late, false)
  assert.equal(courseEstimate({ minutes: 600, weeklyMinutes: 300, deadline: '2026-12-01', today: '2026-12-21' }).late, true, 'a deadline already past')
  assert.equal(courseEstimate({ minutes: 100, weeklyMinutes: undefined }).weekly, 180, 'the intake default')
})

test('a 系统课 keeps its scope, what it assumes and what its lessons build on, in packs too', () => {
  assert.deepEqual(normalizeLesson({ title: '加法器', requires: ['补码', '补码', '异或'] }).requires, ['补码', '异或'])
  assert.equal('requires' in normalizeLesson({ title: '没有' }), false)
  const blueprint = normalizeBlueprint({ scope: 'system', assumed: ['欧姆定律'], units: [{ title: '先修知识', prerequisite: true, lectures: [{ title: 'L', lessons: [{ title: '电压' }] }] }] })
  assert.equal(blueprint.scope, 'system')
  assert.deepEqual(blueprint.assumed.map(item => item.name), ['欧姆定律'])
  assert.equal(blueprint.units[0].prerequisite, true)
  assert.equal('scope' in normalizeBlueprint({ scope: 'other', assumed: ['x'], units: [{ title: 'U', lectures: [{ title: 'L', lessons: [{ title: 'a' }] }] }] }), false)
  const { course } = importCoursePack(JSON.stringify(exportCoursePack({ course: { ...blueprint, goal: '数电' } })))
  assert.equal(course.scope, 'system')
  assert.deepEqual(course.assumed.map(item => item.name), ['欧姆定律'])
  assert.equal(course.units[0].prerequisite, true)
})

test('the skeleton\'s limits as the learner reads them are the ones it is planned with', () => {
  for (const copy of [zh.skeletonOver, en.skeletonOver, zh['err_skeleton-too-big'], en['err_skeleton-too-big']]) assert.deepEqual(copy.match(/\d+/gu), [String(DESIGN.units), String(DESIGN.lessons)], copy)
})
