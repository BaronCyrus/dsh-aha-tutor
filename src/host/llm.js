// The plugin's model port on top of DSH's LLM runtime. Each call picks a
// route by purpose — 'teach' (course design, lessons, materials) or 'quick'
// (grading, in-class questions, notes) — from the plugin preferences, falling
// back to the DSH default model. Direct calls are single attempts in DSH, so
// transient failures are retried here (only before any text was streamed).
//
// Reasoning counts against the output limit: a model thinking at its default
// effort can spend a whole 8k budget before writing a word. So 'quick' calls
// and board writing ({ effort: 'lowest' }) think least — not at all where the
// model can turn reasoning off, since a learner waits for every board — and
// every call gets room for its reasoning on top of the tokens it needs.

import { TutorError } from './generate.js'

const RETRYABLE = new Set(['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'])
// Extra output tokens for reasoning, by effort id (unknown ids get 'high').
// DeepSeek at 'low' has thought 40k characters before a lesson board.
const REASONING_ROOM = Object.freeze({ off: 0, none: 0, minimal: 4000, low: 16000, medium: 16000, high: 24000, xhigh: 48000, max: 48000 })
// Effort ids from lightest to heaviest, for lists in another order.
const EFFORT_ORDER = ['off', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const STOPPED_AT_LIMIT = new Set(['max-tokens', 'length'])
const CALL_TIMEOUT_MS = 6 * 60_000
const MAX_RETRIES = 2

const USER_ERRORS = Object.freeze({
  AUTH: ['llm-auth', 'The model rejected the sign-in or key. Check the model provider in DSH settings.'],
  MISSING_CREDENTIAL: ['llm-auth', 'The selected model provider is not signed in. Set it up in DSH settings.'],
  INVALID_CREDENTIAL: ['llm-auth', 'The model provider key is invalid. Check it in DSH settings.'],
  ACCOUNT_SIGN_IN_REQUIRED: ['llm-auth', 'Sign in to the model provider in DSH first.'],
  RATE_LIMIT: ['llm-quota', 'The model is rate limiting requests. Wait a moment and try again.'],
  QUOTA: ['llm-quota', 'The model quota is used up.'],
  ACCOUNT_QUOTA: ['llm-quota', 'The model account quota is used up.'],
  CONTEXT_WINDOW_EXCEEDED: ['llm-context', 'The material is too long for this model. Pick fewer materials or a model with a larger context.'],
  NO_ADAPTER: ['llm-unavailable', 'The selected model is not available. Pick another model in Aha settings.'],
  TIMEOUT: ['llm-timeout', 'The model took too long to respond. Try again.'],
  EMPTY_RESPONSE: ['llm-empty', 'The model returned nothing this time. Try again.'],
  ABORTED: ['cancelled', 'Cancelled'],
})

function toTutorError(code, fallback) {
  const known = USER_ERRORS[code]
  if (known) return new TutorError(known[0], known[1])
  return new TutorError('llm-failed', `The model call failed${code ? ` (${code})` : ''}${fallback ? `: ${fallback}` : ''}`)
}

// 'lowest' (quick calls and boards): no reasoning when the model offers
// that, else its lightest effort. Another id is used when offered, else the
// lightest effort that still reasons; undefined keeps the model's default.
export function pickEffort(efforts, wanted) {
  if (!efforts?.length || !wanted) return undefined
  if (wanted === 'lowest') {
    const rank = effort => (EFFORT_ORDER.includes(effort.id) ? EFFORT_ORDER.indexOf(effort.id) : EFFORT_ORDER.length)
    return efforts.reduce((lightest, effort) => (rank(effort) < rank(lightest) ? effort : lightest)).id
  }
  return (efforts.find(effort => effort.id === wanted) ?? efforts.find(effort => effort.id !== 'off' && effort.id !== 'none') ?? efforts[0]).id
}

// The output limit to ask for: what the call needs plus room for reasoning,
// never above the model's own limit (left alone when that is unknown).
export function outputBudget(maxTokens, effort, model) {
  const cap = Number(model?.defaultMaxTokens) || 0
  if (!cap || !model?.reasoning) return maxTokens
  const room = REASONING_ROOM[effort ?? model.reasoning.defaultEffort] ?? REASONING_ROOM.high
  return Math.max(Math.min(maxTokens, cap), Math.min(maxTokens + room, cap))
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason ?? new Error('aborted')) }, { once: true })
})

