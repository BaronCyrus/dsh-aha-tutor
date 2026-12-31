import assert from 'node:assert/strict'
import { test } from 'node:test'

import { contentsShare, contentsTree, entrySource, sectionsOf, shownContents, splitTitle, unitContents } from '../src/core/contents.js'
import { chapterUnit, fillPlan, fillSkeletonGap, insertInBook, insertUnit, isMissing, placeInBook, skeletonGaps, stillMissing, tocCoverage } from '../src/core/coverage.js'
import { LIMITS } from '../src/core/course-model.js'

const BOOK = 'mat_book0001'

// An outline from lines of "level title first-last"; pages are the passages.
function outline(lines) {
  return {
    source: 'bookmarks',
    entries: lines.trim().split('\n').map(line => {
      const [, level, title, first, last] = /^\s*(\d) (.+?)(?: (\d+)-(\d+))?$/u.exec(line)
      return { title, level: Number(level), ...(first ? { page: Number(first), end: Number(last), first: Number(first), last: Number(last) } : { page: 1, end: 1 }) }
    }),
  }
}

const STACKS = outline(`
1 前言 1-2
1 目录 3-4
1 第1章 绪论 5-10
2 1.1 数据结构的概念 5-7
2 1.2 算法分析 8-9
2 习题 10-10
1 第2章 线性表 11-30
2 2.1 顺序表 11-16
2 2.2 链表 17-26
3 2.2.1 单链表 17-20
3 2.2.2 双向链表 21-23
3 2.2.3 循环链表 24-26
2 *2.3 静态链表 27-28
2 本章小结 29-29
2 思考题与习题 30-30
1 第3章 栈和队列 31-50
2 3.1 栈 31-38
2 3.2 队列 39-46
2 3.3 栈与递归 47-49
2 习题 50-50
1 附录A 实验指导 51-55
2 A.1 实验环境 51-55
1 索引 56-60
`)
const material = { id: BOOK, title: '数据结构', outline: STACKS }
const entry = title => contentsTree(STACKS).nodes.find(node => node.title === title)
const on = title => entrySource(entry(title), BOOK)

let next = 0
const lesson = (title, ...sources) => ({ id: `lsn_${String(next += 1).padStart(6, '0')}`, title, sources })
const unit = (title, ...lessons) => ({ id: `unt_${title}`, title, lectures: [{ title: `${title}讲义`, lessons }] })
const course = (units, extra = {}) => ({ materialIds: [BOOK], units, ...extra })
// A 系统课 is checked down to the smallest headings.
const system = (units, extra = {}) => course(units, { scope: 'system', ...extra })
const check = (value, materials = [material]) => tocCoverage(value, materials)[0]
const missingOf = coverage => coverage.sections.filter(isMissing).map(section => section.title)
const titles = units => units.map(entry => entry.lectures.map(lecture => lecture.lessons.map(item => item.title)))

// ── reading a table of contents ─────────────────────────────────────────────

test('a contents title is taken apart: its number, what it calls itself, and whether it is optional', () => {
  const read = title => {
    const { number, rank, optional, bare } = splitTitle(title)
    return [number, rank, optional, bare]
  }
  assert.deepEqual(read('第三章 栈和队列'), ['3', 2, false, '栈和队列'])
  assert.deepEqual(read('第十二章'), ['12', 2, false, ''])
  assert.deepEqual(read('第3.2节 栈'), ['3.2', 3, false, '栈'])
  assert.deepEqual(read('第一編 緒論'), ['1', 1, false, '緒論'])
  assert.deepEqual(read('3-1 栈'), ['3.1', 0, false, '栈'])
  assert.deepEqual(read('Part II: Trees'), ['2', 1, false, 'Trees'])
  assert.deepEqual(read('Chapter 4 Graphs'), ['4', 2, false, 'Graphs'])
  for (const title of ['*3.5 双端队列', '3.5* 双端队列', '3.5 双端队列*', '＊3.5 双端队列', '3.5 双端队列（选学）', '【选学】3.5 双端队列', '*3.5 双端队列（选读内容）']) assert.deepEqual(read(title), ['3.5', 0, true, '双端队列'], title)
  assert.deepEqual(read('3.5 Heaps (optional)'), ['3.5', 0, true, 'Heaps'])
  assert.equal(splitTitle('阅读与思考 集合中元素的个数').optional, true)
  // Not numbers, and not optional.
  assert.deepEqual(read('3 个例子'), [null, 0, false, '3 个例子'])
  assert.deepEqual(read('2.5D 动画'), [null, 0, false, '2.5D 动画'])
  for (const title of ['A* 算法', '启发式搜索A*', 'Optional chaining', '**加粗标题**', '*强调标题*']) assert.equal(splitTitle(title).optional, false, title)
})

test('front and back matter, exercises and summaries hold nothing to teach; topics that use the same words do', () => {
  // Each title between two topics, where a word like "索引" is one.
  const skipped = title => contentsTree({ entries: ['第1章 导论', title, '第3章 展望'].map((name, index) => ({ title: name, level: 1, first: index + 1, last: index + 1 })) }).nodes[1].skip
  const apparatus = ['前言', '第二版前言', '中文版序', '推荐序一', '自序', '译者序', '致读者', '写给读者的话', '出版说明', '習題', '习题三', '3.6 习题', '思考题与习题', '复习思考题', '本章小结', '小结与习题', '章末总结', '归纳总结', '整理和复习', '总复习', '单元检测', '自测题', '参考文献', '参考答案', '部分习题答案', '附录A 线性代数基础', '附錄', '术语表', '后记',
    'Preface to the Second Edition', 'Acknowledgements', 'About the Author', 'To the Student', 'Front Matter', 'Exercises', 'Exercise 3.1', 'Review Questions', 'Chapter 3 Review', 'Chapter Summary', 'Problem Set 4', 'Further Reading', 'Key Terms', 'Practice Test', 'Answers to Odd-Numbered Exercises', 'Appendix B: Proofs', 'Bibliography', 'Glossary',
    'Lời nói đầu', 'Bài tập', 'Ôn tập chương 1', 'Tài liệu tham khảo', 'Phụ lục A']
  for (const title of apparatus) assert.equal(skipped(title), true, title)
  const topics = ['绪论', '复习函数', '一次函数', '序列', '顺序表', '有序表', '程序的结构', '数学归纳法', '单元测试', '练习曲', '第5章 使用说明', '总结与展望', '目录', '索引', '4.3 索引',
    'Introduction', 'Exercise', 'The Problem', 'Problem Solving', 'Optimization Problems', 'Review of Linear Algebra', 'Review of C', 'Summary Statistics', 'Solutions', 'Copyright Law', 'Cover Letters', 'References', 'Notes', 'Index',
    'Bài toán tối ưu']
  for (const title of topics) assert.equal(skipped(title), false, title)
})

