// Web research before a course is designed: a few searches through DSH's own
// web service (ctx.web, with whatever search provider DSH is set up with), so
// the questions and the blueprint reflect how the subject is taught today; and
// before a course is taken on to a new goal, for what that goal demands.
// Nothing here talks to a search vendor or handles its credentials. When DSH
// cannot search, the course is designed without it and the reason is kept.

import { text } from '../core/course-model.js'
import { buildIndex, search as find } from '../core/retrieval.js'
import { isVideoUrl } from '../core/video.js'
import { generateJson } from './generate.js'
import { ingestUrl } from './materials.js'
import { examQueriesPrompt, goalQueriesPrompt, researchQueriesPrompt } from './prompts.js'

const MAX_QUERIES = 3
const RESULTS_PER_QUERY = 6
const MAX_SOURCES = 10
// The pages of a unified exam's description read in full, and how much of each.
const EXAM_PAGES = 2
const PAGE_CHARS = 6000
// The pages read in full for a 系统课, and what marks a syllabus or a
// textbook's contents among the results.
const SYSTEM_PAGES = 3
const SYLLABUS = /大纲|目录|教学计划|课程标准|课程简介|syllabus|curriculum|table of contents|contents|course outline|chapters?\b|giáo trình|đề cương/iu
// The same for a new goal: what marks a page that says what it demands, and how
// much of it is read, since a syllabus lists its requirements one by one.
const DEMANDS = /考纲|大纲|考试说明|考试要求|考试内容|考查|题型|分值|课程标准|syllabus|specification|exam(?:ination)? (?:content|format|description|outline)|requirements|đề cương|cấu trúc đề/iu
const DEMAND_CHARS = 9000

// WebError codes from ctx.web, grouped into what the learner is told.
const UNAVAILABLE = new Set(['WEB_PROVIDER_UNAVAILABLE', 'WEB_PROVIDER_CONFIGURED_MISSING', 'WEB_PROVIDER_CONFIGURED_UNAVAILABLE', 'WEB_PROVIDER_AMBIGUOUS'])

export function cleanQueries(raw, goal) {
  const queries = [...new Set((Array.isArray(raw) ? raw : []).map(query => text(query, 120)).filter(Boolean))].slice(0, MAX_QUERIES)
  return queries.length ? queries : [text(goal, 120)].filter(Boolean)
}

// Search results are untrusted: keep http(s) links only, cap every field, and
// merge the queries' results round-robin so each query contributes.
export function mergeSources(lists) {
  const seen = new Set()
  const out = []
  const longest = Math.max(0, ...lists.map(list => list.length))
  for (let rank = 0; rank < longest && out.length < MAX_SOURCES; rank += 1) {
    for (const list of lists) {
      const source = list[rank]
      const url = safeUrl(source?.url)
      if (!url || seen.has(url) || out.length >= MAX_SOURCES) continue
      seen.add(url)
      out.push({
        url,
        title: text(source.title, 200) || new URL(url).hostname,
        snippet: text(source.snippet ?? source.text ?? source.excerpt, 400),
        publishedAt: text(source.publishedAt ?? source.date, 40),
      })
    }
  }
  return out
}

function safeUrl(value) {
  const raw = text(value, 500)
  if (!raw) return ''
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch {
    return ''
  }
}

export function skipReason(error) {
  const code = String(error?.code ?? '')
  if (code === 'WEB_PROVIDER_CREDENTIAL_MISSING') return 'no-credential'
  if (UNAVAILABLE.has(code)) return 'unavailable'
  return error ? 'failed' : 'empty'
}

