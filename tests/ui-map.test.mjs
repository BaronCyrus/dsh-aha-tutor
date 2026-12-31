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

async function open(units, props = {}) {
  // The part of the page the map has, 800 by 600.
  const view = { clientWidth: 800, clientHeight: 600, addEventListener() {}, removeEventListener() {} }
  const draw = made => h(bundle.AppContext.Provider, { value: { t } }, h(bundle.BlueprintMap, { tree: bundle.outlineTree(made), ...props }))
  let renderer
  await act(async () => { renderer = TestRenderer.create(draw(course(units)), { createNodeMock: () => view }) })
  const bar = () => renderer.root.findAll(node => node.type === 'button')
  return {
    zoom: () => bar().find(button => button.props.className === 'aha-mapZoom').children.join(''),
    press: label => act(async () => bar().find(button => button.children.join('') === label).props.onClick()),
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