test('what publishers put around a book holds nothing to teach', () => {
  const skipped = title => contentsTree({ entries: ['第1章 导论', title, '第3章 展望'].map((name, index) => ({ title: name, level: 1, first: index + 1, last: index + 1 })) }).nodes[1].skip
  for (const title of ['推荐语', '荐语', '赞誉', '本书赞誉', '对本书的赞誉', '专家推荐', '业界推荐', '媒体评论', '版权信息', '版权声明', '书名', '封二', '关于封面插图', '资源与支持', '服务与支持', '读者服务', '教学支持', '本书配套资源', '写在前面', '写在最后的话', '卷首语', '编写委员会', '编委会名单', '丛书编委会', '译者的话', '编后记', '鸣谢', '献给我的父母', '彩插', '本书结构', '本书使用方法', '参考资料', '参考书目',
    'Advance Praise', 'Half Title', 'Inside Front Cover', 'Conventions Used in This Book', 'Who This Book Is For', 'Publisher’s Note']) assert.equal(skipped(title), true, title)
  // The same words in a topic, or in a numbered chapter.
  for (const title of ['推荐系统', '版权法', '第5章 版权声明', '第6章 读者服务', '资源分配', '服务与绑定', '教学设计', '支持向量机', '书名号的用法', '参考系', '写在黑板上的公式', '编写测试', '列车编组', '编组', 'Title', 'Praise and Reward']) assert.equal(skipped(title), false, title)
})

test('in a book of numbered chapters, a title without a number outside them is optional unless it opens the subject', () => {
  const marks = lines => contentsTree(outline(lines)).nodes.filter(node => !node.skip).map(node => `${node.title}${node.optional ? '*' : ''}`)
  assert.deepEqual(marks('1 致敬经典 1-1\n1 绪论 2-5\n2 研究对象 2-3\n1 第1章 力 6-9\n1 专题 桥梁 10-11\n1 第2章 运动 12-15\n1 课程设计 16-19\n2 任务书 16-17'), ['致敬经典*', '绪论', '研究对象', '第1章 力', '专题 桥梁', '第2章 运动', '课程设计*', '任务书*'])
  assert.deepEqual(marks('1 Colophon 1-1\n1 Introduction 2-3\n1 1. Setup 4-5\n1 2. Usage 6-7\n1 Epilogue 8-8'), ['Colophon*', 'Introduction', '1. Setup', '2. Usage', 'Epilogue*'])
  // The chapters may be inside one entry, and without numbers nothing tells.
  assert.deepEqual(marks('1 随书光盘 1-1\n1 正文 2-9\n2 第1章 力 2-5\n2 第2章 运动 6-9'), ['随书光盘*', '正文', '第1章 力', '第2章 运动'])
  assert.deepEqual(marks('1 春 1-2\n1 夏 3-4\n1 第1章 秋 5-6'), ['春', '夏', '第1章 秋'])
  // Closing words end a chapter or a book.
  assert.deepEqual(marks('1 第1章 力 1-6\n2 1.1 重力 1-3\n2 1.2 结束语 4-4\n2 习题 5-6\n1 第2章 运动 7-9\n2 2.1 结语 7-7\n2 2.2 速度 8-9'), ['第1章 力', '1.1 重力', '1.2 结束语*', '第2章 运动', '2.1 结语', '2.2 速度'])
})

test('a contents list, an index and a reference list are told from topics of the same name by where they stand', () => {
  const skips = lines => contentsTree(outline(lines)).nodes.filter(node => node.skip).map(node => node.title)
  assert.deepEqual(skips('1 目录 1-1\n1 文件系统 2-9\n2 文件 2-3\n2 目录 4-6\n2 索引 7-9\n1 索引 10-12\n1 封底 13-13'), ['目录', '索引', '封底'])
  assert.deepEqual(skips('1 操作系统笔记 1-9\n2 目录 1-1\n2 进程 2-5\n2 目录与文件 6-9'), ['目录'])
  assert.deepEqual(skips('1 Chapter 4 Compound Types 1-9\n2 References 1-4\n2 Pointers 5-8\n2 References 9-9'), ['References'])
  // Lists of figures go the way of the contents; one that holds the chapters does not.
  assert.deepEqual(skips('1 简要目录 1-1\n1 目录 2-3\n2 插图目录 3-3\n1 第1章 栈 4-9'), ['简要目录', '目录', '插图目录'])
  assert.deepEqual(skips('1 封面 1-1\n1 目录 2-3\n2 第1章 栈 4-9\n2 第2章 队列 10-19\n2 习题 20-20'), ['封面', '习题'])
  // A title over the whole document is what it is about.
  assert.deepEqual(skips('1 写给新手的栈与队列 1-9\n2 栈 1-4\n2 队列 5-8\n2 习题 9-9'), ['习题'])
  assert.deepEqual(skips('1 附录A 实验指导 1-9\n2 A.1 实验环境 1-4\n2 A.2 常用命令 5-9'), [])
  // Everything inside an appendix goes with it.
  assert.deepEqual(skips('1 正文 1-3\n1 附录 4-9\n2 实验环境 4-6\n2 常用命令 7-9'), ['附录', '实验环境', '常用命令'])
})

