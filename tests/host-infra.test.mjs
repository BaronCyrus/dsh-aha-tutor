import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { BOARD_FONT_FILES } from '../src/core/board-fonts.js'
import { FONT_PATH, fontRoute, ttsRoute } from '../src/host/http.js'
import { createJobs } from '../src/host/jobs.js'
import { createLlmPort, outputBudget, pickEffort } from '../src/host/llm.js'
import { blueprintPrompt, BOARD_SPEC, correctionPrompt, drillPrompt, gradePrompt, lessonPrompt, practicePrompt, quizPrompt, STEP_SPEC } from '../src/host/prompts.js'
import { generateSteps, streamCounter, writingHint } from '../src/host/generate.js'
import { compareSemver, createPluginManager, findInstall, releaseAgeRefusal, resolveLauncher } from '../src/host/plugin-version.js'
import { createStore, resolveDshHome } from '../src/host/store.js'
import { checkEndpoint, createTts, DEEPSEEK_VOICES, firstByteMs, PROVIDER_FIELDS, splitForTts, TTS_LIMITS, TtsError } from '../src/host/tts.js'

const temp = () => mkdtemp(join(tmpdir(), 'aha-tutor-test-'))

test('store writes atomically, serializes updates and rejects unsafe ids', async () => {
  const root = await temp()
  try {
    const store = createStore({ root })
    const path = store.paths.course('crs_abcdef123')
    await store.writeJson(path, { n: 0 })
    await Promise.all(Array.from({ length: 20 }, () => store.updateJson(path, { n: 0 }, value => ({ n: value.n + 1 }))))
    assert.deepEqual(await store.readJson(path), { n: 20 })
    assert.equal(await store.readJson(store.paths.course('crs_missing00'), 'none'), 'none')
    assert.throws(() => store.paths.course('../../etc'), /invalid/)
    assert.throws(() => store.paths.board('crs_abcdef123', 'crs_abcdef123'), /invalid/)
    assert.deepEqual(await store.listIds(store.paths.courses(), 'crs'), ['crs_abcdef123'])
    await store.removeDir(store.paths.courseDir('crs_abcdef123'))
    assert.deepEqual(await store.listIds(store.paths.courses(), 'crs'), [])
    assert.equal(resolveDshHome({ DSH_HOME: 'X:\\dsh' }), 'X:\\dsh')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('jobs report progress and partial results, dedupe by key and cancel', async () => {
  const jobs = createJobs()
  let release
  const gate = new Promise(resolve => { release = resolve })
  const started = jobs.start('lesson', async api => {
    api.progress(1, 3, 'writing')
    api.push({ step: 1 })
    api.preview({ units: ['第一单元'] })
    await gate
    return { ok: true }
  }, { key: 'lesson:x' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(jobs.start('lesson', async () => 'again', { key: 'lesson:x' }).id, started.id)
  const mid = jobs.get(started.id)
  assert.equal(mid.progress.label, 'writing')
  assert.deepEqual(mid.partial, [{ step: 1 }])
  assert.deepEqual(mid.preview, { units: ['第一单元'] }, 'a preview replaces the previous one')
  assert.deepEqual(jobs.get(started.id, { since: 1 }).partial, [])
  release()
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(jobs.get(started.id).result, { ok: true })

  const slow = jobs.start('slow', api => new Promise((_, reject) => api.signal.addEventListener('abort', () => reject(new Error('stop')))))
  jobs.cancel(slow.id)
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(jobs.get(slow.id).status, 'cancelled')
  const failing = jobs.start('fail', async () => { throw Object.assign(new Error('secret internal detail'), { code: 'EACCES' }) })
  // The browser shows a message by code: speech errors keep theirs apart.
  const speaking = jobs.start('tts', async () => { throw new TtsError('network', 'Could not reach the TTS service') })
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(jobs.get(failing.id).error, { code: 'failed', message: 'Generation failed' })
  assert.deepEqual(jobs.get(speaking.id).error, { code: 'tts-network', message: 'Could not reach the TTS service' })

  // A job says how long it has run, by the host's clock, and stops counting when done.
  let clock = 10_000
  const timed = createJobs({ now: () => clock })
  let finish
  const timedJob = timed.start('lesson', () => new Promise(resolve => { finish = resolve }))
  await new Promise(resolve => setImmediate(resolve))
  clock += 2500
  assert.equal(timed.get(timedJob.id).elapsedMs, 2500)
  finish('ok')
  await new Promise(resolve => setTimeout(resolve, 5))
  clock += 9000
  assert.equal(timed.get(timedJob.id).elapsedMs, 2500)

  // Regenerating replaces a running job: a cancelled job is never reused.
  const first = jobs.start('board', api => new Promise((_, reject) => api.signal.addEventListener('abort', () => reject(new Error('stop')))), { key: 'board:y' })
  assert.equal(jobs.running('board:y').id, first.id)
  jobs.cancelKey('board:y')
  assert.equal(jobs.running('board:y'), null)
  const second = jobs.start('board', async () => 'fresh', { key: 'board:y' })
  assert.notEqual(second.id, first.id)
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(jobs.get(first.id).status, 'cancelled')
  assert.equal(jobs.get(first.id).error.code, 'cancelled', 'a cancelled job does not read as a failure')
  assert.equal(jobs.get(second.id).result, 'fresh')
})

test('TTS splits long text, calls each provider correctly and caches audio', async () => {
  assert.deepEqual(splitForTts('短句。', 900), ['短句。'])
  const parts = splitForTts('第一句话很长。'.repeat(80), 900)
  assert.ok(parts.length > 1 && parts.every(part => [...part].length * 3 <= 900))
  assert.throws(() => checkEndpoint('http://example.com'), TtsError)
  assert.equal(checkEndpoint('http://localhost:8880/v1').port, '8880')

  const root = await temp()
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    const host = new URL(String(url)).hostname
    if (host === 'openspeech.bytedance.com') return Response.json({ code: 3000, data: Buffer.from('VOLC').toString('base64') })
    if (host === 'api.minimaxi.com') return Response.json({ base_resp: { status_code: 0 }, data: { audio: Buffer.from('MINI').toString('hex') } })
    if (host.endsWith('.tts.speech.microsoft.com')) return new Response(Buffer.from('AZURE'), { status: 200 })
    if (host === 'token-plan.cn-beijing.maas.aliyuncs.com') return Response.json({ output: { audio: { data: Buffer.from('TOKENPLAN').toString('base64') } } })
    if (String(url).includes('bad-key')) return new Response('', { status: 401 })
    return new Response(Buffer.from('OPENAI'), { status: 200 })
  }
  try {
    // Like the plugin's own tts-cache, the folder does not exist yet.
    const cacheDir = join(root, 'tts-cache')
    const tts = createTts({ cacheDir, fetchImpl, getSecret: async () => 'sk-test' })
    const openai = await tts.synthesize({ provider: 'openai', config: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'm', voice: 'v' }, text: '你好', rate: 1.2 })
    assert.equal(openai.audio.toString(), 'OPENAI')
    assert.equal(calls[0].url, 'https://api.siliconflow.cn/v1/audio/speech')
    assert.equal(JSON.parse(calls[0].init.body).speed, 1.2)
    assert.equal(calls[0].init.redirect, 'error')
    const again = await tts.synthesize({ provider: 'openai', config: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'm', voice: 'v' }, text: '你好', rate: 1.2 })
    assert.equal(again.cached, true)
    assert.equal(calls.length, 1)
    assert.equal((await readdir(cacheDir)).filter(name => name.endsWith('.mp3')).length, 1, 'kept on disk for the next lesson')

    assert.equal((await tts.synthesize({ provider: 'volcengine', config: { appId: 'app' }, text: '你好' })).audio.toString(), 'VOLC')
    assert.equal(calls[1].init.headers.Authorization, 'Bearer;sk-test')
    assert.equal(JSON.parse(calls[1].init.body).app.appid, 'app')
    assert.equal((await tts.synthesize({ provider: 'minimax', config: { groupId: 'g1' }, text: '你好' })).audio.toString(), 'MINI')
    assert.match(calls[2].url, /GroupId=g1/)
    assert.equal((await tts.synthesize({ provider: 'azure', config: { region: 'eastasia' }, text: '<b>&' })).audio.toString(), 'AZURE')
    assert.match(calls[3].init.body, /&lt;b&gt;&amp;/)
    const tokenPlan = await tts.synthesize({ provider: 'aliyun-tokenplan', config: {}, text: '你好' })
    assert.equal(tokenPlan.audio.toString(), 'TOKENPLAN')
    assert.equal(calls[4].url, 'https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
    assert.equal(calls[4].init.headers.Authorization, 'Bearer sk-test')
    const tpBody = JSON.parse(calls[4].init.body)
    assert.equal(tpBody.model, 'qwen-audio-3.0-tts-plus')
    assert.deepEqual(tpBody.input, { text: '你好', voice: 'longanlingxin', format: 'mp3', sample_rate: 24000, rate: 1 })
    await assert.rejects(tts.synthesize({ provider: 'openai', config: { baseUrl: 'https://bad-key.example/v1' }, text: 'x' }), error => error.code === 'auth')
    await assert.rejects(tts.synthesize({ provider: 'volcengine', config: {}, text: 'x' }), /App ID/)
    const noKey = createTts({ cacheDir: null, fetchImpl, getSecret: async () => undefined })
    await assert.rejects(noKey.synthesize({ provider: 'azure', text: 'x' }), /No key/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a TTS service limiting requests is asked again after a wait, at most twice', async () => {
  let answers = []
  const calls = []
  const fetchImpl = async () => {
    calls.push(performance.now())
    const next = answers.shift() ?? 200
    return next === 200 ? new Response(Buffer.from('ID3'), { status: 200 }) : new Response('', { status: 429, headers: next.retryAfter === undefined ? {} : { 'retry-after': next.retryAfter } })
  }
  const tts = createTts({ cacheDir: null, fetchImpl, getSecret: async () => 'sk-test', rateLimitWaits: [20, 40] })
  answers = [{}, {}]
  assert.equal((await tts.synthesize({ provider: 'openai', text: '一' })).audio.toString(), 'ID3')
  assert.equal(calls.length, 3, 'two waits, then the audio')
  assert.ok(calls[2] - calls[1] >= 35, 'the second wait is the longer one')
  calls.length = 0
  answers = [{}, {}, {}]
  await assert.rejects(tts.synthesize({ provider: 'openai', text: '二' }), error => error instanceof TtsError && error.code === 'rate-limit')
  assert.equal(calls.length, 3, 'given up after two tries more')
  calls.length = 0
  answers = [{ retryAfter: '0.1' }]
  await tts.synthesize({ provider: 'openai', text: '三' })
  assert.ok(calls[1] - calls[0] >= 95, 'a longer Retry-After is waited for')
  calls.length = 0
  answers = [{ retryAfter: '60' }]
  const cancel = new AbortController()
  const asking = tts.synthesize({ provider: 'openai', text: '四', signal: cancel.signal })
  setTimeout(() => cancel.abort(new Error('closed')), 30)
  await assert.rejects(asking, /closed/, 'a request given up stops waiting')
  assert.equal(calls.length, 1)
  const refused = createTts({ cacheDir: null, fetchImpl: async () => new Response('', { status: 401 }), getSecret: async () => 'sk-test', rateLimitWaits: [20, 40] })
  await assert.rejects(refused.synthesize({ provider: 'openai', text: '五' }), error => error.code === 'auth', 'other failures are not retried')
})

test('DeepSeek speaks PCM that is served and cached as one WAV file', async () => {
  // The settings form offers exactly the voices the service accepts.
  assert.deepEqual(PROVIDER_FIELDS.deepseek.find(field => field.key === 'voice').options.map(option => option.value), [...DEEPSEEK_VOICES])
  const root = await temp()
  const calls = []
  const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0])
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    return new Response(pcm, { status: 200, headers: { 'content-type': 'audio/pcm' } })
  }
  try {
    const cacheDir = join(root, 'tts-cache')
    const tts = createTts({ cacheDir, fetchImpl, getSecret: async () => 'sk-test' })
    const spoken = await tts.synthesize({ provider: 'deepseek', config: {}, text: '你好' })
    assert.equal(calls[0].url, 'https://api.deepseek.com/v1/tools/tts')
    assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-test')
    assert.deepEqual(JSON.parse(calls[0].init.body), { text: '你好', voice_id: 'stella', format: 'pcm', filter_markdown: true })
    assert.equal(spoken.mime, 'audio/wav')
    // A WAV header over the PCM: browsers and decodeAudioData play that as-is.
    assert.equal(spoken.audio.toString('ascii', 0, 4), 'RIFF')
    assert.equal(spoken.audio.toString('ascii', 8, 12), 'WAVE')
    assert.equal(spoken.audio.readUInt32LE(4), spoken.audio.length - 8, 'RIFF size')
    assert.equal(spoken.audio.readUInt16LE(20), 1, 'integer PCM')
    assert.equal(spoken.audio.readUInt16LE(22), 1, 'mono')
    assert.equal(spoken.audio.readUInt32LE(24), 24_000, '24 kHz')
    assert.equal(spoken.audio.readUInt16LE(34), 16, '16-bit')
    assert.equal(spoken.audio.readUInt32LE(40), pcm.length)
    assert.deepEqual(spoken.audio.subarray(44), pcm)
    const again = await tts.synthesize({ provider: 'deepseek', config: {}, text: '你好' })
    assert.equal(again.cached, true)
    assert.equal(again.mime, 'audio/wav')
    assert.equal(calls.length, 1)
    assert.equal((await readdir(cacheDir)).filter(name => name.endsWith('.wav')).length, 1, 'kept on disk for the next lesson')

    // Long text goes in pieces, each under DeepSeek's billed-character limit,
    // and the pieces join into one file with a single header.
    const long = await tts.synthesize({ provider: 'deepseek', config: { voice: 'tide' }, text: '很长的一句话。'.repeat(60) })
    assert.equal(calls.length, 3)
    assert.equal(JSON.parse(calls[1].init.body).voice_id, 'tide')
    assert.equal(long.audio.readUInt32LE(40), 2 * pcm.length)
    assert.equal(long.audio.indexOf('RIFF', 1), -1)
    assert.deepEqual(long.audio.subarray(44), Buffer.concat([pcm, pcm]))

    // The address may already carry /v1, and a voice outside the two falls
    // back to the default rather than failing the lesson.
    const custom = createTts({ cacheDir: null, fetchImpl, getSecret: async () => 'sk-test' })
    await custom.synthesize({ provider: 'deepseek', config: { baseUrl: 'https://api.deepseek.com/v1', voice: 'bogus' }, text: '你好' })
    assert.equal(calls.at(-1).url, 'https://api.deepseek.com/v1/tools/tts')
    assert.equal(JSON.parse(calls.at(-1).init.body).voice_id, 'stella')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Token Plan audio comes as a link, fetched over https from Alibaba Cloud only and without the key', async () => {
  let link = ''
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    if (String(url).endsWith('/SpeechSynthesizer')) return Response.json({ output: { audio: { data: '', url: link } } })
    return new Response(Buffer.from('LINKED'), { status: 200 })
  }
  const tts = createTts({ cacheDir: null, fetchImpl, getSecret: async () => 'sk-test' })
  // The documented non-streaming answer: no inline audio, an http link to OSS.
  link = 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.mp3?Expires=1&Signature=x'
  assert.equal((await tts.synthesize({ provider: 'aliyun-tokenplan', config: {}, text: '你好', rate: 0.2 })).audio.toString(), 'LINKED')
  assert.equal(JSON.parse(calls[0].init.body).input.rate, 0.5)
  assert.equal(calls[1].url, 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.mp3?Expires=1&Signature=x')
  assert.equal(calls[1].init.method, 'GET')
  assert.equal(calls[1].init.headers, undefined, 'the key stays with Token Plan')
  assert.equal(calls[1].init.redirect, 'error')
  const refused = [
    'http://169.254.169.254/latest/meta-data/',
    'https://192.168.1.1/a.mp3',
    'http://localhost:9222/json',
    'https://example.com/a.mp3',
    'https://evilaliyuncs.com/a.mp3',
    'https://aliyuncs.com.example.com/a.mp3',
    'http://oss.aliyuncs.com:8080/a.mp3',
    'https://user:pw@oss.aliyuncs.com/a.mp3',
    'ftp://oss.aliyuncs.com/a.mp3',
    'not a link',
    '',
  ]
  for (const bad of refused) {
    link = bad
    calls.length = 0
    await assert.rejects(tts.synthesize({ provider: 'aliyun-tokenplan', config: {}, text: '你好' }), error => error.code === 'response', bad)
    assert.equal(calls.length, 1, `${bad} is not fetched`)
  }
})

test('TTS gives up on a service that stops answering, not on one still sending', async () => {
  // Fake services that behave like fetch: an abort ends the request, or the
  // body being read.
  const signals = []
  const silent = (url, { signal }) => {
    signals.push(signal)
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }
  const late = ms => (url, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(new Response(Buffer.from('ID3'))), ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
  })
  // `chunks` pieces of audio, one every `every` ms; then the stream ends, or
  // goes quiet without ending when `end` is false.
  const streamed = ({ every, chunks = Infinity, end = true }) => async (url, { signal }) => {
    let timer
    let sent = 0
    const body = new ReadableStream({
      start(controller) {
        signal.addEventListener('abort', () => { clearInterval(timer); controller.error(signal.reason) }, { once: true })
        timer = setInterval(() => {
          if (sent < chunks) {
            controller.enqueue(new TextEncoder().encode('ID3'))
            sent += 1
          } else if (end) {
            clearInterval(timer)
            controller.close()
          }
        }, every)
      },
      cancel() { clearInterval(timer) },
    })
    return new Response(body, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
  }
  const limits = { totalMs: 2000, quietMs: 200 }
  const tts = fetchImpl => createTts({ cacheDir: null, fetchImpl, getSecret: async () => 'sk-test', limits })
  const speak = (fetchImpl, text = '你好', options = {}) => tts(fetchImpl).synthesize({ provider: 'openai', text, ...options })
  const stalled = error => error instanceof TtsError && error.code === 'stalled'

  // Without a byte for quietMs (plus a tenth of the text's speaking time) a
  // request is dropped well before totalMs.
  let started = performance.now()
  await assert.rejects(speak(silent), stalled)
  assert.ok(performance.now() - started < limits.totalMs, 'not the whole request time')
  assert.equal(signals.at(-1).aborted, true, 'the request itself is aborted')
  await assert.rejects(speak(streamed({ every: 20, chunks: 2, end: false })), stalled, 'audio that stops half way')

  // A slow service still sending is waited for, past quietMs.
  started = performance.now()
  const slow = await speak(streamed({ every: 40, chunks: 10 }))
  assert.equal(slow.audio.toString(), 'ID3'.repeat(10))
  assert.ok(performance.now() - started > limits.quietMs)

  // A service that answers only when all is synthesized gets longer for
  // longer text, up to totalMs.
  await assert.rejects(speak(late(600)), stalled)
  assert.equal((await speak(late(600), '这一段讲解比较长，要多合成一会儿。'.repeat(12))).audio.toString(), 'ID3')

  // The request time still has an end, and the browser's cancel wins.
  const short = createTts({ cacheDir: null, fetchImpl: streamed({ every: 20 }), getSecret: async () => 'sk-test', limits: { totalMs: 300, quietMs: 200 } })
  await assert.rejects(short.synthesize({ provider: 'openai', text: '你好' }), error => error instanceof TtsError && error.code === 'timeout')
  const leave = new AbortController()
  setTimeout(() => leave.abort(new Error('left the lesson')), 50)
  await assert.rejects(speak(silent, '你好', { signal: leave.signal }), /left the lesson/)

  // Audio past the size cap is refused as it arrives.
  const huge = async () => new Response(new Uint8Array(12 * 1024 * 1024 + 1))
  await assert.rejects(speak(huge), error => error.code === 'too-large')

  // The wait for a first byte at the real limits.
  assert.equal(firstByteMs(''), TTS_LIMITS.quietMs)
  assert.ok(Math.abs(firstByteMs('你好'.repeat(50)) - 12_300) < 200, 'about 12 s for a 100-character step')
  assert.equal(firstByteMs('长'.repeat(4000)), TTS_LIMITS.totalMs)

  // The browser hears it under its own code, which ends the voice at once.
  const route = ttsRoute({ speak: () => speak(silent) })
  const response = await route.fetch(new Request('http://127.0.0.1/api/aha-tutor/tts', { method: 'POST', body: JSON.stringify({ text: '你好' }) }))
  assert.equal(response.status, 502)
  assert.equal((await response.json()).error.code, 'aha-tutor/tts-stalled')
})

test('plugin update follows the cooldown rules', async () => {
  assert.equal(compareSemver('1.0.1', '1.0.0'), 1)
  assert.equal(releaseAgeRefusal('ERR_PNPM_OTHER', Date.now()), undefined)
  const finishedAt = Date.parse('2026-10-18T12:00:00Z')
  const refusal = releaseAgeRefusal('\u001b[31mERR_PNPM_NO_MATURE_MATCHING_VERSION\u001b[0m dsh-aha-tutor@1.0.1 was published at 2026-10-18T10:00:00.000Z, within the minimumReleaseAge cutoff (2026-10-17T12:00:00.000Z)', finishedAt)
  assert.equal(refusal.availableAt, Date.parse('2026-10-19T10:00:00Z'))

  assert.deepEqual(resolveLauncher({ argv: [], execPath: 'node', platform: 'win32' }), { command: 'pnpm.cmd', prefix: [], shell: true })
  assert.equal(resolveLauncher({ argv: [], execPath: 'node', platform: 'darwin' }).command, 'pnpm')

  const home = await temp()
  try {
    const pkgDir = join(home, 'pkg')
    await mkdir(pkgDir, { recursive: true })
    await writeFile(join(pkgDir, 'package.json'), JSON.stringify({ name: 'dsh-aha-tutor', version: '1.0.0' }))
    const profileDir = join(home, 'profiles', 'desktop')
    await mkdir(join(profileDir, 'node_modules'), { recursive: true })
    await writeFile(join(profileDir, 'package.json'), JSON.stringify({ dependencies: { 'dsh-aha-tutor': '1.0.0' } }))
    await symlink(pkgDir, join(profileDir, 'node_modules', 'dsh-aha-tutor'), process.platform === 'win32' ? 'junction' : 'dir')
    const ownPackageJsonUrl = pathToFileURL(join(pkgDir, 'package.json'))
    assert.deepEqual(await findInstall({ dshHome: home, ownPackageJsonUrl }), { kind: 'npm', profile: 'desktop' })

    const pnpmScript = join(home, 'runtime', 'pnpm', 'bin', 'pnpm.mjs')
    await mkdir(join(pnpmScript, '..'), { recursive: true })
    await writeFile(pnpmScript, '')
    const commands = []
    const fetchImpl = async () => Response.json({ version: '1.0.1' })
    const base = { fetchImpl, env: { DSH_HOME: home }, argv: ['node', pnpmScript], execPath: '/usr/bin/node', ownPackageJsonUrl, settleDelayMs: 1, now: () => finishedAt }

    const pendingManager = createPluginManager({ ...base, runCommand: async command => { commands.push(command); return { code: 1, stdout: '', stderr: 'ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION dsh-aha-tutor@1.0.1 was published at 2026-10-18T10:00:00.000Z, within the minimumReleaseAge cutoff (2026-10-17T12:00:00.000Z)' } } })
    const pending = await pendingManager.update()
    assert.equal(pending.pending, true)
    assert.equal(pending.availableAt, Date.parse('2026-10-19T10:00:00Z'))
    assert.deepEqual(commands[0].args, [pnpmScript, 'add', '--save-exact', 'dsh-aha-tutor@1.0.1'])
    assert.equal(commands[0].cwd, profileDir)
    assert.ok(!commands[0].args.some(arg => /minimumReleaseAge|--force/u.test(arg)))

    const lyingManager = createPluginManager({ ...base, runCommand: async () => ({ code: 0, stdout: '', stderr: '' }) })
    await assert.rejects(lyingManager.update(), /did not install/)

    const goodManager = createPluginManager({ ...base, runCommand: async () => {
      await writeFile(join(pkgDir, 'package.json'), JSON.stringify({ name: 'dsh-aha-tutor', version: '1.0.1' }))
      return { code: 0, stdout: '', stderr: '' }
    } })
    assert.deepEqual(await goodManager.update(), { version: '1.0.1', profile: 'desktop' })

    await writeFile(join(profileDir, 'package.json'), JSON.stringify({ dependencies: { 'dsh-aha-tutor': 'link:/somewhere' } }))
    const info = await goodManager.read({ force: true })
    assert.equal(info.install.kind, 'link')
    await assert.rejects(goodManager.update(), /local checkout/)
    assert.equal(JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8')).dependencies['dsh-aha-tutor'], 'link:/somewhere')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the update button runs the pnpm DSH itself installs plugins with', async () => {
  const home = await temp()
  try {
    // DSH desktop: its code in app.asar, its pnpm beside that archive.
    const resources = join(home, 'DeepSeek Harness', 'resources')
    const inArchive = script => join(resources, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', script)
    const pnpm = join(resources, 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.mjs')
    const app = ['dsh', inArchive('index.js'), join(resources, 'app.asar', 'dsh'), join(home, 'profiles', 'desktop'), join(resources, 'runtime', 'primary-runtime'), pnpm, join(resources, 'runtime', 'bin')]
    const commandLine = ['dsh', inArchive('cli.js'), '--profile', 'web']
    const fromNpm = ['node', join(home, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), '--profile', 'web']

    for (const [platform, onPath] of [['darwin', { command: 'pnpm', prefix: [], shell: false }], ['win32', { command: 'pnpm.cmd', prefix: [], shell: true }]]) {
      const launcher = argv => resolveLauncher({ argv, execPath: 'dsh', platform })
      await rm(pnpm, { force: true })
      assert.deepEqual(launcher(commandLine), onPath, 'an app without a pnpm of its own')
      await mkdir(join(pnpm, '..'), { recursive: true })
      await writeFile(pnpm, '')
      const own = { command: 'dsh', prefix: [pnpm], shell: false }
      assert.deepEqual(launcher(app), own, 'the app hands its pnpm over')
      assert.deepEqual(launcher(commandLine), own, 'its command line does not')
      assert.deepEqual(launcher(fromNpm), onPath, 'DSH from npm takes the one on PATH')
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('an installed update is announced until DSH runs it', async () => {
  const home = await temp()
  try {
    const manifest = join(home, 'package.json')
    const install = version => writeFile(manifest, JSON.stringify({ name: 'dsh-aha-tutor', version }))
    let asked = 0
    const options = { env: { DSH_HOME: home }, argv: [], ownPackageJsonUrl: pathToFileURL(manifest), loadedVersion: '1.0.0', fetchImpl: async () => { asked += 1; return Response.json({ version: '1.0.2' }) } }
    await install('1.0.0')
    const manager = createPluginManager(options)
    assert.deepEqual(await manager.installed(), { version: '1.0.0', updatedTo: null })
    assert.equal(asked, 0, 'opening the page does not ask npm')
    assert.equal((await manager.read()).updateAvailable, true)

    // The button here, DSH's Plugins page or a terminal: the files are new,
    // the code DSH runs is not.
    await install('1.0.2')
    assert.deepEqual(await manager.installed(), { version: '1.0.2', updatedTo: '1.0.2' })
    const info = await manager.read()
    assert.equal(info.current, '1.0.2', 'not the version of a moment ago')
    assert.equal(info.updateAvailable, false, 'an installed version is not offered again')
    assert.equal(asked, 1, 'the latest version is still remembered')

    const reopened = createPluginManager({ ...options, loadedVersion: '1.0.2' })
    assert.deepEqual(await reopened.installed(), { version: '1.0.2', updatedTo: null })
    // DSH's Plugins page renews the host row by itself, not the tutor's tools
    // once a conversation has loaded them.
    const half = version => createPluginManager({ ...options, loadedVersion: '1.0.2', agentVersion: () => version }).installed()
    assert.deepEqual(await half('1.0.0'), { version: '1.0.2', updatedTo: '1.0.2' })
    assert.deepEqual(await half('1.0.2'), { version: '1.0.2', updatedTo: null })
    assert.deepEqual(await half(undefined), { version: '1.0.2', updatedTo: null }, 'no conversation has loaded them yet')
    const unknown = createPluginManager({ ...options, loadedVersion: null })
    assert.deepEqual(await unknown.installed(), { version: '1.0.2', updatedTo: null }, 'nothing is claimed about a version that could not be read')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the version DSH runs is the one on disk when its code was loaded', async () => {
  const home = await temp()
  try {
    // A copy whose manifest is where the built plugin has its own.
    for (const folder of ['host', 'core']) await cp(fileURLToPath(new URL(`../src/${folder}`, import.meta.url)), join(home, folder), { recursive: true })
    const install = version => writeFile(join(home, 'package.json'), JSON.stringify({ name: 'dsh-aha-tutor', type: 'module', version }))
    await install('1.0.0')
    const loaded = await import(pathToFileURL(join(home, 'host', 'plugin-version.js')).href)
    await install('1.0.1')
    // Turning the plugin off and on again makes a new manager of the same code.
    const manager = loaded.createPluginManager({ env: { DSH_HOME: home }, argv: [] })
    assert.deepEqual(await manager.installed(), { version: '1.0.1', updatedTo: '1.0.1' })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('streamed progress counts markers even when a delta splits them', () => {
  const counts = []
  const count = streamCounter('"estMinutes"', value => counts.push(value))
  for (const piece of ['{"est', 'Minutes":3}', ',{"estMinutes":4}', 'no marker here']) count(piece)
  assert.deepEqual(counts, [1, 2])
})

test('the font route serves only the bundled board fonts, cacheably', async () => {
  const route = fontRoute()
  assert.equal(route.path, FONT_PATH)
  assert.deepEqual(route.methods, ['GET'])
  const font = BOARD_FONT_FILES[1]
  const response = await route.fetch(new Request(`http://dsh.local${FONT_PATH}?f=${font.file}`))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'font/woff2')
  assert.match(response.headers.get('cache-control'), /immutable/u)
  assert.equal((await response.arrayBuffer()).byteLength, font.bytes)
  for (const name of ['../../package.json', 'OFL-Caveat.txt', '', 'wenkai-gb-0.woff2']) {
    assert.equal((await route.fetch(new Request(`http://dsh.local${FONT_PATH}?f=${encodeURIComponent(name)}`))).status, 404, name)
  }
})

test('every learner-facing formula is asked for in LaTeX, except where it cannot show', () => {
  // The board: inline $…$ in every text, LaTeX nowhere it cannot be typeset.
  assert.match(BOARD_SPEC, /titles, headings, paragraphs, list items, table cells, notes, figure captions and slider labels it is inline \$…\$/u)
  assert.match(BOARD_SPEC, /Words drawn inside a picture .* plain Unicode/u)
  assert.match(BOARD_SPEC, /Plot formulas keep their calculator syntax/u)
  assert.match(STEP_SPEC, /"say":"[^"]*no markdown or LaTeX: read formulas out in words/u, 'narration is read aloud')
  assert.match(STEP_SPEC, /A check's prompt, options and explanation write math as inline \$…\$/u)
  // Questions, wherever they are written; a blank's key stays typeable.
  const prompts = [
    practicePrompt({ course: { title: '简谐运动', summary: '' }, lecture: { title: '讲' }, lessons: [{ id: 'les_a', title: '回复力', objectives: ['会算回复力'], concepts: [{ id: 'cpt_a', name: '胡克定律' }] }], language: 'zh-CN' }),
    quizPrompt({ scopeTitle: '简谐运动', outline: '', concepts: '', language: 'zh-CN' }),
    drillPrompt({ scopeTitle: '简谐运动', lesson: { title: '回复力', objectives: [] }, concept: { id: 'cpt_a', name: '胡克定律' }, language: 'zh-CN' }),
  ]
  for (const { user } of prompts) {
    assert.match(user, /"prompt", "options", "hints" and "explanation" as inline LaTeX \$…\$/u)
    assert.match(user, /accepted answers of a "blank" are plain text a learner can type, never LaTeX/u)
    assert.match(user, /Words inside a figure are plain Unicode/u)
  }
})

test('lesson prompts ask for sentence-timed ops and goal tags', () => {
  assert.match(STEP_SPEC, /"at"/u)
  const prompt = lessonPrompt({
    course: { title: '勾股定理', summary: '' },
    unit: { title: '单元' },
    lecture: { title: '讲' },
    lesson: { title: '面积', objectives: ['会用补全法', '会归纳规律'], concepts: [], estMinutes: 15 },
    language: 'zh-CN',
    learner: {},
  })
  assert.match(prompt.user, /"goal"/u)
  assert.match(prompt.user, /0 = 会用补全法; 1 = 会归纳规律/u)
})

// A stand-in for DSH's LLM service: records the controls each call ends up
// with and streams what `script` returns for the nth call.
function fakeDshLlm(model, script) {
  const calls = []
  return {
    calls,
    async resolveModelInfo() { return model },
    async prepareCall(target, signal, adjust) {
      const controls = adjust ? adjust({ maxTokens: target.maxTokens }, model) : { maxTokens: target.maxTokens }
      calls.push(controls)
      const chunks = script(calls.length)
      return { config: { ...target, ...controls }, inputModalities: ['text'], async *stream() { yield* chunks } }
    },
  }
}

test('writing a board reports thinking, then each step being written and what it is about', async () => {
  const model = { reasoning: { efforts: [{ id: 'off' }, { id: 'low' }], defaultEffort: 'low' }, defaultMaxTokens: 64_000 }
  const step1 = '{"say":"先看一道陷阱题。很多人会丢根。","ops":[{"t":"h","text":"零积性质","at":0},{"t":"p","text":"$ab=0$","at":1}]}'
  const step2 = '{"say":"再试一个例子。","ops":[{"t":"p","text":"例：$x^2=5x$","at":0}]}'
  const chunks = [
    { type: 'reasoning-delta', text: '先想想' },
    { type: 'reasoning-delta', text: '怎么讲。' },
    { type: 'text-delta', text: step1.slice(0, 22) },
    { type: 'text-delta', text: step1.slice(22, 60) },
    { type: 'text-delta', text: `${step1.slice(60)}\n` },
    { type: 'text-delta', text: `${step2}\n` },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const dsh = fakeDshLlm(model, () => chunks)
  const llm = createLlmPort({ getLlm: () => dsh, getDefault: () => ({ provider: 'deepseek', model: 'flash' }), getAttachments: () => null, prefs: { read: () => ({}) } })
  const reports = []
  const board = await generateSteps(llm, { prompt: { system: 's', user: 'u' }, effort: 'low', onProgress: info => reports.push(info), progressEveryMs: 0 })
  assert.equal(board.steps.length, 2)
  assert.deepEqual(reports[0], { phase: 'starting', thinking: 0, chars: 0, steps: 0, current: '' })
  assert.deepEqual(reports.filter(report => report.phase === 'thinking').map(report => report.thinking), [3, 7])
  const writing = reports.filter(report => report.phase === 'writing')
  assert.deepEqual(writing.map(report => report.current).filter(Boolean), ['先看一道陷阱题。', '零积性质'], 'the first sentence until the heading arrives')
  assert.equal(writing.at(-1).steps, 2)
  assert.equal(writing.at(-1).chars, step1.length + step2.length + 2)
  assert.equal(writing.at(-1).thinking, 7, 'thinking stops counting once writing starts')

  // Only the length of the reasoning is used, and complete() never streams it.
  const seen = []
  await llm.stream({ purpose: 'teach', system: 's', user: 'u', maxTokens: 100, onText: () => {}, onReasoning: delta => seen.push(delta) })
  assert.deepEqual(seen, ['先想想', '怎么讲。'])

  assert.equal(writingHint('{"say":"好","ops":[{"t":"title","at":0,"text":"ab=0 的秘密"}'), 'ab=0 的秘密')
  assert.equal(writingHint('{"say":"line \\u4e2'), 'line', 'a cut-off escape is dropped')
  assert.equal(writingHint('[{"say":"one"},{"say":"two, and more'), 'two, and more', 'the last step, when a model sends one document')
  assert.equal(writingHint(`{"say":"${'很长'.repeat(30)}`), `${'很长'.repeat(20)}…`)
  // A formula cut off by the stream or the length limit is left out, not shown with a lone "$".
  assert.equal(writingHint('{"say":"补上 9，就变成 $(x+3'), '补上 9，就变成…')
  assert.equal(writingHint('{"say":"上节课我们用补全正方形看懂了配方的样子：$x^2+6x$ 再补上 9，就变成 $(x+3)^2$。"'), '上节课我们用补全正方形看懂了配方的样子：$x^2+6x$ 再补上 9，就变成…')
  assert.equal(writingHint('{"say":"先看 $x^2=4$ 的两个根。"'), '先看 $x^2=4$ 的两个根。')
  assert.equal(writingHint('no step yet'), '')
})

test('model calls leave room for reasoning, skip it for boards where they can and grow after an empty answer', async () => {
  const model = { reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }, { id: 'max' }], defaultEffort: 'high' }, defaultMaxTokens: 256_000 }
  const answer = [{ type: 'text-delta', text: 'ok' }, { type: 'finish', reason: { kind: 'stop' } }]
  const port = dsh => createLlmPort({ getLlm: () => dsh, getDefault: () => ({ provider: 'deepseek', model: 'flash' }), getAttachments: () => null, prefs: { read: () => ({}) } })
  const request = { system: 's', user: 'u', maxTokens: 8000, onText: () => {} }

  const dsh = fakeDshLlm(model, () => answer)
  await port(dsh).stream({ ...request, purpose: 'teach', effort: 'lowest' })
  await port(dsh).stream({ ...request, purpose: 'teach', effort: 'low' })
  await port(dsh).stream({ ...request, purpose: 'teach' })
  await port(dsh).complete({ ...request, purpose: 'quick', maxTokens: 1200 })
  assert.deepEqual(dsh.calls, [{ maxTokens: 8000, reasoningEffort: 'off' }, { maxTokens: 24_000, reasoningEffort: 'low' }, { maxTokens: 32_000 }, { maxTokens: 1200, reasoningEffort: 'off' }])

  // A model that cannot stop reasoning writes boards at its lightest effort,
  // with room for that reasoning.
  const claudeLike = fakeDshLlm({ reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'max' }], defaultEffort: 'high' }, defaultMaxTokens: 128_000 }, () => answer)
  await port(claudeLike).stream({ ...request, purpose: 'teach', effort: 'lowest' })
  assert.deepEqual(claudeLike.calls, [{ maxTokens: 24_000, reasoningEffort: 'low' }])

  // Thinking that used up the limit leaves no answer: the next try gets more room.
  const thinker = fakeDshLlm(model, n => (n === 1 ? [{ type: 'reasoning-delta', text: '…' }, { type: 'finish', reason: { kind: 'max-tokens' } }] : answer))
  assert.equal(await port(thinker).stream({ ...request, purpose: 'teach', effort: 'low' }), 'ok')
  assert.deepEqual(thinker.calls.map(controls => controls.maxTokens), [24_000, 32_000])
  // Still nothing after the retries is reported in its own words.
  const silent = fakeDshLlm(model, () => [{ type: 'finish', reason: { kind: 'max-tokens' } }])
  await assert.rejects(port(silent).complete({ ...request, purpose: 'quick' }), error => error.code === 'llm-empty')
  assert.deepEqual(silent.calls.map(controls => controls.maxTokens), [8000, 16_000, 32_000])

  assert.equal(outputBudget(8000, undefined, {}), 8000, 'a model without reasoning or a known limit gets what the call needs')
  assert.equal(outputBudget(8000, 'high', { reasoning: {}, defaultMaxTokens: 10_000 }), 10_000, 'never above the model limit')
  assert.equal(pickEffort([{ id: 'low' }, { id: 'high' }], 'lowest'), 'low')
  assert.equal(pickEffort([{ id: 'minimal' }, { id: 'low' }, { id: 'medium' }, { id: 'high' }], 'lowest'), 'minimal')
  assert.equal(pickEffort([{ id: 'high' }, { id: 'none' }, { id: 'low' }], 'lowest'), 'none', 'listed in another order')
  assert.equal(pickEffort([{ id: 'fast' }, { id: 'deep' }], 'lowest'), 'fast', 'unknown ids keep their order')
  assert.equal(pickEffort([{ id: 'off' }, { id: 'high' }], 'low'), 'high', 'the lightest effort that still reasons')
  assert.equal(pickEffort([], 'low'), undefined)
})

test('a chosen course size is a hard range; otherwise the pace bounds a broad subject', () => {
  const base = { goal: '配方法', language: 'zh-CN', intake: '', materialsSummary: '', profile: null, timeline: 'balanced', weeklyMinutes: 120 }
  const sized = blueprintPrompt({ ...base, size: 'short' }).user
  assert.match(sized, /3–8 lessons in the whole course/u)
  assert.doesNotMatch(sized, /Balanced pace/u)
  assert.match(blueprintPrompt({ ...base, size: 'auto' }).user, /Balanced pace: for a broad subject/u)
})

test('a written working is asked for once per lesson, graded line by line and corrected at the board', () => {
  assert.match(STEP_SPEC, /"work"/u)
  const lesson = lessonPrompt({
    course: { title: '配方法', summary: '' },
    unit: { title: '单元' },
    lecture: { title: '讲' },
    lesson: { title: '配方', objectives: ['会配方'], concepts: [], estMinutes: 15 },
    language: 'zh-CN',
    learner: {},
  })
  assert.match(lesson.user, /exactly one check a "work" check/u)
  const graded = gradePrompt({ item: { kind: 'work', prompt: 'Q', answer: 'A', rubric: ['r'] }, response: 'R', language: 'zh-CN' })
  assert.match(graded.user, /<learner_working>/u)
  assert.match(graded.user, /"wrongStep"/u)
  assert.doesNotMatch(gradePrompt({ item: { prompt: 'Q', answer: 'A' }, response: 'R', language: 'zh-CN' }).user, /wrongStep/u)
  const fix = correctionPrompt({ course: { title: '配方法' }, lesson: { title: '配方', objectives: [] }, language: 'zh-CN', boardSoFar: '', item: { prompt: 'Q', answer: 'A' }, response: '我的过程', grade: { wrongStep: '$x+3=4$', why: '漏了负根', fix: '$x+3=\\pm 4$' } })
  assert.match(fix.user, /我的过程/u)
  assert.match(fix.user, /First wrong line: \$x\+3=4\$/u)
  assert.match(fix.user, /"style":"box"/u)
})
