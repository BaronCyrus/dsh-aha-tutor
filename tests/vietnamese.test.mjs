import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BOARD_FONT_FILES } from '../src/core/board-fonts.js'
import { estimateSpeechMs } from '../src/core/board-script.js'
import { materialsTitle } from '../src/core/course-model.js'
import { pictureAsk } from '../src/core/pictures.js'
import { tokenize } from '../src/core/retrieval.js'
import { handFamilies, vietnameseLetters, writesVietnamese } from '../src/core/vietnamese.js'
import { materialLanguage } from '../src/host/context.js'
import { remedialTitle } from '../src/host/lessons.js'
import { briefWords } from '../src/host/projects.js'
import { detectLanguage, languageName } from '../src/host/prompts.js'
import { BOARD_FONT, BOARD_FONT_VI, boardFontFor, STYLE } from '../src/ui/styles.js'

const VIETNAMESE = 'Hiểu đạo hàm trong ba tuần: tốc độ thay đổi, quy tắc dây chuyền và ứng dụng vào bài toán tối ưu.'

test('a goal written in Vietnamese makes a Vietnamese course, not an English one', () => {
  assert.equal(detectLanguage(VIETNAMESE), 'vi')
  assert.equal(detectLanguage('Học toán'), 'vi')
  assert.equal(detectLanguage('Understand derivatives in three weeks'), 'en')
  assert.equal(detectLanguage('三周内搞懂线性代数里的特征值'), 'zh-CN')
  // A Vietnamese learner's goal naming a Chinese word stays Vietnamese, and
  // a Chinese learner's goal naming Vietnamese words stays Chinese.
  assert.equal(detectLanguage('Học tiếng Trung: 你好'), 'vi')
  assert.equal(detectLanguage('学越南语的问候 chào bạn'), 'zh-CN')
  assert.equal(detectLanguage('汉 đ'), 'zh-CN')
  // French and pinyin share some accents, not Vietnamese's own letters.
  assert.equal(detectLanguage('Comprendre la dérivée à côté des limites'), 'en')
  assert.equal(detectLanguage('nǐ hǎo, xièxie'), 'en')
  assert.equal(languageName('vi'), 'Vietnamese (Tiếng Việt)')
  assert.equal(languageName('vi-VN'), 'Vietnamese (Tiếng Việt)')
})

test('decomposed Vietnamese, as a PDF may give it, is still Vietnamese and still found', () => {
  const decomposed = VIETNAMESE.normalize('NFD')
  assert.notEqual(decomposed, VIETNAMESE)
  assert.equal(vietnameseLetters(decomposed), vietnameseLetters(VIETNAMESE))
  assert.equal(detectLanguage(decomposed), 'vi')
  assert.equal(materialLanguage([{ text: decomposed }]), 'vi')
  assert.deepEqual(tokenize(decomposed), tokenize(VIETNAMESE))
  assert.ok(tokenize(decomposed).includes('đạo'))
})

test('a material in Vietnamese is told apart from one in English', () => {
  const chunks = text => [{ text }, { text }]
  assert.equal(materialLanguage(chunks(`${VIETNAMESE} ${VIETNAMESE}`)), 'vi')
  assert.equal(materialLanguage(chunks('The Mekong delta around Cần Thơ grows rice. Farmers plant two or three crops a year, and the river floods each autumn, bringing fresh silt to the fields.')), 'en')
})

test('other Latin-script text with Vietnamese names or shared letters stays outside Vietnamese', () => {
  const examples = [
    'I want to learn how to cook phở and bánh mì at home',
    'A short history of the Nguyễn dynasty for English readers',
    'Vreau să învăț matematică de liceu în trei luni',
    'Učenje hrvatskog: građevinarstvo i mađarski utjecaj',
  ]
  for (const text of examples) {
    assert.equal(detectLanguage(text), 'en', text)
    assert.equal(materialLanguage([{ text }]), 'en', text)
  }
})

