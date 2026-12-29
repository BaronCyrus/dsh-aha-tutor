// Pages of materials in a layer over whatever named them: a course's lesson
// list, a cheat sheet, the library, an explanation. Closing it leaves the
// page under it as it was. In class a page opens beside the board instead
// (class-pages.jsx).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ApiError } from './api.js'
import { useApp, useTopLayer } from './hooks.js'
import { PagesContext, useBooks } from './page-links.jsx'
import { PageView, usePlaces } from './PageView.jsx'

// Finds the page a target means: one named in text ("12") is looked up among
// its scope's materials. Throws when there is no such page.
export async function findPage(api, target) {
  if (!target.name) return target
  const found = await api.call('material/locate', { scope: target.scope, name: target.name })
  if (!found) throw new ApiError('page-not-found', `No page ${target.name}`)
  return found
}

// scope: the materials pages named on this screen belong to (a course's);
// null when none. A new value of `screen` closes the layer.
export function PagesProvider({ scope = null, screen, children }) {
  const { api, t, toast } = useApp()
  const [target, setTarget] = useState(null)
  const { books } = useBooks(scope)
  const paged = books.some(book => book.paged)
  const key = JSON.stringify(scope)
  const open = useCallback(wanted => {
    findPage(api, wanted).then(setTarget, error => toast(error?.code === 'page-not-found' ? t('pageNotFound', { page: wanted.name }) : t('pageOpenFailed')))
  }, [api, t, toast])
  const value = useMemo(() => ({ open, scope: paged ? JSON.parse(key) : null }), [open, paged, key])
  useEffect(() => setTarget(null), [screen])
  return <PagesContext.Provider value={value}>
    {children}
    {target ? <PageLayer target={target} onTurn={setTarget} onClose={() => setTarget(null)} /> : null}
  </PagesContext.Provider>
}

export function PageLayer({ target, onTurn, onClose }) {
  const { t } = useApp()
  const places = usePlaces(target.materialId)
  const panel = useRef(null)
  const closing = useRef(onClose)
  closing.current = onClose
  const onTop = useTopLayer()
  // The keyboard comes to the layer, and goes back where it was afterwards.
  useEffect(() => {
    const before = document.activeElement
    panel.current?.focus()
    // The page under the layer has keys of its own (1–4 answer a question):
    // none of them reach it. Shortcuts with ⌘ or Ctrl stay DSH's, and an
    // explanation opened over the page has its own.
    const onKey = event => {
      if (!onTop() || event.metaKey || event.ctrlKey || event.altKey) return
      event.stopImmediatePropagation()
      if (event.key === 'Escape' && !event.isComposing) closing.current?.()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return <div className="aha-explainBack aha-pagesBack" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={panel} className="aha-pagesLayer" role="dialog" aria-modal="true" aria-label={t('pagesTitle')} tabIndex={-1}>
      <PageView places={places} target={target} onTurn={onTurn} onClose={onClose} />
    </div>
  </div>
}
