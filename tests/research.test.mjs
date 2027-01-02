import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cleanQueries, createResearch, mergeSources, skipReason } from '../src/host/research.js'

const source = (url, title = url, snippet = '') => ({ url, title, snippet })

test('search queries are cleaned, deduplicated and capped, with the goal as a fallback', () => {
  assert.deepEqual(cleanQueries(['等差数列 教学', ' 等差数列 教学 ', '', 'Sn 推导', '高斯求和', '第四个'], '等差数列'), ['等差数列 教学', 'Sn 推导', '高斯求和'])
  assert.deepEqual(cleanQueries(null, '学会配方法'), ['学会配方法'])
})

test('sources from several searches merge round-robin, untrusted fields capped and odd links dropped', () => {
  const merged = mergeSources([
    [source('https://a.example/1', 'A1'), source('https://b.example/2', 'B2')],
    [source('https://a.example/1', 'A1 again'), source('javascript:alert(1)', 'bad'), source('https://c.example/3', '', 'x'.repeat(900))],
  ])
  assert.deepEqual(merged.map(entry => entry.url), ['https://a.example/1', 'https://b.example/2', 'https://c.example/3'])
  assert.equal(merged[2].title, 'c.example', 'a source without a title is named by its host')
  assert.equal(merged[2].snippet.length, 400)
  const many = mergeSources([Array.from({ length: 30 }, (_, index) => source(`https://s.example/${index}`))])
  assert.equal(many.length, 10)
})

test('a skipped search says why', () => {
  assert.equal(skipReason({ code: 'WEB_PROVIDER_CREDENTIAL_MISSING' }), 'no-credential')
  assert.equal(skipReason({ code: 'WEB_PROVIDER_UNAVAILABLE' }), 'unavailable')
  assert.equal(skipReason(new Error('boom')), 'failed')
  assert.equal(skipReason(undefined), 'empty')
})

test('research asks for queries, searches through DSH and degrades when it cannot', async () => {
  const llm = { async complete() { return JSON.stringify({ queries: ['等差数列 教学设计', '等差数列 求和 推导'] }) } }
  const searched = []
  const web = {
    async search(request, signal) {
      searched.push([request.query, request.maxResults, signal instanceof AbortSignal])
      return { sources: [source(`https://edu.example/${encodeURIComponent(request.query)}`, request.query)], truncated: false }
    },
  }
  const signal = new AbortController().signal
  const found = await createResearch({ getWeb: () => web, llm }).run({ goal: '等差数列', language: 'zh-CN', signal })
  assert.deepEqual(found.queries, ['等差数列 教学设计', '等差数列 求和 推导'])
  assert.deepEqual(searched, [['等差数列 教学设计', 6, true], ['等差数列 求和 推导', 6, true]])
  assert.equal(found.sources.length, 2)

  assert.deepEqual(await createResearch({ getWeb: () => null, llm }).run({ goal: 'x' }), { skipped: 'unavailable', sources: [] })
  const locked = { async search() { throw Object.assign(new Error('no key'), { code: 'WEB_PROVIDER_CREDENTIAL_MISSING' }) } }
  const skipped = await createResearch({ getWeb: () => locked, llm }).run({ goal: 'x' })
  assert.equal(skipped.skipped, 'no-credential')
  assert.deepEqual(skipped.sources, [])
})

test('for a new goal the pages that say what it demands are read first, and of a long one what is about the course', async () => {
  const section = (title, words, count) => `<h2>${title}</h2>${Array.from({ length: count }, (_, index) => `<p>${title}第${index + 1}条：${words.repeat(20)}</p>`).join('')}`
  const page = (title, body) => `<html><head><title>${title}</title></head><body><article>${body}</article></body></html>`
  const pages = {
    'https://a.example/news': page('备考经验', '<p>坚持就是胜利。</p>'),
    'https://c.example/contents': page('教材目录', '<p>第一章 函数</p>'),
    'https://b.example/syllabus': page('考研数学考试大纲', `${section('线性代数', '矩阵的秩与特征值。', 60)}${section('高等数学', '极限、导数与积分的计算。', 12)}${section('概率统计', '随机变量的分布。', 30)}`),
    'https://d.example/marks': page('题型与分值', '<p>高等数学约占 60%。</p>'),
  }
  const fetched = []
  const research = createResearch({ getWeb: () => undefined, llm: {}, fetchImpl: async url => { fetched.push(String(url)); return new Response(pages[String(url)], { headers: { 'content-type': 'text/html; charset=utf-8' } }) } })
  const sources = [source('https://a.example/news', '备考经验分享'), source('https://c.example/contents', '教材目录'), source('https://b.example/syllabus', '考研数学 考试大纲'), source('https://d.example/marks', '数学一 题型与分值')]
  const found = await research.pages({ sources, demanded: '高等数学 极限的计算 导数 积分', count: 2 })
  assert.deepEqual(fetched, ['https://b.example/syllabus', 'https://d.example/marks'])
  const [syllabus] = found
  assert.ok(syllabus.text.length <= 9000)
  for (const index of [1, 6, 12]) assert.ok(syllabus.text.includes(`高等数学第${index}条`), 'all of the course\'s own subject, which stands in the middle')
  assert.ok(syllabus.text.indexOf('高等数学第1条') < syllabus.text.indexOf('高等数学第12条'), 'in the order of the page')
  // For a course that is only designed, the beginning of each page, and the contents of textbooks first.
  fetched.length = 0
  const plain = await research.pages({ sources, count: 2 })
  assert.deepEqual(fetched, ['https://c.example/contents', 'https://b.example/syllabus'])
  assert.ok(plain[1].text.slice(0, 40).includes('线性代数第1条'))
})
