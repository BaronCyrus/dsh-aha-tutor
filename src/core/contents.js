// Reading a material's table of contents (its outline, see outline.js): which
// entry is inside which, which are chapters, which hold nothing to teach (a
// preface, exercises, an index) or are marked optional, and how much of it a
// prompt shows. Lessons are planned from it, and what a course leaves out is
// found by it (see coverage.js). Pure logic, shared by host and browser.

import { romanValue } from './outline.js'

// ── titles ──────────────────────────────────────────────────────────────────

// Titles in traditional characters are read by the same words. One character
// for one, so places in a title stay the same.
const TRADITIONAL = '習題練複復總結參獻錄節單課編講與後點學選術語匯彙譯詞書頁內簡標測驗業顧導讀說誌謝圖對閱覽寫給'
const SIMPLIFIED = '习题练复复总结参献录节单课编讲与后点学选术语汇汇译词书页内简标测验业顾导读说志谢图对阅览写给'
const TRADITIONAL_CHARS = new RegExp(`[${TRADITIONAL}]`, 'gu')
const simple = value => value.replace(TRADITIONAL_CHARS, char => SIMPLIFIED[TRADITIONAL.indexOf(char)])

const NUMERALS = '零〇一二两三四五六七八九十百'

function chineseNumber(value) {
  let total = 0
  let digit = 0
  for (const char of value) {
    if (char === '百' || char === '十') {
      total += (digit || 1) * (char === '百' ? 100 : 10)
      digit = 0
    } else {
      digit = '一二三四五六七八九'.indexOf(char === '两' ? '二' : char) + 1
    }
  }
  return total + digit
}

// A number as titles write it ("三", "IV", "3-2") in one form: "3", "4", "3.2".
function plainNumber(value) {
  if (/^\d/u.test(value)) return value.replace(/[-–]/gu, '.')
  return String(romanValue(value) || chineseNumber(value))
}

// What a heading calls itself: a part holds chapters, a chapter sections.
const RANKS = Object.freeze({ 篇: 1, 部分: 1, 部: 1, 编: 1, 卷: 1, part: 1, 章: 2, 单元: 2, chapter: 2, unit: 2, module: 2, 节: 3, 课: 3, 讲: 3, section: 3, lesson: 3 })
const CHINESE_HEAD = new RegExp(`^第\\s*(\\d{1,3}(?:[.\\-]\\d{1,3})*|[${NUMERALS}]{1,6})\\s*(部分|单元|篇|部|编(?![译码程])|卷|章|节(?!点)|课(?!时)|讲)\\s*[:、.\\-–—]*\\s*`, 'u')
const ENGLISH_HEAD = /^(part|chapter|unit|module|section|lesson)\s+(\d{1,3}(?:[.-]\d{1,3})*|[ivxlc]{1,7})(?![\p{L}\p{N}])\s*[:.\-–—]*\s*/iu
// "2.5D" is not section 2.5.
const DOTTED_HEAD = /^§?\s*(\d{1,3}(?:[.\-–]\d{1,3}){1,3})(?![\d%]|\p{Script=Latin}(?!\p{L}))\s*[.、:)]?\s*/u
// A number alone starts a title when something sets it off ("3. 栈和队列",
// "3 栈和队列"), but not when it counts something ("3 个例子").
const PLAIN_HEAD = /^(\d{1,3})(?:\s*[.、:)]\s*(?!\d)|\s+(?![\s\d位个种次步条类维阶级元层]))/u

// Marks of an optional section: a star before the title or its number, or
// after either ("A*" at the end is the algorithm), the words for it, or a
// column of extra reading that school books put between their sections.
const LEADING_STAR = /^\s*[*∗※]+\s*/u
const TRAILING_STAR = /(?<!(?:^|[^\p{Script=Latin}])\p{Script=Latin})[*∗※]+\s*$/u
const OPTIONAL_WORDS = /[([【]\s*(?:选学|选读|选讲|选修|optional|tự chọn|đọc thêm)[^)\]】]*[)\]】]|选学(?:内容)?|^选讲\s*:?|^optional\s*[:\-–—]\s*/iu
const EXTRA_READING = /^(?:阅读(?:材料|与思考|与欣赏)|(?:拓展|课外|延伸|补充)阅读|探究与发现|观察与猜想|信息技术应用)/u

