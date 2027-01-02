// The pages of a PDF, drawn in the browser by pdf.js. Both come from the
// host's own routes (host/http.js): the library is the one the plugin reads
// PDFs with, loaded when a page is first looked at, and the file arrives a
// stretch at a time, so a page of a 200 MB scan opens without all of it.

import { lineBoxes, printedBox, quoteSpots, widerBox } from '../core/pages.js'
import { paperMaterialId } from '../core/test-paper-material.js'

// What pdf.js asks for at once, and the most one request to the host takes.
const CHUNK = 256 * 1024
export const PART = 4 * 1024 * 1024
// The small picture of a page its margins are measured on.
const SAMPLE_WIDTH = 160
// Canvas pixels of one page at most; a larger zoom is drawn less sharp.
const MAX_PIXELS = 24_000_000
// How long a page waits for the one facing it to be measured.
const FACING_MS = 300
// Pages whose drawing instructions and pictures are kept for turning back.
const KEPT = 6
// The picture of a page that goes with a raised hand.
const PICTURE_WIDTH = 1100
const PICTURE_QUALITY = 0.8
// The longer side of a page of a paper to learn from, whose small print and
// figures a model has to read: about the most it is given of a picture.
export const SHEET_EDGE = 2200
const SHEET_QUALITY = 0.82

const route = (path, query) => new URL(`api/aha-tutor/${path}?${query}`, document.baseURI).href

// A photo in the library, as an address for <img>; and a page of a paper to
// learn from (host/test-papers.js), as the browser drew it once.
export const photoUrl = id => route('material', `id=${encodeURIComponent(id)}`)
export const sheetUrl = (paperId, n) => route('material', `id=${encodeURIComponent(paperMaterialId(paperId))}&page=${n}`)

// The bytes [from, to) of a material's file, in as many requests as that
// takes; each is tried twice.
export async function readPart(id, from, to, { fetchImpl = fetch, signal } = {}) {
  const data = new Uint8Array(to - from)
  for (let at = from; at < to; at += PART) {
    const end = Math.min(to, at + PART)
    const address = route('material', `id=${encodeURIComponent(id)}&from=${at}&to=${end}`)
    const ask = async () => {
      const response = await fetchImpl(address, { credentials: 'same-origin', signal })
      if (!response.ok) throw Object.assign(new Error(`The file could not be read (${response.status})`), { code: response.status === 404 ? 'original-gone' : 'original-unread' })
      const part = new Uint8Array(await response.arrayBuffer())
      if (part.length !== end - at) throw Object.assign(new Error('The file is not whole'), { code: 'original-unread' })
      return part
    }
    data.set(await ask().catch(error => { if (signal?.aborted || error.code === 'original-gone') throw error; return ask() }), at - from)
  }
  return data
}

let library = null
function loadPdfjs(version) {
  if (library?.version === version) return library.ready
  const address = file => route('pdfjs', `v=${encodeURIComponent(version)}&f=${file}`)
  // Run from blobs: an address of the page's own origin works as a module
  // and as a worker wherever DSH shows the page.
  const script = async file => {
    const response = await fetch(address(file), { credentials: 'same-origin' })
    if (!response.ok) throw new Error(`pdf.js could not be loaded (${response.status})`)
    return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'text/javascript' }))
  }
  const ready = Promise.all([script('legacy/build/pdf.min.mjs'), script('legacy/build/pdf.worker.min.mjs')])
    .then(async ([main, worker]) => ({ pdfjs: await import(/* @vite-ignore */ main), worker, address }))
  library = { version, ready }
  ready.catch(() => { if (library?.ready === ready) library = null })
  return ready
}

// A canvas as base64 JPEG.
export const asJpeg = (canvas, quality = SHEET_QUALITY) => canvas.toDataURL('image/jpeg', quality).replace(/^[^,]*,/u, '')

export const newCanvas = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) })

