import assert from 'node:assert/strict'
import { test } from 'node:test'

import { stretchName, transcriptCues, transcriptStretches } from '../src/core/transcript.js'

const words = cues => cues?.map(cue => [cue.at, cue.to, cue.text])

test('SubRip: numbers and times go, the words stay, also when a line is only a number', () => {
  const srt = '\ufeff1\r\n00:00:01,000 --> 00:00:03,500\r\n今天讲历史选择题\r\n\r\n2\r\n00:00:03,500 --> 00:00:06,000\r\n<i>常见的</i>错误类型\r\n第二行\r\n\r\n3\r\n00:01:02,250 --> 00:01:04,000\r\n1937\r\n\r\n4\r\n01:00:00,000 --> 01:00:02,000\r\n{\\an8}x<3 而且 y>2 &amp; z\r\n'
  assert.deepEqual(words(transcriptCues(srt, 'a.srt')), [
    [1, 3.5, '今天讲历史选择题'],
    [3.5, 6, '常见的错误类型 第二行'],
    [62.25, 64, '1937'],
    [3600, 3602, 'x<3 而且 y>2 & z'],
  ])
})

test('SubRip without empty lines between its parts', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\n第一句\n2\n00:00:03,000 --> 00:00:05,000\n第二句\n3\n00:00:05,000 --> 00:00:07,000\n第三句'
  assert.deepEqual(words(transcriptCues(srt)), [[1, 3, '第一句'], [3, 5, '第二句'], [5, 7, '第三句']])
})

test('WebVTT: notes, styles, names of parts and settings go; rolling lines are said once', () => {
  const vtt = `WEBVTT
Kind: captions

STYLE
::cue { color: red }

NOTE written by hand

intro
00:01.000 --> 00:03.000 align:start position:0%
the restoring<00:00:01.500><c> force</c>

00:03.000 --> 00:05.000
the restoring force
always points back

NOTE another

00:05.000 --> 00:07.000
always points back
<v Teacher>to the middle</v>

00:07.000 --> 00:08.000
[Music]`
  assert.deepEqual(words(transcriptCues(vtt, 'a.vtt')), [[1, 3, 'the restoring force'], [3, 5, 'always points back'], [5, 7, 'to the middle']])
})

test('SubStation: the fields as the file names them, commas in the words, drawings left out, in order of time', () => {
  const ass = `[Script Info]
Title: x

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Text
Dialogue: 0,0:00:05.00,0:00:08.50,Default,后说的，有, 逗号\\N第二行
Dialogue: 0,0:00:01.00,0:00:04.00,Default,{\\b1}先说的{\\b0}
Dialogue: 1,0:00:01.00,0:00:04.00,Default,{\\p1}m 0 0 l 100 0{\\p0}`
  assert.deepEqual(words(transcriptCues(ass, 'a.ass')), [[1, 4, '先说的'], [5, 8.5, '后说的，有, 逗号 第二行']])
})

test('the JSON of Bilibili subtitles', () => {
  const json = JSON.stringify({ font_size: 0.4, body: [{ from: 0.5, to: 2.5, location: 2, content: '同学们好' }, { from: 2.5, to: 5, location: 2, content: '今天讲分封制' }] })
  assert.deepEqual(words(transcriptCues(json, 'a.json')), [[0.5, 2.5, '同学们好'], [2.5, 5, '今天讲分封制']])
  assert.equal(transcriptCues('{"a":1}', 'a.json'), null)
  assert.equal(transcriptCues('{"body":"no"}', 'a.json'), null)
})

test('pasted text with a time on each part, on its own line or before the words', () => {
  assert.deepEqual(words(transcriptCues('00:00\n同学们好\n00:12\n今天讲分封制\n1:02:05\n下课')), [[0, 12, '同学们好'], [12, 3725, '今天讲分封制'], [3725, 3726, '下课']])
  assert.deepEqual(words(transcriptCues('[00:03] first\n[00:09] second\n[01:15] third')), [[3, 9, 'first'], [9, 75, 'second'], [75, 77, 'third']])
  assert.deepEqual(words(transcriptCues('00:01 - 00:04 甲\n00:04 - 00:09 乙\n00:09 - 00:12 丙')), [[1, 4, '甲'], [4, 9, '乙'], [9, 12, '丙']])
})