test('entries at the same level are nested by their numbers and names', () => {
  const inside = lines => contentsTree(outline(lines)).nodes.map(node => [node.title, node.parent?.title ?? null, node.chapter?.title ?? null])
  // A flat list of bookmarks.
  assert.deepEqual(inside('1 第一篇 基础 1-1\n1 第1章 绪论 2-2\n1 1.1 概念 2-3\n1 1.1.1 术语 3-3\n1 1.2 算法 4-5\n1 第2章 线性表 6-6\n1 第一节 顺序表 6-7'), [
    ['第一篇 基础', null, null],
    ['第1章 绪论', '第一篇 基础', '第1章 绪论'],
    ['1.1 概念', '第1章 绪论', '第1章 绪论'],
    ['1.1.1 术语', '1.1 概念', '第1章 绪论'],
    ['1.2 算法', '第1章 绪论', '第1章 绪论'],
    ['第2章 线性表', '第一篇 基础', '第2章 线性表'],
    ['第一节 顺序表', '第2章 线性表', '第2章 线性表'],
  ])
  // A title over the whole document is not a chapter; one chapter alone is.
  assert.deepEqual(inside('1 数据结构讲义 1-9\n2 栈 1-4\n2 队列 5-9').map(row => row[2]), [null, '栈', '队列'])
  assert.deepEqual(inside('1 第3章 栈和队列 1-9\n2 3.1 栈 1-4\n2 3.2 队列 5-9').map(row => row[2]), ['第3章 栈和队列', '第3章 栈和队列', '第3章 栈和队列'])
  // A part need not say it is one, and what stands around the chapters does not count.
  assert.deepEqual(inside('1 基础篇 1-6\n2 第1章 绪论 1-3\n2 第2章 栈 4-6\n1 提高篇 7-9\n2 第3章 图 7-9').map(row => row[2]), [null, '第1章 绪论', '第2章 栈', null, '第3章 图'])
  assert.deepEqual(inside('1 随书光盘 1-1\n1 数据结构 2-9\n2 1. 栈 2-5\n2 2. 队列 6-9').map(row => row[2]), ['随书光盘', null, '1. 栈', '2. 队列'])
  // A part with nothing to teach inside is itself what is taught.
  assert.deepEqual(inside('1 第一篇 导论 1-4\n2 习题 5-5\n1 第二篇 应用 6-9').map(row => row[2]), ['第一篇 导论', '第一篇 导论', '第二篇 应用'])
})

test("an entry's pages reach over what is inside it, and an entry without text of its own gets them from there", () => {
  const { nodes } = contentsTree({ entries: [
    { title: '4.2 遍历', level: 3, page: 80, end: 80, first: 100, last: 100 },
    { title: '4.2.1 先序', level: 3, page: 80, end: 82, first: 100, last: 104, endLabel: '82' },
    { title: '第5章 图', level: 1, page: 90, end: 90 },
    { title: '5.1 存储', level: 2, page: 91, end: 95, first: 110, last: 118 },
  ] })
  assert.deepEqual(nodes.map(node => [node.first, node.last, node.end]), [[100, 104, 82], [100, 104, 82], [110, 118, 95], [110, 118, 95]])
  assert.deepEqual(nodes[0].stored, { first: 100, last: 100 })
  assert.deepEqual(contentsTree(null).nodes, [])
})

test('the sections to check are the finest entries shown, without apparatus', () => {
  const tree = contentsTree(STACKS)
  const names = seen => sectionsOf(tree, seen).map(node => node.title)
  assert.deepEqual(names(), ['1.1 数据结构的概念', '1.2 算法分析', '2.1 顺序表', '2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表', '*2.3 静态链表', '3.1 栈', '3.2 队列', '3.3 栈与递归'])
  const level = max => new Set(tree.nodes.filter(node => node.level <= max).map(node => node.n))
  assert.deepEqual(names(level(2)).slice(2, 5), ['2.1 顺序表', '2.2 链表', '*2.3 静态链表'])
  assert.deepEqual(names(level(1)), ['第1章 绪论', '第2章 线性表', '第3章 栈和队列'])
})

test('a prompt shows a contents list without its deepest levels when it is long', () => {
  assert.equal(shownContents(STACKS, { maxChars: 6000, ref: true }).length, 23)
  const shorter = shownContents(STACKS, { maxChars: 700, ref: true })
  assert.deepEqual([...new Set(shorter.map(item => item.level))], [1, 2])
  assert.equal(shorter.find(item => item.title === '*2.3 静态链表').n, 13)
  // Chapters are never dropped, however long the list.
  assert.equal(shownContents(STACKS, { maxChars: 10 }).length, 7)
  assert.deepEqual([1, 2, 8, 30].map(contentsShare), [6000, 3000, 800, 400])
})

// ── what a course teaches ───────────────────────────────────────────────────

test('a section is taught by a lesson made from it or from half its pages; what is left is missing', () => {
  const coverage = check(system([
    unit('绪论', lesson('概念', on('1.1 数据结构的概念')), lesson('分析', { materialId: BOOK, first: 8, last: 8, title: '' })),
    unit('线性表', lesson('顺序表', on('2.1 顺序表')), lesson('单链表', on('2.2.1 单链表'))),
    unit('栈', lesson('栈（上）', { ...on('3.1 栈'), first: 31, last: 32 })),
  ]))
  assert.equal(coverage.checked, true)
  assert.equal(coverage.chapters, false)
  assert.deepEqual([coverage.total, coverage.taught, coverage.missing], [9, 4, 5])
  // 3.1 has a lesson on two of its eight pages: that is not the section.
  assert.deepEqual(missingOf(coverage), ['2.2.2 双向链表', '2.2.3 循环链表', '3.1 栈', '3.2 队列', '3.3 栈与递归'])
  const listed = title => coverage.sections.find(section => section.title === title)
  assert.deepEqual(listed('2.1 顺序表').lessons.map(item => item.title), ['顺序表'])
  assert.deepEqual(listed('2.1 顺序表').chapter, { n: 7, title: '第2章 线性表' })
  assert.deepEqual([listed('3.2 队列').page, listed('3.2 队列').end], [39, 46])
  assert.equal(listed('*2.3 静态链表').optional, true)
})

test('a lesson made from one section does not teach the next one on the same page', () => {
  const crowded = { id: BOOK, title: '讲义', outline: outline('1 第1章 集合 1-3\n2 1.1 概念 1-2\n2 1.2 记号 2-2\n2 1.3 运算 2-3') }
  const at = title => entrySource(contentsTree(crowded.outline).nodes.find(node => node.title === title), BOOK)
  assert.deepEqual(missingOf(check(course([unit('集合', lesson('概念', at('1.1 概念')))]), [crowded])), ['1.2 记号', '1.3 运算'])
  assert.deepEqual(missingOf(check(course([unit('集合', lesson('全部', at('1.1 概念'), at('1.2 记号'), at('1.3 运算')))]), [crowded])), [])
})

