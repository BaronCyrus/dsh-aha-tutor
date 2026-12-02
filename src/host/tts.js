// Cloud text-to-speech, host-side only: keys never reach the browser. Each
// provider turns one narration into MP3 bytes, except DeepSeek, which speaks
// PCM and gets a WAV container host-side. Long text is split at sentence
// boundaries to respect per-request limits, and the parts are concatenated
// (MP3 frame streams and raw PCM both join cleanly). Synthesized audio is
// cached on disk by a hash of everything that affects the sound, so replaying
// a lesson costs nothing.

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { estimateSpeechMs } from '../core/board-script.js'
import { writeFileAtomic } from './store.js'

export const TTS_PROVIDERS = Object.freeze(['deepseek', 'openai', 'volcengine', 'minimax', 'azure', 'aliyun-tokenplan'])
// DeepSeek's two voices (the service takes no speed parameter, so the player's
// own rate is what changes it).
export const DEEPSEEK_VOICES = Object.freeze(['stella', 'tide'])
// One request ends within totalMs. A service that sends nothing for quietMs
// has stalled, and a lesson should not wait out totalMs for it.
export const TTS_LIMITS = Object.freeze({ totalMs: 45_000, quietMs: 10_000 })
const MAX_AUDIO_BYTES = 12 * 1024 * 1024
// Volcengine and MiniMax send the audio inside JSON, as base64 or hex; Token
// Plan's JSON carries a link to it.
const MAX_JSON_BYTES = 3 * MAX_AUDIO_BYTES
const CACHE_MAX_BYTES = 300 * 1024 * 1024

export class TtsError extends Error {
  constructor(code, message, status) {
    super(message)
    this.name = 'TtsError'
    this.code = code
    this.status = status
  }
}

// Field descriptions drive the settings form; `secret` fields are stored
// with DSH credentials, the rest in plugin preferences.
export const PROVIDER_FIELDS = Object.freeze({
  // DeepSeek's own voice, from the app API suite it released with search, OCR
  // and ASR. It speaks the language it finds in the text; `voice` is one of
  // DEEPSEEK_VOICES, which the settings form offers as a list.
  deepseek: [
    { key: 'baseUrl', default: 'https://api.deepseek.com' },
    { key: 'voice', default: 'stella', options: [{ value: 'stella', label: 'deepseekVoiceStella' }, { value: 'tide', label: 'deepseekVoiceTide' }] },
    { key: 'apiKey', secret: true },
  ],
  // Also any OpenAI-compatible service. `format` is its response_format for
  // MP3: "mp3" for OpenAI, the Edge name (audio-24khz-48kbitrate-mono-mp3)
  // for an Edge TTS proxy that takes the OpenAI body.
  openai: [
    { key: 'baseUrl', default: 'https://api.openai.com/v1' },
    { key: 'model', default: 'gpt-4o-mini-tts' },
    { key: 'voice', default: 'alloy' },
    { key: 'format', default: 'mp3' },
    { key: 'apiKey', secret: true },
  ],
  volcengine: [
    { key: 'appId', default: '' },
    { key: 'cluster', default: 'volcano_tts' },
    { key: 'voice', default: 'BV001_streaming' },
    { key: 'apiKey', secret: true },
  ],
  minimax: [
    { key: 'baseUrl', default: 'https://api.minimaxi.com' },
    { key: 'groupId', default: '' },
    { key: 'model', default: 'speech-02-hd' },
    { key: 'voice', default: 'female-shaonv' },
    { key: 'apiKey', secret: true },
  ],
  azure: [
    { key: 'region', default: 'eastasia' },
    { key: 'voice', default: 'zh-CN-XiaoxiaoNeural' },
    { key: 'apiKey', secret: true },
  ],
  // Alibaba Cloud Model Studio's Token Plan, whose one speech model is
  // qwen-audio-3.0-tts-plus. Its endpoint is not OpenAI-compatible: it takes a
  // DashScope body (model, input.text / voice / format / sample_rate / rate).
  // A voice works with its own model only; Plus has longanlingxin (female)
  // and longanlufeng (male).
  'aliyun-tokenplan': [
    { key: 'baseUrl', default: 'https://token-plan.cn-beijing.maas.aliyuncs.com' },
    { key: 'model', default: 'qwen-audio-3.0-tts-plus' },
    { key: 'voice', default: 'longanlingxin' },
    { key: 'apiKey', secret: true },
  ],
})

