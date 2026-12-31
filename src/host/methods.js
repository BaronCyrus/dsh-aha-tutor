// 解题方法 (core/methods.js): the learner's own ways of going about questions.
// Distilled from materials and courses they pick (host/context.js
// readMaterial), looked over by them before any of it is kept, or written by
// them. All of them are in one file, methods.json, together with the latest
// distilling until it is looked over. What teaches, asks or marks reads them
// with readTeaching (host/context.js).

import { text } from '../core/course-model.js'
import { assertId, newId } from '../core/ids.js'
import { asNew, cleanMethods, cleanSources, foldMethods, foundMethods, METHOD_LIMITS, methodParts, methodText, normalizeMethod, startingWith, suggestions } from '../core/methods.js'
import { formatPassages, passageRange } from '../core/retrieval.js'
import { saidFiling, subjectOf } from '../core/subjects.js'
import { introOnly } from '../core/video.js'
import { readMaterial } from './context.js'
import { createFiling } from './filing.js'
import { generateJson, PART_FAILURES, TutorError } from './generate.js'
import { detectLanguage, distillPrompt, mergeMethodsPrompt } from './prompts.js'

// Parts read at the same time, methods written down of one, and how many
// found ones are folded into the collection in one call.
const WORKERS = 2
const PER_PART = 12
const FOLD = 40
const JOB_KEY = 'methods/distill'

const missing = () => new TutorError('not-found', 'Not found')

export function createMethods({ store, llm, jobs, filing = createFiling({ store, llm, jobs }), now = () => new Date(), uiLanguage = () => 'zh-CN' }) {
  const stamp = () => now().toISOString()
  const file = () => store.paths.methods()
  const read = async () => cleanMethods(await store.readJson(file(), null))
  const change = edit => store.updateJson(file(), null, stored => {
    const { methods, found } = cleanMethods(stored)
    const next = edit({ methods, found })
    return { methods: next.methods, ...(next.found ? { found: next.found } : {}) }
  })

  // Everything there is, what waits to be looked over and the distilling
  // that runs, if any.
  async function list() {
    return { ...await read(), job: jobs.running(JOB_KEY) }
  }

  // What the learner wrote, checked: its words and its subject (null: for
  // every subject), spelled as they spelled it before.
  async function checked(raw) {
    const method = normalizeMethod(raw)
    if (!method) throw new TutorError('method-empty', 'A method needs a name and at least one step or phrase')
    const { subject } = await filing.choice({ subject: raw.subject ?? null })
    return { ...method, subject }
  }

  // A method written by the learner, or one they changed (id).
  async function save({ id, method }) {
    const said = await checked(method)
    let saved = null
    await change(({ methods, found }) => {
      if (id) {
        const at = methods.findIndex(entry => entry.id === id)
        if (at < 0) throw missing()
        saved = { ...methods[at], ...said, updatedAt: stamp() }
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
    return { readable: readable.map(({ meta, chunks }) => ({ id: meta.id, title: meta.title, subject: subjectOf(meta), chunks })), leftOut: all.filter(({ meta }) => !readable.some(item => item.meta === meta)).map(({ meta }) => meta) }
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
          next[at] = { ...next[at], ...method, subject, sources: cleanSources([...next[at].sources, ...(item.sources ?? [])]), updatedAt: stamp() }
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

  return Object.freeze({ list, save, setOn, remove, estimate, distill, editFound, apply, discard })
}