test('a transcript of who speaks when: a speaker is named when that changes', () => {
  const text = '历史课 文字记录\n说话人 1 00:03\n为什么说分封制是贵族政治？\n说话人 1 00:20\n看材料。\n说话人 2 00:31\n因为血缘。\n老师 (00:01:05)\n对。'
  assert.deepEqual(words(transcriptCues(text)), [
    [3, 20, '历史课 文字记录 说话人 1：为什么说分封制是贵族政治？'],
    [20, 31, '看材料。'],
    [31, 65, '说话人 2：因为血缘。'],
    [65, 67, '老师：对。'],
  ])
})

test('text that only speaks of times is no timed transcript', () => {
  assert.equal(transcriptCues('考试从 9:00 开始，11:30 结束。\n请提前到场。'), null)
  assert.equal(transcriptCues('8:00 早读\n下课后背书'), null)
  assert.equal(transcriptCues('12:00 吃饭\n8:00 起床\n7:00 读书\n6:30 跑步'), null, 'times that go back are no transcript')
  assert.equal(transcriptCues(`${'很长的正文。'.repeat(40)}\n1:00 甲\n2:00 乙\n3:00 丙`), null, 'a list of times in a longer text')
  assert.equal(transcriptCues(''), null)
  assert.equal(transcriptCues('普通文字'), null)
})

test('odd and endless lines take no longer than others', () => {
  const started = performance.now()
  const many = 100_000
  assert.equal(transcriptCues(`a${' '.repeat(many)}x\n`.repeat(2)), null)
  assert.equal(transcriptCues(`${' '.repeat(many)}x`), null)
  assert.equal(transcriptCues(`00:00:01,000 --> 00:00:02,000\n${'♪'.repeat(many)}x`)[0].text.length, many + 1)
  assert.equal(transcriptCues(`[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,${'{'.repeat(many)}x`)[0].text.length, many + 1)
  // 999 minutes are as many as anyone counts on.
  const long = transcriptCues(Array.from({ length: 50_000 }, (_, index) => `${Math.floor(index / 60)}:${String(index % 60).padStart(2, '0')} 第${index}`).join('\n'))
  assert.deepEqual([long.length, long[7000].at], [50_000, 7000], 'hours counted in minutes')
  assert.equal(transcriptCues(`0:01 甲\n0:02 乙\n0:03 丙\n${'一行\n'.repeat(many)}`).at(-1).text.length, 1 + many * 3)
  assert.ok(performance.now() - started < 3000, 'read in no time')
  assert.deepEqual(words(transcriptCues('  00:01   甲\t乙 \n\u300000:05 丙\n00:09\n   丁')), [[1, 5, '甲 乙'], [5, 9, '丙'], [9, 10, '丁']])
})

test('stretches hold two or three minutes, know where they are, and break lines at pauses', () => {
  const cues = Array.from({ length: 120 }, (_, index) => ({ at: index * 5 + (index >= 10 ? 4 : 0), to: index * 5 + 5 + (index >= 10 ? 4 : 0), text: `第${index}句话讲一点内容` }))
  const stretches = transcriptStretches(cues)
  assert.equal(stretches[0].section, '0:00–2:59')
  assert.ok(stretches.every(stretch => stretch.to - stretch.at <= 181 && stretch.text.length <= 700), 'none runs long')
  assert.equal(stretches.map(stretch => stretch.text).join(' ').replace(/\s+/gu, ' '), cues.map(cue => cue.text).join(' '), 'nothing is lost or said twice')
  assert.match(stretches[0].text, /第9句话讲一点内容\n第10句/u, 'a pause starts a line')
  assert.ok(stretches.every((stretch, index) => !index || stretch.at >= stretches[index - 1].at))

  const fast = transcriptStretches(Array.from({ length: 40 }, (_, index) => ({ at: index, to: index + 1, text: '五十个字'.repeat(12) })))
  assert.ok(fast.length > 1 && fast.every(stretch => stretch.text.length <= 700))
  assert.deepEqual(transcriptStretches([{ at: 1.4, to: 2.2, text: '一句。' }, { at: 2.3, to: 3, text: '又一句' }]), [{ at: 1, to: 3, section: '0:01–0:03', text: '一句。又一句' }], 'no space after a full stop')
  assert.equal(stretchName(750, 902), '12:30–15:02')
  assert.equal(stretchName(3725, 3800), '1:02:05–1:03:20')
  assert.deepEqual(transcriptStretches(null), [])
})