export function providerDefaults(provider) {
  const fields = PROVIDER_FIELDS[provider] ?? []
  return Object.fromEntries(fields.filter(field => !field.secret).map(field => [field.key, field.default]))
}

// https everywhere; plain http only for a TTS server on this machine.
export function checkEndpoint(value) {
  let url
  try {
    url = new URL(String(value))
  } catch {
    throw new TtsError('address', 'TTS address is not a valid URL')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new TtsError('address', 'TTS address must use https (http only for localhost)')
  }
  if (url.username || url.password) throw new TtsError('address', 'TTS address must not contain credentials')
  return url
}

const SENTENCE_END = /([。！？!?；;…]+|\.(?=\s)|\n+)/u

export function splitForTts(content, maxUnits) {
  const textValue = String(content ?? '').trim()
  if (!textValue) return []
  const units = value => [...value].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x7f ? 3 : 1), 0)
  if (units(textValue) <= maxUnits) return [textValue]
  const pieces = textValue.split(SENTENCE_END).reduce((acc, part, index, all) => {
    if (index % 2 === 0) acc.push(part + (all[index + 1] ?? ''))
    return acc
  }, []).map(part => part.trim()).filter(Boolean)
  const chunks = []
  let current = ''
  for (const piece of pieces) {
    if (units(piece) > maxUnits) {
      if (current) chunks.push(current)
      current = ''
      let buffer = ''
      for (const char of piece) {
        if (units(buffer + char) > maxUnits) {
          chunks.push(buffer)
          buffer = ''
        }
        buffer += char
      }
      if (buffer) current = buffer
      continue
    }
    if (units(`${current}${piece}`) > maxUnits) {
      chunks.push(current)
      current = piece
    } else {
      current += piece
    }
  }
  if (current) chunks.push(current)
  return chunks
}

// How long a service may take to send its first byte. Volcengine, MiniMax and
// many local servers answer only once the whole text is synthesized, so
// longer text gets a tenth of its speaking time on top of quietMs.
export function firstByteMs(text, limits = TTS_LIMITS) {
  return Math.min(limits.totalMs, limits.quietMs + Math.round(estimateSpeechMs(text) / 10))
}

// One request for `text`, resolving with the whole body of a successful
// response. A service still sending, however slowly, is waited for until
// totalMs; one that sends nothing in time has stalled.
async function boundedFetch(fetchImpl, url, init, { text, signal, limits, maxBytes }) {
  const limit = new AbortController()
  let reason = null
  const stop = code => {
    reason ??= code
    limit.abort()
  }
  const total = setTimeout(() => stop('timeout'), limits.totalMs)
  let quiet = setTimeout(() => stop('stalled'), firstByteMs(text, limits))
  const combined = signal ? AbortSignal.any([signal, limit.signal]) : limit.signal
  const failure = error => {
    if (signal?.aborted) return signal.reason ?? error
    if (reason === 'stalled') return new TtsError('stalled', 'The TTS service is not responding')
    if (reason === 'timeout') return new TtsError('timeout', 'TTS request timed out')
    return null
  }
  try {
    let response
    try {
      response = await fetchImpl(url, { ...init, redirect: 'error', signal: combined })
    } catch (error) {
      throw failure(error) ?? new TtsError('network', 'Could not reach the TTS service')
    }
    if (!response.ok) {
      response.body?.cancel().catch(() => undefined)
      throw httpError(response.status, response.headers?.get?.('retry-after'))
    }
    const length = Number(response.headers.get('content-length'))
    if (Number.isFinite(length) && length > maxBytes) throw new TtsError('too-large', 'TTS response is too large')
    const parts = []
    let size = 0
    const reader = response.body?.getReader()
    while (reader) {
      let chunk
      try {
        chunk = await reader.read()
      } catch (error) {
        throw failure(error) ?? error
      }
      if (chunk.done) break
      if (!chunk.value?.byteLength) continue
      clearTimeout(quiet)
      quiet = setTimeout(() => stop('stalled'), limits.quietMs)
      size += chunk.value.byteLength
      if (size > maxBytes) {
        reader.cancel().catch(() => undefined)
        throw new TtsError('too-large', 'TTS response is too large')
      }
      parts.push(chunk.value)
    }
    return Buffer.concat(parts)
  } finally {
    clearTimeout(total)
    clearTimeout(quiet)
  }
}

function parseJson(body, service) {
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    throw new TtsError('response', `${service} returned an unreadable response`)
  }
}

