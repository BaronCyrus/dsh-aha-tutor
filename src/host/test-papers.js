// 从卷子学: a paper the learner wants to be able to do. It is made from files
// of the library (a PDF, photos, a Word or text file), read question by
// question by a model that sees its pages, and its questions are sorted by the
// ideas they are on. The learner says which of them they have to learn, a
// course is made of those (or one they have takes them in), and after its
// lessons they come back to the questions themselves and to variants of them.
// What is right is worked out when a question is first used, never for a whole
// paper in advance. core/test-paper.js holds the rules, test-paper-shelf.js
// what the rest of the tutor needs of a paper; no answer is ever part of what
// courses are planned from (core/test-paper-material.js).

import { orderOptions } from '../core/choice-order.js'
import { courseOfMaterial } from '../core/course-material.js'
import { normalizePractice, text } from '../core/course-model.js'
import { assertId, newId } from '../core/ids.js'
import { parseJsonLines } from '../core/json-extract.js'
import { itemSig } from '../core/mistakes.js'
import { cleanSubject, fileAs, saidFiling, titleSubject, unfiled } from '../core/subjects.js'
import { paperMaterialId, paperOfMaterial, questionName } from '../core/test-paper-material.js'
import { asksElse, askedQuestion, cleanPageLines, cleanQuestion, countStates, groupOf, hasGaps, ideasOf, isAsked, joinReading, keepKnown, keyText, pagesText, placeOnPages, positionsOf, printedAlone, questionsFor, questionText, readIdeas, readingGaps, readingParts, readKey, readLines, setMarks, TEST_PAPER, toLearn, unplanned } from '../core/test-paper.js'
import { introOnly } from '../core/video.js'
import { readProgress, readTeaching } from './context.js'
import { fieldCounter, generateJson, PART_FAILURES, TutorError } from './generate.js'
import { pdfjsVersion } from './materials.js'
import { detectLanguage, paperIdeasPrompt, paperKeysPrompt, readPaperPrompt, variantsPrompt } from './prompts.js'
import { visionPurpose } from './recognize.js'

// Calls made at the same time.
const READERS = 3
const WORKERS = 3
// What two crowded pages come to, formulas and all.
const READ_TOKENS = 9000
// The text of a file without pages, read in pieces of about this many letters.
const PIECE_CHARS = 7000
// The pictures one call takes (llm.js).
const PICTURES = 4
// A passage is shortened where only what it is about matters.
const PASSAGE_CHARS = 1500
// Prompts of earlier variants a new set must not repeat.
const EARLIER = 20
// A file put up for a paper that never came of it is dropped after this long.
const STRAY_MS = 24 * 60 * 60_000

const missing = () => new TutorError('not-found', 'Not found')
const unread = () => new TutorError('bad-output', 'The model did not return a usable answer. Try again or pick a stronger model in settings.')

// Runs `work` over the entries of a list, a few at a time.
async function each(list, most, work) {
  const queue = [...list.entries()]
  await Promise.all(Array.from({ length: Math.min(most, queue.length) }, async () => {
    while (queue.length) await work(...queue.shift().reverse())
  }))
}