// A PDF of the library, open. id: the material's; bytes: the size of its
// file; version: the pdf.js the host has. Nothing is drawn yet: see draw.
export async function openBook({ id, bytes, version }) {
  const { pdfjs, worker, address } = await loadPdfjs(version)
  const closing = new AbortController()
  let lost
  const broken = new Promise((_, reject) => { lost = reject })
  broken.catch(() => undefined)
  class Parts extends pdfjs.PDFDataRangeTransport {
    requestDataRange(from, to) {
      // pdf.js would wait for ever for a stretch that never comes.
      readPart(id, from, to, { signal: closing.signal }).then(data => this.onDataRange(from, data), lost)
    }
  }
  const port = new Worker(worker, { type: 'module' })
  port.addEventListener('error', () => lost(new Error('The page reader stopped')))
  const thread = new pdfjs.PDFWorker({ port })
  const task = pdfjs.getDocument({
    range: new Parts(bytes, null),
    worker: thread,
    rangeChunkSize: CHUNK,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: address('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: address('standard_fonts/'),
    wasmUrl: address('wasm/'),
    iccUrl: address('iccs/'),
    enableXfa: false,
    maxImageSize: 100_000_000,
    verbosity: 0,
  })
  const close = () => {
    closing.abort()
    Promise.resolve(task.destroy()).catch(() => undefined).finally(() => {
      thread.destroy()
      port.terminate()
    })
  }
  const settle = promise => Promise.race([promise, broken])
  let doc
  try {
    doc = await settle(task.promise)
  } catch (error) {
    close()
    throw error
  }

  // Pages drawn last keep what it takes to draw them again.
  const recent = []
  const touch = number => {
    const at = recent.indexOf(number)
    if (at >= 0) recent.splice(at, 1)
    recent.push(number)
    while (recent.length > KEPT) doc.getPage(recent.shift()).then(page => page.cleanup()).catch(() => undefined)
  }

  const paint = async (page, canvas, viewport) => settle(page.render({ canvas, viewport, background: 'rgb(255,255,255)', annotationMode: pdfjs.AnnotationMode.ENABLE }).promise)

  // The printed part of a page, measured once.
  const boxes = new Map()
  const boxOf = number => {
    if (!boxes.has(number)) {
      boxes.set(number, (async () => {
        const page = await settle(doc.getPage(number))
        const viewport = page.getViewport({ scale: SAMPLE_WIDTH / page.getViewport({ scale: 1 }).width })
        const canvas = newCanvas(viewport.width, viewport.height)
        await paint(page, canvas, viewport)
        return printedBox(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
      })())
      boxes.get(number).catch(() => boxes.delete(number))
    }
    return boxes.get(number)
  }
  // Left and right margins are left out alike on the pages seen so far, so
  // the text keeps its size from page to page: the facing page counts too.
  let seen = null
  async function boxFor(number) {
    const facing = number < doc.numPages ? Promise.race([boxOf(number + 1).catch(() => null), new Promise(resolve => { setTimeout(resolve, FACING_MS, null) })]) : null
    const [own, next] = await Promise.all([boxOf(number), facing])
    seen = widerBox(own, seen)
    if (next) seen = widerBox(next, seen)
    return { ...own, left: seen.left, right: seen.right }
  }

  // A page into `host`, as wide as `width` times `zoom` with its margins left
  // out: the picture, the text over it to select and copy, and `quote` marked.
  // A page drawn later replaces it only once it is ready. cancel() stops it.
  function draw(number, host, { width, zoom = 1, quote = '' }) {
    let stopped = false
    let running = null
    const stop = () => {
      stopped = true
      running?.cancel?.()
    }
    const done = (async () => {
      const box = await boxFor(number)
      const page = await settle(doc.getPage(number))
      if (stopped) return null
      touch(number)
      const paper = page.getViewport({ scale: 1 })
      const scale = (width * zoom) / ((box.right - box.left) * paper.width)
      const size = { width: (box.right - box.left) * paper.width * scale, height: (box.bottom - box.top) * paper.height * scale }
      const from = { x: box.left * paper.width * scale, y: box.top * paper.height * scale }
      const sharp = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (size.width * size.height)))
      const canvas = newCanvas(size.width * sharp, size.height * sharp)
      running = page.render({ canvas, viewport: page.getViewport({ scale: scale * sharp, offsetX: -from.x * sharp, offsetY: -from.y * sharp }), background: 'rgb(255,255,255)', annotationMode: pdfjs.AnnotationMode.ENABLE })
      await settle(running.promise)
      if (stopped) return null
      const sheet = document.createElement('div')
      sheet.className = 'aha-pageSheet'
      sheet.style.width = `${size.width}px`
      sheet.style.height = `${size.height}px`
      sheet.style.setProperty('--total-scale-factor', scale)
      const text = document.createElement('div')
      text.className = 'aha-pageText'
      text.style.left = `${-from.x}px`
      text.style.top = `${-from.y}px`
      sheet.append(canvas, text)
      host.replaceChildren(sheet)
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: text, viewport: page.getViewport({ scale }) })
      running = layer
      await settle(layer.render())
      if (stopped) return null
      return { marks: quote ? markQuote(sheet, layer, quote) : [] }
    })()
    return { done: done.catch(error => { if (stopped) return null; throw error }), stop }
  }

  // The whole page as base64 JPEG, for the teacher to see.
  async function picture(number) {
    const page = await settle(doc.getPage(number))
    const viewport = page.getViewport({ scale: PICTURE_WIDTH / page.getViewport({ scale: 1 }).width })
    const canvas = newCanvas(viewport.width, viewport.height)
    await paint(page, canvas, viewport)
    return asJpeg(canvas, PICTURE_QUALITY)
  }

  // A page of a paper to learn from, as the host keeps it: its picture as
  // base64 JPEG with its size, and the lines of text that lie on it.
  async function sheet(number) {
    const page = await settle(doc.getPage(number))
    const whole = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: SHEET_EDGE / Math.max(whole.width, whole.height) })
    const canvas = newCanvas(viewport.width, viewport.height)
    await paint(page, canvas, viewport)
    const { items } = await settle(page.getTextContent())
    const runs = items.filter(item => typeof item.str === 'string').map(item => {
      const [, , c, d, x, y] = pdfjs.Util.transform(whole.transform, item.transform)
      return { str: item.str, x, y, width: item.width, size: Math.hypot(c, d), eol: item.hasEOL }
    })
    page.cleanup()
    return { image: asJpeg(canvas), width: canvas.width, height: canvas.height, lines: lineBoxes(runs, whole) }
  }

  return { pages: doc.numPages, draw, picture, sheet, close }
}

// Marks a quote on a page just drawn; the marks, in reading order.
function markQuote(sheet, layer, quote) {
  const base = sheet.getBoundingClientRect()
  const marks = []
  for (const { run, from, to } of quoteSpots(layer.textContentItemsStr, quote)) {
    const node = layer.textDivs[run]?.firstChild
    if (!node) continue
    const range = document.createRange()
    range.setStart(node, Math.min(from, node.length))
    range.setEnd(node, Math.min(to, node.length))
    for (const rect of range.getClientRects()) {
      const mark = document.createElement('div')
      mark.className = 'aha-pageMark'
      Object.assign(mark.style, { left: `${rect.left - base.left}px`, top: `${rect.top - base.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
      marks.push(mark)
    }
  }
  sheet.querySelector('canvas').after(...marks)
  return marks
}