function httpError(status, retryAfter) {
  if (status === 401 || status === 403) return new TtsError('auth', 'The TTS service rejected the key', status)
  if (status === 429) {
    const error = new TtsError('rate-limit', 'The TTS service is rate limiting requests', status)
    // Retry-After in seconds; a date is left to the default wait.
    const seconds = Number(retryAfter)
    if (retryAfter && Number.isFinite(seconds) && seconds >= 0) error.retryAfterMs = seconds * 1000
    return error
  }
  if (status >= 500) return new TtsError('server', 'The TTS service returned a server error', status)
  return new TtsError('request', `The TTS service refused the request (${status})`, status)
}

function rateNumber(rate) {
  const value = Number(rate)
  return Number.isFinite(value) ? Math.min(2, Math.max(0.5, value)) : 1
}

function xmlEscape(value) {
  return String(value).replace(/[<>&'"]/gu, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char])
}

// A non-streaming Token Plan call answers with a link to the audio, kept for
// a day on Alibaba Cloud storage. The link comes from the reply, so it is
// fetched only from Alibaba Cloud, only over https (the documented links say
// http) and without the key.
const ALIYUN_HOST = /(^|\.)aliyuncs\.com$/u

function audioLink(value) {
  let url
  try {
    url = new URL(String(value))
  } catch {
    throw new TtsError('response', 'Token Plan returned an unreadable audio link')
  }
  if (url.protocol === 'http:' && !url.port) url.protocol = 'https:'
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !ALIYUN_HOST.test(url.hostname)) {
    throw new TtsError('response', 'Token Plan returned an audio link outside Alibaba Cloud')
  }
  return url
}

// The audio each provider answers with: DeepSeek speaks PCM, which gets a WAV
// header once its parts are joined; every other service sends MP3. The cache
// extension, the HTTP route's content type and the container wrapping come
// from this.
const WAV_SAMPLE_RATE = 24_000
const WAV_CHANNELS = 1
const WAV_BITS = 16

// Raw PCM has no header, so a player cannot read it; a 44-byte WAV header
// makes the joined parts of one narration a file the browser plays as-is.
function wavFromPcm(pcm) {
  const blockAlign = (WAV_CHANNELS * WAV_BITS) / 8
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(WAV_CHANNELS, 22)
  header.writeUInt32LE(WAV_SAMPLE_RATE, 24)
  header.writeUInt32LE(WAV_SAMPLE_RATE * blockAlign, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(WAV_BITS, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

const AUDIO_FORMATS = Object.freeze({ deepseek: { extension: 'wav', mime: 'audio/wav', wrap: wavFromPcm } })
const audioFormat = provider => AUDIO_FORMATS[provider] ?? { extension: 'mp3', mime: 'audio/mpeg' }

// Each synthesizer sends its request with send(url, init, maxBytes), which
// bounds it in time and size and returns the body of a successful response.
const synthesizers = {
  // DeepSeek's own voice takes no speed parameter (the player's own rate is
  // what changes it) and no model. Its PCM at 24 kHz, 16-bit mono is the one
  // format it can send without a container.
  async deepseek({ text, config, secret, send }) {
    const base = checkEndpoint(config.baseUrl || 'https://api.deepseek.com')
    // The endpoint sits under /v1, which an address may already carry.
    const root = base.pathname.replace(/\/+$/u, '').replace(/\/v1$/u, '')
    const url = new URL(`${root}/v1/tools/tts`, base)
    const voice = DEEPSEEK_VOICES.includes(config.voice) ? config.voice : DEEPSEEK_VOICES[0]
    return send(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', Accept: 'audio/pcm' },
      body: JSON.stringify({ text, voice_id: voice, format: 'pcm', filter_markdown: true }),
    }, MAX_AUDIO_BYTES)
  },

  async openai({ text, config, secret, rate, send }) {
    const base = checkEndpoint(config.baseUrl || 'https://api.openai.com/v1')
    const path = base.pathname.replace(/\/+$/u, '')
    const url = new URL(`${path}/audio/speech`, base)
    const format = String(config.format || 'mp3')
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/iu.test(format)) throw new TtsError('config', 'TTS audio format must be a format name such as mp3')
    return send(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ model: config.model || 'gpt-4o-mini-tts', input: text, voice: config.voice || 'alloy', response_format: format, speed: rateNumber(rate) }),
    }, MAX_AUDIO_BYTES)
  },

  async volcengine({ text, config, secret, rate, send }) {
    if (!config.appId) throw new TtsError('app-id', 'Volcengine App ID is required')
    const body = parseJson(await send('https://openspeech.bytedance.com/api/v1/tts', {
      method: 'POST',
      headers: { Authorization: `Bearer;${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app: { appid: config.appId, token: 'access_token', cluster: config.cluster || 'volcano_tts' },
        user: { uid: 'aha-tutor' },
        audio: { voice_type: config.voice || 'BV001_streaming', encoding: 'mp3', speed_ratio: rateNumber(rate) },
        request: { reqid: randomUUID(), text, operation: 'query' },
      }),
    }, MAX_JSON_BYTES), 'Volcengine')
    if (body?.code !== 3000 || typeof body?.data !== 'string') {
      throw new TtsError(body?.code === 3001 || body?.code === 3003 ? 'auth' : 'request', `Volcengine TTS failed (${body?.code ?? 'unknown'})`)
    }
    const audio = Buffer.from(body.data, 'base64')
    if (audio.length > MAX_AUDIO_BYTES) throw new TtsError('too-large', 'TTS response is too large')
    return audio
  },

  async minimax({ text, config, secret, rate, send }) {
    const base = checkEndpoint(config.baseUrl || 'https://api.minimaxi.com')
    const url = new URL('/v1/t2a_v2', base)
    if (config.groupId) url.searchParams.set('GroupId', config.groupId)
    const body = parseJson(await send(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model || 'speech-02-hd',
        text,
        stream: false,
        voice_setting: { voice_id: config.voice || 'female-shaonv', speed: rateNumber(rate), vol: 1, pitch: 0 },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
      }),
    }, MAX_JSON_BYTES), 'MiniMax')
    const status = body?.base_resp?.status_code
    if (status !== 0 || typeof body?.data?.audio !== 'string') {
      throw new TtsError(status === 1004 || status === 2049 ? 'auth' : 'request', `MiniMax TTS failed (${status ?? 'unknown'})`)
    }
    const audio = Buffer.from(body.data.audio, 'hex')
    if (audio.length > MAX_AUDIO_BYTES) throw new TtsError('too-large', 'TTS response is too large')
    return audio
  },

  async azure({ text, config, secret, rate, send }) {
    const region = String(config.region || '').trim().toLowerCase()
    if (!/^[a-z0-9]{2,30}$/u.test(region)) throw new TtsError('azure', 'Azure region is invalid')
    const voice = String(config.voice || 'zh-CN-XiaoxiaoNeural')
    if (!/^[A-Za-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z0-9:]+$/u.test(voice)) throw new TtsError('azure', 'Azure voice name is invalid')
    const lang = voice.split('-').slice(0, 2).join('-')
    const percent = Math.round((rateNumber(rate) - 1) * 100)
    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${voice}"><prosody rate="${percent >= 0 ? '+' : ''}${percent}%">${xmlEscape(text)}</prosody></voice></speak>`
    return send(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': secret,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'dsh-aha-tutor',
      },
      body: ssml,
    }, MAX_AUDIO_BYTES)
  },

  // The audio comes as a link (see audioLink), or inline as base64 should the
  // service send it that way.
  'aliyun-tokenplan': async ({ text, config, secret, rate, send }) => {
    const base = checkEndpoint(config.baseUrl || 'https://token-plan.cn-beijing.maas.aliyuncs.com')
    const url = new URL('/api/v1/services/audio/tts/SpeechSynthesizer', base)
    const body = parseJson(await send(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model || 'qwen-audio-3.0-tts-plus',
        input: { text, voice: config.voice || 'longanlingxin', format: 'mp3', sample_rate: 24000, rate: rateNumber(rate) },
      }),
    }, MAX_JSON_BYTES), 'Token Plan')
    const audio = body?.output?.audio ?? {}
    if (typeof audio.data === 'string' && audio.data !== '') {
      const bytes = Buffer.from(audio.data, 'base64')
      if (bytes.length > MAX_AUDIO_BYTES) throw new TtsError('too-large', 'TTS response is too large')
      return bytes
    }
    if (typeof audio.url === 'string' && audio.url !== '') return send(audioLink(audio.url), { method: 'GET' }, MAX_AUDIO_BYTES)
    throw new TtsError('response', 'Token Plan returned no audio')
  },
}

