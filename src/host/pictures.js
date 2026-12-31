// Pictures belong to an instant-help thread or to a single course answer.
// 存进资料库 copies one independently into the library (studio.keepPicture).
// Unused uploads expire after a day.
//
// How the teacher takes one in is decided each time it is asked about:
// the selected model sees the image directly, or gets the text read by
// the other selected route (recognize.js), or neither can see it.

import { text } from '../core/course-model.js'
import { newId, isId } from '../core/ids.js'
import { pictureMime, QUESTION_PICTURES } from '../core/pictures.js'
import { TutorError } from './generate.js'
import { publicCode } from './jobs.js'
import { MAX_IMAGE_BYTES } from './materials.js'
import { createRecognizer } from './recognize.js'

// A picture no question has used is removed after this long.
const PENDING_MS = 24 * 60 * 60_000
// The text read from one picture, at most.
const TEXT_CHARS = 6000
// The text read from a picture, as the browser shows it.
const SHOWN_TEXT_CHARS = 1500

const pictureName = name => text(String(name ?? '').split(/[\\/]/u).pop(), 120) || 'picture'

// What the browser may see of a picture.
export function shownPicture(meta) {
  return {
    id: meta.id,
    name: meta.name,
    mime: meta.mime,
    size: meta.size,
    sight: meta.sight ?? null,
    text: typeof meta.text === 'string' ? meta.text.slice(0, SHOWN_TEXT_CHARS) : null,
    failed: meta.failed ?? null,
    materialId: meta.materialId ?? null,
    createdAt: meta.createdAt,
  }
}