// getWeb(): DSH's web service, or nothing when this DSH has none.
// fetchImpl: how pages are fetched (the guarded fetch web import uses).
export function createResearch({ getWeb, llm, logger, fetchImpl }) {
  // Returns { queries, sources, at } or { skipped, queries?, sources: [] }.
  const run = ({ goal, language, signal, onSearching }) => look(researchQueriesPrompt({ goal, language }), { goal, signal, onSearching })

  // What a new goal demands of the subject of a course (its title): the same,
  // with searches for a syllabus, the kinds of questions and their marks. today:
  // 'YYYY-MM-DD', since an exam's requirements are those of a year.
  const demands = ({ goal, course, today, language, signal, onSearching }) => look(goalQueriesPrompt({ goal, course, today, language }), { goal: `${goal} ${course}`, signal, onSearching })

  // A few searches the model words, or the goal itself when it words none.
  async function look(prompt, { goal, signal, onSearching }) {
    const web = getWeb?.()
    if (typeof web?.search !== 'function') return { skipped: 'unavailable', sources: [] }
    let queries
    try {
      queries = await generateJson(llm, {
        purpose: 'quick',
        prompt,
        maxTokens: 400,
        signal,
        normalize: raw => cleanQueries(raw?.queries, goal),
      })
    } catch (error) {
      if (signal?.aborted) throw error
      queries = cleanQueries([], goal)
    }
    onSearching?.(queries)
    return search(web, queries, signal)
  }

  async function search(web, queries, signal) {
    const settled = await Promise.allSettled(queries.map(query => web.search({ query, maxResults: RESULTS_PER_QUERY }, signal)))
    signal?.throwIfAborted?.()
    const failure = settled.find(result => result.status === 'rejected')?.reason
    if (failure) logger?.debug?.('aha-tutor web research: %s', failure?.code ?? failure?.message)
    const sources = mergeSources(settled.filter(result => result.status === 'fulfilled').map(result => result.value?.sources ?? []))
    if (!sources.length) return { skipped: skipReason(failure), queries, sources: [] }
    return { queries, sources, at: new Date().toISOString() }
  }

  // The published description of a unified exam (中考, 高考, a standardized
  // test): searched only when the model takes the exam for one, and the
  // first pages found read through the guarded fetch that web import uses.
  // Returns { queries, sources, pages, at }, or { skipped } with why:
  // 'not-unified' for a school's own test.
  async function exam({ title, hint, language, signal, readPages: count = EXAM_PAGES }) {
    const web = getWeb?.()
    if (typeof web?.search !== 'function') return { skipped: 'unavailable', sources: [] }
    const planned = await generateJson(llm, {
      purpose: 'quick',
      prompt: examQueriesPrompt({ title, hint, language }),
      maxTokens: 400,
      signal,
      normalize: raw => ({ unified: raw?.unified === true, queries: cleanQueries(raw?.queries, title) }),
    })
    if (!planned.unified) return { skipped: 'not-unified', sources: [] }
    const found = await search(web, planned.queries, signal)
    if (found.skipped) return found
    return { ...found, pages: await readPages(found.sources.filter(source => !isVideoUrl(source.url)).slice(0, count), signal) }
  }

  // Pages read in full, through the guarded fetch web import uses. One that
  // cannot be read is passed over, and so is a video's: its page does not say
  // what is said in it. about: what to read of a page longer than `chars`: the
  // parts that speak of it most, in their order, instead of its beginning.
  async function readPages(sources, signal, { chars = PAGE_CHARS, about = '' } = {}) {
    const read = []
    for (const source of sources) {
      try {
        const page = await ingestUrl(source.url, { signal, ...(fetchImpl ? { fetchImpl } : {}) })
        const body = page.video ? '' : partsAbout(page.chunks, about, chars).map(chunk => chunk.text).join('\n').slice(0, chars)
        if (body.trim()) read.push({ url: source.url, title: text(page.title || source.title, 200), text: body })
      } catch (error) {
        if (signal?.aborted) throw error
        logger?.debug?.('aha-tutor research page skipped: %s', error?.code ?? error?.message)
      }
    }
    return read
  }

  // A few of the pages a course's research found, read in full for a 系统课
  // (see core/syllabus.js): syllabi and textbook contents first, as their
  // titles and snippets suggest, then the best of the rest. Same guarded
  // fetch and caps as an exam's pages. Returns [{ url, title, text }].
  // demanded: what a new goal demands is to be read out of them, in the subject
  // these words are of: an exam's syllabus has other subjects in it too.
  async function pages({ sources = [], signal, count = SYSTEM_PAGES, demanded = '' }) {
    const wanted = source => (demanded ? DEMANDS : SYLLABUS).test(`${source.title} ${source.snippet ?? ''}`)
    const readable = sources.filter(source => !isVideoUrl(source.url))
    return readPages([...readable.filter(wanted), ...readable.filter(source => !wanted(source))].slice(0, count), signal, demanded ? { chars: DEMAND_CHARS, about: demanded } : {})
  }

  return Object.freeze({ run, demands, exam, pages })
}

// Of the chunks of a page too long to read whole, those that speak of
// something most, in their order.
function partsAbout(chunks, about, chars) {
  if (!about || chunks.reduce((sum, chunk) => sum + chunk.text.length + 1, 0) <= chars) return chunks
  const picked = new Set()
  let room = chars
  for (const { chunk } of find(buildIndex(chunks), about, { limit: chunks.length })) {
    if (chunk.text.length + 1 > room) continue
    picked.add(chunk)
    room -= chunk.text.length + 1
  }
  return picked.size ? chunks.filter(chunk => picked.has(chunk)) : chunks
}