// Request size limits in "units" (ASCII = 1, other = 3, roughly UTF-8 bytes).
// DeepSeek bills 10,000 characters a request (a Chinese character is two) and
// sends audio only as it synthesizes, so its text goes in short pieces too.
// Alibaba documents no limit for Token Plan's speech model. Its non-streaming
// call answers only once the whole text is synthesized, so long text goes in
// pieces of about 300 Chinese characters, like Volcengine's, to keep each
// wait short.
const CHUNK_UNITS = Object.freeze({ deepseek: 900, openai: 3800, volcengine: 900, minimax: 9000, azure: 6000, 'aliyun-tokenplan': 900 })

// A narration is asked for a sentence at a time, so a service that limits
// requests is asked again after a wait (its Retry-After, kept within bounds),
// at most twice.
export const RATE_LIMIT_WAITS_MS = Object.freeze([1500, 4000])
const MAX_RATE_LIMIT_WAIT_MS = 6000

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', stop)
      resolve()
    }, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal?.addEventListener?.('abort', stop, { once: true })
  })
}

async function withRateLimitRetries(attempt, { signal, waits = RATE_LIMIT_WAITS_MS }) {
  for (let tried = 0; ; tried += 1) {
    try {
      return await attempt()
    } catch (error) {
      if (error?.code !== 'rate-limit' || tried >= waits.length) throw error
      await pause(Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(waits[tried], error.retryAfterMs ?? 0)), signal)
    }
  }
}