export function createPictures({ store, llm, jobs, now = () => new Date(), pendingMs = PENDING_MS }) {
  const stamp = () => now().toISOString()
  const missing = () => new TutorError('picture-missing', 'This picture is gone; paste it again')
  let nextSweep = 0

  async function get(id) {
    return isId(id, 'pic') ? store.readJson(store.paths.picture(id), null) : null
  }

  async function sight(purpose, signal) {
    await llm.refreshCapabilities?.(signal)
    if (llm.supportsImages?.(purpose)) return 'image'
    return llm.supportsImages?.(purpose === 'teach' ? 'quick' : 'teach') ? 'text' : 'none'
  }

  // The text in a picture, read by the learner's model, as fields to save:
  // { text } (empty when it has none), { failed: code }, or { sight:
  // 'none' } when no model the learner chose sees images after all.
  async function readText(meta, data, signal) {
    const recognize = createRecognizer({ llm, signal, atOnce: 1 })
    const results = await recognize([{ where: { picture: 1 }, image: async () => ({ mime: meta.mime, data }) }])
    if (!results) return { sight: 'none' }
    const [result] = results
    if (result?.error) return { failed: publicCode(result.error) }
    return { text: String(result?.text ?? '').slice(0, TEXT_CHARS), failed: null }
  }

  // From the HTTP upload route (bytes) or the RPC fallback (base64). The
  // picture is shown (the job's preview) as soon as it is stored; its text
  // is read first when only the other route sees images.
  function upload({ name, bytes, base64, answer = false }) {
    const data = bytes ? Buffer.from(bytes) : Buffer.from(typeof base64 === 'string' ? base64 : '', 'base64')
    if (!data.length) throw new TutorError('empty', 'This file is empty')
    if (data.length > MAX_IMAGE_BYTES) throw new TutorError('image-too-large', 'Pictures must be smaller than 10 MB')
    const mime = pictureMime(data)
    if (!mime) throw new TutorError('picture-unsupported', 'Only PNG, JPEG, WebP and GIF pictures are supported')
    return jobs.start('picture/upload', async api => {
      // A batch of photos shares a sweep. Avoid rereading the whole
      // collection for each page of every answer in a practice session.
      if (now().getTime() >= nextSweep) {
        nextSweep = now().getTime() + Math.min(pendingMs, 60 * 60_000)
        await sweep().catch(() => { nextSweep = 0 })
      }
      const id = newId('pic')
      const meta = { id, name: pictureName(name), mime, size: data.length, threadId: null, ...(answer ? { answer: true } : {}), sight: null, text: null, failed: null, createdAt: stamp() }
      try {
        await store.writeBlob(store.paths.pictureBlob(id), data)
        await store.writeJson(store.paths.picture(id), meta)
        api.preview(shownPicture(meta))
        meta.sight = await sight(answer ? 'quick' : 'teach', api.signal)
        if (meta.sight === 'text') {
          api.progress(0, 1, 'recognizing')
          Object.assign(meta, await readText(meta, data, api.signal))
        }
        await store.writeJson(store.paths.picture(id), meta)
      } catch (error) {
        // Cancelled or failed before it could be used: nothing is left behind.
        await store.removeDir(store.paths.pictureDir(id)).catch(() => undefined)
        throw error
      }
      return { picture: shownPicture(meta) }
    })
  }

  // The bytes the browser shows.
  async function blob(id) {
    const meta = await get(id)
    if (!meta) return null
    const data = await store.readBlob(store.paths.pictureBlob(id))
    return data ? { mime: meta.mime, data } : null
  }

  // Only an unused upload can be discarded from a composer.
  async function discard(id) {
    const meta = await get(id)
    if (meta && !meta.threadId && !meta.owner && !meta.examId) await store.removeDir(store.paths.pictureDir(id))
    return { removed: id }
  }

  // The pictures of a question about thread threadId, in order: pending
  // ones, or ones this thread used before. Any other is refused.
  async function forQuestion(ids, threadId) {
    const metas = []
    for (const id of ids) {
      const meta = await get(id)
      if (!meta || meta.answer || (meta.threadId && meta.threadId !== threadId)) throw missing()
      metas.push(meta)
    }
    return metas
  }

  // Earlier pictures of a thread that are still there, in the order given.
  async function existing(ids) {
    const metas = []
    for (const id of ids) {
      const meta = await get(id)
      if (meta) metas.push(meta)
    }
    return metas
  }

  // How the teacher takes in each picture of a question now: { way, views:
  // [{ meta, seen, text }] }, way being sight() and seen 'image', 'text' or
  // 'none'. Text not read yet is read now (and kept) when only the other
  // route sees images; text read before is used even when no route sees
  // images any more.
  async function prepare(metas, { purpose = 'teach', signal } = {}) {
    if (!metas.length) return { way: null, views: [] }
    const way = await sight(purpose, signal)
    const views = []
    for (const meta of metas) {
      if (way === 'image') {
        views.push({ meta, seen: 'image', text: null })
        continue
      }
      let current = meta
      if (way === 'text' && typeof meta.text !== 'string') {
        const data = await store.readBlob(store.paths.pictureBlob(meta.id))
        if (!data) throw missing()
        const read = await readText(meta, data, signal)
        current = await store.updateJson(store.paths.picture(meta.id), null, value => {
          if (!value) throw missing()
          return { ...value, ...read, sight: read.sight ?? 'text' }
        })
      }
      const textValue = typeof current.text === 'string' ? current.text.trim() : ''
      views.push({ meta: current, seen: textValue ? 'text' : 'none', text: textValue || null })
    }
    return { way, views }
  }

  // The pictures shown to the model as images, base64 as llm.complete takes them.
  async function images(views) {
    const shown = []
    for (const view of views) {
      if (view.seen !== 'image') continue
      const data = await store.readBlob(store.paths.pictureBlob(view.meta.id))
      if (data) shown.push({ mime: view.meta.mime, base64: data.toString('base64') })
    }
    return shown
  }

  // A first grading takes only pending answer uploads. A later check or
  // explanation may reuse the same answer, never another question's photos.
  // examId: the exam of a mock paper question, whose photos the exam keeps
  // (see claimPaper); a course's mistake round answers it with its own.
  async function forAnswer(ids, { purpose, courseId, key, evidenceId, examId, signal }) {
    if (ids.length > QUESTION_PICTURES || new Set(ids).size !== ids.length) throw new TutorError('invalid', 'Invalid answer pictures')
    const metas = await Promise.all(ids.map(get))
    for (const meta of metas) {
      if (!meta?.answer || meta.threadId) throw missing()
      const owner = meta.owner
      if (owner?.examId) {
        if (owner.examId !== examId || owner.key !== key) throw missing()
        continue
      }
      if (owner && (owner.courseId !== courseId || owner.key !== key || (evidenceId && owner.evidenceId !== evidenceId))) throw missing()
      if (!owner && evidenceId) throw missing()
    }
    const { views } = await prepare(metas, { purpose, signal })
    const files = await images(views)
    if (files.length !== views.filter(view => view.seen === 'image').length) throw missing()
    return { views, images: files, refs: views.map(({ meta, seen }) => ({ id: meta.id, seen })) }
  }

  // Claim once, under the same per-file lock as OCR and library updates.
  async function claimAnswer(ids, owner) {
    const refs = []
    try {
      for (const id of ids) {
        let kept = false
        const saved = await store.updateJson(store.paths.picture(id), null, meta => {
          // A photo of a mock paper's answer stays its exam's.
          if (meta?.owner?.examId && meta.owner.key === owner.key && meta.graded) {
            kept = true
            return meta
          }
          if (!meta?.answer || !meta.graded || meta.owner || meta.threadId) throw missing()
          return { ...meta, owner, claimedAt: stamp() }
        })
        refs.push({ id, seen: saved.graded, ...(kept ? { kept } : {}) })
      }
    } catch (error) {
      // If a later page disappeared, the other pages can still be retried.
      for (const { id, kept } of refs) if (!kept) await remember(id, { owner: null, claimedAt: null }).catch(() => undefined)
      throw error
    }
    return refs.map(({ kept, ...ref }) => ref)
  }

  // The photos of a course's answers, copied for another course that takes
  // the answers along (host/merge.js). Returns the copies' ids by the old
  // ones. A photo of an exam stays the exam's, whatever course asks it again.
  async function copyAnswers(ids, courseId) {
    const copies = new Map()
    for (const id of new Set(ids)) {
      const meta = await get(id)
      const data = meta?.owner?.courseId ? await store.readBlob(store.paths.pictureBlob(id)) : null
      if (!data) continue
      const copy = newId('pic')
      await store.writeBlob(store.paths.pictureBlob(copy), data)
      await store.writeJson(store.paths.picture(copy), { ...meta, id: copy, owner: { ...meta.owner, courseId } })
      copies.set(id, copy)
    }
    return copies
  }

  // An answer was taken back: the photos it claimed (mine tells which) are
  // as they were before it, free for another answer and swept in a day when
  // none takes them.
  async function release(ids, mine) {
    for (const id of ids) {
      if ((await get(id))?.owner) await store.updateJson(store.paths.picture(id), null, meta => (meta?.owner && mine(meta.owner) ? { ...meta, owner: null, claimedAt: null } : meta))
    }
  }

  // Photos put to a question of a mock paper (owner: { examId, paperId,
  // key }) belong to the exam from then on, so that a paper left for days
  // keeps them; a photo already put to another question is refused.
  async function claimPaper(ids, owner) {
    const refs = []
    for (const id of ids) {
      const saved = await store.updateJson(store.paths.picture(id), null, meta => {
        if (!meta?.answer || meta.threadId) throw missing()
        if (meta.owner) {
          if (meta.owner.examId !== owner.examId || meta.owner.key !== owner.key) throw missing()
          return meta
        }
        return { ...meta, owner: { examId: owner.examId, ...(owner.paperId ? { paperId: owner.paperId } : {}), key: owner.key }, claimedAt: stamp() }
      })
      refs.push({ id, seen: saved.graded ?? null })
    }
    return refs
  }

  // Photos of an exam's requirements (a notice, a review outline): pending
  // ones, or ones the exam has already. Any other is refused.
  async function forExam(ids, examId) {
    const metas = []
    for (const id of ids) {
      const meta = await get(id)
      if (!meta || meta.answer || meta.threadId || (meta.examId && meta.examId !== examId)) throw missing()
      metas.push(meta)
    }
    return metas
  }

  async function claimExam(ids, examId) {
    for (const id of ids) {
      await store.updateJson(store.paths.picture(id), null, meta => (meta && !meta.answer && !meta.threadId && !meta.examId ? { ...meta, examId } : meta)).catch(() => undefined)
    }
  }

  // Everything an exam kept, removed with the exam.
  async function removeExam(examId) {
    for await (const meta of all()) {
      if (meta.examId === examId || meta.owner?.examId === examId) await store.removeDir(store.paths.pictureDir(meta.id))
    }
  }

  // The photos an exam's answers still use: its papers' attempts (to the
  // moment time was up, too) and its own mistake book.
  async function retainedExam(examId) {
    const ids = new Set()
    const add = refs => {
      for (const ref of Array.isArray(refs) ? refs : []) ids.add(typeof ref === 'string' ? ref : ref?.id)
    }
    for (const paperId of await store.listIds(store.paths.examAttempts(examId), 'ppr')) {
      const attempt = await store.readJson(store.paths.examAttempt(examId, paperId), null)
      for (const answer of Object.values(attempt?.answers ?? {})) add(answer?.pictures)
      for (const answer of Object.values(attempt?.timeUp?.answers ?? {})) add(answer?.pictures)
    }
    const book = await store.readJson(store.paths.examMistakes(examId), null)
    for (const entry of book?.items ?? []) for (const attempt of entry.attempts ?? []) add(attempt.pictures)
    return ids
  }

  // A question was saved with these pictures: they belong to its thread.
  async function claim(ids, threadId) {
    for (const id of ids) {
      await store.updateJson(store.paths.picture(id), null, meta => (meta && !meta.answer && !meta.threadId ? { ...meta, threadId } : meta)).catch(() => undefined)
    }
  }

  async function* all() {
    const ids = await store.listIds(store.paths.pictures(), 'pic')
    for (let index = 0; index < ids.length; index += 32) {
      const batch = await Promise.all(ids.slice(index, index + 32).map(get))
      yield* batch.filter(Boolean)
    }
  }

  // Everything a thread's questions used, removed with the thread.
  async function removeThread(threadId) {
    for await (const meta of all()) {
      if (meta.threadId === threadId) await store.removeDir(store.paths.pictureDir(meta.id))
    }
  }

  // Pictures of a thread its questions no longer name (the oldest questions
  // of a long thread are dropped).
  async function removeUnused(threadId, kept) {
    for await (const meta of all()) {
      if (meta.threadId === threadId && !kept.has(meta.id)) await store.removeDir(store.paths.pictureDir(meta.id))
    }
  }

  async function removeCourse(courseId) {
    for await (const meta of all()) {
      if (meta.owner?.courseId === courseId) await store.removeDir(store.paths.pictureDir(meta.id))
    }
  }

  // Once an attempt has aged out of both bounded histories, its photos can
  // go too. Read each course only once, and leave new claims time to settle.
  async function retained(courseId) {
    const progress = await store.readJson(store.paths.progress(courseId), null)
    const book = await store.readJson(store.paths.mistakes(courseId), null)
    return new Set([
      ...(progress?.evidenceLog ?? []).map(entry => entry.id),
      ...(book?.items ?? []).flatMap(entry => entry.attempts.map(attempt => attempt.id)),
    ])
  }

  async function sweep() {
    const cutoff = now().getTime() - pendingMs
    const courses = new Map()
    const exams = new Map()
    for await (const meta of all()) {
      if (meta.threadId || meta.examId || Date.parse(meta.claimedAt ?? meta.createdAt) >= cutoff) continue
      if (meta.owner?.examId) {
        const { examId } = meta.owner
        if (!exams.has(examId)) exams.set(examId, await retainedExam(examId))
        if (exams.get(examId).has(meta.id)) continue
      } else if (meta.owner) {
        const { courseId, evidenceId } = meta.owner
        if (!courses.has(courseId)) courses.set(courseId, await retained(courseId))
        if (courses.get(courseId).has(evidenceId)) continue
      }
      await store.removeDir(store.paths.pictureDir(meta.id))
    }
  }

  // Pictures as the browser shows them, null for those gone.
  async function list(ids) {
    return { pictures: await Promise.all(ids.map(async id => {
      const meta = await get(id)
      return meta ? shownPicture(meta) : null
    })) }
  }

  async function remember(id, fields) {
    return store.updateJson(store.paths.picture(id), null, meta => (meta ? { ...meta, ...fields } : meta))
  }

  return Object.freeze({ upload, get, list, blob, discard, forQuestion, forAnswer, claimAnswer, copyAnswers, release, claimPaper, forExam, claimExam, removeExam, existing, prepare, images, claim, removeThread, removeCourse, removeUnused, retainedExam, sweep, remember })
}
