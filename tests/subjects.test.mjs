import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cleanGenre, cleanSubject, commonSubject, fileAs, fileByLearner, GENRES, genreOf, isOwnSubject, ownSubjects, saidFiling, sharedSubject, SUBJECT_CHARS, SUBJECTS, subjectOf, titleSubject, unfiled } from '../src/core/subjects.js'

test('a subject is kept by the app\'s own key, or in the learner\'s words', () => {
  for (const name of ['历史', ' 历史 ', 'History', 'history', '历史学', 'ＨＩＳＴＯＲＹ']) assert.equal(cleanSubject(name), 'history', name)
  assert.equal(cleanSubject('道德与法治'), 'politics')
  assert.equal(cleanSubject('线性代数'), '线性代数', 'a part of a subject is not the subject')
  assert.equal(cleanSubject('  钢琴\n  基础 '), '钢琴 基础')
  assert.equal([...cleanSubject('𝟙长'.repeat(40))].length, SUBJECT_CHARS, 'cut by characters')
  for (const nothing of ['', '  ', '-', '……', null, undefined, 7, {}, ['历史']]) assert.equal(cleanSubject(nothing), null)
  assert.deepEqual(SUBJECTS.map(cleanSubject), [...SUBJECTS])
  assert.deepEqual([isOwnSubject('history'), isOwnSubject('钢琴'), isOwnSubject(null)], [false, true, false])
})

test('a genre is one of the app\'s, whatever language it is named in', () => {
  assert.deepEqual(GENRES.map(cleanGenre), [...GENRES])
  assert.deepEqual(['真题', '课件', 'Exam Paper', '小说', '', null].map(cleanGenre), ['paper', 'handout', 'paper', null, null, null])
})

test('what a model says is taken as a filing; vague words are none', () => {
  assert.deepEqual(saidFiling({ subject: 'history', genre: 'paper' }, { genre: true }), { subject: 'history', genre: 'paper' })
  assert.deepEqual(saidFiling({ subject: '历史', genre: '真题' }, { genre: true }), { subject: 'history', genre: 'paper' })
  assert.deepEqual(saidFiling({ subject: 'history', genre: 'paper' }), { subject: 'history' }, 'a course has no genre')
  for (const vague of ['other', '其他', 'Mixed', null, '']) assert.deepEqual(saidFiling({ subject: vague, genre: '小说' }, { genre: true }), { subject: null, genre: null })
  assert.deepEqual(saidFiling({ subject: 'PIANO' }, { known: ['Piano'] }), { subject: 'Piano' }, 'a subject the learner has already')
  // An answer that says nothing leaves the thing to be asked for again.
  for (const silent of [null, {}, { title: '历史' }]) assert.deepEqual(saidFiling(silent, { genre: true }), {})
  assert.equal(unfiled(fileAs({ id: 'mat_a' }, {})), true)
})

test('what the learner sets stands against what a model says later', () => {
  const material = { id: 'mat_a', title: '讲义' }
  assert.equal(unfiled(material), true)
  const filed = fileAs(material, { subject: 'math', genre: 'handout' })
  assert.deepEqual([unfiled(filed), subjectOf(filed), genreOf(filed)], [false, 'math', 'handout'])
  assert.equal(unfiled(fileAs(material, { subject: null, genre: null })), false, 'looked at, and none fits')
  const mine = fileByLearner(filed, { subject: 'physics' })
  assert.deepEqual(fileAs(mine, { subject: 'math', genre: 'notes' }).filing, { subject: 'physics', genre: 'notes', own: ['subject'] })
  const none = fileByLearner(mine, { subject: null, genre: 'paper' })
  assert.deepEqual(fileAs(none, { subject: 'math', genre: 'notes' }).filing, { subject: null, genre: 'paper', own: ['subject', 'genre'] }, 'none is a choice too')
  assert.equal(material.filing, undefined, 'nothing is changed in place')
})

test('the subject some records share, and the learner\'s own subjects', () => {
  const of = subject => ({ filing: { subject } })
  assert.equal(sharedSubject([of('history'), of(null), {}, of('history')]), 'history')
  assert.equal(sharedSubject([of('history'), of('math')]), null)
  assert.equal(sharedSubject([]), null)
  assert.deepEqual([commonSubject([of('history'), of('history')]), commonSubject([of('history'), {}]), commonSubject([{}, {}]), commonSubject([])], ['history', null, null, null], 'all of them, for a course made of them')
  assert.deepEqual(ownSubjects([of('history'), of('钢琴'), {}, of('钢琴'), of('行测')]), ['钢琴', '行测'])
})

test('a title that names one school subject files what no model has read', () => {
  assert.equal(titleSubject('【高考历史】选择题满分技巧 刘老师'), 'history')
  assert.equal(titleSubject('2025 河南高考地理真题'), 'geography')
  for (const unclear of ['历史上最难的数学题', '生物化学导论', 'IMG_2031.jpg', '', null]) assert.equal(titleSubject(unclear), null, String(unclear))
})