export function createTts({ cacheDir, fetchImpl = globalThis.fetch, getSecret, limits = TTS_LIMITS, rateLimitWaits = RATE_LIMIT_WAITS_MS }) {
  if (typeof getSecret !== 'function') throw new TypeError('createTts needs getSecret')
  let pruning

  const cacheKey = (provider, config, rate, text) => createHash('sha256')
    .update(JSON.stringify([provider, config.baseUrl ?? '', config.model ?? '', config.voice ?? '', config.cluster ?? '', config.region ?? '', rateNumber(rate), text, ...(config.format && config.format !== 'mp3' ? [config.format] : [])]))
    .digest('hex')
    .slice(0, 40)

  async function synthesize({ provider, config = {}, text, rate = 1, signal }) {
    if (!TTS_PROVIDERS.includes(provider)) throw new TtsError('config', 'Unknown TTS provider')
    const content = String(text ?? '').trim().slice(0, 4000)
    if (!content) throw new TtsError('empty', 'Nothing to speak')
    const merged = { ...providerDefaults(provider), ...config }
    const format = audioFormat(provider)
    const key = cacheKey(provider, merged, rate, content)
    const file = cacheDir ? join(cacheDir, `${key}.${format.extension}`) : null
    if (file) {
      try {
        const cached = await readFile(file)
        if (cached.length > 0) return { audio: cached, mime: format.mime, cached: true }
      } catch {
        // not cached yet
      }
    }
    const secret = await getSecret(provider)
    if (!secret) throw new TtsError('no-key', 'No key saved for this TTS provider')
    const parts = []
    for (const chunk of splitForTts(content, CHUNK_UNITS[provider])) {
      const send = (url, init, maxBytes) => boundedFetch(fetchImpl, url, init, { text: chunk, signal, limits, maxBytes })
      parts.push(await withRateLimitRetries(() => synthesizers[provider]({ text: chunk, config: merged, secret, rate, send }), { signal, waits: rateLimitWaits }))
    }
    // The pieces join into one stream first: a WAV header covers the whole
    // narration, not each piece of it.
    const joined = Buffer.concat(parts)
    if (!joined.length) throw new TtsError('response', 'The TTS service returned no audio')
    const audio = format.wrap ? format.wrap(joined) : joined
    if (file) {
      // The folder appears with the first audio; a cache that cannot be
      // written only costs the next request.
      await mkdir(cacheDir, { recursive: true }).then(() => writeFileAtomic(file, audio)).catch(() => undefined)
      pruning ??= prune().finally(() => { pruning = undefined })
    }
    return { audio, mime: format.mime, cached: false }
  }

  // Keep the cache under its size budget, oldest files first.
  async function prune() {
    if (!cacheDir) return
    let names
    try {
      names = await readdir(cacheDir)
    } catch {
      return
    }
    const files = []
    for (const name of names) {
      if (!name.endsWith('.mp3') && !name.endsWith('.wav')) continue
      try {
        const info = await stat(join(cacheDir, name))
        files.push({ name, size: info.size, time: info.mtimeMs })
      } catch {
        // vanished
      }
    }
    let total = files.reduce((sum, file) => sum + file.size, 0)
    for (const file of files.sort((a, b) => a.time - b.time)) {
      if (total <= CACHE_MAX_BYTES) break
      await unlink(join(cacheDir, file.name)).catch(() => undefined)
      total -= file.size
    }
  }

  return Object.freeze({ synthesize, prune })
}