test('a lesson on the pages of two sections teaches both; one that runs through three or more teaches none', () => {
  const missing = (...lessons) => missingOf(check(system([unit('全书', ...lessons)])))
  const all = ['1.1 数据结构的概念', '1.2 算法分析', '2.1 顺序表', '2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表', '3.1 栈', '3.2 队列', '3.3 栈与递归']
  assert.deepEqual(missing(lesson('绪论', on('第1章 绪论'))), all.filter(title => !title.startsWith('1.')))
  assert.deepEqual(missing(lesson('栈和队列', on('第3章 栈和队列'))), all)
  // By pages alone, just the same.
  assert.deepEqual(missing(lesson('链表（上）', { materialId: BOOK, first: 17, last: 23, title: '' })), all.filter(title => !['2.2.1 单链表', '2.2.2 双向链表'].includes(title)))
  assert.deepEqual(missing(lesson('栈和队列', { materialId: BOOK, first: 31, last: 49, title: '' })), all)
  // The three it names, it teaches, and as well when it names the section they make up.
  const lists = all.filter(title => !title.startsWith('2.2'))
  assert.deepEqual(missing(lesson('链表', on('2.2.1 单链表'), on('2.2.2 双向链表'), on('2.2.3 循环链表'))), lists)
  assert.deepEqual(missing(lesson('链表', on('2.2 链表'))), lists)
  assert.deepEqual(missing(lesson('链表', { materialId: BOOK, first: 17, last: 26, title: '' })), lists)
  // It teaches what it names besides.
  assert.deepEqual(missing(lesson('线性表', on('第2章 线性表'), on('3.1 栈'))), all.filter(title => title !== '3.1 栈'))
})

test('a lesson teaches up to four sections it names; one that names more runs through them', () => {
  const all = ['1.1 数据结构的概念', '1.2 算法分析', '2.1 顺序表', '2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表', '3.1 栈', '3.2 队列', '3.3 栈与递归']
  const missing = (...names) => missingOf(check(system([unit('全书', lesson('一讲', ...names.map(on)))])))
  const four = ['2.1 顺序表', '2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表']
  assert.deepEqual(missing(...four), all.filter(title => !four.includes(title)))
  assert.deepEqual(missing(...four, '3.1 栈'), all)
  // Another lesson on one of them still teaches it.
  assert.deepEqual(missingOf(check(system([unit('全书', lesson('概览', ...[...four, '3.1 栈'].map(on)), lesson('栈', on('3.1 栈')))]))), all.filter(title => title !== '3.1 栈'))
  // A few pages in all are one lesson, however many headings are named.
  const short = { id: BOOK, title: '讲义', outline: outline(['1 第1章 记号 1-6', ...Array.from({ length: 6 }, (_, index) => `2 1.${index + 1} 记号${index + 1} ${index + 1}-${index + 1}`), '1 第2章 运算 7-9', '2 2.1 加法 7-9'].join('\n')) }
  const named = contentsTree(short.outline).nodes.filter(node => /^1\./u.test(node.title)).map(node => entrySource(node, BOOK))
  assert.deepEqual(missingOf(check(course([unit('记号', lesson('全部记号', ...named))]), [short])), ['2.1 加法'])
})

test('many headings on a few pages are one lesson; on more pages they are not', () => {
  const crowded = pages => ({ id: BOOK, title: '讲义', outline: outline(['1 第1章 树 1-40', '2 1.1 概念 1-4', `2 1.2 遍历 5-${4 + pages}`, ...Array.from({ length: 5 }, (_, index) => `3 1.2.${index + 1} 方法${index + 1} ${5 + Math.floor(index * pages / 5)}-${5 + Math.max(Math.floor(index * pages / 5), Math.floor((index + 1) * pages / 5) - 1)}`), '1 第2章 图 41-46', '2 2.1 存储 41-42', '2 2.2 遍历 43-44', '2 2.3 最短路径 45-46'].join('\n')) })
  const missing = (book, title) => {
    const at = contentsTree(book.outline).nodes.find(node => node.title === title)
    return missingOf(check(system([unit('树', lesson('一讲', entrySource(at, BOOK)))]), [book]))
  }
  assert.deepEqual(missing(crowded(5), '1.2 遍历'), ['1.1 概念', '2.1 存储', '2.2 遍历', '2.3 最短路径'])
  assert.equal(missing(crowded(15), '1.2 遍历').length, 9)
  // A chapter of a handout, too.
  assert.deepEqual(missing(crowded(15), '第2章 图').filter(title => title.startsWith('2.')), [])
  // A page several headings share is one page; without pages, passages count.
  const notes = where => ({ id: BOOK, title: '笔记', outline: { entries: [
    { title: '第1章 排序', level: 1, ...where(1, 3) },
    ...Array.from({ length: 9 }, (_, index) => ({ title: `1.${index + 1} 方法${index + 1}`, level: 2, ...where(1 + Math.floor(index / 3), 1 + Math.floor(index / 3)) })),
    { title: '第2章 查找', level: 1, ...where(4, 12) },
    ...Array.from({ length: 3 }, (_, index) => ({ title: `2.${index + 1} 结构${index + 1}`, level: 2, ...where(4 + index * 3, 6 + index * 3) })),
  ] } })
  for (const book of [notes((page, end) => ({ page, end, first: page, last: end })), notes((first, last) => ({ first, last }))]) {
    assert.deepEqual(missing(book, '第1章 排序'), ['2.1 结构1', '2.2 结构2', '2.3 结构3'])
    assert.equal(missing(book, '第2章 查找').length, 12)
  }
})

test('any other course is checked by the sections of its chapters, not by the headings inside them', () => {
  const coverage = check(course([unit('线性表', lesson('链表', on('2.2 链表')))]))
  assert.deepEqual(coverage.sections.map(section => section.title), ['1.1 数据结构的概念', '1.2 算法分析', '2.1 顺序表', '2.2 链表', '*2.3 静态链表', '3.1 栈', '3.2 队列', '3.3 栈与递归'])
  assert.deepEqual([coverage.total, coverage.taught], [7, 1])
  // Lessons on what is inside a section teach it when they are half of it.
  const taught = (...lessons) => !missingOf(check(course([unit('线性表', ...lessons)]))).includes('2.2 链表')
  assert.equal(taught(lesson('单链表', on('2.2.1 单链表'))), false)
  assert.equal(taught(lesson('单链表', on('2.2.1 单链表')), lesson('循环链表', on('2.2.3 循环链表'))), true)
  assert.equal(taught(lesson('单链表和循环链表', on('2.2.1 单链表'), on('2.2.3 循环链表'))), true)
  // What a lesson names counts, also when it runs through a chapter besides.
  assert.equal(taught(lesson('栈和单链表', on('第3章 栈和队列'), on('2.2.1 单链表')), lesson('循环链表', on('2.2.3 循环链表'))), true)
  // A chapter it takes whole is one run through, and planned by its sections.
  assert.deepEqual(missingOf(check(course([unit('栈', lesson('栈和队列', on('第3章 栈和队列')))]))).filter(title => title.startsWith('3.')), ['3.1 栈', '3.2 队列', '3.3 栈与递归'])
  assert.deepEqual(fillPlan(course([unit('绪论', lesson('绪论', on('第1章 绪论')))]), [material]).map(task => task.unit.points), [['顺序表', '链表'], ['栈', '队列', '栈与递归']])
})