// A contents title taken apart: its number ("4.2"; "第三章" is "3"), what it
// calls itself (rank), whether it is marked optional, and what is left.
export function splitTitle(title) {
  // Markdown emphasis is not a star of its own.
  let rest = String(title ?? '').normalize('NFKC').trim().replace(/\*\*/gu, '').replace(/^\*(.+)\*$/u, '$1').trim()
  let optional = false
  const strip = pattern => {
    const match = pattern.exec(simple(rest))
    if (!match) return
    optional = true
    rest = `${rest.slice(0, match.index)}${rest.slice(match.index + match[0].length)}`.trim()
  }
  strip(OPTIONAL_WORDS)
  strip(LEADING_STAR)
  const plain = simple(rest)
  const chinese = CHINESE_HEAD.exec(plain)
  const english = ENGLISH_HEAD.exec(plain)
  const head = chinese ?? english ?? DOTTED_HEAD.exec(plain) ?? PLAIN_HEAD.exec(plain)
  const number = head ? plainNumber(chinese?.[1] ?? english?.[2] ?? head[1]) : null
  const rank = RANKS[chinese?.[2] ?? english?.[1].toLowerCase()] ?? 0
  rest = rest.slice(head?.[0].length ?? 0).trim()
  strip(LEADING_STAR)
  strip(TRAILING_STAR)
  return { number, rank, optional: optional || EXTRA_READING.test(simple(rest)), bare: rest }
}

