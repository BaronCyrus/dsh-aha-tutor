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
    picture: page => (shelf.stuck ? new Promise(() => {}) : Promise.resolve(`/9j/page${page}`)),
    close() { shelf.push(['close', id]) },
  }
}