test('lessons that share the pages of a section teach it together', () => {
  const part = (first, last) => ({ ...on('3.1 栈'), first, last, page: first, end: last })
  const missing = (...lessons) => missingOf(check(course([unit('栈', ...lessons)]))).includes('3.1 栈')
  assert.equal(missing(lesson('上', part(31, 32))), true)
  assert.equal(missing(lesson('上', part(31, 32)), lesson('下', part(35, 36))), false)
  // The same pages twice are not more pages.
  assert.equal(missing(lesson('上', part(31, 32)), lesson('再讲', part(31, 33))), true)
  assert.equal(missing(lesson('整讲', part(31, 32), part(37, 38))), false)
})

test('the check goes no deeper than the teacher saw, unless a lesson is made from a deeper entry', () => {
  // 700 characters each for 17 materials: this one shows its chapters and
  // sections, not the entries inside 2.2.
  const many = { materialIds: [BOOK, ...Array.from({ length: 16 }, (_, index) => `mat_other0${index + 10}`)] }
  const coverage = value => check(system(value, many))
  const sections = coverage([unit('一', lesson('概念', on('1.1 数据结构的概念')))]).sections.map(section => section.title)
  assert.equal(sections.includes('2.2 链表'), true)
  assert.equal(sections.includes('2.2.1 单链表'), false)
  const deeper = coverage([unit('一', lesson('单链表', on('2.2.1 单链表')))])
  assert.deepEqual(missingOf(deeper).filter(title => title.startsWith('2.')), ['2.1 顺序表', '2.2.2 双向链表', '2.2.3 循环链表'])
  // A unit of a 系统课 was written from all of its chapters' contents.
  const unitWise = check(system([unit('二', lesson('顺序表', on('2.1 顺序表')))], { ...many, skeleton: { units: [{ id: 'unt_二', sources: [on('第2章 线性表')] }] } }))
  assert.deepEqual(missingOf(unitWise).filter(title => title.startsWith('2.')), ['2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表'])
})

test('in a course made of several, a book is checked as far as its own course\'s teacher saw it', () => {
  // Alone in its course the book's 60 sections were shown; beside 29 others only its chapters would have been.
  const lines = Array.from({ length: 6 }, (_, chapter) => [`1 第${chapter + 1}章 主题${chapter + 1} ${chapter * 10 + 1}-${chapter * 10 + 10}`, ...Array.from({ length: 10 }, (_, at) => `2 ${chapter + 1}.${at + 1} 小节${chapter + 1}-${at + 1} ${chapter * 10 + at + 1}-${chapter * 10 + at + 1}`)].join('\n')).join('\n')
  const book = { id: BOOK, title: '课本', outline: outline(lines) }
  const unit = { id: 'unt_only00001', title: '一', lectures: [{ id: 'lec_only00001', title: '一', lessons: [{ id: 'les_only00001', title: '小节1-1', concepts: [], sources: [{ materialId: BOOK, first: 1, last: 1, title: '1.1 小节1-1', page: 1, end: 1 }] }] }] }
  const others = Array.from({ length: 29 }, (_, index) => `mat_other${String(index).padStart(5, '0')}`)
  const [alone] = tocCoverage({ units: [unit], materialIds: [BOOK] }, [book])
  const merged = { units: [unit], materialIds: [BOOK, ...others], parts: [{ courseId: 'crs_a00000001', materialIds: [BOOK], units: [unit.id] }, { courseId: 'crs_b00000001', materialIds: others, units: [] }] }
  assert.equal(alone.total, 60)
  assert.deepEqual(tocCoverage(merged, [book])[0], alone)
  const { parts: _none, ...one } = merged
  assert.ok(tocCoverage(one, [book])[0].total < 60, 'as one course of 30 materials it would not be')
})

test('a book too long to show more is checked by its chapters', () => {
  const long = { id: BOOK, title: '厚书', outline: { entries: Array.from({ length: 20 }, (_, chapter) => [
    { title: `第${chapter + 1}章 主题${chapter + 1}`, level: 1, first: chapter * 20 + 1, last: chapter * 20 + 20 },
    ...Array.from({ length: 9 }, (_, index) => ({ title: `${chapter + 1}.${index + 1} 小题${index + 1}`, level: 2, first: chapter * 20 + index * 2 + 1, last: chapter * 20 + index * 2 + 2 })),
  ]).flat() } }
  const at = n => entrySource(contentsTree(long.outline).nodes[n - 1], BOOK)
  const coverage = check(course([unit('一', lesson('第一章', at(1)), lesson('第二章', at(11)))]), [long])
  assert.equal(coverage.chapters, true)
  assert.deepEqual([coverage.total, coverage.taught], [20, 2])
  // A chapter written out section by section is checked that way, the rest stay chapters.
  const mixed = check(course([unit('一', lesson('第一章', at(1)), lesson('2.1', at(12)))]), [long])
  assert.deepEqual([mixed.chapters, mixed.total, mixed.taught], [false, 28, 2])
})

test('sections marked optional and those the learner leaves out are not missing', () => {
  const skip = title => ({ materialId: BOOK, n: entry(title).n, title })
  const units = [unit('绪论', lesson('概念', on('1.1 数据结构的概念')))]
  const before = check(system(units))
  const after = check(system(units, { tocSkips: [skip('3.3 栈与递归'), { ...skip('3.2 队列'), title: '别的书' }, { ...skip('3.1 栈'), materialId: 'mat_other001' }] }))
  assert.deepEqual([before.total, before.missing], [9, 8])
  assert.deepEqual([after.total, after.missing], [8, 7])
  assert.equal(after.sections.find(section => section.title === '3.3 栈与递归').skipped, true)
})

