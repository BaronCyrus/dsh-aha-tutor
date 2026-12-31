import assert from 'node:assert/strict'
import { test } from 'node:test'

import { linkKey, linksIn, LINKS_MAX, nameLinks, planLinks } from '../src/core/links.js'
import { clock, introOnly, isVideoUrl, transcriptApart, videoSeconds, videoTitle } from '../src/core/video.js'

test('a video page is told by its address, an article on the same site is not one', () => {
  for (const url of [
    'https://www.bilibili.com/video/BV1uK4y1W71p/?spm_id_from=333.1007', 'https://m.bilibili.com/video/BV1uK4y1W71p', 'https://www.bilibili.com/bangumi/play/ep733316', 'https://www.bilibili.com/cheese/play/ss123', 'https://b23.tv/abc123',
    'https://www.youtube.com/watch?v=aircAruvnKk', 'https://m.youtube.com/watch?v=x', 'https://youtu.be/aircAruvnKk?t=3', 'https://www.youtube.com/shorts/abc',
    'https://www.douyin.com/video/7645489259499194378', 'https://v.douyin.com/iFabc12/', 'https://www.iesdouyin.com/share/video/764/', 'https://www.ixigua.com/7012345', 'https://v.qq.com/x/cover/mzc/abc.html', 'https://v.youku.com/v_show/id_X.html', 'https://www.iqiyi.com/v_19rr.html', 'https://vimeo.com/1084537',
  ]) assert.equal(isVideoUrl(url), true, url)
  for (const url of [
    'https://www.bilibili.com/', 'https://www.bilibili.com/read/cv22128382/', 'https://space.bilibili.com/454748144', 'https://www.bilibili.com/opus/99', 'https://www.youtube.com/@3blue1brown', 'https://www.youtube.com/about/',
    'https://zhuanlan.zhihu.com/p/1', 'https://example.org/video/1', 'https://notbilibili.com/video/BV1', 'https://bilibili.com.evil.example/video/BV1', 'not a link', '', null, undefined,
  ]) assert.equal(isVideoUrl(url), false, String(url))
})

test('a video title loses what its site adds, and a site name alone is no title', () => {
  assert.equal(videoTitle('选择题技巧·错误类型8·结论片面_哔哩哔哩_bilibili'), '选择题技巧·错误类型8·结论片面')
  assert.equal(videoTitle('But what is a neural network? | Deep learning chapter 1 - YouTube'), 'But what is a neural network? | Deep learning chapter 1')
  assert.equal(videoTitle('大题怎么写 - 抖音'), '大题怎么写')
  assert.equal(videoTitle('YouTube 的历史'), 'YouTube 的历史')
  for (const alone of ['腾讯视频', '抖音', ' YouTube ', '', null]) assert.equal(videoTitle(alone), '', String(alone))
})

test('how long a video runs, and a moment of it as players write it', () => {
  assert.equal(videoSeconds('PT00H07M59S'), 479)
  assert.equal(videoSeconds('PT18M40S'), 1120)
  assert.equal(videoSeconds('P0DT1H2M5S'), 3725)
  assert.equal(videoSeconds('1120'), 1120)
  for (const nothing of ['', null, undefined, '0', 'PT0S', 'P', 'soon', {}]) assert.equal(videoSeconds(nothing), null, String(nothing))
  assert.deepEqual([clock(0), clock(59.9), clock(479), clock(3725), clock(-3), clock(undefined)], ['0:00', '0:59', '7:59', '1:02:05', '0:00', '0:00'])
})

test('which materials are only the words about a video, older ones by their address', () => {
  const page = { kind: 'url', url: 'https://www.bilibili.com/video/BV1/' }
  assert.equal(introOnly(page), true, 'saved before the library told them apart')
  assert.equal(introOnly({ kind: 'url', url: 'https://school.example/lesson', video: { seconds: 60 } }), true, 'told by the page itself')
  assert.equal(introOnly({ ...page, transcript: { seconds: 400 } }), false)
  assert.equal(introOnly({ kind: 'url', url: 'https://example.org/article' }), false)
  assert.equal(introOnly({ kind: 'subtitles' }), false)
  assert.equal(introOnly(null), false)
})

test('a transcript that runs on after its video, or stops far too early, is likely another one', () => {
  const of = (words, video) => transcriptApart({ transcript: { seconds: words }, video: { seconds: video } })
  assert.deepEqual(of(2100, 479), { words: 2100, video: 479 })
  assert.equal(of(470, 479), null)
  assert.equal(of(500, 479), null, 'a little over')
  assert.equal(of(2000, 3600), null, 'a talk that ends before its video')
  assert.deepEqual(of(300, 3600), { words: 300, video: 3600 })
  assert.equal(of(null, 479), null)
  assert.equal(of(300, null), null)
})

