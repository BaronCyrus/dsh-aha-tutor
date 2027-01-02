// The canvas a map is drawn on (mindmap.js places its boxes): it pans and
// zooms like the board's. A map can have a thousand boxes, so only those near
// what is in view are drawn, and moving it about draws nothing anew: the
// camera is kept beside React and put on the one element that holds the map.

import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { fitRect, keepInView, wheelPixels, wheelZoomFactor, zoomAt, ZOOM_STEP } from './board/camera.js'
import { useApp } from './hooks.js'

const MARGIN = 20
// Room above the map for the toolbar.
const TOOLBAR = 30
// How far what is drawn reaches beyond the view, about, in pixels.
const STEP = 320
const GLIDE_MS = 450
// How long after it last moved a map is drawn sharp again.
const REST_MS = 160
// Below this zoom nothing in a box can be read.
const FAR_PERCENT = 25

// The curve from a parent's right edge to a child's left edge.
function linkPath(from, to) {
  const x1 = from.x + from.w
  const y1 = from.y + from.h / 2
  const x2 = to.x
  const y2 = to.y + to.h / 2
  const mid = (x1 + x2) / 2
  return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`
}

// The part of the map to draw for a camera, in steps, so that it stays the same
// while the view moves a little.
export function windowOf({ x, y, k }, { width, height }) {
  const step = STEP / 2 ** Math.floor(Math.log2(k))
  const from = value => Math.floor(value / step - 0.5) * step
  const to = value => Math.ceil(value / step + 0.5) * step
  return { left: from(-x / k), top: from(-y / k), right: to((width - x) / k), bottom: to((height - y) / k) }
}
const around = (a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) })
const same = (a, b) => Boolean(a && b) && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom
const meets = (area, left, top, right, bottom) => left < area.right && right > area.left && top < area.bottom && bottom > area.top

// map: { nodes: [{ key, x, y, w, h, … }], links: [{ from, to }], width,
// height }; children(nodes, far) draws the boxes in view, far telling that what
// is in them is too small to read and need not be drawn. opening(view, rect, {
// margin, maxZoom }): the camera it opens with (see board/camera.js); refit:
// it opens anew once the map or the size of the view changes, else it stays
// where the learner put it. first: a box to have in view then. kept: an object
// its camera is left in, for it to open there the next time. follow: a box to
// keep in view while the map is being written, until the learner moves it.
// tools: what goes in front of the zoom buttons. control: a ref to move it by,
// see below.
export function MapCanvas({ map, opening, refit = false, first = null, kept = null, follow = null, tools = null, control, children }) {
  const { t } = useApp()
  const byKey = useMemo(() => new Map(map.nodes.map(node => [node.key, node])), [map])
  const viewport = useRef(null)
  const world = useRef(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [percent, setPercent] = useState(100)
  const [area, setArea] = useState(null)
  const [following, setFollowing] = useState(true)
  const now = useRef({ camera: { x: MARGIN, y: MARGIN, k: 1 }, opened: false, held: null, moved: false, pointers: new Map(), drag: null, timer: 0, rest: 0 })
  Object.assign(now.current, { size, map, byKey })

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return undefined
    const update = () => setSize(previous => (previous.width === element.clientWidth && previous.height === element.clientHeight ? previous : { width: element.clientWidth, height: element.clientHeight }))
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [])
  useEffect(() => () => { clearTimeout(now.current.timer); clearTimeout(now.current.rest) }, [])

  // While it glides, what is between here and there is drawn as well.
  const show = (camera, animate = false) => {
    const state = now.current
    const [before, after] = [windowOf(state.camera, state.size), windowOf(camera, state.size)]
    state.camera = camera
    if (kept) kept.camera = camera
    const { style } = world.current ?? {}
    if (style) {
      // It glides from where it was put last, also when that was just now.
      if (animate) void world.current.offsetWidth
      style.transition = animate ? `transform ${GLIDE_MS}ms ease` : 'none'
      style.transform = `translate(${camera.x}px,${camera.y}px) scale(${camera.k})`
      // While it moves, the browser moves the picture it has of it, and draws
      // it anew once it rests: a thousand boxes take too long for every frame.
      style.willChange = 'transform'
      clearTimeout(state.rest)
      state.rest = setTimeout(() => { style.willChange = '' }, animate ? GLIDE_MS + REST_MS : REST_MS)
    }
    setPercent(Math.round(camera.k * 100))
    clearTimeout(state.timer)
    setArea(was => { const next = animate ? around(before, after) : after; return same(was, next) ? was : next })
    if (animate) state.timer = setTimeout(() => setArea(after), GLIDE_MS + 50)
  }
  const bounded = camera => keepInView(camera, now.current.size, now.current.map, 60)
  // Moves it: next is a camera, or a function of the one there is.
  const move = (next, { animate = false, manual = false } = {}) => {
    if (manual) setFollowing(false)
    show(bounded(typeof next === 'function' ? next(now.current.camera) : next), animate)
  }
  const framed = fit => fit(now.current.size, { x: 0, y: -TOOLBAR, width: now.current.map.width, height: now.current.map.height + TOOLBAR }, { margin: MARGIN, maxZoom: 1 })
  const showAll = () => move(framed(fitRect), { animate: true })
  // covered: what stands over the view at its right.
  const inBox = (left, top, right, bottom, animate, covered = 0) => move(({ x, y, k }) => {
    const { width: whole, height } = now.current.size
    const width = whole - covered
    // As little as it takes; what does not fit is shown from its beginning.
    const shift = (from, to, at, room, before) => {
      const [start, end] = [from * k + at, to * k + at]
      return start < before || end - start > room - before - MARGIN ? before - start : end > room - MARGIN ? room - MARGIN - end : 0
    }
    return { k, x: x + shift(left, right, x, width, MARGIN), y: y + shift(top, bottom, y, height, MARGIN + TOOLBAR) }
  }, { animate })

  // A box brought into view: nothing moves when it is there already, else it
  // stands in the middle of the height.
  const reveal = (key, animate = true) => {
    const node = now.current.byKey.get(key)
    const { camera: { x, y, k }, size: view } = now.current
    if (!node || !view.width) return
    const inside = node.x * k + x >= MARGIN && (node.x + node.w) * k + x <= view.width - MARGIN && node.y * k + y >= MARGIN + TOOLBAR && (node.y + node.h) * k + y <= view.height - MARGIN
    if (inside) return
    const near = Math.max(k, 0.8)
    move({ k: near, x: Math.min(MARGIN, view.width - MARGIN - (node.x + node.w) * near), y: view.height / 2 - (node.y + node.h / 2) * near }, { animate })
  }

  // What it opens with. Moving it later is the learner's.
  useLayoutEffect(() => {
    if (follow !== null || !size.width || !size.height) return
    const at = refit ? null : now.current.opened ? now.current.camera : kept?.camera
    now.current.opened = true
    show(bounded(at ?? framed(opening)))
    if (!at && first) reveal(first, false)
  }, [refit ? map : null, follow === null, size.width, size.height])

  // Once what it shows is another map: the box that was pressed stays under the
  // pointer, and what came out of it is brought into view.
  useLayoutEffect(() => {
    const state = now.current
    const held = state.held
    state.held = null
    if (!state.opened || refit) return
    const node = held && byKey.get(held.key)
    if (!node) return show(bounded(state.camera))
    const { x, y, k } = state.camera
    show({ k, x: x + (held.x - node.x) * k, y: y + (held.y - node.y - node.h / 2) * k })
    const out = map.links.filter(link => link.from === held.key).map(link => byKey.get(link.to))
    if (!out.length) return
    const [top, bottom] = [Math.min(node.y, ...out.map(box => box.y)), Math.max(node.y + node.h, ...out.map(box => box.y + box.h))]
    // More than fits would take the box away from the pointer: it stays.
    const tall = (bottom - top) * k > state.size.height - MARGIN * 2 - TOOLBAR
    inBox(node.x, tall ? node.y : top, Math.max(...out.map(box => box.x + box.w)), tall ? node.y + node.h : bottom, true)
  }, [map])

  // The newest box in view, at a scale that keeps the map's width readable.
  useLayoutEffect(() => {
    const node = follow === null ? null : byKey.get(follow)
    if (!node || !following || !size.width || !size.height) return
    now.current.opened = true
    const k = Math.min(1, Math.max(0.55, (size.width - MARGIN * 2) / Math.max(1, map.width)))
    const x = Math.min(MARGIN, size.width - MARGIN - (node.x + node.w) * k)
    const y = Math.min(MARGIN + TOOLBAR, size.height - MARGIN * 2 - (node.y + node.h) * k)
    show({ x, y, k }, true)
  }, [map, follow, following, size.width, size.height])

  useEffect(() => {
    const element = viewport.current
    if (!element) return undefined
    const onWheel = event => {
      event.preventDefault()
      const box = element.getBoundingClientRect()
      const delta = wheelPixels(event, box.height)
      if (event.ctrlKey || event.metaKey) move(current => zoomAt(current, event.clientX - box.left, event.clientY - box.top, wheelZoomFactor(delta.y)), { manual: true })
      else move(current => ({ ...current, x: current.x - (event.shiftKey ? delta.y : delta.x), y: current.y - (event.shiftKey ? 0 : delta.y) }), { manual: true })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  // Drag to pan (a box still takes a click); two fingers pinch to zoom.
  const onPointerDown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const state = now.current
    if (!state.pointers.size) state.moved = false
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    state.drag ??= { x: event.clientX, y: event.clientY }
  }
  const onPointerMove = event => {
    const state = now.current
    const previous = state.pointers.get(event.pointerId)
    if (!previous || !state.drag) return
    const current = { x: event.clientX, y: event.clientY }
    if (state.pointers.size === 1) {
      if (!state.moved && Math.hypot(current.x - state.drag.x, current.y - state.drag.y) < 5) return
      if (!state.moved) viewport.current?.setPointerCapture?.(event.pointerId)
      state.moved = true
      state.pointers.set(event.pointerId, current)
      move(camera => ({ ...camera, x: camera.x + current.x - previous.x, y: camera.y + current.y - previous.y }), { manual: true })
      return
    }
    const other = [...state.pointers.entries()].find(([id]) => id !== event.pointerId)?.[1]
    state.pointers.set(event.pointerId, current)
    if (!other) return
    const box = viewport.current.getBoundingClientRect()
    const before = { x: (previous.x + other.x) / 2, y: (previous.y + other.y) / 2, d: Math.hypot(previous.x - other.x, previous.y - other.y) }
    const after = { x: (current.x + other.x) / 2, y: (current.y + other.y) / 2, d: Math.hypot(current.x - other.x, current.y - other.y) }
    state.moved = true
    move(camera => {
      const zoomed = zoomAt(camera, before.x - box.left, before.y - box.top, after.d / Math.max(1, before.d))
      return { ...zoomed, x: zoomed.x + after.x - before.x, y: zoomed.y + after.y - before.y }
    }, { manual: true })
  }
  // A press that moved the map is no click on what it began on. Its click comes
  // right behind it, before anything that waits.
  const onPointerUp = event => {
    const state = now.current
    state.pointers.delete(event.pointerId)
    if (state.pointers.size) return
    state.drag = null
    setTimeout(() => { if (!state.pointers.size) state.moved = false })
  }
  const onClickCapture = event => {
    if (!now.current.moved) return
    event.stopPropagation()
    event.preventDefault()
  }
  // The keyboard goes from box to box, and the view goes along.
  const onFocus = event => {
    const box = event.target.closest?.('.aha-mapNode')?.getBoundingClientRect?.()
    if (!box || !event.target.matches(':focus-visible')) return
    const view = viewport.current.getBoundingClientRect()
    const shift = (from, to, start, end) => (from < start ? start - from : to > end ? Math.max(end - to, start - from) : 0)
    const [x, y] = [shift(box.left, box.right, view.left + MARGIN, view.right - MARGIN), shift(box.top, box.bottom, view.top + MARGIN + TOOLBAR, view.bottom - MARGIN)]
    if (x || y) move(camera => ({ ...camera, x: camera.x + x, y: camera.y + y }), { animate: true, manual: true })
  }
  const zoomBy = factor => move(current => zoomAt(current, now.current.size.width / 2, now.current.size.height / 2, factor), { animate: true, manual: true })

  // For what is around it. hold(key), before the map changes: this box stays
  // where it is on the screen. clear(key, covered): it is moved as little as it
  // takes to be seen beside something that covers the view at its right.
  // reveal(key): it is brought into view. look(key): all of the map, or, when
  // that could not be read, this box. put(camera): back to where it was.
  useImperativeHandle(control, () => ({
    hold(key) {
      const node = now.current.byKey.get(key)
      if (node) now.current.held = { key, x: node.x, y: node.y + node.h / 2 }
    },
    clear(key, covered) {
      const node = now.current.byKey.get(key)
      if (node && now.current.size.width) inBox(node.x, node.y, node.x + node.w, node.y + node.h, true, covered)
    },
    reveal,
    look(key) {
      if (!now.current.size.width) return
      const whole = framed(fitRect)
      if (whole.k >= 0.6 || !key) return show(bounded(whole), true)
      show(bounded({ ...now.current.camera, k: Math.max(0.8, now.current.camera.k) }))
      reveal(key)
    },
    put: camera => { if (camera && now.current.size.width) show(bounded(camera), true) },
  }))

  const drawn = useMemo(() => (area ? map.nodes.filter(({ x, y, w, h }) => meets(area, x, y, x + w, y + h)) : []), [map, area])
  const lines = useMemo(() => (area ? map.links.map(link => [byKey.get(link.from), byKey.get(link.to)]).filter(([from, to]) => from && to && meets(area, from.x + from.w, Math.min(from.y, to.y), to.x, Math.max(from.y + from.h, to.y + to.h))) : []), [map, byKey, area])
  return <div className="aha-map" data-live={follow === null ? undefined : 'true'}>
    <div ref={viewport} className="aha-mapView" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onClickCapture={onClickCapture} onFocus={onFocus} onDoubleClick={event => { if (!event.target.closest?.('.aha-mapNode')) showAll() }}>
      <div ref={world} className="aha-mapWorld" style={{ width: map.width, height: map.height }}>
        <svg className="aha-mapLinks" width={map.width} height={map.height} aria-hidden="true">
          {lines.map(([from, to]) => <path key={`${from.key}>${to.key}`} d={linkPath(from, to)} />)}
        </svg>
        {children(drawn, percent < FAR_PERCENT)}
      </div>
    </div>
    <div className="aha-mapBar" role="toolbar" aria-label={t('mapTools')}>
      {follow !== null && !following ? <button type="button" className="aha-mapFollow" onClick={() => setFollowing(true)}>{t('mapFollow')}</button> : null}
      {tools}
      <button type="button" aria-label={t('canvasZoomOut')} title={t('canvasZoomOut')} onClick={() => zoomBy(1 / ZOOM_STEP)}>−</button>
      <button type="button" className="aha-mapZoom" title={t('canvasZoomReset')} onClick={() => move(current => zoomAt(current, now.current.size.width / 2, now.current.size.height / 2, 1 / current.k), { animate: true, manual: true })}>{percent}%</button>
      <button type="button" aria-label={t('canvasZoomIn')} title={t('canvasZoomIn')} onClick={() => zoomBy(ZOOM_STEP)}>+</button>
      <button type="button" title={t('canvasFit')} onClick={() => { setFollowing(false); showAll() }}>{t('canvasFitShort')}</button>
    </div>
  </div>
}