test('a material no lesson is bound to is not checked, and sections without text are only counted', () => {
  assert.deepEqual(check(course([unit('绪论', lesson('概念'))])), { id: BOOK, title: '数据结构', checked: false, chapters: false, total: 0, taught: 0, missing: 0, unread: 0, sections: [] })
  assert.deepEqual(tocCoverage(course([unit('绪论', lesson('概念', on('1.1 数据结构的概念')))]), [{ id: BOOK, title: '没有目录' }, { ...material, id: 'mat_notmine1' }]), [])
  const scanned = { ...material, outline: outline('1 第1章 绪论 1-4\n2 1.1 概念 1-4\n2 1.2 扫描页\n1 第2章 线性表 5-9') }
  const coverage = check(course([unit('绪论', lesson('概念', { materialId: BOOK, first: 1, last: 4, title: '1.1 概念' }))]), [scanned])
  assert.deepEqual([coverage.total, coverage.taught, coverage.unread], [2, 1, 1])
  // Counted at the level the course is checked at.
  const pictures = { ...material, outline: outline('1 第1章 绪论 1-4\n2 1.1 概念 1-4\n2 1.2 扫描页\n3 1.2.1 图一\n3 1.2.2 图二\n3 1.2.3 图三') }
  const units = [unit('绪论', lesson('概念', { materialId: BOOK, first: 1, last: 4, title: '1.1 概念' }))]
  assert.deepEqual([check(course(units), [pictures]).unread, check(system(units), [pictures]).unread], [1, 3])
})

// ── where a section goes ────────────────────────────────────────────────────

test('a new lesson goes after the one on the closest pages before it, or before the closest after it', () => {
  const units = [
    unit('链表', lesson('单链表', on('2.2.1 单链表')), lesson('练一练'), lesson('循环链表', on('2.2.3 循环链表'))),
    unit('队列', lesson('队列（上）', on('3.2 队列')), lesson('队列（下）', on('3.2 队列'))),
    unit('复习', lesson('回顾队列', on('3.2 队列'))),
  ]
  const put = title => {
    const placed = insertInBook(units, lesson('新', on(title)), BOOK, STACKS)
    return [placed.unit, ...titles(placed.units)[placed.unit]]
  }
  assert.deepEqual(put('2.2.2 双向链表'), [0, ['单链表', '新', '练一练', '循环链表']])
  assert.deepEqual(put('2.1 顺序表'), [0, ['新', '单链表', '练一练', '循环链表']])
  // The first section of a chapter goes with the rest of it, not to the end of the unit before.
  assert.deepEqual(put('3.1 栈'), [1, ['新', '队列（上）', '队列（下）']])
  assert.deepEqual(put('1.2 算法分析'), [0, ['新', '单链表', '练一练', '循环链表']])
  // After both lessons on 3.2, not after the review that comes back to it.
  assert.deepEqual(put('3.3 栈与递归'), [1, ['队列（上）', '队列（下）', '新']])
  assert.deepEqual(titles(units)[0], [['单链表', '练一练', '循环链表']])
  // Nothing from the book: at the end.
  assert.deepEqual(titles(insertInBook([unit('一', lesson('甲')), unit('二', lesson('乙'))], lesson('新', on('3.1 栈')), BOOK, STACKS).units), [[['甲']], [['乙', '新']]])
  assert.equal(placeInBook([unit('一', lesson('甲'))], [on('3.1 栈')], BOOK, STACKS), null)
  assert.deepEqual(titles(insertInBook([], lesson('新', on('3.1 栈')), BOOK, STACKS).units), [[['新']]])
})

test('a lesson on two chapters belongs to the one most of it is on', () => {
  const put = (units, title) => titles(insertInBook(units, lesson('新', on(title)), BOOK, STACKS).units).flat()
  // It ends on 3.2, but the lessons of chapter 3 are in the next unit.
  const mixed = [unit('线性表', lesson('表和队列', on('2.1 顺序表'), on('2.2.1 单链表'), on('3.2 队列'))), unit('栈', lesson('栈', on('3.1 栈')))]
  assert.deepEqual(put(mixed, '3.3 栈与递归'), [['表和队列'], ['栈', '新']])
  assert.deepEqual(put(mixed, '2.2.2 双向链表'), [['表和队列', '新'], ['栈']])
  // With no lesson of its own chapter, a section goes to the one that has some of it.
  assert.deepEqual(put(mixed.slice(0, 1), '3.3 栈与递归'), [['表和队列', '新']])
  // On as many sections of both, it belongs to the later: the early one may only be recalled.
  assert.deepEqual(put([unit('绪论', lesson('概念', on('1.1 数据结构的概念'))), unit('栈', lesson('栈', on('1.1 数据结构的概念'), on('3.1 栈')))], '1.2 算法分析'), [['概念', '新'], ['栈']])
})

test('a section between two that one lesson teaches goes after that lesson', () => {
  const units = [unit('栈', lesson('栈与递归', on('3.1 栈'), on('3.3 栈与递归')), lesson('练一练'))]
  assert.deepEqual(titles(insertInBook(units, lesson('新', on('3.2 队列')), BOOK, STACKS).units), [[['栈与递归', '新', '练一练']]])
})

test('lessons added one after another stand in the order of the book', () => {
  const add = (units, ...names) => titles(names.reduce((current, title) => insertInBook(current, lesson(title, on(title)), BOOK, STACKS).units, units)).flat(2)
  // 3.2 belongs after the lesson that has 3.1, and after 2.2.2 put there before it.
  assert.deepEqual(add([unit('混合', lesson('表和栈', on('2.1 顺序表'), on('2.2.1 单链表'), on('3.1 栈')))], '2.2.2 双向链表', '3.2 队列'), ['表和栈', '2.2.2 双向链表', '3.2 队列'])
  // A review that goes back to the start of the chapter does not hold them up.
  assert.deepEqual(add([unit('栈', lesson('栈', on('3.1 栈')), lesson('队列', on('3.2 队列')), lesson('回顾栈', on('3.1 栈')))], '3.3 栈与递归'), ['栈', '队列', '3.3 栈与递归', '回顾栈'])
})

test('a lesson that runs through many sections is not where one of them goes', () => {
  const overview = lesson('全书概览', ...['1.1 数据结构的概念', '1.2 算法分析', '2.1 顺序表', '2.2.1 单链表', '3.1 栈', '3.2 队列'].map(on))
  const units = [unit('导学', overview), unit('栈', lesson('栈', on('3.1 栈')))]
  assert.deepEqual(titles(insertInBook(units, lesson('新', on('3.2 队列')), BOOK, STACKS).units).flat(), [['全书概览'], ['栈', '新']])
})

