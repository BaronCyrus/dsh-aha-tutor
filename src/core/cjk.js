// Some CJK fonts map common ideographs to look-alike radical code points
// (⼒ for 力, ⻆ for 角). Kangxi radicals carry a compatibility mapping;
// the simplified radicals supplement needs a table. Only these characters are
// touched, so full-width punctuation stays as written.
const RADICAL_SUPPLEMENT = Object.freeze({
  '⺌': '小', '⺍': '小', '⺕': '彐', '⺟': '母', '⺠': '民', '⺮': '竹', '⺶': '羊', '⻁': '虎',
  '⻄': '西', '⻅': '见', '⻆': '角', '⻈': '讠', '⻉': '贝', '⻊': '足', '⻋': '车', '⻓': '长',
  '⻔': '门', '⻗': '雨', '⻘': '青', '⻙': '韦', '⻚': '页', '⻛': '风', '⻜': '飞', '⻝': '食',
  '⻠': '饣', '⻢': '马', '⻣': '骨', '⻤': '鬼', '⻥': '鱼', '⻦': '鸟', '⻧': '卤', '⻨': '麦',
  '⻩': '黄', '⻪': '黾', '⻫': '齐', '⻬': '齐', '⻭': '齿', '⻮': '齿', '⻯': '龙', '⻰': '龙',
  '⻲': '龟', '⻳': '龟',
})

export function fixCjkRadicals(value) {
  return String(value ?? '')
    .replace(/[⼀-⿟]/gu, char => char.normalize('NFKC'))
    .replace(/[⺀-⻿]/gu, char => RADICAL_SUPPLEMENT[char] ?? char)
}
