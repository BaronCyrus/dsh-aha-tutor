// Stands in for src/ui/book.js, which draws PDF pages in a browser: it notes
// what was asked of it on globalThis.shelf, and fails the way shelf.fail says.
export const photoUrl = id => `photo:${id}`

export async function openBook({ id, bytes, version }) {
  const { shelf } = globalThis
  shelf.push(['open', id, bytes, version])
  if (shelf.fail) throw Object.assign(new Error('broken'), { code: shelf.fail })
  return {
    pages: 6,
    draw(page, host, { width, zoom, quote }) {
      shelf.push(['draw', page, { width, zoom, ...(quote ? { quote } : {}) }])
      return { done: Promise.resolve({ marks: [] }), stop() {} }
    },
    // A page of a paper to learn from, as it is handed to the host.
    sheet: page => { shelf.push(['sheet', page]); return Promise.resolve({ image: '/9j/4AECAw==', width: 1200, height: 1700, lines: [] }) },
    picture: page => (shelf.stuck ? new Promise(() => {}) : Promise.resolve(`/9j/page${page}`)),
    close() { shelf.push(['close', id]) },
  }
}

// What a paper to learn from needs of it (ui/paper-pages.js, ui/ScanFigure.jsx).
export const SHEET_EDGE = 2200
export const sheetUrl = (paperId, n) => `sheet:${paperId}:${n}`
export const asJpeg = () => '/9j/'
export const newCanvas = (width, height) => {
  const drawn = []
  return { width, height, drawn, getContext: () => ({ drawImage: (...args) => drawn.push(args) }), toBlob: done => done({ width, height, drawn }) }
}