// shelf: test-paper-shelf.js; courses, filing, mistakes: their services.
export function createTestPapers({ store, llm, jobs, shelf, courses, filing, mistakes, uiLanguage = () => 'zh-CN', now = () => new Date() }) {
  const stamp = () => now().toISOString()
  const readKeyOf = paperId => `testpaper:${paperId}`

  // ── making one ────────────────────────────────────────────────────────────

  // A file of the library as part of a paper: its pages to be looked at, or,
  // where there are none, its text. range: some of its pages.
  async function fileOf(materialId, range) {
    const meta = courseOfMaterial(materialId) || paperOfMaterial(materialId) ? null : await store.readJson(store.paths.material(materialId), null)
    if (!meta) throw new TutorError('not-found', 'Material not found')
    if (introOnly(meta)) throw new TutorError('paper-unreadable', 'There are no questions in the page of a video')
    const file = { materialId, title: meta.title, ...(meta.fileSize ? { name: meta.fileName, size: meta.fileSize } : {}) }
    if (meta.kind === 'image') return { meta, file: { ...file, kind: 'image', pages: 1 }, pages: [1] }
    const size = meta.pages ? await store.blobSize(store.paths.materialBlob(materialId)) : 0
    if (meta.pages && size) {
      const from = Math.min(meta.pages, Math.max(1, range?.from ?? 1))
      const to = Math.min(meta.pages, Math.max(from, range?.to ?? meta.pages))
      return { meta, file: { ...file, kind: 'pdf', pages: to - from + 1, bytes: size }, pages: Array.from({ length: to - from + 1 }, (_, index) => from + index) }
    }
    // A PDF whose file is gone still has its text.
    return { meta, file: { ...file, kind: 'text', pages: 0, ...(range ? { range } : {}) }, pages: [] }
  }

  // The same file put up again is known by its name and its size.
  const isFile = (file, other) => file.materialId === other.materialId || (file.size && file.size === other.size && file.name === other.name)
  // Whether a paper was made of these files and these pages of them, whatever
  // was added to it since.
  const isPaperOf = (paper, found) => [paper.files ?? [], (paper.files ?? []).filter(file => !file.added)].some(files => files.length === found.length && found.every(({ file, pages }) => {
    const other = files.find(entry => isFile(file, entry))
    return other && String(pagesOf(paper, other).filter(page => !page.added).map(({ page }) => page)) === String(pages) && JSON.stringify(other.range) === JSON.stringify(file.range)
  }))
  const pagesOf = (paper, file) => paper.pages.filter(page => page.materialId === file.materialId)

  // A paper made of some files. The same files again are the paper there is:
  // what the learner did on it is not to be had twice. ranges: by file, the
  // pages of it that are the paper.
  async function create({ materialIds = [], ranges = {} }) {
    const ids = [...new Set(materialIds)].slice(0, TEST_PAPER.files)
    if (!ids.length) throw new TutorError('no-materials', 'Choose at least one material')
    const found = []
    for (const id of ids) found.push(await fileOf(id, ranges[id]))
    const known = (await shelf.all()).find(paper => isPaperOf(paper, found))
    if (known) return { paperId: known.id, known: true }
    const pages = found.flatMap(({ file, pages: own }) => own.map(page => ({ materialId: file.materialId, page }))).map((page, index) => ({ n: index + 1, ...page }))
    if (pages.length > TEST_PAPER.pages) throw new TutorError('paper-too-long', `A paper has at most ${TEST_PAPER.pages} pages`)
    const paper = {
      id: newId('epr'),
      title: text(found[0].meta.title, 120),
      language: uiLanguage(),
      files: found.map(({ file }) => file),
      pages,
      questions: [],
      createdAt: stamp(),
      updatedAt: stamp(),
    }
    await store.writeJson(store.paths.testPaper(paper.id), paper)
    return { paperId: paper.id }
  }

  // More files of a paper: the answers that came apart from it, or pages that
  // were missing; or other pages of a file it has, as the answers at the end of
  // a book of papers. They are read along with the rest.
  async function addFiles({ paperId, materialIds = [], ranges = {} }) {
    await shelf.read(paperId)
    const ids = [...new Set(materialIds)].slice(0, TEST_PAPER.files)
    if (!ids.length) throw new TutorError('no-materials', 'Choose at least one material')
    const found = []
    for (const id of ids) found.push(await fileOf(id, ranges[id]))
    await shelf.update(paperId, current => {
      const files = [...current.files]
      const pages = [...current.pages]
      for (const { file, pages: own } of found) {
        const at = files.findIndex(other => isFile(file, other))
        const { materialId } = at < 0 ? file : files[at]
        const fresh = own.filter(page => !pages.some(entry => entry.materialId === materialId && entry.page === page))
        if (at >= 0 && !fresh.length) continue
        if (at < 0) files.push({ ...file, added: true })
        else files[at] = { ...files[at], pages: files[at].pages + fresh.length }
        for (const page of fresh) pages.push({ n: (pages.at(-1)?.n ?? 0) + 1, materialId, page, added: true })
      }
      if (files.length === current.files.length && pages.length === current.pages.length) throw new TutorError('paper-has-files', 'These pages are in the paper already')
      if (files.length > TEST_PAPER.files || pages.length > TEST_PAPER.pages) throw new TutorError('paper-too-long', `A paper has at most ${TEST_PAPER.pages} pages`)
      return { ...current, files, pages }
    })
    return { paperId }
  }

  // The picture of one page, drawn by the browser, and the text that lies on
  // it ({ text, left, top, right, bottom }, in shares of the page).
  async function savePage({ paperId, n, image, width, height, lines }) {
    const paper = await shelf.read(paperId)
    if (!paper.pages.some(page => page.n === n)) throw new TutorError('invalid', 'Invalid page')
    await store.writeBlob(store.paths.testPaperPage(paperId, n), Buffer.from(image, 'base64'))
    await store.writeJson(store.paths.testPaperLines(paperId, n), cleanPageLines(lines))
    await shelf.update(paperId, current => ({ ...current, pages: current.pages.map(page => (page.n === n ? { ...page, width, height } : page)) }))
    return { ok: true }
  }

  // ── reading it ────────────────────────────────────────────────────────────

  // The text of a file without pages, in pieces that end where a passage does.
  async function piecesOf(file) {
    const chunks = (await store.readJson(store.paths.materialChunks(file.materialId), [])) ?? []
    const wanted = file.range ? chunks.filter(chunk => !chunk.page || (chunk.page >= file.range.from && chunk.page <= file.range.to)) : chunks
    const pieces = []
    for (const chunk of wanted) {
      if (!pieces.length || pieces.at(-1).length + chunk.text.length > PIECE_CHARS) pieces.push(chunk.text)
      else pieces[pieces.length - 1] += `\n${chunk.text}`
    }
    return pieces
  }

  // What is read in one call each, in the order of the files: two pages, or a
  // piece of text. key: what it was, to know it again by.
  async function partsOf(paper) {
    const parts = []
    for (const file of paper.files) {
      if (file.kind === 'text') {
        (await piecesOf(file)).forEach((words, index) => parts.push({ key: `${file.materialId}:${index}`, pages: [], words }))
        continue
      }
      const pages = paper.pages.filter(page => page.materialId === file.materialId).map(page => page.n)
      // Photos follow each other like the pages of one file.
      const last = parts.at(-1)
      if (file.kind === 'image' && last?.photos && last.pages.length < 2) {
        last.pages.push(...pages)
        last.key = `p${last.pages.join(',')}`
        continue
      }
      for (const places of readingParts(pages.length)) {
        const own = places.map(place => pages[place - 1])
        parts.push({ key: `p${own.join(',')}`, pages: own, photos: file.kind === 'image' })
      }
    }
    return parts
  }

  const linesAt = async (paperId, pages) => Object.fromEntries(await Promise.all(pages.map(async n => [n, (await store.readJson(store.paths.testPaperLines(paperId, n), [])) ?? []])))

  // One part read: its lines as core/test-paper.js takes them. A part whose
  // answer stops at the limit is read a page at a time.
  async function readPart(paper, part, { purpose, signal, onQuestion }) {
    const images = []
    for (const n of purpose ? part.pages : []) {
      const data = await store.readBlob(store.paths.testPaperPage(paper.id, n))
      if (!data) throw new TutorError('paper-page-missing', 'A page of the paper has no picture yet')
      images.push({ mime: 'image/jpeg', base64: data.toString('base64') })
    }
    const lines = await linesAt(paper.id, part.pages)
    const words = part.words ?? pagesText(lines)
    if (!images.length && !words.trim()) return { said: {}, rows: [] }
    const prompt = readPaperPrompt({ pages: images.length ? part.pages : [], count: paper.pages.length, words })
    const request = { purpose: purpose ?? 'quick', effort: 'lowest', system: prompt.system, user: prompt.user, images, requireImages: images.length > 0, maxTokens: READ_TOKENS, signal, whole: true, onText: onQuestion }
    for (let attempt = 1; ; attempt += 1) {
      let items
      try {
        const reply = await llm.stream(request)
        items = parseJsonLines(reply).items
        // Pages without a question on them may come back empty.
        if (items.length || !/\S/u.test(reply) || /^\s*(?:\[\s*\]|\{\s*\})\s*$/u.test(reply)) return readLines(items, part.pages)
      } catch (error) {
        if (signal?.aborted) throw error
        if (error?.code === 'llm-cut-off' && part.pages.length > 1) {
          const halves = []
          for (const n of part.pages) halves.push(await readPart(paper, { pages: [n] }, { purpose, signal, onQuestion }))
          return { said: Object.assign({}, ...halves.map(half => half.said).reverse()), rows: halves.flatMap(half => half.rows) }
        }
        if (attempt > 1 || !PART_FAILURES.has(error?.code)) throw error
        continue
      }
      if (attempt > 1) throw unread()
    }
  }

  // Reads what has not been read yet and puts the paper together; what is
  // known of its questions stays (keepKnown). A part nobody could read is
  // named with the paper, and read again when this is asked for again. again:
  // all of it is read anew.
  function read({ paperId, again = false }) {
    assertId(paperId, 'epr')
    return jobs.start('testpaper/read', async api => {
      const paper = await shelf.read(paperId)
      const parts = await partsOf(paper)
      const purpose = paper.pages.length ? await visionPurpose(llm, api.signal) : null
      const blind = paper.pages.length > 0 && !purpose
      if (blind && !Object.values(await linesAt(paperId, paper.pages.map(page => page.n))).some(lines => lines.length)) throw new TutorError('llm-no-vision', 'The selected model cannot see images. Pick one that can in Aha settings.')
      const before = new Map((again ? [] : (await store.readJson(store.paths.testPaperReading(paperId), null))?.parts ?? []).map(part => [part.key, part.read]))
      const results = parts.map(part => before.get(part.key) ?? null)
      let done = results.filter(Boolean).length
      let questions = 0
      const onQuestion = fieldCounter('"q":', () => { questions += 1; api.preview({ questions }) })
      api.progress(done, parts.length, 'reading')
      let failure = null
      let stop = null
      await each(parts, READERS, async (part, index) => {
        if (results[index] || stop) return
        try {
          results[index] = await readPart(paper, part, { purpose, signal: api.signal, onQuestion })
        } catch (error) {
          if (api.signal.aborted) throw error
          failure ??= error
          // The rest would fail for the same reason.
          if (!PART_FAILURES.has(error?.code)) stop = error
        }
        done += 1
        api.progress(done, parts.length, 'reading')
      })
      if (!results.some(Boolean)) throw failure ?? unread()
      await store.writeJson(store.paths.testPaperReading(paperId), { parts: parts.map((part, index) => ({ key: part.key, read: results[index] })) })
      const joined = joinReading(results)
      if (!joined.questions.length) throw failure ?? new TutorError('paper-empty', 'No questions were found in these files')
      const areas = placeOnPages(joined, await linesAt(paperId, paper.pages.map(page => page.n)))
      const placed = entries => entries.map(entry => (areas[entry.id] ? { ...entry, areas: areas[entry.id] } : entry))
      const all = { ...joined, questions: placed(joined.questions), groups: placed(joined.groups) }
      const sample = all.questions.map(question => question.prompt).join(' ').slice(0, 6000)
      const written = detectLanguage(sample, uiLanguage())
      const saved = await shelf.update(paperId, current => {
        const { said, sections, groups, questions: kept, printed } = keepKnown(current, all)
        const title = current.named ? current.title : said.title || current.title
        // A question that is not there any more leaves nothing behind.
        const there = value => Object.fromEntries(Object.entries(value ?? {}).filter(([id]) => kept.some(question => question.id === id)))
        return {
          ...current,
          title,
          said,
          sections,
          groups,
          questions: kept,
          // The learner is taught in the language they use the app in, unless
          // the paper itself is in another one than English.
          language: written === 'en' ? uiLanguage() : written,
          printed: there({ ...current.printed, ...printed }),
          tries: there(current.tries),
          keys: freshKeys(current, kept, printed),
          unread: parts.filter((part, index) => !results[index]).flatMap(part => part.pages),
          ...(parts.some((part, index) => !results[index] && !part.pages.length) ? { partly: true } : { partly: undefined }),
          ...(blind ? { blind: true } : { blind: undefined }),
          readAt: stamp(),
        }
      })
      await fileSources(saved)
      // What the questions are on. A paper without it can still be done.
      api.progress(done, parts.length, 'ideas')
      await nameIdeas(paperId, { signal: api.signal }).catch(error => { if (api.signal.aborted) throw error })
      return { paperId }
    }, { key: readKeyOf(paperId), meta: { paperId } })
  }

  // Keys worked out for questions whose printed answer has come to light since,
  // or that say something else now, are no good any more. One that a check put in
  // place of the printed answer stands.
  function freshKeys(before, questions, printed) {
    const was = new Map((before.questions ?? []).map(question => [question.id, question]))
    return Object.fromEntries(Object.entries(before.keys ?? {}).filter(([id, key]) => {
      const question = questions.find(entry => entry.id === id)
      if (!question || asksElse(was.get(id) ?? question, question)) return false
      return !printed[id] || key.from === 'paper' || Boolean(key.fixed && before.printed?.[id])
    }))
  }

  // A file nobody has filed yet is a paper, of the subject its title names.
  async function fileSources(paper) {
    const subject = (paper.said?.subject ? cleanSubject(paper.said.subject) : null) ?? titleSubject(paper.title)
    for (const { materialId } of paper.files) {
      await store.updateJson(store.paths.material(materialId), null, meta => {
        if (!meta) throw missing()
        return unfiled(meta) || !meta.filing?.genre ? fileAs(meta, { ...(unfiled(meta) ? { subject } : {}), genre: 'paper' }) : meta
      }).catch(() => undefined)
    }
  }

  // ── what its questions are on ─────────────────────────────────────────────

  // Questions for a prompt, each behind "#n" or its id. A passage several are
  // on is given with the first of them.
  function inWords(paper, questions, { name = (question, index) => `#${index + 1}`, about = () => [], maxStem } = {}) {
    const given = new Map()
    return questions.map((question, index) => {
      const group = groupOf(paper, question)
      const first = group && !given.has(group.id)
      if (first) given.set(group.id, name(question, index))
      return [
        `${name(question, index)} (${[questionName(paper.language, question.number), question.kind, question.points ? `${question.points} points` : ''].filter(Boolean).join(', ')})`,
        group && !first ? `(on the passage given with ${given.get(group.id)})` : '',
        questionText(paper, question, { stem: first, ...(maxStem ? { maxStem } : {}) }),
        ...[first ? group : null, question].filter(entry => entry?.about).map(entry => `[figure: ${entry.about}]`),
        ...about(question),
      ].filter(Boolean).join('\n')
    }).join('\n\n')
  }

  // Names the ideas of the questions that have none yet, by the names the
  // paper has for them where one fits. Files the paper with it.
  async function nameIdeas(paperId, { signal } = {}) {
    const paper = await shelf.read(paperId)
    const wanted = paper.questions.filter(question => isAsked(question) && !question.ideas?.length)
    if (!wanted.length) return paper
    const own = await filing.own()
    const known = paper.ideas ?? []
    const { read: found, said } = await generateJson(llm, {
      purpose: 'teach',
      effort: 'lowest',
      prompt: paperIdeasPrompt({ title: paper.title, questions: inWords(paper, wanted, { maxStem: PASSAGE_CHARS }), known: known.map(idea => idea.name), language: paper.language, own }),
      maxTokens: 8000,
      signal,
      normalize: (raw, { last = false } = {}) => {
        const value = readIdeas(raw, wanted, known)
        if (!Object.keys(value.of).length || value.left.length === wanted.length) throw new Error('Name the ideas, each with the numbers of its questions.')
        if (value.left.length && !last) throw new Error(`These questions are under no idea: ${value.left.map(question => `#${wanted.indexOf(question) + 1}`).join(', ')}. Every question is under one to three.`)
        return { read: value, said: saidFiling(raw, { known: own }) }
      },
    })
    return shelf.update(paperId, current => fileAs({
      ...current,
      ideas: found.ideas,
      questions: current.questions.map(question => (found.of[question.id]?.length && !question.ideas?.length ? { ...question, ideas: found.of[question.id], ...(found.asks[question.id] ? { asks: found.asks[question.id] } : {}) } : question)),
    }, current.filing?.subject === undefined ? said : {}))
  }

  function sortQuestions({ paperId }) {
    assertId(paperId, 'epr')
    return jobs.start('testpaper/ideas', async api => {
      api.progress(0, 0, 'ideas')
      await nameIdeas(paperId, { signal: api.signal })
      return { paperId }
    }, { key: readKeyOf(paperId), meta: { paperId } })
  }

  // ── what is right ─────────────────────────────────────────────────────────

  // Questions being worked out now, by paper and question: two rounds that need
  // the same ones wait for one call.
  const working = new Map()
  const workKey = (paperId, id) => `${paperId}:${id}`

  // As many questions to a call as one works out with care, and no more
  // figures than it takes pictures.
  function inCalls(paper, questions) {
    const calls = []
    for (const question of questions) {
      const pages = new Set(figurePages(paper, [...(calls.at(-1) ?? []), question]))
      if (!calls.length || calls.at(-1).length >= TEST_PAPER.keysAtOnce || pages.size > PICTURES) calls.push([question])
      else calls.at(-1).push(question)
    }
    return calls
  }
  const figurePages = (paper, questions) => questions.flatMap(question => [groupOf(paper, question), question]).filter(entry => entry?.figure).flatMap(entry => [entry.page, ...(entry.also ?? []).map(({ page }) => page)])

  // One call: keys for a few questions, kept with the paper, which is returned
  // with the ids of those that got one. The paper's own answer stands wherever
  // it has one; what the teacher got instead is noted.
  async function workOutSome(paper, questions, { signal }) {
    const { pages, images } = await shelf.figures(paper, questions, PICTURES)
    const sees = images.length > 0 && llm.supportsImages?.('teach') !== false
    const name = question => `q${questions.indexOf(question) + 1}`
    const given = question => {
      const own = paper.printed?.[question.id]
      return [own?.answer ? `printed_answer: ${own.answer}` : '', own?.why ? `printed_solution: ${own.why}` : '']
    }
    const keys = await generateJson(llm, {
      purpose: 'teach',
      effort: 'low',
      images: sees ? images : undefined,
      prompt: paperKeysPrompt({
        title: paper.title,
        questions: inWords(paper, questions, { name: question => `id ${name(question)}`, about: given }),
        pages: sees ? pages : [],
        language: paper.language,
        learner: await teaching(paper, { query: questions.map(question => question.prompt).join('\n'), few: true }),
      }),
      maxTokens: 12_000,
      signal,
      normalize: (raw, { last = false } = {}) => {
        const entries = Array.isArray(raw?.keys) ? raw.keys : []
        const found = {}
        for (const question of questions) {
          const entry = entries.find(item => String(item?.id ?? '').trim() === name(question))
          const key = entry ? readKey(entry, question) : null
          if (key) found[question.id] = ownAnswer(question, paper.printed?.[question.id], key, text(entry.differs, 400))
        }
        const lacking = questions.filter(question => !found[question.id])
        if (lacking.length && !last) throw new Error(`No usable answer for ${lacking.map(name).join(', ')}. Give every question an "answer" in the form its "kind" takes.`)
        return found
      },
    }).catch(error => { if (signal?.aborted || !PART_FAILURES.has(error?.code)) throw error; return {} })
    // A printed answer that can be marked by itself is enough to go on with.
    for (const question of questions) keys[question.id] ??= withPrinted(printedAlone(question, paper.printed?.[question.id]))
    let made = []
    const saved = await shelf.update(paper.id, current => {
      made = questions.map(({ id }) => id).filter(id => {
        const question = keys[id] && current.questions.find(entry => entry.id === id)
        // One the learner has changed meanwhile asks something else.
        return question && !asksElse(questions.find(entry => entry.id === id), question)
      })
      return { ...current, keys: { ...current.keys, ...Object.fromEntries(made.map(id => [id, { ...keys[id], at: stamp() }])) } }
    })
    return { paper: saved, made }
  }

  const withPrinted = key => (key ? { ...key, from: 'paper' } : null)
  function ownAnswer(question, printed, key, differs) {
    if (!printed?.answer) return { ...key, from: 'teacher' }
    const own = printedAlone(question, printed)
    const other = own && JSON.stringify(own.answer) !== JSON.stringify(key.answer)
    return { ...key, ...(own ? { kind: own.kind, answer: own.answer } : {}), from: 'paper', ...(differs || other ? { differs: differs || keyText(question, key) } : {}) }
  }

  // Makes sure these questions have a key, and returns the paper. onCount: how
  // many of them have one so far.
  async function workOut(paperId, ids, { signal, onCount } = {}) {
    for (let turn = 1; ; turn += 1) {
      const paper = await shelf.read(paperId)
      const lacking = paper.questions.filter(question => ids.includes(question.id) && isAsked(question) && !paper.keys?.[question.id])
      onCount?.(ids.length - lacking.length)
      if (!lacking.length || turn > 2) return paper
      const waited = [...new Set(lacking.map(question => working.get(workKey(paperId, question.id))).filter(Boolean))]
      const calls = inCalls(paper, lacking.filter(question => !working.has(workKey(paperId, question.id))))
      let done = ids.length - lacking.length
      let failure = null
      const run = each(calls, WORKERS, async questions => {
        const work = workOutSome(paper, questions, { signal })
        for (const question of questions) working.set(workKey(paperId, question.id), work)
        try {
          await work
          done += questions.length
          onCount?.(done)
        } catch (error) {
          failure ??= error
        } finally {
          for (const question of questions) working.delete(workKey(paperId, question.id))
        }
      })
      await Promise.all([run, ...waited.map(work => work.catch(() => undefined))])
      if (failure) throw failure
    }
  }

  // What a prompt is told of the learner: of the course the paper is taken in,
  // or of its subject.
  async function teaching(paper, options) {
    const course = await courseOf(paper.id)
    return readTeaching(store, { course, materials: [paper], said: course ? '' : paper.title, ...options })
  }

  // ── its course ────────────────────────────────────────────────────────────

  async function allCourses() {
    const ids = await store.listIds(store.paths.courses(), 'crs')
    return (await Promise.all(ids.map(id => store.readJson(store.paths.course(id), null).catch(() => null)))).filter(course => course?.materialIds?.length && !course.starting)
  }

  // The course a paper is taken in: one that has it among its materials (a
  // merged course has those of the ones it stands for, which are archived),
  // the latest when there are several.
  const pickCourse = (found, paperId) => found.filter(course => !course.archived && course.materialIds.includes(paperMaterialId(paperId))).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null
  const courseOf = async paperId => pickCourse(await allCourses(), paperId)

  const goalOf = paper => {
    const language = String(paper.language).split('-')[0]
    if (language === 'zh') return `学会《${paper.title}》里我还不会的题`
    if (language === 'vi') return `Làm được những câu tôi chưa biết trong đề “${paper.title}”`
    return `Be able to do the questions of “${paper.title}” that I cannot do yet`
  }

  // A new course for what there is to learn of a paper: its outline is written
  // at once, without questions beforehand: the paper says what it is for.
  async function startCourse({ paperId }) {
    const paper = await shelf.read(paperId)
    if (!toLearn(paper).length) throw new TutorError('paper-nothing', 'Nothing is marked to be learned')
    const started = courses.startCraft({ goal: goalOf(paper), materialIds: [paperMaterialId(paperId)], quick: true, language: paper.language })
    const draft = await jobs.wait(started.id)
    if (draft?.status !== 'done') throw new TutorError(draft?.error?.code ?? 'failed', draft?.error?.message ?? 'The course could not be started')
    return { courseId: draft.result.courseId, job: courses.submitIntake({ courseId: draft.result.courseId }) }
  }

  // The questions to learn that no lesson of its course is on, asked of the
  // teacher as a change to the outline.
  async function planRest({ paperId }) {
    const paper = await shelf.read(paperId)
    const course = await courseOf(paperId)
    if (!course?.units?.length) throw new TutorError('no-blueprint', 'There is no outline yet')
    const left = unplanned(paper, course, paperMaterialId(paperId))
    if (!left.length) throw new TutorError('paper-planned', 'Every question to learn is in a lesson')
    const names = left.map(question => `${questionName(paper.language, question.number)} (${ideasOf(paper, question).map(idea => idea.name).join('; ')})`).join(', ')
    return { courseId: course.id, job: courses.revise({ courseId: course.id, instruction: `These questions of the exam paper "${paper.title}" are in the "src" of no lesson yet: ${names}. Put each in the "src" of every lesson that teaches what it takes. Where no lesson does, add one. Change nothing else.`, questions: { title: paper.title, numbers: left.map(question => question.number) } }) }
  }

  // The papers a course is taken for, with what its outline leaves out, for
  // the course page and while its outline is looked over.
  async function forCourse({ courseId }) {
    const course = await store.readJson(store.paths.course(assertId(courseId, 'crs')), null)
    const progress = course ? await readProgress(store, courseId) : null
    const proposal = course ? await store.readJson(store.paths.proposal(courseId), null) : null
    const joining = (proposal?.materials ?? []).map(({ id }) => id)
    const ids = [...new Set([...(course?.materialIds ?? []), ...joining])].map(paperOfMaterial).filter(Boolean)
    const papers = []
    for (const id of ids) {
      const paper = await shelf.read(id).catch(() => null)
      if (!paper?.questions?.length) continue
      const positions = positionsOf(paper, course, progress, paperMaterialId(id))
      papers.push({ paperId: id, title: paper.title, questions: paper.questions.map(question => ({ id: question.id, number: question.number, state: positions[question.id].state })) })
    }
    return { papers }
  }

  // ── the page of a paper ───────────────────────────────────────────────────

  async function withCourse(paper, course) {
    const progress = course ? await readProgress(store, course.id) : null
    return positionsOf(paper, course, progress, paperMaterialId(paper.id))
  }

  async function list() {
    const [papers, found] = await Promise.all([shelf.all(), allCourses()])
    sweep(papers).catch(() => undefined)
    const rows = await Promise.all(papers.map(async paper => {
      const course = pickCourse(found, paper.id)
      return {
        id: paper.id,
        title: paper.title,
        filing: paper.filing ?? null,
        pages: paper.pages.length,
        questions: paper.questions.length,
        read: Boolean(paper.readAt),
        states: countStates(await withCourse(paper, course)),
        course: course ? { id: course.id, title: course.title || course.goal, status: course.status } : null,
        job: jobs.running(readKeyOf(paper.id)),
        createdAt: paper.createdAt,
        updatedAt: paper.updatedAt,
      }
    }))
    return { papers: rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) }
  }

  // A paper as its page shows it. Whether a question has its answer yet, and
  // whose it is, never the answer itself (see answerOf).
  async function get({ paperId }) {
    const paper = await shelf.read(paperId)
    const course = await courseOf(paperId)
    const { keys = {}, printed = {}, tries = {}, ...rest } = paper
    const positions = await withCourse(paper, course)
    const gaps = readingGaps(paper)
    return {
      paper: {
        ...rest,
        questions: paper.questions.map(question => ({
          ...question,
          ...positions[question.id],
          tries: (tries[question.id] ?? []).length,
          answer: keys[question.id]?.from ?? (printed[question.id]?.answer ? 'paper' : null),
        })),
      },
      gaps: paper.readAt && hasGaps(gaps) ? gaps : null,
      course: course ? { id: course.id, title: course.title || course.goal, status: course.status, emoji: course.emoji ?? '📘' } : null,
      job: jobs.running(readKeyOf(paperId)),
      // What the browser draws its pages with, while some have no picture yet.
      pdfjs: pdfjsVersion(),
    }
  }

  async function rename({ paperId, title }) {
    const name = text(title, 120)
    if (!name) throw new TutorError('invalid', 'A paper needs a title')
    const paper = await shelf.update(paperId, current => ({ ...current, title: name, named: true }))
    return { title: paper.title }
  }

  async function mark({ paperId, marks, all }) {
    await shelf.update(paperId, paper => setMarks(paper, { marks, all }))
    return { ok: true }
  }

  // What was kept of a question elsewhere: the variants of it, and what was
  // answered wrongly to it or to them in the courses of its paper.
  async function forget(paperId, questionId) {
    await store.removeFile(store.paths.testPaperVariants(paperId, questionId)).catch(() => undefined)
    for (const course of (await allCourses()).filter(entry => entry.materialIds.includes(paperMaterialId(paperId)))) await mistakes.dropPapers(course.id, [paperId], { questionId }).catch(() => undefined)
  }
  const without = (value, id) => Object.fromEntries(Object.entries(value ?? {}).filter(([key]) => key !== id))

  // A question mended or added by the learner. after: the one it comes behind.
  // One that asks something else now begins anew: its answer, what it is on and
  // what was answered to it were for a question that was read wrongly.
  async function saveQuestion({ paperId, question: raw, after }) {
    let id = null
    let anew = false
    await shelf.update(paperId, paper => {
      const before = raw.id ? shelf.questionOf(paper, raw.id) : null
      if (!before && paper.questions.length >= TEST_PAPER.questions) throw new TutorError('paper-full', `A paper has at most ${TEST_PAPER.questions} questions`)
      const question = cleanQuestion(raw, before)
      if (!question) throw new TutorError('invalid', 'A question needs its number and its words')
      id = question.id
      const answer = text(raw.answer, TEST_PAPER.answer)
      const printed = { ...paper.printed }
      const keys = { ...paper.keys }
      const answered = raw.answer !== undefined && answer !== (printed[id]?.answer ?? '')
      if (answered) {
        if (answer) printed[id] = { ...printed[id], answer }
        else delete printed[id]
      }
      anew = Boolean(before && asksElse(before, question))
      if (answered || anew) delete keys[id]
      if (anew) for (const field of ['ideas', 'asks', ...(question.byHand ? [] : ['mark'])]) delete question[field]
      const behind = paper.questions.findIndex(entry => entry.id === after)
      const near = paper.questions[behind]
      const questions = before
        ? paper.questions.map(entry => (entry.id === id ? question : entry))
        : paper.questions.toSpliced(behind < 0 ? paper.questions.length : behind + 1, 0, { ...question, ...(near?.section ? { section: near.section } : {}) })
      return { ...paper, questions, printed, keys, ...(anew ? { tries: without(paper.tries, id) } : {}) }
    })
    if (anew) await forget(paperId, id)
    return { id, job: sortQuestions({ paperId }) }
  }

  async function removeQuestion({ paperId, questionId }) {
    await shelf.update(paperId, paper => {
      shelf.questionOf(paper, questionId)
      return { ...paper, questions: paper.questions.filter(question => question.id !== questionId), keys: without(paper.keys, questionId), printed: without(paper.printed, questionId), tries: without(paper.tries, questionId) }
    })
    await forget(paperId, questionId)
    return { ok: true }
  }

  // The answer to a question, for the learner who asks to see it: worked out
  // now if it has none. again: worked out once more from the beginning, without
  // the teacher being told of the last one; `was` is that one where the new one
  // says something else.
  function answerOf({ paperId, questionId, again = false }) {
    assertId(paperId, 'epr')
    return jobs.start('testpaper/answer', async api => {
      const before = again ? (await shelf.read(paperId)).keys?.[questionId] ?? null : null
      let paper = await workOut(paperId, [questionId], { signal: api.signal })
      if (before) {
        const anew = await workOutSome(paper, [shelf.questionOf(paper, questionId)], { signal: api.signal })
        if (!anew.made.length) throw unread()
        paper = anew.paper
      }
      const question = shelf.questionOf(paper, questionId)
      const key = paper.keys?.[questionId]
      if (!key) throw new TutorError('paper-no-key', 'The teacher could not work this question out')
      const was = before && JSON.stringify(before.answer) !== JSON.stringify(key.answer) ? keyText(question, before) : ''
      return { questionId, answer: keyText(question, key), explanation: key.explanation ?? '', from: key.from, differs: key.differs ?? '', again: Boolean(before), was }
    }, { key: `testpaper-answer:${paperId}:${questionId}${again ? ':again' : ''}`, meta: { paperId } })
  }

  // ── doing its questions ───────────────────────────────────────────────────

  // A round of its questions. run: 'first', to find out what there is to learn
  // (nothing of it counts), or 'back', after learning. Those in `questionIds`,
  // else the next ones there are; `skip`: those of this sitting so far.
  async function round({ paperId, run, questionIds, skip = [] }) {
    const paper = await shelf.read(paperId)
    const course = await courseOf(paperId)
    const positions = await withCourse(paper, course)
    const states = Object.fromEntries(Object.entries(positions).map(([id, { state }]) => [id, state]))
    const open = questionsFor(paper, run, { only: questionIds, states }).filter(question => !skip.includes(question.id))
    const wanted = open.slice(0, TEST_PAPER.round)
    const next = open.slice(TEST_PAPER.round, TEST_PAPER.round * 2)
    const ids = wanted.map(question => question.id)
    const answer = value => ({ round: asked(value, { run, course, positions, ids }), left: Math.max(0, open.length - wanted.length) })
    // The round after this one is worked out while this one is being done.
    const ahead = () => {
      const ids = next.map(question => question.id)
      if (ids.length) jobs.start('testpaper/ahead', api => workOut(paperId, ids, { signal: api.signal }).then(() => ({ paperId })), { key: `testpaper-ahead:${paperId}:${ids.join()}`, meta: { paperId } })
    }
    if (wanted.every(question => paper.keys?.[question.id])) {
      ahead()
      return answer(paper)
    }
    return { job: jobs.start('testpaper/round', async api => {
      api.progress(0, ids.length, 'working')
      const ready = await workOut(paperId, ids, { signal: api.signal, onCount: count => api.progress(count, ids.length, 'working') })
      const value = answer(ready)
      if (!value.round.items.length) throw new TutorError('paper-no-key', 'The teacher could not work these questions out')
      ahead()
      return value
    }, { key: `testpaper-round:${paperId}:${run}:${ids.join()}`, meta: { paperId } }) }
  }

  // The questions of a round as question cards ask them; `lacking`: the numbers
  // of those the teacher could not work out.
  function asked(paper, { run, course, positions, ids }) {
    const items = []
    const lacking = []
    for (const id of ids) {
      const question = paper.questions.find(entry => entry.id === id)
      if (!question) continue
      const lessons = (positions[id]?.lessons ?? []).map(lesson => lessonIn(course, lesson.id)).filter(Boolean)
      const item = askedQuestion(paper, question, { conceptIds: shelf.conceptsOf(paper, question, lessons) })
      if (!item) {
        lacking.push(question.number)
        continue
      }
      const counts = run !== 'first' && course?.units?.length ? course : null
      items.push({ ...item, context: {
        paperId: paper.id,
        run,
        number: question.number,
        sig: itemSig(item),
        source: { kind: 'original', paperId: paper.id, questionId: id, ...(counts ? { courseId: counts.id } : {}) },
        ...(counts ? { courseId: counts.id, lessonId: lessons[0]?.id ?? null } : {}),
      } })
    }
    return { title: paper.title, language: paper.language, run, items, lacking }
  }
  const lessonIn = (course, id) => (course?.units ?? []).flatMap(unit => unit.lectures).flatMap(lecture => lecture.lessons).find(lesson => lesson.id === id)

  // Variants of a question: the ones of its set not done yet, or a new set of
  // three (fresh: at any rate).
  async function variants({ paperId, questionId, fresh = false }) {
    const paper = await shelf.read(paperId)
    const question = shelf.questionOf(paper, questionId)
    if (!isAsked(question)) throw new TutorError('invalid', 'This question is not asked here')
    const course = await courseOf(paperId)
    const kept = await shelf.readVariants(paperId, questionId)
    const answered = new Set((paper.tries?.[questionId] ?? []).map(entry => entry.item).filter(Boolean))
    const open = fresh ? [] : (kept?.items ?? []).filter(item => !answered.has(item.id))
    if (open.length) return { round: varied(paper, question, open, course) }
    return { job: jobs.start('testpaper/variants', async api => {
      const ready = await workOut(paperId, [questionId], { signal: api.signal })
      const key = ready.keys?.[questionId]
      if (!key) throw new TutorError('paper-no-key', 'The teacher could not work this question out')
      const before = [...(kept?.items ?? []).map(item => text(item.prompt, 200)), ...(kept?.earlier ?? [])].slice(0, EARLIER)
      const { images } = await shelf.figures(ready, [question])
      const own = detectLanguage(questionText(ready, question), ready.language)
      const items = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        images: images.length ? images : undefined,
        prompt: variantsPrompt({
          title: ready.title,
          question: inWords(ready, [question], { name: () => questionName(ready.language, question.number) }),
          answer: [keyText(question, key), key.explanation].filter(Boolean).join('\n'),
          ideas: ideasOf(ready, question).map(idea => idea.name).join('; '),
          earlier: before.map(prompt => `- ${prompt.replace(/\s+/gu, ' ')}`).join('\n'),
          count: TEST_PAPER.variants,
          language: ready.language,
          paperLanguage: own,
          learner: await teaching(ready, { query: question.prompt }),
        }),
        maxTokens: 9000,
        signal: api.signal,
        onText: fieldCounter('"prompt"', count => api.progress(Math.min(count, TEST_PAPER.variants), TEST_PAPER.variants, 'writing')),
        normalize: (raw, { last = false } = {}) => {
          const written = normalizePractice(raw, [], TEST_PAPER.variants).items.map(orderOptions)
          if (written.length < (last ? 1 : TEST_PAPER.variants)) throw new Error(`Write exactly ${TEST_PAPER.variants} variants.`)
          return written
        },
      })
      const turn = (Number(kept?.round) || 0) + 1
      const set = { round: turn, items: items.map((item, index) => ({ ...item, id: `r${turn}i${index + 1}` })), earlier: before, createdAt: stamp() }
      await store.writeJson(store.paths.testPaperVariants(paperId, questionId), set)
      return { round: varied(ready, question, set.items, course) }
    }, { key: `testpaper-variants:${paperId}:${questionId}`, meta: { paperId } }) }
  }

  function varied(paper, question, items, course) {
    const counts = course?.units?.length ? course : null
    const lessons = counts ? shelf.lessonsOf(paper, question, counts) : []
    const conceptIds = shelf.conceptsOf(paper, question, lessons)
    return {
      title: paper.title,
      language: paper.language,
      run: 'variant',
      number: question.number,
      items: items.map(item => ({ ...item, conceptIds, context: {
        paperId: paper.id,
        run: 'variant',
        number: question.number,
        sig: itemSig(item),
        source: { kind: 'variant', paperId: paper.id, questionId: question.id, itemId: item.id, ...(counts ? { courseId: counts.id } : {}) },
        ...(counts ? { courseId: counts.id, lessonId: lessons[0]?.id ?? null } : {}),
      } })),
      lacking: [],
    }
  }

  // An answer kept with the paper alone: one given before learning (first),
  // which only says whether there is something to learn, and those to a paper
  // without a course. With a course, lesson/record takes an answer (lessons.js).
  async function answer({ source, ...given }) {
    const id = newId('evd')
    await shelf.answered(source, { ...given, id, at: stamp() })
    return { evidenceId: id }
  }
  async function takeBack({ source, evidenceId }) {
    await shelf.takenBack(shelf.keyOf(source), evidenceId)
    return { ok: true }
  }

  // Files put up for a paper alone go with the last one made of them, and
  // those no paper was made of after a day.
  async function sweep(papers) {
    const used = new Set(papers.flatMap(paper => paper.files.map(file => file.materialId)))
    for (const id of await store.listIds(store.paths.materials(), 'mat')) {
      if (used.has(id)) continue
      const meta = await store.readJson(store.paths.material(id), null)
      if (meta?.paperOnly && now().getTime() - Date.parse(meta.createdAt) > STRAY_MS) await store.removeDir(store.paths.materialDir(id))
    }
  }

  // The paper, what was done on it, its questions in mistake books and the
  // files that were put up for it. Those of the library and the courses made
  // for it stay.
  async function remove({ paperId }) {
    assertId(paperId, 'epr')
    await jobs.cancelWhere(meta => meta.paperId === paperId)
    const files = (await shelf.read(paperId).catch(() => null))?.files ?? []
    for (const course of (await allCourses()).filter(entry => entry.materialIds.includes(paperMaterialId(paperId)))) await mistakes.dropPapers(course.id, [paperId]).catch(() => undefined)
    await store.removeDir(store.paths.testPaperDir(paperId))
    const used = new Set((await shelf.all()).flatMap(paper => paper.files.map(file => file.materialId)))
    for (const { materialId } of files) if (!used.has(materialId) && (await store.readJson(store.paths.material(materialId), null))?.paperOnly) await store.removeDir(store.paths.materialDir(materialId))
    return { ok: true }
  }

  return Object.freeze({ create, addFiles, savePage, read, sortQuestions, list, get, rename, mark, saveQuestion, removeQuestion, answerOf, startCourse, planRest, forCourse, round, variants, answer, takeBack, remove })
}
