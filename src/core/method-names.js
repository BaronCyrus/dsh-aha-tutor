// Where a method is called by its name. The teacher is told to name the method
// it works by (host/prompts.js) and does so in its very words, so a name in
// what it wrote says which method that is: on a board, in an explanation, in a
// comment on an answer, also in those written before methods had a source to
// show. A method that was renamed is known by its earlier names too. Pure
// functions.

import { taughtText } from './board-script.js'
import { methodMark } from './methods.js'

const LETTER = /[\p{L}\p{N}]/u
// Letters of scripts that part their words. A name that begins or ends with
// one is looked for as whole words, or "peel" would be in every "peeled".
const WORD = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u
// Quotes, dashes, spaces and the $ of a formula stand between the letters of a
// name in one place and not in the next, a few of them at most; the end of a
// sentence never does.
const GAP = 3
const ENDS = new Set('\n。！？!?；;')
const OPENING = new Set('“‘「『《〈【"\'*=')
const CLOSING = new Set('”’」』》〉】"\'*=')

// A text by its letters and digits alone, small ones, with what stands before
// each: how many other characters, and of those that are no space the first,
// which closes what was before, and the last, which opens what follows. small:
// where a letter was written small.
function lettersOf(value) {
  let letters = ''
  const [gaps, closes, opens, small] = [[], [], [], []]
  let gap = 0
  let marks = []
  const between = () => { gaps.push(gap); closes.push(marks[0]); opens.push(marks.at(-1)) }
  for (const written of String(value ?? '').normalize('NFKC')) {
    if (LETTER.test(written)) {
      const char = written.toLowerCase()
      letters += char
      for (let unit = 0; unit < char.length; unit += 1) {
        between()
        gap = 0
        marks = []
        small.push(written !== written.toUpperCase())
      }
    } else {
      gap = ENDS.has(written) ? Infinity : gap + 1
      if (written.trim()) marks.push(written)
    }
  }
  between()
  return { letters, gaps, closes, opens, small }
}

// The names a method goes or went by: { title, past } as it is kept, or
// { title, names } as the browser has it.
export const namesOf = method => [...new Set([method.title, ...(method.names ?? []), ...(method.past ?? []).map(({ was }) => was.title)].filter(Boolean))]

// The names of some methods, the longest first, each with the methods it is
// the name of (two subjects can have a 三步法 each).
const listed = new WeakMap()
function namesIn(methods) {
  if (listed.has(methods)) return listed.get(methods)
  const names = new Map()
  for (const method of methods) {
    for (const name of namesOf(method)) {
      const { letters, small } = lettersOf(name)
      if (!letters) continue
      if (!names.has(letters)) names.set(letters, { letters, capitals: letters.length > 2 && !small.includes(true) && WORD.test(letters), methods: new Set() })
      names.get(letters).methods.add(method)
    }
  }
  const list = [...names.values()].sort((a, b) => b.letters.length - a.letters.length)
  listed.set(methods, list)
  return list
}

// A word as short as 排除 or "plan" is said without the method being meant: it
// counts in quotes only, or in capitals when its name has nothing else (PEEL).
const isShort = name => name.length < ([...name].every(char => WORD.test(char)) ? 5 : 3)

// The methods some text names, in the order it does. Where one name is in
// another (四步法, 历史选择题四步法), the longer one is meant.
export function namedMethods(text, methods) {
  if (!text || !methods?.length) return []
  const { letters, gaps, closes, opens, small } = lettersOf(text)
  let rest = letters
  const isThere = (at, { letters: name, capitals }) => {
    const end = at + name.length
    for (let index = at + 1; index < end; index += 1) if (gaps[index] > GAP) return false
    if (!gaps[at] && at && WORD.test(letters[at]) && WORD.test(letters[at - 1])) return false
    if (!gaps[end] && end < letters.length && WORD.test(letters[end - 1]) && WORD.test(letters[end])) return false
    return !isShort(name) || (OPENING.has(opens[at]) && CLOSING.has(closes[end])) || (capitals && !small.slice(at, end).includes(true))
  }
  const found = new Map()
  for (const name of namesIn(methods)) {
    const { length } = name.letters
    for (let at = rest.indexOf(name.letters); at >= 0; at = rest.indexOf(name.letters, at + length)) {
      if (!isThere(at, name)) continue
      for (const method of name.methods) found.set(method, Math.min(at, found.get(method) ?? Infinity))
      // Nothing is found in it again, nor across it.
      rest = `${rest.slice(0, at)}${' '.repeat(length)}${rest.slice(at + length)}`
    }
  }
  return [...found].sort(([, a], [, b]) => a - b).map(([method]) => method)
}

// What a step of a board says and writes, its question apart.
export const stepWords = step => taughtText({ steps: [step] })
// What a question tells the learner about answering it.
export const itemWords = item => [item?.explanation, ...(item?.hints ?? [])].filter(Boolean).join('\n')

// The methods a step says are not enough for its question. The teacher gives
// the name alone, which a short one would have to stand in quotes for.
const misfitsOf = (step, methods) => (step.misfit ? namedMethods(`“${step.misfit}”`, methods) : [])

// "第二步，…", "Step 2": asked to say which step of a method it is at, the
// teacher names the method once and then goes on by its steps.
const AT_STEP = /第\s*[一二三四五六七八九十\d]{1,3}\s*步|(?<!\p{L})(?:steps?|bước)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?!\p{L})/iu

// The methods each step of a board goes by, by the step's id: { methods,
// misfits, on }, on: it goes on with the method of the step before without
// naming it. together(a, b): whether two steps are of one answer.
export function methodsOnBoard(steps, methods, together = () => true) {
  const used = new Map()
  if (!methods?.length) return used
  steps.forEach((step, index) => {
    const own = { methods: namedMethods(stepWords(step), methods), misfits: misfitsOf(step, methods) }
    const before = index && together(steps[index - 1], step) ? used.get(steps[index - 1].id) : null
    if (own.methods.length || own.misfits.length) used.set(step.id, own)
    else if (before?.methods.length && AT_STEP.test(step.say ?? '')) used.set(step.id, { methods: before.methods, misfits: [], on: true })
  })
  return used
}

// All a board or a set of questions says of how to go about a question.
const taughtWords = ({ steps = [], items = [] }) => [taughtText({ steps }), ...[...steps.map(step => step.check), ...items].map(itemWords)].filter(Boolean).join('\n')

// What a board or a set of questions keeps of the methods it goes by, to tell
// whether one has changed since: { methodMarks }, the mark of each (methodMark)
// by its id. given: those its teacher was given.
export const marksIn = (made, given) => ({ methodMarks: Object.fromEntries(namedMethods(taughtWords(made), given).map(method => [method.id, methodMark(method)])) })

// The marks of what was written before 2.5.0, which kept none: of the methods
// it names, as they were when it was written. given: those it may go by.
export function marksThen(made, given) {
  const at = made.createdAt ?? ''
  const then = namedMethods(taughtWords(made), given.filter(method => (method.createdAt ?? '') <= at))
  return Object.fromEntries(then.map(method => [method.id, methodMark(method.past?.filter(change => change.at > at).at(-1)?.was ?? method)]))
}

// Whether the methods some marks were taken of are as they were: none of them
// changed, switched off or deleted.
export function marksHold(marks, methods) {
  return Object.entries(marks ?? {}).every(([id, mark]) => {
    const method = methods.find(entry => entry.id === id)
    return Boolean(method) && method.on !== false && methodMark(method) === mark
  })
}
