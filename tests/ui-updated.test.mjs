import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { build } from 'tsdown'

import { ROUTE_EVENT, ROUTE_KEY } from '../src/ui/context.js'
import { format, zh } from '../src/ui/i18n.js'

// After an update DSH mounts the page afresh from the new files and goes on
// with the old host code until it is opened again. Told only once, below the
// button, that was gone with the first page: every page says so now.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = fileURLToPath(new URL('..', import.meta.url))
const t = (key, values) => format(zh[key] ?? key, values)

let App
let outDir

before(async () => {
  const cache = join(root, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  outDir = await mkdtemp(join(cache, 'aha-updated-'))
  await build({
    config: false,
    entry: { app: join(root, 'tests', 'fixtures', 'ui', 'app.js') },
    outDir,
    format: 'esm',
    platform: 'node',
    dts: false,
    logLevel: 'silent',
    loader: { '.png': 'dataurl' },
    alias: { '@deepseek-ai/dsh-client-ui-primitives': join(root, 'tests', 'fixtures', 'ui', 'primitives.js') },
    deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom'], alwaysBundle: ['@deepseek-ai/dsh-client-ui-primitives'] },
  })
  const file = (await readdir(outDir)).find(name => /^app\.m?js$/u.test(name))
  App = (await import(pathToFileURL(join(outDir, file)).href)).App
})

after(async () => {
  await rm(outDir, { recursive: true, force: true })
})

let listeners
let drawn

beforeEach(() => {
  const kept = new Map()
  listeners = new Map()
  drawn = null
  globalThis.window = {
    localStorage: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) },
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: type => listeners.delete(type),
  }
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  // The lesson looks up whether the page is dark, and watches for a change.
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' })
  globalThis.MutationObserver = class { observe() {} disconnect() {} }
})

afterEach(async () => {
  await act(async () => { drawn?.unmount() })
  delete globalThis.window
  delete globalThis.document
  delete globalThis.getComputedStyle
  delete globalThis.MutationObserver
})

const textOf = node => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))

// Let the answers arrive; the screen itself must be on show, not its crash.
async function settle() {
  await act(() => new Promise(resolve => { setTimeout(resolve, 5) }))
  assert.ok(!textOf(drawn.root).includes(zh.crashPage), 'the screen shows')
}

// What the settings page asks for besides the version.
const SETTINGS = { 'settings/get': { voiceEngine: 'browser', keys: {}, tts: {} }, 'models/list': [] }

// The whole page on one screen, before a host with these answers.
async function open(screen, answers) {
  globalThis.window.localStorage.setItem(ROUTE_KEY, JSON.stringify({ screen, params: {} }))
  const asked = []
  const rpc = {
    call: async (channel, endpoint, payload) => {
      asked.push(endpoint)
      const answer = { ...SETTINGS, ...answers }[endpoint]
      if (answer === undefined) return { ok: false, error: { code: 'test', message: 'not in this test' } }
      return { ok: true, value: typeof answer === 'function' ? answer(payload) : answer }
    },
  }
  await act(async () => { drawn = TestRenderer.create(h(App, { rpc, t, language: 'zh', dsh: {} })) })
  await settle()
  return asked
}

const goTo = async screen => {
  await act(async () => { listeners.get(ROUTE_EVENT)({ detail: { screen, params: { courseId: 'crs_a', lessonId: 'les_a' } } }) })
  await settle()
}

const byClass = name => drawn.root.findAll(node => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes(name))
const button = label => drawn.root.findAll(node => node.type === 'button' && textOf(node) === label)[0]
const notice = version => t('versionUpdated', { version })
const bar = () => byClass('aha-updated').map(textOf)
const versionCard = () => textOf(byClass('aha-card').find(card => textOf(card).includes(t('versionTitle'))))

test('every page but a lesson says that DSH has to be opened again', async () => {
  await open('about', { 'app/info': { version: '2.0.4', updatedTo: '2.0.4', language: 'zh-CN' } })
  assert.equal(bar().length, 1)
  assert.ok(bar()[0].includes(notice('2.0.4')))
  // Above the part that scrolls, so that it stays in sight.
  assert.equal(byClass('aha-main')[0].findAll(node => node.props.className === 'aha-updated').length, 0)
  await goTo('settings')
  assert.equal(bar().length, 1)
  await goTo('lesson')
  assert.equal(bar().length, 0, 'the board keeps its room')
  await goTo('about')
  assert.equal(bar().length, 1)
})

