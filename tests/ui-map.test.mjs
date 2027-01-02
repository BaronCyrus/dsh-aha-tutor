import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { format, zh } from '../src/ui/i18n.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// An outline drawn as a map: what it opens with, and that it then stays where
// the learner puts it.

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

let bundle
let outDir
before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-map-'))
  await build({
    config: false,
    entry: { map: join(root, 'tests', 'fixtures', 'ui', 'map.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^map\.m?js$/u.test(name))
  bundle = await import(pathToFileURL(join(outDir, file)).href)
})
after(() => rm(outDir, { recursive: true, force: true }))

const course = units => ({ title: '数学', units: Array.from({ length: units }, (_, u) => ({ id: `unt_${u}`, title: `单元${u}`, lectures: [{ id: `lec_${u}`, title: '章', lessons: Array.from({ length: 8 }, (_unused, l) => ({ id: `les_${u}_${l}`, title: `第${l}讲` })) }] })) })

// A page with room of 800 by 600 for the map. Every element is the same one
// here, so the camera is read off its style.
const page = () => ({ clientWidth: 800, clientHeight: 600, style: {}, listeners: {}, addEventListener(type, listener) { this.listeners[type] = listener }, removeEventListener() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) })
const cameraOf = view => { const [x, y, k] = view.style.transform.match(/-?[\d.]+(?:e-?\d+)?/gu).map(Number); return { x, y, k } }

async function open(units, props = {}) {
  const view = page()
  const draw = made => h(bundle.AppContext.Provider, { value: { t } }, h(bundle.BlueprintMap, { tree: bundle.outlineTree(made), ...props }))
  let renderer
  await act(async () => { renderer = TestRenderer.create(draw(course(units)), { createNodeMock: () => view }) })
  const bar = () => renderer.root.findAll(node => node.type === 'button')
  const part = name => renderer.root.find(node => node.props.className === name)
  return {
    view, bar, part,
    nodes: () => renderer.root.findAll(node => node.props.className === 'aha-mapNode'),
    zoom: () => bar().find(button => button.props.className === 'aha-mapZoom').children.join(''),
    press: label => act(async () => bar().find(button => button.children.join('') === label).props.onClick()),
    show: made => act(async () => renderer.update(draw(course(made)))),
    drag: (x, y) => act(async () => {
      const map = part('aha-mapView').props
      map.onPointerDown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 400, clientY: 300 })
      map.onPointerMove({ pointerId: 1, clientX: 400 + x, clientY: 300 + y })
      map.onPointerUp({ pointerId: 1 })
    }),
    close: () => act(async () => renderer.unmount()),
  }
}

test('a map opens whole, or at its beginning when the whole could not be read', async () => {
  const small = await open(1)
  assert.equal(small.zoom(), '100%')
  await small.close()
  const large = await open(40)
  assert.ok(parseInt(large.zoom(), 10) >= 55, large.zoom())
  // 全貌 still shows all of it, at the first press.
  await large.press(t('canvasFitShort'))
  assert.equal(large.zoom(), '5%')
  await large.close()
})

test('the first press on a zoom button counts', async () => {
  const map = await open(2)
  const before = parseInt(map.zoom(), 10)
  await map.press('−')
  assert.equal(parseInt(map.zoom(), 10), Math.round(before / 1.25))
  await map.close()
})

test('while an outline is written the view follows what comes last, until the learner moves it', async () => {
  const map = await open(2, { live: true })
  assert.equal(map.part('aha-map').props['data-live'], 'true')
  // Where a box is on the screen, by the camera.
  const last = () => { const { x, y, k } = cameraOf(map.view); const { left, top } = map.nodes().at(-1).props.style; return { x: left * k + x, y: top * k + y } }
  await map.show(12)
  assert.ok(last().y > 0 && last().y < 600 && last().x > 0 && last().x < 800, JSON.stringify(last()))
  assert.equal(map.bar().some(button => button.children.join('') === t('mapFollow')), false)
  await map.drag(0, 250)
  const at = cameraOf(map.view)
  await map.show(20)
  assert.deepEqual(cameraOf(map.view), at, 'it stays where the learner put it')
  await map.press(t('mapFollow'))
  assert.ok(last().y > 0 && last().y < 600)
  await map.close()
})

test('an outline that was changed is shown from its beginning again', async () => {
  const [map, fresh] = [await open(2), await open(3)]
  await map.drag(120, 80)
  const moved = cameraOf(map.view)
  await map.show(3)
  assert.notDeepEqual(cameraOf(map.view), moved)
  assert.deepEqual(cameraOf(map.view), cameraOf(fresh.view))
  await map.close()
  await fresh.close()
})

