// The textbook beside the board: which page is open in the classroom's side
// column, and how it follows the lesson. An open page turns to the one the
// teacher names; once the learner turns to another by hand it stays there,
// until they go back to the teacher's page.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { placeName, placeOf } from '../core/pages.js'
import { namedPage } from './board/sidepanel.js'
import { useApp } from './hooks.js'
import { useBooks } from './page-links.jsx'
import { findPage } from './PageLayer.jsx'
import { usePlaces } from './PageView.jsx'

const same = (a, b) => Boolean(a && b && a.materialId === b.materialId && a.place && a.place === b.place)

// scope: whose materials the board was written from. steps and position
// ({ index, sentence, op }): what has been said so far. first: the page to
// begin at ({ materialId, place }), when that is not where the lesson starts.
// onOpen: a page is about to open.
export function useClassPages({ scope, steps, position, first = null, onOpen }) {
  const { api, t, toast } = useApp()
  const { books, start } = useBooks(scope)
  const key = JSON.stringify(scope)
  // 'notes' (goals and transcript) or 'page'.
  const [side, setSide] = useState('notes')
  // The page the teacher named last, the one the learner opened first, and
  // the one they turned to by hand since.
  const [taught, setTaught] = useState(null)
  const [opened, setOpened] = useState(first)
  const [turned, setTurned] = useState(null)
  // A page left out of the next question.
  const [without, setWithout] = useState(null)
  const paged = books.some(book => book.paged)

  const name = useMemo(() => (paged ? namedPage(steps, position) : null), [paged, steps, position.index, position.sentence, position.op])
  useEffect(() => {
    if (!name) {
      setTaught(null)
      return undefined
    }
    let live = true
    api.call('material/locate', { scope: JSON.parse(key), name }).then(found => { if (live && found) setTaught(current => (same(current, found) ? current : found)) }, () => undefined)
    return () => { live = false }
  }, [api, key, name])

  const shown = turned ?? taught ?? opened ?? start ?? (books[0] ? { materialId: books[0].id, place: 1 } : null)
  const showing = side === 'page' && Boolean(shown)
  const places = usePlaces(showing ? shown.materialId : null)
  const there = showing && places.value?.id === shown.materialId ? places.value : null
  const place = there ? placeOf(there, shown) : null

  // Opening a page the teacher is not on is turning to it by hand; before
  // the teacher has named one, it is where the learner starts.
  const turnTo = target => {
    if (!taught) setOpened(target)
    setTurned(taught && !same(target, taught) ? target : null)
  }
  const act = useRef(null)
  act.current = { onOpen, turnTo }
  const open = useCallback(wanted => {
    findPage(api, wanted).then(target => {
      act.current.turnTo(target)
      setSide('page')
      act.current.onOpen?.()
    }, error => toast(error?.code === 'page-not-found' ? t('pageNotFound', { page: wanted.name }) : t('pageOpenFailed')))
  }, [api, t, toast])
  const links = useMemo(() => ({ open, scope: paged ? JSON.parse(key) : null }), [open, paged, key])

  const asked = there ? `${there.id}:${place}` : null
  return {
    books,
    // Whether any of them has pages; without, there is only text to show.
    paged,
    links,
    side,
    showing,
    // Turned by hand: it stays, whatever page the teacher names next.
    turn: target => setTurned(same(target, taught) ? null : target),
    show: next => {
      setSide(next)
      if (next === 'page') onOpen?.()
    },
    target: shown,
    places,
    // Back to the teacher's page, when the learner is on another.
    back: turned && taught && !same(turned, taught) ? () => setTurned(null) : null,
    // The page that goes with a raised hand: what it is called, or null.
    asking: there && without !== asked ? { materialId: there.id, ...placeName(there, place) } : null,
    leaveOut: () => setWithout(asked),
  }
}