test('nothing is said when DSH runs what is installed', async () => {
  await open('about', { 'app/info': { version: '2.0.4', updatedTo: null, language: 'zh-CN' } })
  assert.equal(bar().length, 0)
})

test('the version card agrees with the page after an update, however it was installed', async () => {
  const info = { current: '2.0.4', latest: '2.0.4', latestUnknown: false, updateAvailable: false, install: { kind: 'npm', profile: 'web' } }
  await open('settings', { 'app/info': { version: '2.0.4', updatedTo: '2.0.4', language: 'zh-CN' }, 'plugin/version': info })
  assert.ok(versionCard().includes(notice('2.0.4')))
  assert.ok(!versionCard().includes(t('versionUpToDate')), 'not "up to date" while the old code runs')
  assert.equal(button(t('versionUpdate')), undefined)
})

test('a host from before 2.0.3, which remembers the old version, is asked to look again', async () => {
  const install = { kind: 'npm', profile: 'web' }
  await open('settings', {
    'app/info': { version: '2.0.2', language: 'zh-CN' },
    'plugin/version': ({ force }) => (force ? { current: '2.0.3', latest: '2.0.3', latestUnknown: false, updateAvailable: false, install } : { current: '2.0.2', latest: '2.0.3', latestUnknown: false, updateAvailable: true, install }),
  })
  assert.ok(bar()[0].includes(notice('2.0.3')))
  assert.ok(versionCard().includes(notice('2.0.3')))
  assert.ok(!versionCard().includes('v2.0.2'))
  assert.equal(button(t('versionUpdate')), undefined, 'what is installed is not offered again')
})

test('an update from the card is announced at once where DSH keeps the page', async () => {
  const before = { current: '2.0.3', latest: '2.0.4', latestUnknown: false, updateAvailable: true, install: { kind: 'npm', profile: 'web' } }
  await open('settings', { 'app/info': { version: '2.0.3', updatedTo: null, language: 'zh-CN' }, 'plugin/version': before, 'plugin/update': { version: '2.0.4', profile: 'web' } })
  assert.equal(bar().length, 0)
  assert.ok(versionCard().includes(t('versionAvailable', { version: '2.0.4' })))
  await act(async () => { button(t('versionUpdate')).props.onClick() })
  await settle()
  assert.ok(bar()[0].includes(notice('2.0.4')))
  assert.ok(versionCard().includes(notice('2.0.4')))
  assert.ok(!versionCard().includes(t('versionAvailable', { version: '2.0.4' })))
  assert.ok(!versionCard().includes('v2.0.3'), 'the installed version is the current one')
  assert.equal(button(t('versionUpdate')), undefined, 'nothing left to press')
})

test('a version pnpm still holds back is not announced as installed', async () => {
  const before = { current: '2.0.3', latest: '2.0.4', latestUnknown: false, updateAvailable: true, install: { kind: 'npm', profile: 'web' } }
  await open('settings', { 'app/info': { version: '2.0.3', updatedTo: null, language: 'zh-CN' }, 'plugin/version': before, 'plugin/update': { version: '2.0.4', profile: 'web', pending: true } })
  await act(async () => { button(t('versionUpdate')).props.onClick() })
  await settle()
  assert.equal(bar().length, 0)
  assert.ok(versionCard().includes(t('versionPending', { version: '2.0.4' })))
})

test('a newer version can still be installed before DSH is opened again', async () => {
  const info = { current: '2.0.4', latest: '2.0.5', latestUnknown: false, updateAvailable: true, install: { kind: 'npm', profile: 'web' } }
  await open('settings', { 'app/info': { version: '2.0.4', updatedTo: '2.0.4', language: 'zh-CN' }, 'plugin/version': info })
  assert.ok(versionCard().includes(t('versionAvailable', { version: '2.0.5' })))
  assert.ok(versionCard().includes(notice('2.0.4')))
  assert.ok(button(t('versionUpdate')))
})
