// 解题方法 (core/methods.js): the learner's own ways of going about questions.
// Distilled from materials and courses they pick (host/context.js
// readMaterial), looked over by them before any of it is kept, or written by
// them. One that does not work for a question is changed by that question, and
// every change can be taken back. All of them are in one file, methods.json,
// together with the latest distilling until it is looked over. What teaches,
// asks or marks reads them with readTeaching (host/context.js).

import { courseMaterialId, courseOfMaterial } from '../core/course-material.js'
import { findLesson, text } from '../core/course-model.js'
import { courseFor, courseSubjects } from '../core/course-parts.js'
import { assertId, newId } from '../core/ids.js'
import { namesOf } from '../core/method-names.js'
import { asNew, changeMethod, cleanMethods, cleanSources, contentOf, foldMethods, foundMethods, METHOD_LIMITS, methodMark, methodParts, methodsOf, methodText, normalizeMethod, startingWith, suggestions, takenBack, triedMethod } from '../core/methods.js'
import { formatPassages, passageRange } from '../core/retrieval.js'
import { saidFiling, subjectOf } from '../core/subjects.js'
import { introOnly } from '../core/video.js'
import { readMaterial } from './context.js'
import { createFiling } from './filing.js'
import { generateJson, PART_FAILURES, TutorError } from './generate.js'
import { createPictures } from './pictures.js'
import { detectLanguage, distillPrompt, mergeMethodsPrompt, tryMethodPrompt } from './prompts.js'

// Parts read at the same time, methods written down of one, and how many
// found ones are folded into the collection in one call.
const WORKERS = 2
const PER_PART = 12
const FOLD = 40
const JOB_KEY = 'methods/distill'

const missing = () => new TutorError('not-found', 'Not found')