test('a full lecture goes on in a second one, and a full unit has no room', () => {
  const full = (title, count = LIMITS.lessonsPerLecture) => ({ title, lessons: Array.from({ length: count }, (_, index) => lesson(`${title}${index + 1}`, on('3.1 栈'))) })
  const placed = insertInBook([{ id: 'unt_a', title: '栈', lectures: [full('栈')] }], lesson('新', on('3.2 队列')), BOOK, STACKS)
  assert.deepEqual(placed.units[0].lectures.map(lecture => [lecture.title, lecture.lessons.length]), [['栈', 5], ['栈（二）', 4]])
  assert.equal(placed.units[0].lectures[1].lessons.at(-1).title, '新')
  const again = insertInBook([{ id: 'unt_a', title: 'Stacks', lectures: [full('Stacks (2)')] }], lesson('new', on('3.2 队列')), BOOK, STACKS)
  assert.deepEqual(again.units[0].lectures.map(lecture => lecture.title), ['Stacks (2)', 'Stacks (3)'])
  const crammed = [{ id: 'unt_a', title: '栈', lectures: Array.from({ length: LIMITS.lecturesPerUnit }, (_, index) => full(`栈${index}`)) }]
  assert.deepEqual(insertInBook(crammed, lesson('新', on('3.2 队列')), BOOK, STACKS), { units: null, unit: 0 })
})

test('a new unit goes after the unit that teaches the pages before its chapter', () => {
  const units = [unit('先修', lesson('补课')), unit('绪论', lesson('概念', on('1.1 数据结构的概念')), lesson('先看一眼队列', on('3.2 队列'))), unit('栈', lesson('递归', on('3.3 栈与递归')))]
  const names = list => list.map(item => item.title)
  assert.deepEqual(names(insertUnit(units, unit('线性表'), [on('第2章 线性表')], BOOK, STACKS)), ['先修', '绪论', '线性表', '栈'])
  // Before everything from the book, but after what is not from it.
  assert.deepEqual(names(insertUnit([units[0], units[2]], unit('绪论'), [on('第1章 绪论')], BOOK, STACKS)), ['先修', '绪论', '栈'])
  const skeleton = [{ title: '绪论', sources: [on('第1章 绪论')] }, { title: '栈', sources: [on('第3章 栈和队列')] }]
  assert.deepEqual(names(insertUnit(skeleton, { title: '线性表' }, [on('第2章 线性表')], BOOK, STACKS)), ['绪论', '线性表', '栈'])
})

test('filling a course: new units for chapters nothing teaches, lessons for the rest', () => {
  const plan = fillPlan(course([unit('绪论', lesson('概念', on('1.1 数据结构的概念'))), unit('链表', lesson('单链表', on('2.2.1 单链表')), lesson('双向和循环', on('2.2.2 双向链表'), on('2.2.3 循环链表')))], { scope: 'system' }), [material])
  const named = task => [task.unitId, task.sections.map(section => STACKS.entries[section.n - 1].title), task.lessons]
  assert.deepEqual(plan.slice(0, -1).map(named), [['unt_绪论', ['1.2 算法分析'], 1], ['unt_链表', ['2.1 顺序表'], 2]])
  assert.deepEqual(plan.at(-1), {
    materialId: BOOK,
    sections: ['3.1 栈', '3.2 队列', '3.3 栈与递归'].map(title => ({ materialId: BOOK, n: entry(title).n })),
    lessons: 5,
    unit: {
      title: '栈和队列', summary: '', objectives: [], points: ['栈', '队列', '栈与递归'], lessons: 5,
      sources: [{ materialId: BOOK, first: 31, last: 50, title: '第3章 栈和队列', page: 31, end: 50 }],
    },
  })
  // A section left out of a chapter is not in its unit either.
  const partly = fillPlan(system([unit('绪论', lesson('概念', on('1.1 数据结构的概念')))], { tocSkips: [{ materialId: BOOK, n: entry('3.2 队列').n, title: '3.2 队列' }] }), [material]).filter(task => task.unit)
  assert.deepEqual(partly.map(task => task.unit.points), [['顺序表', '单链表', '双向链表', '循环链表'], ['栈', '栈与递归']])
  assert.deepEqual(partly[1].unit.sources.map(source => source.title), ['3.1 栈', '3.3 栈与递归'])
  // With no room for another unit, its sections go to the units there are.
  const many = Array.from({ length: LIMITS.units }, (_, index) => unit(`单元${index}`, lesson('概念', on('1.1 数据结构的概念'))))
  assert.deepEqual(fillPlan(system(many), [material]).map(task => [task.unitId, task.sections.length]), [['unt_单元0', 8]])
  // Only some of them, when asked; what is taught already is not asked for again.
  const some = fillPlan(course([unit('绪论', lesson('概念', on('1.1 数据结构的概念')))]), [material], ['1.1 数据结构的概念', '1.2 算法分析', '3.2 队列'].map(title => ({ materialId: BOOK, n: entry(title).n })))
  assert.deepEqual(some.map(named), [['unt_绪论', ['1.2 算法分析', '3.2 队列'], 1]])
  assert.deepEqual(fillPlan(course([unit('绪论', lesson('概念'))]), [material]), [])
})

test('a chapter that is no more than a lesson gets a unit in a 系统课 only', () => {
  const units = [unit('线性表', lesson('顺序表', on('2.1 顺序表')), lesson('链表', on('2.2 链表')))]
  const plan = value => fillPlan(value, [material]).map(task => [task.unit?.title ?? task.unitId, task.sections.length, task.lessons])
  // Chapter 1 is five pages, chapter 3 nineteen.
  assert.deepEqual(plan(course(units)), [['unt_线性表', 2, 1], ['栈和队列', 3, 2]])
  assert.deepEqual(plan(system(units)), [['绪论', 2, 2], ['栈和队列', 3, 5]])
})

test('a chapter run through in one lesson: its sections go to the unit that is there for it, or to one of their own', () => {
  const plan = (units, extra) => fillPlan(system(units, extra), [material]).map(task => [task.unit?.title ?? task.unitId, task.sections.length])
  const through = title => lesson(title, on(title))
  // A unit on nothing else in the book gets them.
  assert.deepEqual(plan([unit('绪论', through('第1章 绪论')), unit('线性表', through('第2章 线性表')), unit('栈', through('第3章 栈和队列'))]), [['unt_线性表', 4], ['unt_栈', 3]])
  // One that runs through several chapters stays as it is.
  assert.deepEqual(plan([unit('全书概览', through('第1章 绪论'), through('第2章 线性表'), through('第3章 栈和队列'))]), [['线性表', 4], ['栈和队列', 3]])
  // Unless it was planned for them; a chapter it was not planned for is new.
  assert.deepEqual(plan([unit('全书', through('第2章 线性表'), through('第3章 栈和队列'))], { skeleton: { units: [{ id: 'unt_全书', sources: [on('第2章 线性表'), on('第3章 栈和队列')] }] } }), [['unt_全书', 7], ['绪论', 2]])
  // Pages count like the entries they are in.
  assert.deepEqual(plan([unit('线性表', lesson('线性表', { materialId: BOOK, first: 11, last: 28, title: '' }))]), [['unt_线性表', 4], ['绪论', 2], ['栈和队列', 3]])
})

