// Web addresses pasted together: found in any text (a list, a site's words
// for sharing), told apart, and planned before they are read.

import { isVideoUrl } from './video.js'

// Pages imported in one go.
export const LINKS_MAX = 50

const LINK = /(?:https?:\/\/|(?<![\w@/.-])www\.)[^\s<>"'`，。；、！？（）【】《》「」『』“”‘’]+/giu
// No page has a longer address.
const LINK_CHARS = 2000
const LATIN_ONLY = /^[\x21-\x7e]+/u
const PAIRS = { ')': '(', ']': '[', '}': '{' }

// Where web addresses stand in a text: [{ start, end, url }], in order. A
// mark that ends the sentence around one is not part of it, and neither are
// words that follow a video's address without a space
// ("https://b23.tv/abc讲得很好").
function linkSpans(value) {
  const spans = []
  for (const { 0: match, index: start } of String(value ?? '').matchAll(LINK)) {
    if (match.length > LINK_CHARS) continue
    const scheme = /^www\./iu.test(match) ? 'https://' : ''
    let link = match
    const latin = LATIN_ONLY.exec(link)?.[0] ?? ''
    if (latin.length < link.length && isVideoUrl(scheme + latin)) link = latin
    for (let last = link.at(-1); /[.,;:!?)\]}*_~|]/u.test(last); last = link.at(-1)) {
      if (PAIRS[last] && link.split(PAIRS[last]).length >= link.split(last).length) break
      link = link.slice(0, -1)
    }
    if (linkKey(scheme + link)) spans.push({ start, end: start + link.length, url: scheme + link })
  }
  return spans
}

// The web addresses in a text, each once.
export function linksIn(value) {
  const found = new Map()
  for (const { url } of linkSpans(value)) if (!found.has(linkKey(url))) found.set(linkKey(url), url)
  return [...found.values()]
}

// A text with its web addresses in other words: nameOf(url) says what to
// write for one, or null to leave it as it is.
export function nameLinks(value, nameOf) {
  const text = String(value ?? '')
  let out = ''
  let at = 0
  for (const { start, end, url } of linkSpans(text)) {
    const name = nameOf(url)
    if (name === null || name === undefined) continue
    out += text.slice(at, start) + name
    at = end
  }
  return out + text.slice(at)
}

// What says only where a link was copied from or who shares it.
const TRACKING = /^(?:utm_\w+|spm(?:_id_from)?|from(?:_source|_spmid|page)?|vd_source|share_\w+|seid|timestamp|unique_k|bbid|ts|plat_id|buvid|is_story_h5|mid|up_id|si|feature|pp|ab_channel|gclid|fbclid|igshid|scene|clicktime|enterid|sessionid|chksm|srcid|previous_page|enter_from|enter_method|modeFrom|launch_app_store)$/iu

// The same page gives the same key, however its address was copied: without
// "www." or "m.", what tracks it, the anchor and a slash at the end. '' for
// what is no web address.
export function linkKey(value) {
  let url
  try {
    url = new URL(String(value).trim())
  } catch {
    return ''
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./u, '')
  if (host === 'youtu.be' && url.pathname.length > 1) return `youtube.com/watch?v=${url.pathname.slice(1).replace(/\/+$/u, '')}`
  const kept = [...url.searchParams].filter(([name, held]) => !TRACKING.test(name) && !(name === 'p' && held === '1')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  // On a video's own page only its part and its number say which it is.
  const query = (isVideoUrl(url.href) ? kept.filter(([name]) => /^(?:p|v|vid|bvid|oid|ep_id)$/u.test(name)) : kept).map(([name, held]) => `${name}=${held}`).join('&')
  return `${host}${url.port ? `:${url.port}` : ''}${url.pathname.replace(/\/+$/u, '')}${query ? `?${query}` : ''}`
}

// What importing some links does: those to read, at most `max` of them, each
// with whether it is a video's page; those already in the library, by the
// material they are; and the ones past the limit, left for another go.
export function planLinks(links, materials, { max = LINKS_MAX } = {}) {
  const saved = new Map()
  for (const material of materials ?? []) if (material?.url) saved.set(linkKey(material.url), material)
  const known = []
  const fresh = []
  for (const url of links ?? []) {
    const material = saved.get(linkKey(url))
    if (material) known.push(material)
    else fresh.push({ url, video: isVideoUrl(url) })
  }
  return { links: fresh.slice(0, max), known, over: fresh.slice(max).map(link => link.url), max }
}
