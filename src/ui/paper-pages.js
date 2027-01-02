// The pages of a paper to learn from, drawn once in the browser and handed to
// the host (host/test-papers.js), which reads them from then on: a PDF's by
// pdf.js (book.js), with the text that lies on them, and photos upright and no
// larger than a model is given.

import { asJpeg, newCanvas, openBook, photoUrl, SHEET_EDGE, sheetUrl } from './book.js'

// The pages that have no picture yet, by their files: [{ file, pages }].
export function pagesToDraw(paper) {
  return (paper?.files ?? [])
    .map(file => ({ file, pages: (paper.pages ?? []).filter(page => page.materialId === file.materialId && !page.width) }))
    .filter(({ pages }) => pages.length)
}

// The size a photo is kept at: as it is, or with its longer side at the most.
export function fitted({ width, height }, most = SHEET_EDGE) {
  const scale = Math.min(1, most / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

const loadImage = url => new Promise((resolve, reject) => {
  const image = new Image()
  image.onerror = () => reject(Object.assign(new Error('The picture could not be read'), { code: 'original-gone' }))
  image.onload = () => resolve(image)
  image.src = url
})

// A photo as its page: the browser turns it upright as it draws it.
async function photoSheet(id) {
  const image = await loadImage(photoUrl(id))
  const size = fitted({ width: image.naturalWidth, height: image.naturalHeight })
  const canvas = newCanvas(size.width, size.height)
  canvas.getContext('2d').drawImage(image, 0, 0, size.width, size.height)
  return { image: asJpeg(canvas), ...size, lines: [] }
}

// The stretches of a paper's pages a figure is on (ScanFigure.jsx), one under
// the other in one picture, for another app: { blob, width }.
const PICTURE_WIDTH = 900
export async function scanPicture({ paperId, areas }, { load = loadImage } = {}) {
  const parts = []
  for (const area of areas) {
    const image = await load(sheetUrl(paperId, area.page))
    const from = { x: area.left * image.naturalWidth, y: area.top * image.naturalHeight, width: (area.right - area.left) * image.naturalWidth, height: (area.bottom - area.top) * image.naturalHeight }
    parts.push({ image, from, height: Math.round((from.height / from.width) * PICTURE_WIDTH) })
  }
  const canvas = newCanvas(PICTURE_WIDTH, parts.reduce((sum, part) => sum + part.height, 0))
  const context = canvas.getContext('2d')
  let top = 0
  for (const { image, from, height } of parts) {
    context.drawImage(image, from.x, from.y, from.width, from.height, 0, top, PICTURE_WIDTH, height)
    top += height
  }
  const blob = await new Promise((resolve, reject) => { canvas.toBlob(value => (value ? resolve(value) : reject(new Error('image encoding failed'))), 'image/jpeg', 0.85) })
  return { blob, width: Math.round(PICTURE_WIDTH / 2) }
}

// Draws what is missing of a paper and hands each page over as it is done.
// version: the pdf.js the host has; onPage(done, total). Stops between two
// pages once signal is aborted: what is handed over stays, and the rest is
// drawn when this is called again.
export async function drawPages(api, paper, { version, onPage, signal, open = openBook, photo = photoSheet } = {}) {
  const wanted = pagesToDraw(paper)
  const total = wanted.reduce((sum, { pages }) => sum + pages.length, 0)
  let done = 0
  onPage?.(0, total)
  for (const { file, pages } of wanted) {
    const book = file.kind === 'pdf' ? await open({ id: file.materialId, bytes: file.bytes, version }) : null
    try {
      for (const page of pages) {
        if (signal?.aborted) return false
        const sheet = book ? await book.sheet(page.page) : await photo(file.materialId)
        await api.call('testpaper/page', { paperId: paper.id, n: page.n, ...sheet })
        done += 1
        onPage?.(done, total)
      }
    } finally {
      book?.close()
    }
  }
  return true
}