test('links are found in any text, each once, without the marks around them', () => {
  assert.deepEqual(linksIn('https://a.example/1\nhttps://a.example/2，https://a.example/3。'), ['https://a.example/1', 'https://a.example/2', 'https://a.example/3'])
  assert.deepEqual(linksIn('【历史选择题技巧-哔哩哔哩】 https://b23.tv/AbC12讲得很好'), ['https://b23.tv/AbC12'])
  assert.deepEqual(linksIn('7.43 复制打开抖音，看看【某某的作品】大题 https://v.douyin.com/iFabc12/ 05/12 J@U.yT'), ['https://v.douyin.com/iFabc12/'])
  assert.deepEqual(linksIn('(see https://en.example/wiki/Force_(physics)), and <https://x.example/a>.'), ['https://en.example/wiki/Force_(physics)', 'https://x.example/a'])
  assert.deepEqual(linksIn('https://zh.wikipedia.org/wiki/历史 和 www.example.org/b'), ['https://zh.wikipedia.org/wiki/历史', 'https://www.example.org/b'])
  assert.deepEqual(linksIn('https://www.bilibili.com/video/BV1x/?vd_source=1 https://bilibili.com/video/BV1x'), ['https://www.bilibili.com/video/BV1x/?vd_source=1'], 'the same page twice')
  assert.deepEqual(linksIn('没有链接，也没有 mail@www.example.org'), [])
  assert.deepEqual(linksIn(null), [])
  assert.deepEqual(linksIn(`https://a.example/${')'.repeat(100_000)} https://a.example/1`), ['https://a.example/1'], 'no page has an address that long')
})

test('a text names pages where their addresses stood, and keeps the rest as it was', () => {
  const titles = new Map([[linkKey('https://www.bilibili.com/video/BV1x'), '第1讲'], [linkKey('https://www.example.org/b'), '笔记']])
  const name = value => nameLinks(value, url => (titles.has(linkKey(url)) ? `《${titles.get(linkKey(url))}》` : null))
  assert.equal(name('用 https://www.bilibili.com/video/BV1x/?spm=1 和（www.example.org/b）学历史，不看 https://a.example/no。'), '用 《第1讲》 和（《笔记》）学历史，不看 https://a.example/no。')
  assert.equal(name('https://bilibili.com/video/BV1x讲得好\nhttps://m.bilibili.com/video/BV1x'), '《第1讲》讲得好\n《第1讲》', 'each time it stands there')
  assert.equal(name('没有网址'), '没有网址')
  assert.equal(name(null), '')
})

test('the same page has the same key however its address was copied', () => {
  const same = (...urls) => assert.equal(new Set(urls.map(linkKey)).size, 1, urls.join(' '))
  const apart = (a, b) => assert.notEqual(linkKey(a), linkKey(b), `${a} ${b}`)
  same('https://www.bilibili.com/video/BV1x/', 'http://m.bilibili.com/video/BV1x?spm_id_from=333&vd_source=ab', 'https://www.bilibili.com/video/BV1x?p=1#reply', 'https://www.bilibili.com/video/BV1x?t=30')
  apart('https://www.bilibili.com/video/BV1x?p=2', 'https://www.bilibili.com/video/BV1x')
  same('https://youtu.be/abc?si=1', 'https://www.youtube.com/watch?v=abc&t=10', 'https://youtube.com/watch?v=abc&feature=share')
  apart('https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/watch?v=abd')
  same('https://example.org/a?utm_source=x&id=3', 'https://www.example.org/a/?id=3#top')
  apart('https://example.org/a?id=3', 'https://example.org/a?id=4')
  same('https://example.org/a?x=1&y=2', 'https://example.org/a?y=2&x=1')
  assert.deepEqual([linkKey('nope'), linkKey('ftp://example.org/a'), linkKey(null)], ['', '', ''])
})

test('a plan: what is read, what the library has, and what is left for another go', () => {
  const library = [{ id: 'mat_a', title: '旧的', url: 'https://www.bilibili.com/video/BV1x/?spm=1' }, { id: 'mat_b', title: '文件', url: null }]
  const plan = planLinks(['https://bilibili.com/video/BV1x', 'https://example.org/a', 'https://b23.tv/z'], library)
  assert.deepEqual(plan.links, [{ url: 'https://example.org/a', video: false }, { url: 'https://b23.tv/z', video: true }])
  assert.deepEqual(plan.known.map(material => material.id), ['mat_a'])
  assert.deepEqual(plan.over, [])
  const many = planLinks(Array.from({ length: 53 }, (_, index) => `https://example.org/${index}`), [])
  assert.equal(many.links.length, LINKS_MAX)
  assert.deepEqual(many.over, ['https://example.org/50', 'https://example.org/51', 'https://example.org/52'])
})
