import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

import { createElement as h } from 'react'
import TestRenderer, { act } from 'react-test-renderer'

import { SETTINGS_CHANNEL, useAppValue } from '../src/ui/context.js'
import { cloudVoiceOf } from '../src/ui/speech.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

function memoryStorage() {
  const items = new Map()
  return {
    getItem: key => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key),
  }
}

beforeEach(() => {
  globalThis.window = { localStorage: memoryStorage() }
})

afterEach(() => {
  delete globalThis.window
})

// A host whose settings the test changes; it counts how often they are read.
function fakeHost(settings) {
  const host = { settings, reads: 0, looks: [] }
  host.rpc = {
    call: async (channel, endpoint, payload) => {
      if (endpoint === 'app/info') return { ok: true, value: structuredClone(host.info ?? {}) }
      if (endpoint === 'plugin/version') { host.looks.push(payload); return { ok: true, value: { current: host.onDisk } } }
      if (endpoint !== 'settings/get') return { ok: true, value: {} }
      host.reads += 1
      return { ok: true, value: structuredClone(host.settings) }
    },
  }
  return host
}

// A host with that answer to the page's first question.
function hostSaying(info, onDisk) {
  return Object.assign(fakeHost({}), { info, onDisk })
}

// One open view of the plugin: the full page, a side-panel board or a card.
function View({ host, seen, fullPage }) {
  seen.current = useAppValue({ rpc: host.rpc, t: key => key, language: 'zh', fullPage }).value
  return null
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

// Messages between channels arrive a moment later; wait for what they cause.
async function until(check) {
  for (let tries = 0; tries < 100 && !check(); tries += 1) await act(() => pause(10))
  assert.ok(check(), String(check))
}

test('a voice changed in one view is the voice of every open view, audio kept in the browser included', async () => {
  const host = fakeHost({ voiceEngine: 'cloud', ttsProvider: 'openai', tts: { openai: { voice: 'alloy' } } })
  const page = { current: null }
  const board = { current: null }
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(h('div', null, h(View, { host, seen: page }), h(View, { host, seen: board })))
  })
  await until(() => host.reads === 2 && board.current.settings.voiceEngine === 'cloud')
  assert.equal(page.current.speech.settings.cloudVoice, cloudVoiceOf(host.settings))

  // Settings' Test speaks as soon as the save is done, before React renders
  // again: the voice must already be the new one by then.
  host.settings = { ...host.settings, tts: { openai: { voice: 'nova' } } }
  await act(async () => {
    await page.current.settingsSaved()
    assert.equal(page.current.speech.settings.cloudVoice, cloudVoiceOf(host.settings))
  })
  await until(() => board.current.settings.tts.openai.voice === 'nova')
  assert.equal(board.current.speech.settings.cloudVoice, cloudVoiceOf(host.settings), 'the other view\'s audio is kept for the new voice')
  await act(() => pause(30))
  assert.equal(host.reads, 4, 'once in each view: the saving view does not hear itself')

  // The system voice lives in the browser; it travels with the message.
  await act(async () => { page.current.setVoiceId('Tingting') })
  await until(() => board.current.settings.voiceId === 'Tingting')
  assert.equal(page.current.settings.voiceId, 'Tingting')
  assert.equal(host.reads, 4)

  await act(async () => { renderer.unmount() })
  const elsewhere = new BroadcastChannel(SETTINGS_CHANNEL)
  elsewhere.postMessage({})
  await pause(50)
  elsewhere.close()
  assert.equal(host.reads, 4, 'a closed view no longer listens')
})

test('the page learns of an update DSH does not run yet, from a host that cannot tell too', async () => {
  const opened = async (host, { fullPage = true } = {}) => {
    const page = { current: null }
    let renderer
    await act(async () => { renderer = TestRenderer.create(h(View, { host, seen: page, fullPage })) })
    await act(() => pause(5))
    const { updatedTo } = page.current
    await act(async () => { renderer.unmount() })
    return updatedTo
  }
  const current = hostSaying({ version: '2.0.3', updatedTo: null, language: 'zh-CN' }, '2.0.3')
  assert.equal(await opened(current), null)
  const updated = hostSaying({ version: '2.0.4', updatedTo: '2.0.4', language: 'zh-CN' }, '2.0.4')
  assert.equal(await opened(updated), '2.0.4')
  assert.deepEqual([...current.looks, ...updated.looks], [], 'a host that tells is not asked again')

  // Up to 2.0.2 the host does not speak of it. The page comes from the files
  // on disk, so such a host is older than the page. It remembers its version
  // for five minutes: the one it names can be from before the update.
  const silent = hostSaying({ version: '2.0.2', language: 'zh-CN' }, '2.0.3')
  assert.equal(await opened(silent), '2.0.3')
  assert.deepEqual(silent.looks, [{ force: true }])
  assert.equal(await opened(hostSaying({ version: null, language: 'zh-CN' })), null, 'a version it could not read is not announced')
  assert.equal(await opened(hostSaying({})), null)

  // Cards in a conversation say nothing of it, so they do not ask.
  const card = hostSaying({ version: '2.0.2', language: 'zh-CN' }, '2.0.3')
  assert.equal(await opened(card, { fullPage: false }), null)
  assert.deepEqual(card.looks, [])
})