// Entries with nothing to teach: front and back matter, exercises, reviews
// and summaries. A title counts when it is made of such words alone:
// "思考题与习题" and "Review Exercises" do, "复习函数" and "Optimization
// Problems" do not. What is skipped is never listed, so a title that may be
// a topic is not skipped: "Exercise" can be a chapter on health.
const APPENDIX = /^(?:附\s*录|附\s*表|appendix|appendices|annex|phụ lục)/iu
// Never numbered, unlike a chapter of the same name ("第5章 使用说明").
const FRONT_CHINESE = /^(?:致(?:读者|学生|同学|教师|老师)|(?:写|献)给.{1,20}|(?:使用|阅读|学习)(?:说明|指南|建议)|(?:如何|怎样)(?:使用|阅读)本书|本书.{1,12}|关于(?:本书|作者|译者|封面(?:插图|图片)?)|(?:丛书|教材)?(?:(?:编[写辑审]?|审定|指导)(?:委会|委员会)|编[写辑审](?:人员|组))(?:成员)?(?:名单)?|封面页?|封[二三底]|扉页|书名页?|版权(?:页|信息|声明|说明)?|彩[插页]|插页|写在(?:前|最?后)面?(?:的话)?|卷首语|编后[记语]|鸣谢|献词|推荐[语辞词]|荐语|(?:对本书的|读者)?赞誉|(?:专家|名家|名人|业界|业内|同行|媒体|读者|编辑)(?:推荐|好评|评论|评价)|(?:资源|服务)[与和及](?:支持|服务|资源|下载)|(?:随书|教学|教师|读者|配套)(?:资源|服务|支持|课件)(?:说明|下载)?)$/u
const FRONT_ENGLISH = /^(?:dedication|advance praise(?: for .+)?|copyright(?: (?:page|notice|information))?|(?:inside )?(?:(?:front|back) )?cover(?: page)?|half[- ]title(?: page)?|title page|series page|(?:front|back|end) ?matter|(?:list of )?contributors|publisher['’]s note|who this book is for|conventions used in this book)$/iu
const FRONT_START = /^(?:preface|foreword|acknowledge?ments?|about (?:the|this) (?:authors?|editors?|book|edition)|how to use this|(?:a )?(?:note )?to the (?:students?|instructors?|teachers?|readers?))(?!\p{L})/iu
const CHINESE_WORDS = /参考文献|参考资料|参考书目|参考答案|习题|练习|复习|思考|想一想|练一练|自测|测试题|测验题|作业题|课后作业|(?:单元|章末|达标|当堂)(?:检测|测验)|(?:综合|阶段|模拟|期中|期末)测试|小结|总结|回顾|答案|解答|内容提要|内容简介|学习目标|学习要求|教学目标|教学要求|教学建议|学时分配|本章要点|本章导读|前言|序言|译者序|出版说明|出版者的话|编者的话|作者的话|译者的话|编写说明|作者简介|译者简介|术语表|词汇表|对照表|主要符号|符号说明|后记|致谢|勘误|跋|序/gu
const CHINESE_FILLERS = /本章|本节|本单元|本篇|本讲|单元|部分|章末|章后|课程|课堂|随堂|课后|课外|全章|全书|知识|内容|主要|重点|难点|要点|要求|提示|整理|归纳|综合|巩固|基础|提高|例题|问题|讨论|名词|术语|期中|期末|推荐|中英文|中文|英文|英汉|汉英|原书|丛书|再版|修订|增订|[第总自代译新版章节课题集表各和与及的]/gu
const CHINESE_REST = new RegExp(`^[${NUMERALS}]*[a-z]?$`, 'u')
const ENGLISH_PHRASES = /\b(?:(?:further|suggested|additional|recommended) readings?|key (?:terms|concepts|equations|formulas|ideas|points|takeaways|words)|learning (?:objectives|outcomes|goals)|problem sets?|(?:practice|chapter|unit) (?:test|exam)|(?:midterm|final) exam|self[- ]?(?:test|check|assessment|quiz)|test yourself|check your understanding|concept checks?|list of (?:figures|tables|symbols|abbreviations))\b/gu
const ENGLISH_WORDS = new Set(['exercises', 'problems', 'questions', 'review', 'summary', 'recap', 'homework', 'quiz', 'quizzes', 'answers', 'glossary', 'bibliography', 'errata', 'objectives'])
const ENGLISH_FILLERS = new Set(['exercise', 'problem', 'question', 'chapter', 'section', 'unit', 'lesson', 'module', 'part', 'and', 'or', 'of', 'the', 'for', 'to', 'in', 'on', 'with', 'a', 'selected', 'odd', 'even', 'numbered', 'odd-numbered', 'supplementary', 'supplemental', 'additional', 'miscellaneous', 'practice', 'conceptual', 'cumulative', 'mixed', 'final', 'end', 'end-of-chapter', 'solutions', 'hints', 'notes', 'discussion', 'challenge', 'more', 'programming', 'computer', 'thought', 'references', 'multiple', 'choice', 'true', 'false', 'short', 'set', 'sets'])
const VIETNAMESE = /^(?:lời (?:nói đầu|mở đầu|tựa|cảm ơn)|tài liệu tham khảo|(?:câu hỏi|bài tập|ôn tập|tóm tắt|tổng kết)(?:\s+(?:và|câu hỏi|bài tập|ôn tập|tóm tắt|tổng kết|chương|bài|cuối|[\divxlc]+))*)$/iu

// Words that close a chapter or a book, and titles that open a subject.
const CLOSING = /^(?:本[章书])?(?:结语|结束语|结论|尾声)$|^(?:conclusions?|concluding remarks|epilogue|afterword)$/iu
const OPENING = /^(?:[绪导引概总][论言]|导引|引子|序[章论]|概[述要说]|入门|预备|准备|基础|introduct|overview|prologue|prelimin|prerequisit|background|getting started|foundations|basics|(?:bài )?mở đầu|giới thiệu|tổng quan|nhập môn)/iu

// 'yes'; or 'contents', 'index', 'references' for words that are a topic in
// some books (directories in an operating system, a database's indexes, C++
// references), which buildTree tells by where they stand; or ''.
function apparatusOf({ title, bare, number }) {
  const whole = simple(String(title ?? '').normalize('NFKC').trim())
  const plain = simple(bare).toLowerCase()
  if (APPENDIX.test(whole) || APPENDIX.test(plain) || VIETNAMESE.test(plain) || (!number && [FRONT_CHINESE, FRONT_ENGLISH, FRONT_START].some(pattern => pattern.test(plain)))) return 'yes'
  const squashed = plain.replace(/[\s\p{P}\p{S}\p{N}]/gu, '')
  if (/^(?:(?:总|详细|简要|插?图|表格?|图表|算法)?目录|目次|(?:brief|detailed|tableof)?contents|contents(?:ataglance|inbrief)|mụclục)$/u.test(squashed)) return 'contents'
  if (/^(?:(?:名词|术语|主题|人名|内容|关键词|中英文|中文|英文|英汉|汉英|[与和])*索引|(?:subject|author|name)?index|chỉmục)$/u.test(squashed)) return 'index'
  if (/^(?:references(?:andnotes)?|(?:chapter|end|historical|bibliographic(?:al)?)?notes(?:andreferences)?)$/u.test(squashed)) return 'references'
  if (/\p{Script=Han}/u.test(squashed)) {
    const left = squashed.replace(CHINESE_WORDS, '')
    return left !== squashed && CHINESE_REST.test(left.replace(CHINESE_FILLERS, '')) ? 'yes' : ''
  }
  const phrased = plain.replace(ENGLISH_PHRASES, ' ')
  const words = phrased.match(/[\p{L}\p{M}][\p{L}\p{M}'’-]*/gu) ?? []
  const known = phrased !== plain || words.some(word => ENGLISH_WORDS.has(word)) || /^exercise\s+\d/u.test(plain)
  // "Exercises B" is a set of exercises, "Review of C" is about C.
  const lettered = word => (/^[a-z]$/u.test(word) ? !words.includes('of') : romanValue(word) > 0)
  return known && words.every(word => ENGLISH_WORDS.has(word) || ENGLISH_FILLERS.has(word) || lettered(word)) ? 'yes' : ''
}

// ── the tree ────────────────────────────────────────────────────────────────

// Whether an entry holds one at its own level, by what the titles say:
// bookmarks may be flat, and levels past the third are folded into it, so
// "4.2" and "4.2.1" can stand side by side.
function holds(outer, inner) {
  if (outer.level !== inner.level) return outer.level < inner.level
  if (outer.number && inner.number?.startsWith(`${outer.number}.`)) return true
  return outer.rank > 0 && outer.rank < inner.rank && !inner.number?.includes('.')
}

// The entries of an outline as a tree. Each node is its entry plus: n (its
// place in the outline, from 1: prompts number entries by it), number, rank,
// bare (its title without them), parent, children, depth, chapter (the node
// of the chapter it is in, itself for a chapter, null for a part), skip
// (nothing to teach, or inside such an entry) and optional (marked so, or
// likely not part of the subject: see markOptional). A node's pages
// reach over what is inside it, also where the outline's levels do not say
// so; `stored` keeps the ones it was given. Kept per outline: the outline
// editor asks at every change.
const trees = new WeakMap()

export function contentsTree(outline) {
  if (!outline?.entries) return { nodes: [], byTitle: new Map() }
  if (!trees.has(outline)) trees.set(outline, buildTree(outline.entries, { paper: outline.source === 'paper' }))
  return trees.get(outline)
}

// paper: the contents are an exam paper's (test-paper-material.js). "解答题"
// and "Problems" are then what there is to teach, not what closes a chapter,
// and which questions are left out is said by the paper.
function buildTree(entries, { paper = false } = {}) {
  const nodes = entries.map((entry, index) => ({ ...entry, ...splitTitle(entry.title), ...(paper ? { number: null, rank: 0, optional: entry.optional === true } : {}), stored: { first: entry.first, last: entry.last }, n: index + 1, parent: null, children: [], skip: false }))
  const open = []
  for (const node of nodes) {
    while (open.length && !holds(open.at(-1), node)) open.pop()
    node.parent = open.at(-1) ?? null
    node.depth = node.parent ? node.parent.depth + 1 : 1
    node.parent?.children.push(node)
    if (node.parent?.optional) node.optional = true
    open.push(node)
  }
  for (const node of [...nodes].reverse()) {
    const { parent } = node
    if (!parent || !node.first) continue
    parent.first = Math.min(parent.first ?? node.first, node.first)
    parent.last = Math.max(parent.last ?? node.last, node.last)
    if (node.end > (parent.end ?? 0)) Object.assign(parent, { end: node.end, endLabel: node.endLabel })
  }
  const roots = nodes.filter(node => !node.parent)
  const holdsTopics = node => node.children.some(child => !apparatusOf(child))
  const mark = (siblings, inside) => {
    const kinds = siblings.map(node => (inside ? 'yes' : apparatusOf(node)))
    // A title over a whole document is what it is about, whatever its words
    // ("写给新手的 Git", "附录A 实验指导" in a file of its own).
    if (siblings === roots && kinds.every(Boolean)) siblings.forEach((node, index) => { if (holdsTopics(node)) kinds[index] = '' })
    // From the end: an index or a list of references comes after everything
    // taught, and a table of contents before it.
    let last = true
    for (let index = siblings.length - 1; index >= 0; index -= 1) {
      const node = siblings[index]
      const kind = kinds[index]
      node.skip = kind === 'yes'
        || (kind === 'contents' && !node.number && node.depth <= 2 && kinds.slice(0, index).every(Boolean) && !holdsTopics(node))
        || (kind === 'index' && !node.number && !node.parent && last)
        || (kind === 'references' && last)
      if (last && CLOSING.test(simple(node.bare))) markOptional(node)
      else if (!node.skip) last = false
      mark(node.children, node.skip)
    }
  }
  if (!paper) mark(roots, false)
  // Around the numbered chapters of a book stand things of all sorts without
  // a number ("随书光盘", "课程设计"): only one that opens the subject
  // ("绪论") is sure to be part of it.
  const numbered = roots.map(node => (node.skip ? 0 : node.number ? 1 : node.children.filter(child => child.number && !child.skip).length))
  const [from, to] = [numbered.findIndex(Boolean), numbered.findLastIndex(Boolean)]
  if (numbered.reduce((sum, count) => sum + count, 0) > 1) {
    for (const [index, node] of roots.entries()) if ((index < from || index > to) && !OPENING.test(simple(node.bare))) markOptional(node)
  }
  // A part ("第一篇", or "基础篇" with "第1章" inside), or a title over the
  // whole document, holds the chapters.
  const taught = roots.filter(node => !node.skip && !node.optional)
  const over = node => {
    const inside = node.children.filter(child => !child.skip)
    return inside.length > 0 && (node.rank === 1 || (node.rank !== 2 && (inside.some(child => child.rank === 2) || (taught.length === 1 && node === taught[0]))))
  }
  for (const node of nodes) node.chapter = node.parent?.chapter ?? (over(node) ? null : node)
  const byTitle = new Map()
  for (const node of nodes) byTitle.set(node.title, [...(byTitle.get(node.title) ?? []), node])
  return { nodes, byTitle }
}

function markOptional(node) {
  node.optional = true
  node.children.forEach(markOptional)
}

export function isInside(node, outer) {
  for (let at = node.parent; at; at = at.parent) if (at === outer) return true
  return false
}

// Where a source stands now. One made from a course used as a material names
// its entry by a key, as the passages in front of it grow with that course;
// null once the course has no such lesson, or has not taught it.
export function placedSource(source, outline) {
  if (!source?.key) return source
  const entry = outline?.entries?.find(item => item.key === source.key)
  return entry?.first ? { ...source, first: entry.first, last: entry.last } : null
}

// The entry a source (see lesson-sources.js) was made from: by its title and
// its place, the closest fit first. null when it names no entry.
export function namedEntry(tree, source) {
  if (source?.key) return tree.nodes.find(node => node.key === source.key && node.first) ?? null
  const size = node => node.last - node.first
  return (tree.byTitle.get(source?.title) ?? [])
    .filter(node => node.first && source.first >= node.first && source.last <= node.last)
    .sort((a, b) => size(a) - size(b))[0] ?? null
}

// Whether a source takes in the whole entry it names: all of its pages, or
// all of those the contents gave it.
export function takesAll(source, node) {
  const { first, last } = node.stored.first ? node.stored : node
  return source.first <= first && source.last >= last
}

// The finest entries to teach among those in `seen` (a set of n; every entry
// without one): nothing skipped, and only entries with text in the material.
export function sectionsOf(tree, seen) {
  const usable = node => !node.skip && Boolean(node.first) && (!seen || seen.has(node.n))
  const below = node => node.children.some(child => usable(child) || below(child))
  return tree.nodes.filter(node => usable(node) && !below(node))
}

// How many of an entry's passages a range of them reaches.
export function overlapOf(range, node) {
  return node.first ? Math.max(0, Math.min(range.last, node.last) - Math.max(range.first, node.first) + 1) : 0
}

// Whether a range takes in half of an entry or more.
export function covers(range, node) {
  return Boolean(node.first) && overlapOf(range, node) * 2 >= node.last - node.first + 1
}

// An entry's pages as a lesson's source.
export function entrySource(node, materialId) {
  const { first, last, title, page, end, label, endLabel, key } = node
  return { materialId, first, last, title, ...(key ? { key } : {}), ...(page ? { page, end: end ?? page } : {}), ...(page && label ? { label } : {}), ...(page && endLabel ? { endLabel } : {}) }
}

// ── what a prompt shows ─────────────────────────────────────────────────────

const sizeOf = (entries, ref) => entries.reduce((sum, entry) => sum + entry.title.length + (entry.said ?? 0) + entry.level * 2 + (ref ? 24 : 16), 0)

// Entries without their deepest levels, as many as it takes to fit maxChars.
function fitLevels(entries, maxChars, ref, levelOf = entry => entry.level) {
  let kept = entries
  while (sizeOf(kept, ref) > maxChars) {
    const levels = kept.map(levelOf)
    const deepest = Math.max(...levels)
    if (deepest === Math.min(...levels)) break
    kept = kept.filter(entry => levelOf(entry) < deepest)
  }
  return kept
}

// The entries of an outline a prompt has room for, each with its place in
// the whole outline (n): a long one loses its deepest levels first. Of a
// course used as a material the entries also say how far it is, and on what
// its lessons to come are (`about`), which goes before any level does.
// ref: whether each is numbered with its reference.
export function shownContents(outline, { maxChars = 2500, ref = false } = {}) {
  const course = outline?.source === 'course'
  const said = ({ note = '', about = '' }) => (course ? note.length + about.length : 0)
  const entries = (outline?.entries ?? []).map((entry, index) => ({ ...entry, n: index + 1, said: said(entry) }))
  const short = course && sizeOf(entries, ref) > maxChars ? entries.map(({ about: _left, ...entry }) => ({ ...entry, said: said(entry) })) : entries
  return fitLevels(short, maxChars, ref).map(({ said: _size, ...entry }) => entry)
}

// How much of its contents each of `count` materials shows in a course
// design prompt: 6,000 characters shared out, at least 800 each, and no more
// than 12,000 in all once there are more than 15 (a list that long keeps
// only its chapters).
export function contentsShare(count) {
  const materials = Math.max(1, count)
  return Math.max(Math.floor(6000 / materials), Math.min(800, Math.floor(12000 / materials)))
}

// Room for the contents of what one unit covers, and for the rest of them.
const UNIT_ROOM = Object.freeze({ own: 9000, rest: 1500 })

// The contents of the materials a unit of a course is written from: what
// the unit covers (its `sources`) with every level, marked `own`, and the
// rest of the same materials as far as there is room. Returns a map from
// material id to entries in the book's order. materials: [{ id, outline }].
export function unitContents(materials, sources) {
  const named = (materials ?? []).filter(material => material.outline?.entries?.length && sources?.some(source => source.materialId === material.id))
  return new Map(named.map(material => {
    const tree = contentsTree(material.outline)
    const own = new Set()
    for (const source of sources.filter(item => item.materialId === material.id).map(item => placedSource(item, material.outline)).filter(Boolean)) {
      const entry = namedEntry(tree, source)
      const whole = entry && takesAll(source, entry)
      for (const node of tree.nodes) if (whole ? node === entry || isInside(node, entry) : covers(source, node)) own.add(node)
    }
    const kept = fitLevels(tree.nodes.filter(node => own.has(node)), Math.floor(UNIT_ROOM.own / named.length), true, node => node.depth)
    const rest = fitLevels(tree.nodes.filter(node => !own.has(node)), Math.floor(UNIT_ROOM.rest / named.length), true)
    return [material.id, [...kept.map(node => ({ ...node, own: true })), ...rest].sort((a, b) => a.n - b.n)]
  }))
}
