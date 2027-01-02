// The files study materials were read from, kept so the learner can look at
// the page a lesson names: a photo always was, a PDF is from 1.27.0 on. An
// older PDF is given back by picking the same file again, which is checked
// and costs no model call; a kept one can be deleted on its own. A material
// that cannot be shown as it looks (Word, slides, web pages, a PDF whose
// file is gone) shows the text that was read from it.

import { chunksAt, locatePage, materialPlaces, pagesToCompare, sameBook } from '../core/pages.js'
import { findLesson, LIMITS } from '../core/course-model.js'
import { courseFor } from '../core/course-parts.js'
import { assertId, isId } from '../core/ids.js'
import { paperOfMaterial } from '../core/test-paper-material.js'
import { introOnly } from '../core/video.js'
import { materialMeta, readMaterial } from './context.js'
import { TutorError } from './generate.js'
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, pdfjsVersion, readPdfPages } from './materials.js'

// The most of a file one request takes.
export const MAX_PART_BYTES = 8 * 1024 * 1024
// The most text one place shows (a section of a web page can be long).
const PLACE_CHARS = 60_000
// Books whose page numbers are remembered (see locate).
const NUMBERED_KEPT = 100

export function createOriginals({ store, jobs, now = () => new Date() }) {
  const pathOf = id => store.paths.materialBlob(assertId(id, 'mat'))

  // The file of a new material. A photo is nothing without its picture; a
  // PDF whose file could not be kept (a full disk) still has its text.
  async function keep(id, result, bytes) {
    const photo = result.kind === 'image'
    if (!bytes?.length || !(photo || result.pages)) return null
    try {
      await store.writeBlob(pathOf(id), bytes)
      return { bytes: bytes.length }
    } catch (error) {
      if (photo) throw error
      return null
    }
  }

  async function read(id) {
    const found = await readMaterial(store, assertId(id, 'mat'))
    if (!found) throw new TutorError('not-found', 'Material not found')
    return found
  }

  // What there is to turn to in a material, and whether its own pages can
  // be shown (`original`, with the size of the file) or only their text.
  async function places({ id }) {
    const { meta, chunks } = await read(id)
    const size = meta.pages || meta.kind === 'image' ? await store.blobSize(pathOf(id)) : 0
    const all = materialPlaces(meta, chunks)
    // The first of a video's places are what its page says about it.
    const about = introOnly(meta) ? all.count : meta.transcript ? all.starts.filter(start => start <= meta.transcript.after).length : 0
    return {
      id,
      title: meta.title,
      kind: meta.kind,
      ...all,
      ...(about ? { about } : {}),
      // Of a course, where each of its lessons is by now (core/course-material.js),
      // and of a paper each of its questions.
      ...(['course', 'paper'].includes(meta.kind) ? { keys: Object.fromEntries((meta.outline.entries ?? []).filter(entry => entry.first && entry.key).map(entry => [entry.key, entry.first])) } : {}),
      original: size ? { bytes: size } : null,
      ...(meta.pages ? { pdfjs: pdfjsVersion() } : {}),
    }
  }

  async function placeText({ id, place }) {
    const { meta, chunks } = await read(id)
    const text = chunksAt(meta, chunks, place).map(chunk => chunk.text).join('\n')
    return { text: text.length > PLACE_CHARS ? `${text.slice(0, PLACE_CHARS)}…` : text }
  }

  // Part of a material's file: [from, to) of a PDF, a photo whole; or a page of
  // a paper the learner learns from, as the browser drew it once.
  async function part({ id, from, to, page }) {
    const paperId = paperOfMaterial(id)
    if (paperId) return Number.isInteger(page) && page >= 1 && page <= 999 ? { data: await store.readBlob(store.paths.testPaperPage(paperId, page)), mime: 'image/jpeg', lasting: true } : null
    const meta = isId(id, 'mat') ? await store.readJson(store.paths.material(id), null) : null
    if (meta?.kind === 'image') return { data: await store.readBlob(pathOf(id)), mime: meta.mime ?? 'image/png' }
    if (!meta?.pages || !(from >= 0) || !(to > from) || to - from > MAX_PART_BYTES) return null
    return { data: await store.readBlobPart(pathOf(id), from, to), mime: 'application/octet-stream' }
  }

  // The file of an older PDF, picked again: the same number of pages, and
  // pages that say the same, make it the same book.
  function attach({ id, base64, bytes: raw }) {
    assertId(id, 'mat')
    if (!raw && (typeof base64 !== 'string' || !base64)) throw new TutorError('invalid', 'No file data')
    if (raw ? raw.length > MAX_UPLOAD_BYTES : base64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 8) throw new TutorError('too-large', `The file is larger than ${MAX_UPLOAD_MB} MB`)
    return jobs.start('material/original', async api => {
      const bytes = raw ? (Buffer.isBuffer(raw) ? raw : Buffer.from(raw)) : Buffer.from(base64, 'base64')
      const { meta, chunks } = await read(id)
      if (!meta.pages) throw new TutorError('invalid', 'Only a PDF has pages to show')
      const file = await readPdfPages(bytes, { pages: count => (count === meta.pages ? pagesToCompare(chunks) : []), signal: api.signal })
      if (file.count !== meta.pages) throw new TutorError('original-pages', `This file has ${file.count} pages, the material has ${meta.pages}`)
      if (sameBook(chunks, file.pages) === 'different') throw new TutorError('original-other', 'This file does not say what the material does')
      // Written under the material's lock: one deleted meanwhile gets no file.
      const material = await store.updateJson(store.paths.material(id), null, async value => {
        if (!value) throw new TutorError('not-found', 'Material not found')
        await store.writeBlob(pathOf(id), bytes)
        return { ...value, original: { bytes: bytes.length, addedAt: now().toISOString() } }
      })
      return { material }
    }, { key: `original:${id}` })
  }

  // Deletes the file only: the text read from it, and what was made from
  // it, stay. A photo has nothing else.
  async function drop({ id }) {
    const material = await store.updateJson(store.paths.material(assertId(id, 'mat')), null, async value => {
      if (!value) throw new TutorError('not-found', 'Material not found')
      if (value.kind === 'image') throw new TutorError('invalid', 'A photo is its own material')
      await store.removeFile(pathOf(id))
      return { ...value, original: null }
    })
    return { material }
  }

  // The materials a lesson, a course, an instant-help thread or a study aid
  // was written from, and the pages the lesson teaches from. scope: { kind:
  // 'course', courseId, lessonId? } | { kind: 'thread', id, jobId? } | {
  // kind: 'materials', ids }.
  async function scopeOf(scope) {
    if (scope.kind === 'materials') return { ids: scope.ids, sources: [] }
    if (scope.kind === 'thread') {
      // The materials picked for an answer still being written are kept with
      // the thread once it is done; until then its job knows them.
      const writing = scope.jobId ? jobs.get(scope.jobId) : null
      const picked = writing?.meta?.threadId === scope.id ? writing.meta.materialIds ?? [] : []
      const item = await store.readJson(store.paths.item('assist', assertId(scope.id, 'thd')), null)
      return { ids: [...new Set([...picked, ...(item?.materialIds ?? [])])], sources: [] }
    }
    const course = await store.readJson(store.paths.course(assertId(scope.courseId, 'crs')), null)
    if (!course) throw new TutorError('not-found', 'Course not found')
    const row = scope.lessonId ? findLesson(course, scope.lessonId) : null
    const ids = courseFor(course, row?.unit).materialIds ?? []
    return { ids, sources: (row?.lesson.sources ?? []).filter(source => ids.includes(source.materialId)) }
  }

  // The books to look things up in beside a board, the lesson's own first,
  // and where the lesson starts in them. A paper to learn from is none: its
  // questions are for after the lesson. Nor is a course, or what was picked of
  // one (core/course-cut.js), before anything of it was taught: there is
  // nothing in it to read.
  async function books({ scope }) {
    const { ids: all, sources: named } = await scopeOf(scope)
    const [ids, sources] = [all.filter(id => !paperOfMaterial(id)), named.filter(source => !paperOfMaterial(source.materialId))]
    const own = [...new Set(sources.map(source => source.materialId))]
    const order = [...own, ...ids.filter(id => !own.includes(id))].slice(0, LIMITS.materials)
    const metas = (await Promise.all(order.map(id => materialMeta(store, id)))).filter(meta => meta && !(meta.kind === 'course' && !meta.taught))
    const start = sources.find(source => metas.some(meta => meta.id === source.materialId))
    return {
      books: metas.map(meta => ({ id: meta.id, title: meta.title, paged: Boolean(meta.pages) })),
      start: start ? { materialId: start.materialId, ...(start.page ? { place: start.page } : { chunk: start.first }), ...(start.key ? { key: start.key } : {}) } : null,
    }
  }

  // The number on each page of a book. A lesson that names pages asks again
  // and again, and the text of thirty books is a lot to read each time; it
  // never changes once a material is saved.
  const numbered = new Map()
  async function pagesOf(id) {
    const meta = isId(id, 'mat') ? await store.readJson(store.paths.material(id), null) : null
    if (!meta?.pages) return null
    if (!numbered.has(id)) {
      const pages = new Map()
      for (const chunk of (await store.readJson(store.paths.materialChunks(id), [])) ?? []) if (chunk.page && !pages.has(chunk.page)) pages.set(chunk.page, { page: chunk.page, ...(chunk.label ? { label: chunk.label } : {}) })
      numbered.set(id, [...pages.values()])
      if (numbered.size > NUMBERED_KEPT) numbered.delete(numbered.keys().next().value)
    }
    return { meta: { id, pages: meta.pages }, chunks: numbered.get(id) }
  }

  // The page a lesson names ("第12页"), in the book it means.
  async function locate({ scope, name }) {
    const { ids, sources } = await scopeOf(scope)
    return locatePage(name, (await Promise.all(ids.slice(0, LIMITS.materials).map(pagesOf))).filter(Boolean), sources)
  }

  return Object.freeze({ keep, places, placeText, part, attach, drop, books, locate })
}