export function createMethods({ store, llm, jobs, filing = createFiling({ store, llm, jobs }), now = () => new Date(), pictures = createPictures({ store, llm, jobs, now }), uiLanguage = () => 'zh-CN' }) {
  const stamp = () => now().toISOString()
  const file = () => store.paths.methods()
  const read = async () => cleanMethods(await store.readJson(file(), null))
  const change = edit => store.updateJson(file(), null, stored => {
    const { methods, found } = cleanMethods(stored)
    const next = edit({ methods, found })
    return { methods: next.methods, ...(next.found ? { found: next.found } : {}) }
  })

  // Everything there is, what waits to be looked over and the distilling
  // that runs, if any. gone: the materials they are from that are no longer
  // there to open.
  async function list() {
    const { methods, found } = await read()
    return { methods, found, job: jobs.running(JOB_KEY), gone: await goneFrom([...methods, ...(found?.items ?? [])]) }
  }

  async function goneFrom(methods) {
    const ids = [...new Set(methods.flatMap(method => (method.sources ?? []).map(source => source.materialId)))]
    const there = await Promise.all(ids.map(id => store.exists(courseOfMaterial(id) ? store.paths.course(courseOfMaterial(id)) : store.paths.material(id))))
    return ids.filter((id, index) => !there[index])
  }

  // One method, with its earlier versions.
  async function get({ id }) {
    const method = (await read()).methods.find(entry => entry.id === id)
    if (!method) throw missing()
    return { method, gone: await goneFrom([method]) }
  }

  // The methods what is taught or asked in a place may go by, for the browser
  // to show which one it does and where that is from (core/method-names.js):
  // those of the course's subjects, as readTeaching (context.js) picks them;
  // all of them outside a course, or in one of no subject.
  async function usedIn({ courseId, lessonId, unitId }) {
    const [{ methods }, course] = await Promise.all([read(), courseId ? store.readJson(store.paths.course(courseId), null) : null])
    const unit = course && (lessonId ? findLesson(course, lessonId)?.unit : course.units?.find(entry => entry.id === unitId))
    return { methods: methodsOf(methods, course ? courseSubjects(courseFor(course, unit)) : []).map(({ id, title, subject, on, sources, past }) => ({ id, title, names: namesOf({ title, past }).slice(1), subject, on, sources })) }
  }

  // What the learner wrote, checked: its words and its subject (null: for
  // every subject), spelled as they spelled it before.
  async function checked(raw) {
    const method = normalizeMethod(raw)
    if (!method) throw new TutorError('method-empty', 'A method needs a name and at least one step or phrase')
    const { subject } = await filing.choice({ subject: raw.subject ?? null })
    return { ...method, subject }
  }

  // A method written by the learner, or one they changed (id). tried: it is a
  // change tryOn suggested and they agreed to, maybe after changing it: { mark,
  // why, question }, mark telling which version it was made for.
  async function save({ id, method, tried = null }) {
    const said = await checked(method)
    let saved = null
    await change(({ methods, found }) => {
      if (id) {
        const at = methods.findIndex(entry => entry.id === id)
        if (at < 0) throw missing()
        if (tried && tried.mark !== methodMark(methods[at])) throw new TutorError('method-changed', 'The method has changed meanwhile')
        saved = { ...changeMethod(methods[at], said, { ...(tried ? { how: 'question', why: tried.why, question: tried.question } : { how: 'edit' }), at: stamp() }), subject: said.subject }
        return { methods: methods.map(entry => (entry.id === id ? saved : entry)), found }
      }
      if (methods.length >= METHOD_LIMITS.kept) throw new TutorError('methods-full', 'There is no room for more methods')
      saved = { id: newId('mth'), ...said, on: true, sources: [], createdAt: stamp(), updatedAt: stamp() }
      return { methods: [...methods, saved], found }
    })
    return { method: saved }
  }

  // Switched off, a method is kept and not used.
  async function setOn({ id, on }) {
    let saved = null
    await change(({ methods, found }) => ({
      methods: methods.map(entry => (entry.id === id ? (saved = { ...entry, on }) : entry)),
      found,
    }))
    if (!saved) throw missing()
    return { method: saved }
  }

  async function remove({ id }) {
    assertId(id, 'mth')
    await change(({ methods, found }) => ({ methods: methods.filter(entry => entry.id !== id), found }))
    return { removed: id }
  }

  // The method as it was before its change number n.
  async function goBack({ id, n }) {
    let saved = null
    await change(({ methods, found }) => ({
      methods: methods.map(entry => (entry.id === id ? (saved = takenBack(entry, n, stamp())) ?? entry : entry)),
      found,
    }))
    if (!saved) throw missing()
    return { method: saved }
  }

  // ── tried on a question ───────────────────────────────────────────────────

  // One of the methods tried on a question: whether it has to change, and how
  // (tryMethodPrompt). Nothing is kept: the learner looks at it first (save
  // with `tried`). question, answer, response, board and note: see the prompt;
  // pictureIds: the photos the question is on.
  function tryOn({ id, question, answer, response, board, note, pictureIds = [] }) {
    const said = { question: text(question, 4000), answer: text(answer, 3000), response: text(response, 3000), board: text(board, 6000), note: text(note, 600) }
    if (!said.question && !said.board && !pictureIds.length) throw new TutorError('empty-question', 'Which question?')
    return jobs.start('method/try', async api => {
      const method = (await read()).methods.find(entry => entry.id === id)
      if (!method) throw missing()
      const { way, views } = await pictures.prepare(await pictures.existing(pictureIds), { signal: api.signal })
      const images = await pictures.images(views)
      const texts = views.filter(view => view.seen === 'text').map(view => view.text)
      if (!said.question && !said.board && !images.length && !texts.length) {
        if (way === 'none') throw new TutorError('pictures-unseen', 'No model chosen in Aha settings can see pictures')
        throw new TutorError('pictures-unread', 'No text could be read from the pictures')
      }
      const tried = await generateJson(llm, {
        purpose: 'teach',
        effort: 'low',
        images: images.length ? images : undefined,
        prompt: tryMethodPrompt({ ...said, method: methodText(method), pictures: { shown: images.length, texts }, language: detectLanguage(methodText(method), uiLanguage()) }),
        maxTokens: 9000,
        signal: api.signal,
        normalize: (raw, { last = false } = {}) => {
          const result = triedMethod(method, raw)
          if (!result) throw new Error('Return {"verdict":"change|holds|other","reason":"…"}, and with "change" what changes in the method.')
          if (result.same && !last) throw new Error('The verdict is "change", but the method you wrote says just what it said before. Write what has to change into it, or return "holds".')
          return result
        },
      })
      return { id, mark: methodMark(method), before: contentOf(method), subject: method.subject, verdict: tried.verdict, reason: tried.reason, method: tried.method }
    })
  }

  // ── distilling ────────────────────────────────────────────────────────────

  // The materials picked, those there is something to read in apart from the
  // rest: a photo without text, a video nobody has heard, a course nothing
  // was taught in yet.
  async function picked(materialIds) {
    const ids = [...new Set(materialIds ?? [])]
    if (!ids.length) throw new TutorError('no-material', 'Pick at least one material')
    // One deleted meanwhile is left out.
    const all = (await Promise.all(ids.slice(0, METHOD_LIMITS.materials).map(id => readMaterial(store, id).catch(() => null)))).filter(Boolean)
    const readable = all.filter(({ meta, chunks }) => chunks.length && !introOnly(meta))
    // What a method is from stays there to open: a part of a course is known by
    // its course, where the lesson it names is found.
    return { readable: readable.map(({ meta, chunks }) => ({ ...(meta.courseTitle ? { id: courseMaterialId(meta.courseId), title: meta.courseTitle } : { id: meta.id, title: meta.title }), subject: subjectOf(meta), meta, chunks })), leftOut: all.filter(({ meta }) => !readable.some(item => item.meta === meta)).map(({ meta }) => meta) }
  }

  // The calls a distilling takes, about: one for each part, and one more to
  // make one list of them (with a single part and nothing kept, none).
  async function estimate({ materialIds }) {
    const { readable, leftOut } = await picked(materialIds)
    const parts = methodParts(readable).length
    const { methods } = await read()
    return { calls: parts + (parts > 1 || (parts && methods.length) ? 1 : 0), leftOut: leftOut.map(meta => meta.title) }
  }

  // Every part of the materials read for its methods, which are then folded
  // into those the learner has. Nothing is kept yet: what is new and what
  // would change waits in methods.json for the learner (apply, discard).
  // focus: which questions they want methods for, in their words.
  function distill({ materialIds, focus }) {
    const wanted = text(focus, 300)
    return jobs.start(JOB_KEY, async api => {
      if ((await read()).found) throw new TutorError('methods-waiting', 'The last suggestions have not been looked over yet')
      const { readable, leftOut } = await picked(materialIds)
      if (!readable.length) throw new TutorError(leftOut.some(introOnly) ? 'video-intro-only' : 'material-no-text', 'There is nothing to read in these materials')
      const own = await filing.own()
      const parts = methodParts(readable)
      const language = detectLanguage(parts[0].passages[0].text, uiLanguage())
      let done = 0
      api.progress(done, parts.length + 1, 'reading')

      const lists = parts.map(() => null)
      const readPart = async index => {
        const part = parts[index]
        const shared = new Set(part.documents.map(document => document.subject))
        const subject = shared.size === 1 ? [...shared][0] : null
        try {
          lists[index] = await generateJson(llm, {
            purpose: 'teach',
            effort: 'low',
            prompt: distillPrompt({
              documents: part.documents.map(document => document.title),
              passages: formatPassages(part.passages),
              part: parts.length > 1 ? { n: index + 1, of: parts.length, range: part.documents.length === 1 ? passageRange(part.passages) : '' } : null,
              focus: wanted,
              own: subject ? undefined : own,
              most: PER_PART,
              language,
            }),
            maxTokens: 9000,
            signal: api.signal,
            normalize: raw => {
              const found = foundMethods(raw, part, { most: PER_PART, subjectOf: (entry, from) => subject ?? saidFiling(entry, { known: own }).subject ?? from.find(document => document.subject)?.subject ?? null })
              if (!found) throw new Error('Return {"methods":[…]}, an empty list when there is none.')
              return found
            },
          })
        } catch (error) {
          if (api.signal.aborted || !PART_FAILURES.has(error?.code)) throw error
        }
      }
      const queue = parts.map((part, index) => index)
      const worker = async () => {
        while (queue.length) {
          api.signal.throwIfAborted()
          const index = queue.shift()
          await readPart(index)
          if (!lists[index]) await readPart(index)
          api.progress(++done, parts.length + 1, 'reading')
        }
      }
      await Promise.all(Array.from({ length: Math.min(WORKERS, parts.length) }, worker))
      const answered = lists.filter(Boolean)
      if (answered.length < Math.ceil(parts.length / 2)) throw new TutorError('bad-output', 'The model could not read enough of these materials. Try again or pick a stronger model in settings.')

      const from = readable.map(({ id, title }) => ({ id, title }))
      const outcome = { from, leftOut: leftOut.map(meta => meta.title), missing: parts.filter((part, index) => !lists[index]).map(part => part.documents.map(document => document.title).join(' + ')) }
      const found = answered.flat()
      if (!found.length) return { count: 0, covered: 0, ...outcome }

      api.progress(done, parts.length + 1, 'merging')
      const known = await folded(found, { alone: parts.length === 1, language, signal: api.signal })
      const items = suggestions(known)
      if (!items.length) return { count: 0, covered: found.length, ...outcome }
      await change(({ methods }) => ({ methods, found: { items, ...outcome, at: stamp() } }))
      return { count: items.length, ...outcome }
    }, { key: JOB_KEY })
  }

  // The found methods made one collection with those the learner has of the
  // same subjects, a call for each subject (and for each FOLD of them). When
  // the model fails at it they stay as they were found: better twice than
  // lost. alone: they are from one part, where none is found twice.
  async function folded(found, { alone, language, signal }) {
    const { methods } = await read()
    const all = []
    for (const subject of new Set(found.map(method => method.subject))) {
      const mine = found.filter(method => method.subject === subject)
      let known = startingWith(methods.filter(method => (method.subject ?? null) === subject))
      if (!known.length && (alone || mine.length === 1)) {
        all.push(...asNew(mine))
        continue
      }
      for (let start = 0; start < mine.length; start += FOLD) {
        signal.throwIfAborted()
        const some = mine.slice(start, start + FOLD)
        const before = known
        known = await generateJson(llm, {
          purpose: 'teach',
          effort: 'low',
          prompt: mergeMethodsPrompt({
            kept: before.map((entry, index) => methodText(entry.method, `K${index + 1}`)).join('\n\n'),
            found: some.map((method, index) => methodText(method, `F${index + 1}`)).join('\n\n'),
            language,
          }),
          maxTokens: 14_000,
          signal,
          normalize: (raw, { last = false } = {}) => {
            const result = foldMethods(before, some, raw)
            if (!last && result.missing.length > some.length / 3) throw new Error(`These found methods are named nowhere: ${result.missing.join(', ')}. Name every one exactly once.`)
            return result.known
          },
        }).catch(error => {
          if (signal.aborted || !PART_FAILURES.has(error?.code)) throw error
          return [...before, ...asNew(some)]
        })
      }
      all.push(...known)
    }
    return all
  }

  // The learner changes a suggestion before keeping it.
  async function editFound({ key, method }) {
    const { subject, ...said } = await checked(method)
    await change(({ methods, found }) => {
      if (!found?.items.some(item => item.key === key)) throw missing()
      return { methods, found: { ...found, items: found.items.map(item => (item.key === key ? { ...item, method: said, subject } : item)) } }
    })
    return read()
  }

  // Keeps the suggestions picked (keys); the others are gone. One that
  // changes a method the learner has deleted meanwhile is a new one.
  async function apply({ keys }) {
    const counts = { added: 0, changed: 0 }
    await change(({ methods, found }) => {
      const items = found?.items.filter(entry => keys.includes(entry.key)) ?? []
      if (!items.length) throw missing()
      const next = [...methods]
      for (const item of items) {
        const method = normalizeMethod(item.method)
        if (!method) continue
        const subject = typeof item.subject === 'string' && item.subject ? item.subject : null
        const at = item.id ? next.findIndex(entry => entry.id === item.id) : -1
        if (at >= 0) {
          next[at] = { ...changeMethod(next[at], { ...method, sources: [...next[at].sources, ...(item.sources ?? [])] }, { how: 'distill', why: item.why, at: stamp() }), subject }
          counts.changed += 1
        } else {
          next.push({ id: newId('mth'), ...method, subject, on: true, sources: cleanSources(item.sources), createdAt: stamp(), updatedAt: stamp() })
          counts.added += 1
        }
      }
      if (next.length > METHOD_LIMITS.kept) throw new TutorError('methods-full', 'There is no room for more methods')
      return { methods: next, found: null }
    })
    return counts
  }

  async function discard() {
    await change(({ methods }) => ({ methods, found: null }))
    return { ok: true }
  }

  return Object.freeze({ list, get, usedIn, save, setOn, remove, goBack, tryOn, estimate, distill, editFound, apply, discard })
}