test('only the boxes near the view are drawn, others as it moves; a press that drags picks nothing', async () => {
  const picked = []
  const map = await open(40, { onPick: key => picked.push(key) })
  const before = map.nodes().map(node => node.key ?? node.props.style.top)
  assert.ok(before.length < 120, `${before.length} of 401`)
  await map.drag(0, -2500)
  assert.notDeepEqual(map.nodes().map(node => node.props.style.top), before)
  const lesson = map.nodes().find(node => node.props['data-pick'])
  await act(async () => lesson.props.onClick())
  assert.equal(picked.length, 1)
  assert.match(picked[0], /^u\d+\.0\.\d$/u)
  // The wheel scrolls it, and zooms it with Ctrl or ⌘ where the pointer is.
  const scrolled = cameraOf(map.view)
  await act(async () => map.view.listeners.wheel({ preventDefault() {}, deltaX: 0, deltaY: 100, deltaMode: 0 }))
  assert.equal(cameraOf(map.view).y, scrolled.y - 100)
  await act(async () => map.view.listeners.wheel({ preventDefault() {}, ctrlKey: true, clientX: 400, clientY: 300, deltaX: 0, deltaY: -100, deltaMode: 0 }))
  const zoomed = cameraOf(map.view)
  assert.ok(zoomed.k > scrolled.k)
  const under = ({ x, y, k }) => [(400 - x) / k, (300 - y) / k].map(Math.round)
  assert.deepEqual(under(zoomed), under({ ...scrolled, y: scrolled.y - 100 }))
  await map.close()
})

// What 总导图 asks of the canvas: a map whose boxes come and go.
const box = (key, x, y) => ({ key, x, y, w: 200, h: 40 })
const canvasMap = (nodes, links = []) => ({ nodes, links: links.map(([from, to]) => ({ from, to })), width: Math.max(...nodes.map(node => node.x + node.w)), height: Math.max(...nodes.map(node => node.y + node.h)) })
async function canvas(map, props = {}) {
  const view = page()
  const control = { current: null }
  const draw = given => h(bundle.AppContext.Provider, { value: { t } }, h(bundle.MapCanvas, { map: given, control, opening: (size, rect, { margin }) => ({ k: 1, x: margin, y: margin - rect.y }), ...props }, nodes => nodes.map(node => h('i', { key: node.key, id: node.key }))))
  let renderer
  await act(async () => { renderer = TestRenderer.create(draw(map), { createNodeMock: () => view }) })
  return { view, control: () => control.current, drawn: () => renderer.root.findAllByType('i').map(node => node.props.id), show: next => act(async () => renderer.update(draw(next))), close: () => act(async () => renderer.unmount()) }
}

test('a box that is unfolded stays under the pointer, and what comes out of it is brought into view', async () => {
  const closed = canvasMap([box('a', 0, 0), box('b', 300, 200)])
  const map = await canvas(closed)
  const on = (at, node) => ({ x: node.x * at.k + at.x, y: (node.y + node.h / 2) * at.k + at.y })
  const was = on(cameraOf(map.view), closed.nodes[1])
  await act(async () => map.control().hold('b'))
  // It now has two boxes at its right, past the edge, and stands lower itself.
  const opened = canvasMap([box('a', 0, 100), box('b', 300, 330), box('b1', 620, 300), box('b2', 620, 360)], [['b', 'b1'], ['b', 'b2']])
  await map.show(opened)
  const at = cameraOf(map.view)
  assert.equal(on(at, opened.nodes[1]).y, was.y, 'as high as it was')
  assert.ok(opened.nodes[2].x * at.k + at.x + 200 <= 800 - 20 + 1e-9, 'moved over just enough for what came out')
  assert.ok(on(at, opened.nodes[1]).x >= 20)
  // Folded again it stays as well.
  await act(async () => map.control().hold('b'))
  const back = on(cameraOf(map.view), opened.nodes[1])
  await map.show(closed)
  assert.deepEqual(on(cameraOf(map.view), closed.nodes[1]), back)
  await map.close()
})

test('a box is brought into view only when it is not, beside what covers the map too', async () => {
  const long = canvasMap(Array.from({ length: 200 }, (_, index) => box(`n${index}`, (index % 4) * 260, index * 50)))
  const kept = {}
  const map = await canvas(long, { kept, first: 'n120' })
  const on = key => { const { x, y, k } = cameraOf(map.view); const node = long.nodes.find(entry => entry.key === key); return { left: node.x * k + x, right: (node.x + node.w) * k + x, top: node.y * k + y } }
  assert.ok(on('n120').top > 100 && on('n120').top < 500, 'what it opens with')
  const there = cameraOf(map.view)
  await act(async () => map.control().reveal('n121'))
  assert.deepEqual(cameraOf(map.view), there)
  await act(async () => map.control().clear('n123', 360))
  assert.ok(on('n123').right <= 800 - 360, 'beside the card')
  await act(async () => map.control().reveal('n3'))
  assert.ok(on('n3').top > 0 && on('n3').right < 800)
  // A search looks at what it found, all of it when it can be read.
  const before = { ...kept.camera }
  await map.show(canvasMap([box('n3', 0, 0), box('n7', 260, 0)]))
  await act(async () => map.control().look('n3'))
  assert.equal(cameraOf(map.view).k, 1)
  await map.show(long)
  await act(async () => map.control().put(before))
  assert.deepEqual(cameraOf(map.view), before)
  await map.close()
  // And the next time it opens where it was.
  const again = await canvas(long, { kept, first: 'n120' })
  assert.deepEqual(cameraOf(again.view), before)
  await again.close()
})