test('a chapter the teacher only saw as a chapter is filled section by section', () => {
  const entries = Array.from({ length: 20 }, (_, chapter) => [
    { title: `第${chapter + 1}章 主题${chapter + 1}`, level: 1, first: chapter * 20 + 1, last: chapter * 20 + 20 },
    ...Array.from({ length: 9 }, (_, index) => ({ title: `${chapter + 1}.${index + 1} 小题${index + 1}`, level: 2, first: chapter * 20 + index * 2 + 1, last: chapter * 20 + index * 2 + 2 })),
  ]).flat()
  const long = { id: BOOK, title: '厚书', outline: { entries } }
  const at = n => entrySource(contentsTree(long.outline).nodes[n - 1], BOOK)
  const plan = fillPlan(course([unit('全书', ...Array.from({ length: 19 }, (_, index) => lesson(`第${index + 1}章`, at(index * 10 + 1))))]), [long])
  assert.deepEqual(plan.map(task => [task.unit.title, task.unit.points.length, task.lessons]), [['主题20', 9, 14]])
  // Once lessons teach some of what is inside it, the chapter is no longer missing.
  const chapter = [{ materialId: BOOK, n: 191 }]
  const taught = unit('全书', ...Array.from({ length: 19 }, (_, index) => lesson(`第${index + 1}章`, at(index * 10 + 1))))
  assert.deepEqual(stillMissing(course([taught]), [long], chapter), chapter)
  assert.deepEqual(stillMissing(course([taught, unit('主题20', lesson('小题3', at(194)))]), [long], chapter), [])
})

test('many sections left out of one unit are written a few at a time', () => {
  const flat = { id: BOOK, title: '讲义', outline: { entries: Array.from({ length: 27 }, (_, index) => ({ title: `主题${index + 1}`, level: 1, first: index * 3 + 1, last: index * 3 + 3 })) } }
  const { nodes } = contentsTree(flat.outline)
  const plan = fillPlan(course([unit('全部', lesson('主题1', entrySource(nodes[0], BOOK)))]), [flat])
  assert.deepEqual(plan.map(task => [task.unitId, task.sections.length]), [['unt_全部', 10], ['unt_全部', 10], ['unt_全部', 6]])
  assert.deepEqual(plan.flatMap(task => task.sections.map(section => section.n)), Array.from({ length: 26 }, (_, index) => index + 2))
})

// ── skeletons ───────────────────────────────────────────────────────────────

test('a skeleton is told which chapters no unit is on, and they can be put in', () => {
  const units = [{ id: 'a', title: '绪论', lessons: 4, points: [], sources: [on('第1章 绪论')] }, { id: 'c', title: '栈', lessons: 6, points: ['栈'], sources: [on('3.1 栈')] }]
  const gaps = skeletonGaps(units, [material], 1)
  assert.deepEqual(gaps.map(gap => [gap.chapter.title, gap.whole, gap.sections.map(section => section.title)]), [
    ['第2章 线性表', true, ['2.1 顺序表', '2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表']],
    ['第3章 栈和队列', false, ['3.2 队列', '3.3 栈与递归']],
  ])
  const filled = gaps.reduce((list, gap) => fillSkeletonGap(list, gap, STACKS), units)
  assert.deepEqual(filled.map(item => item.title), ['绪论', '线性表', '栈'])
  assert.deepEqual(filled[2].points, ['栈', '队列', '栈与递归'])
  assert.deepEqual(filled[2].sources.map(source => source.title), ['3.1 栈', '3.2 队列', '3.3 栈与递归'])
  assert.equal(filled[2].lessons, 9)
  assert.deepEqual(skeletonGaps(filled, [material], 1), [])
  // A skeleton planned without the contents has nothing to compare.
  assert.deepEqual(skeletonGaps([{ title: '绪论' }], [material], 1), [])
  // Part of a section is enough for a unit to be on it.
  assert.deepEqual(skeletonGaps([units[0], { ...units[1], sources: [on('第2章 线性表'), { ...on('3.1 栈'), last: 32 }, on('3.2 队列'), on('3.3 栈与递归')] }], [material], 1), [])
})

test('a unit on a long chapter lists its larger sections as key points', () => {
  const long = outline(['1 第1章 树 1-90', ...Array.from({ length: 6 }, (_, section) => [`2 1.${section + 1} 节${section + 1} ${section * 15 + 1}-${section * 15 + 15}`, ...Array.from({ length: 4 }, (_, index) => `3 1.${section + 1}.${index + 1} 小节${section + 1}${index + 1} ${section * 15 + index * 3 + 1}-${section * 15 + index * 3 + 3}`)]).flat()].join('\n'))
  const made = chapterUnit(BOOK, long, contentsTree(long).nodes[0])
  assert.deepEqual(made.points, ['节1', '节2', '节3', '节4', '节5', '节6'])
  assert.equal(made.lessons, 18)
  assert.equal(made.sources.length, 1)
})

test("a unit is written from its chapters' whole contents and the outline of the rest", () => {
  const contents = unitContents([material, { id: 'mat_other001', title: '别的书', outline: STACKS }], [on('第2章 线性表')])
  assert.deepEqual([...contents.keys()], [BOOK])
  const entries = contents.get(BOOK)
  assert.deepEqual(entries.filter(item => item.own).map(item => item.title), ['第2章 线性表', '2.1 顺序表', '2.2 链表', '2.2.1 单链表', '2.2.2 双向链表', '2.2.3 循环链表', '*2.3 静态链表', '本章小结', '思考题与习题'])
  assert.deepEqual(entries.map(item => item.n), [...entries.map(item => item.n)].sort((a, b) => a - b))
  assert.equal(entries.find(item => item.title === '第3章 栈和队列').own, undefined)
  assert.equal(unitContents([material], undefined).size, 0)
})