// getLlm(): DSH llm service; getDefault(): { provider, model } | undefined;
// getAttachments(): attachments service (for images); prefs.read(): routes.
export function createLlmPort({ getLlm, getDefault, getAttachments, prefs, logger }) {
  function route(purpose) {
    const settings = prefs.read()
    const provider = purpose === 'quick' ? settings.quickProvider : settings.teachProvider
    const model = purpose === 'quick' ? settings.quickModel : settings.teachModel
    if (provider && model) return { provider, model }
    if (purpose === 'quick' && settings.teachProvider && settings.teachModel) return { provider: settings.teachProvider, model: settings.teachModel }
    const selection = getDefault()
    if (selection?.provider && selection?.model) return { provider: selection.provider, model: selection.model }
    throw new TutorError('llm-missing', 'No model is configured in DSH yet.')
  }

  async function modalities(purpose, signal) {
    const llm = getLlm()
    const target = route(purpose)
    try {
      const info = await llm.resolveModelInfo(target.provider, target.model, signal)
      return info?.inputModalities ?? null
    } catch {
      return null
    }
  }

  // Images are extras a call can do without, unless `required` (reading the
  // text in a picture): then a model without vision, or an image DSH will
  // not take, fails the call instead of leaving the model guessing.
  async function content(user, images, prepared, required) {
    const blocks = [{ type: 'text', text: String(user ?? '') }]
    if (!images?.length) return blocks
    const attachments = getAttachments()
    if (prepared.inputModalities?.includes('image') !== true || typeof attachments?.saveImage !== 'function') {
      if (required) throw new TutorError('llm-no-vision', 'The selected model cannot see images. Pick one that can in Aha settings.')
      return blocks
    }
    for (const [index, image] of images.slice(0, 4).entries()) {
      try {
        const ref = await attachments.saveImage({ data: Buffer.from(image.base64, 'base64'), mediaType: image.mime, name: `material-${index + 1}.${image.mime.split('/')[1] ?? 'png'}` })
        blocks.push({ type: 'image', attachment: ref })
      } catch (error) {
        if (required) throw new TutorError('image-unusable', 'This picture could not be given to the model.')
        logger?.debug?.('aha-tutor could not attach an image: %s', error?.message)
      }
    }
    return blocks
  }

  // whole: the answer is no use cut short (a course outline): one that stops
  // at the output limit fails with llm-cut-off instead of coming back
  // incomplete, and a call nobody watched is tried again with more room.
  async function attempt({ purpose, effort, system, user, images, requireImages = false, maxTokens, signal, onText, onReasoning, whole = false }) {
    const llm = getLlm()
    if (!llm) throw new TutorError('llm-missing', 'DSH has no model service in this profile.')
    const target = route(purpose)
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS)
    const fused = signal ? AbortSignal.any([signal, timeout]) : timeout
    let prepared
    try {
      prepared = await llm.prepareCall({ ...target, maxTokens }, fused, (controls, model) => {
        const chosen = pickEffort(model?.reasoning?.efforts, purpose === 'quick' ? 'lowest' : effort)
        return { ...controls, ...(chosen ? { reasoningEffort: chosen } : {}), maxTokens: outputBudget(maxTokens, chosen, model) }
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      throw Object.assign(toTutorError(error?.code, error?.message), { retryable: false })
    }
    let textValue = ''
    let finish = null
    const messages = [{ role: 'user', content: await content(user, images, prepared, requireImages) }]
    try {
      for await (const chunk of prepared.stream({ ...prepared.config, ...(system ? { system } : {}), messages, signal: fused })) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          textValue += chunk.text
          onText?.(chunk.text)
        } else if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
          // Only its length is used, to show that the model is thinking.
          onReasoning?.(chunk.text)
        } else if (chunk.type === 'finish') {
          finish = chunk.reason
        }
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error
      throw Object.assign(toTutorError(timeout.aborted ? 'TIMEOUT' : error?.code, error?.message), { retryable: RETRYABLE.has(error?.code), streamed: textValue.length > 0 })
    }
    if (finish?.kind === 'error' || finish?.kind === 'aborted') {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted')
      const code = timeout.aborted ? 'TIMEOUT' : finish.kind === 'aborted' ? 'ABORTED' : finish.failure?.code
      throw Object.assign(toTutorError(code, finish.failure?.message), { retryable: RETRYABLE.has(code), retryAfterMs: finish.failure?.providerRetryAfterMs, streamed: textValue.length > 0 })
    }
    // Reasoning that used up the whole limit leaves no answer: try again with more room.
    if (!textValue.trim()) throw Object.assign(toTutorError('EMPTY_RESPONSE'), { retryable: true, streamed: false, grow: STOPPED_AT_LIMIT.has(finish?.kind) })
    if (whole && STOPPED_AT_LIMIT.has(finish?.kind)) {
      throw Object.assign(new TutorError('llm-cut-off', 'The answer was too long and stopped before the end.'), { retryable: true, grow: true, streamed: Boolean(onText) })
    }
    return textValue
  }

  async function call(options) {
    let lastError
    let current = options
    for (let tries = 0; tries <= MAX_RETRIES; tries += 1) {
      try {
        return await attempt(current)
      } catch (error) {
        lastError = error
        if (options.signal?.aborted || !error?.retryable || error?.streamed || tries === MAX_RETRIES) throw error
        // More room needs no wait; anything else backs off first.
        if (error.grow) current = { ...current, maxTokens: current.maxTokens * 2 }
        else await sleep(Math.min(20_000, Number(error.retryAfterMs) || 1500 * (tries + 1)), options.signal)
      }
    }
    throw lastError
  }

  return Object.freeze({
    complete: options => call({ ...options, onText: undefined, onReasoning: undefined }),
    stream: options => call(options),
    route,
    // Synchronous answer used by prompt builders; refreshed by refreshCapabilities.
    supportsImages: purpose => capabilities[purpose] === true,
    async refreshCapabilities(signal) {
      for (const purpose of ['teach', 'quick']) {
        try {
          capabilities[purpose] = (await modalities(purpose, signal))?.includes('image') === true
        } catch {
          capabilities[purpose] = false
        }
      }
      return { ...capabilities }
    },
    async listModels(signal) {
      const llm = getLlm()
      if (!llm) return []
      const providers = typeof llm.listProviders === 'function' ? llm.listProviders() : []
      const rows = []
      for (const provider of providers) {
        try {
          const models = await llm.listModels(provider.id)
          for (const model of models) rows.push({ provider: provider.id, providerName: provider.name ?? provider.id, model: model.id, name: model.name ?? model.id, images: model.inputModalities?.includes('image') === true })
        } catch {
          // provider not signed in
        }
        signal?.throwIfAborted()
      }
      return rows
    },
  })
}

const capabilities = { teach: false, quick: false }