test('copy the host writes itself follows a Vietnamese course', () => {
  assert.equal(remedialTitle('vi', ['Đạo hàm', 'Giới hạn'], 'Bài 1'), 'Ôn lại: Đạo hàm, Giới hạn')
  assert.equal(remedialTitle('vi', [], 'Bài 1'), 'Ôn lại: Bài 1')
  assert.equal(remedialTitle('zh-CN', ['导数', '极限'], '第一课'), '巩固：导数、极限')
  assert.equal(remedialTitle('en', [], 'Lesson 1'), 'Revisit: Lesson 1')
  assert.equal(briefWords('vi', 'Giải tích').rubric, '## Tiêu chí chấm')
  assert.match(briefWords('vi', 'Giải tích').from, /"Giải tích"/u)
  assert.match(briefWords('vi', 'Giải tích').ask('Mô phỏng rơi tự do'), /^Mình đang làm dự án "Mô phỏng rơi tự do" trong khóa học "Giải tích"/u)
  assert.match(briefWords('zh-CN', '微积分').ask('自由落体'), /实战项目「自由落体」/u)
  assert.equal(briefWords('zh-CN', 'x').milestones, '## 里程碑')
  assert.equal(briefWords('en', 'x').milestones, '## Milestones')
  assert.equal(materialsTitle(['a', 'b', 'c', 'd', 'e'], 'vi'), 'a + b và 3 tài liệu khác')
  assert.equal(pictureAsk('solve', 'vi'), 'Giúp mình giải bài trong ảnh')
  assert.equal(pictureAsk('solve', 'zh-CN'), '帮我解图里的题')
  assert.equal(pictureAsk('solve', 'fr'), 'Help me solve the problem in the picture')
  assert.equal(pictureAsk('solve', 'constructor'), pictureAsk('solve', 'en'))
  assert.equal(pictureAsk('constructor', 'vi'), pictureAsk('explain', 'vi'))
})

test('Vietnamese narration is timed by its syllables, not spelled out word by word', () => {
  // 16 syllables, a comma and a full stop: about 4 s at the syllable rate a
  // Chinese narration is timed by. Short words with marked vowels (từ, vận,
  // tốc, độ) were taken for abbreviations and spelled, which made the board
  // write about three times slower than the voice and catch up in bursts.
  const sentence = 'Trước hết, hãy tính vận tốc trung bình từ giây thứ hai đến giây thứ ba.'
  const ms = estimateSpeechMs(sentence)
  assert.ok(ms > 3500 && ms < 5500, `${ms} ms`)
  assert.equal(estimateSpeechMs(sentence.normalize('NFD')), ms)
  assert.ok(Math.abs(estimateSpeechMs('vận tốc') - estimateSpeechMs('速度')) <= 1, 'a Vietnamese syllable takes as long as a Chinese one')
  // Other languages' accented words are words, not abbreviations.
  assert.ok(estimateSpeechMs('été') < estimateSpeechMs('ETE'), 'été is a word')
  assert.equal(estimateSpeechMs('Photosynthesis'), Math.round(1000 / 2.6))
  assert.ok(estimateSpeechMs('DNA') > estimateSpeechMs('Photosynthesis'), 'DNA is still spelled out')
})

function rangeSet(unicodeRange) {
  const points = new Set()
  for (const part of unicodeRange.split(',')) {
    const [from, to = from] = part.replace('U+', '').split('-').map(value => parseInt(value, 16))
    for (let point = from; point <= to; point += 1) points.add(point)
  }
  return points
}

test('a board written in Vietnamese writes every letter in one bundled hand', () => {
  assert.ok(writesVietnamese(VIETNAMESE))
  assert.ok(!writesVietnamese('Derivatives, as taught in Hà Nội and everywhere else, measure how fast a quantity changes.'))
  assert.ok(!writesVietnamese(''))
  assert.deepEqual(handFamilies(VIETNAMESE), ['Aha Hand Vietnamese', 'Aha Hand'])
  assert.deepEqual(handFamilies('Derivatives'), ['Aha Hand Latin', 'Aha Hand'])
  assert.equal(boardFontFor(VIETNAMESE), BOARD_FONT_VI)
  assert.equal(boardFontFor('Derivatives'), BOARD_FONT)
  assert.ok(BOARD_FONT_VI.startsWith("'Aha Hand Vietnamese','Aha Hand',"))
  assert.ok(!BOARD_FONT_VI.includes('Aha Hand Latin'))
  assert.ok(STYLE.includes('.aha-board[data-script=vi]'))
  // The standard font still wins over the Vietnamese hand.
  assert.ok(STYLE.indexOf('.aha-board[data-script=vi]') < STYLE.indexOf('.aha-board[data-font=standard]'))

  const covered = new Set(BOARD_FONT_FILES.filter(entry => entry.family === 'Aha Hand Vietnamese').flatMap(entry => [...rangeSet(entry.unicodeRange)]))
  const needed = [...VIETNAMESE.normalize('NFC')].map(char => char.codePointAt(0))
  for (let point = 0x1ea0; point <= 0x1ef9; point += 1) needed.push(point)
  for (let point = 0x20; point < 0x7f; point += 1) needed.push(point)
  for (const char of 'đĐăĂơƠưƯâÂêÊôÔ') needed.push(char.codePointAt(0))
  assert.deepEqual(needed.filter(point => !covered.has(point)).map(point => point.toString(16)), [])
})
