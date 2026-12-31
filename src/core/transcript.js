// What is said in a video or a talk, as subtitle files and transcripts write
// it: a few words at a time, each with its moment. Read here into stretches
// of about two minutes that know when they are, so that a lesson can say
// where in the video something is explained and the learner can go back there.
// Supported: SubRip (.srt), WebVTT (.vtt), SubStation (.ass, .ssa), the JSON
// Bilibili keeps its subtitles in, and plain text with a time before (or, as
// meeting tools write it, after the speaker of) each part.

import { clock } from './video.js'

// Hours are left out where there are none, or counted on in minutes (100:05).
const TIME = String.raw`(?:(\d{1,3}):)?(\d{1,3}):(\d{2})(?:[.,](\d{1,3}))?`
const secondsAt = (match, at) => (Number(match[at] ?? 0) * 60 + Number(match[at + 1])) * 60 + Number(match[at + 2]) + Number(`0.${match[at + 3] ?? 0}`)

// ── the formats ─────────────────────────────────────────────────────────────

const ARROW = new RegExp(String.raw`^\s*${TIME}\s*-{1,2}>\s*${TIME}`, 'u')

// .srt and .vtt: a line with two times, then the words up to an empty line.
// The number (or name) of the next part stands above its times, in files
// without empty lines right below the words.
function arrowCues(lines) {
  const cues = []
  let cue = null
  const close = next => {
    if (!cue) return
    const start = cue.lines.findIndex(line => line.trim())
    const words = start < 0 ? [] : cue.lines.slice(start)
    const end = words.findIndex(line => !line.trim())
    if (end < 0 && next && words.length > 1 && /^\d+$/u.test(words.at(-1).trim())) words.pop()
    cues.push({ at: cue.at, to: cue.to, lines: (end < 0 ? words : words.slice(0, end)).map(untagged) })
    cue = null
  }
  for (const line of lines) {
    const match = ARROW.exec(line)
    if (match) {
      close(true)
      cue = { at: secondsAt(match, 1), to: secondsAt(match, 5), lines: [] }
    } else if (cue) {
      cue.lines.push(line)
    }
  }
  close(false)
  return cues
}

const TAGS = /<\/?(?:i|b|u|s|c|v|font|ruby|rt|lang)(?:[.\s][^<>]*)?>|<\d{1,2}:\d{2}[\d:.]*>|\{\\[^{}]*\}/giu
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' }
const untagged = line => line.replace(TAGS, '').replace(/&(amp|lt|gt|quot|apos|nbsp|lrm|rlm|#39);/gu, (_, name) => (name === '#39' ? "'" : ENTITIES[name]))

const ASS_FIELDS = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']

// .ass and .ssa: "Dialogue:" lines whose fields the [Events] section names,
// the words last. Drawings are left out, and lines come in any order.
function assCues(lines) {
  const cues = []
  let fields = ASS_FIELDS
  let events = false
  for (const line of lines) {
    if (/^\s*\[/u.test(line)) events = /^\s*\[events\]/iu.test(line)
    const [, name, rest] = /^\s*(Format|Dialogue)\s*:\s*(.*)$/iu.exec(line) ?? []
    if (!events || !name) continue
    if (/^format$/iu.test(name)) {
      fields = rest.split(',').map(field => field.trim().toLowerCase())
      continue
    }
    const parts = rest.split(',')
    const values = [...parts.slice(0, fields.length - 1), parts.slice(fields.length - 1).join(',')]
    const start = new RegExp(`^\\s*${TIME}`, 'u').exec(values[fields.indexOf('start')] ?? '')
    const end = new RegExp(`^\\s*${TIME}`, 'u').exec(values[fields.indexOf('end')] ?? '')
    const words = values[fields.indexOf('text')] ?? ''
    if (!start || !end || /\{[^{}]*\\p[1-9]/u.test(words)) continue
    cues.push({ at: secondsAt(start, 1), to: secondsAt(end, 1), lines: words.replace(/\{[^{}]*\}/gu, '').replace(/\\h/gu, ' ').split(/\\N/iu) })
  }
  return cues.sort((a, b) => a.at - b.at)
}

// The JSON of Bilibili's subtitles: { body: [{ from, to, content }] }.
function jsonCues(value) {
  let data
  try {
    data = JSON.parse(value)
  } catch {
    return []
  }
  const body = Array.isArray(data) ? data : data?.body
  if (!Array.isArray(body)) return []
  return body.filter(entry => Number.isFinite(entry?.from) && typeof entry.content === 'string')
    .map(entry => ({ at: entry.from, to: Number.isFinite(entry.to) ? entry.to : entry.from, lines: entry.content.split('\n') }))
}

const LEADING = new RegExp(String.raw`^\s*[\[(（【<]?\s*${TIME}(?![\d:])\s*[\])）】>]?\s*`, 'u')
const UNTIL = new RegExp(String.raw`^(?:-{1,2}>|[-–—~～至到])\s*[\[(（【<]?\s*${TIME}(?![\d:])\s*[\])）】>]?\s*`, 'u')
// "说话人 1 00:12", "Speaker A (0:03:15)": who speaks, then when.
const SPEAKER = new RegExp(String.raw`^\s*([^\s。！？!?，,；;][^。！？!?，,；;]{0,23}?)\s*[\s:：(（\[【]\s*${TIME}(?![\d:])\s*[\])）】]?\s*$`, 'u')
// Longer lines are speech, whatever stands at their end.
const SPEAKER_CHARS = 60
// Fewer times than this are times a text speaks of, not those of its parts.
const STAMPS = 3

// Plain text with the time of each part. null when it is a text without them:
// they have to be many, and to go on from one to the next.
function stampedCues(lines) {
  const cues = []
  const before = []
  let speaker = null
  let backwards = 0
  for (const raw of lines) {
    const line = raw.replace(/\s+/gu, ' ').trim()
    const lead = LEADING.exec(line)
    const named = lead || line.length > SPEAKER_CHARS ? null : SPEAKER.exec(line)
    if (!lead && !named) {
      if (line) (cues.at(-1)?.lines ?? before).push(line)
      continue
    }
    const at = secondsAt(lead ?? named, lead ? 1 : 2)
    if (cues.length && at < cues.at(-1).at) backwards += 1
    let rest = lead ? line.slice(lead[0].length) : ''
    const until = UNTIL.exec(rest)
    if (until) rest = rest.slice(until[0].length)
    // Whoever speaks is named when that changes, as in a play.
    const who = named?.[1].trim() ?? null
    cues.push({ at, to: until ? secondsAt(until, 1) : null, lines: [...(who && who !== speaker ? [`${who}：`] : []), ...(rest.trim() ? [rest] : [])] })
    if (who) speaker = who
  }
  if (cues.length < STAMPS || backwards > cues.length / 10 || !cues.some(cue => cue.lines.length)) return null
  // More said before the first time than after it: a text with a list in it.
  const size = list => list.reduce((sum, line) => sum + line.trim().length, 0)
  if (size(before) > cues.reduce((sum, cue) => sum + size(cue.lines), 0)) return null
  if (before.length) cues[0].lines.unshift(...before)
  return cues
}

// ── the words ───────────────────────────────────────────────────────────────

// Pieces of a sentence side by side: a new line after a pause, no space
// after a Chinese mark.
const CLOSED = new Set('，。！？；：、）」』”》…\n')
const between = (text, pause = 0) => (pause >= PAUSE_SECONDS ? '\n' : CLOSED.has(text.at(-1)) ? '' : ' ')
const paste = lines => lines.flatMap((line, index) => (index ? [between(lines[index - 1]), line] : [line])).join('')

const NOISE = /^[\s\[【(（♪♫]*(?:音乐|掌声|笑声|music|applause|laughter)?[\s\]】)）♪♫]*$/iu
const NOISE_CHARS = 24
// Spoken at about this many characters a second, where an end is not given.
const CHARS_A_SECOND = 4.5
// A pause of this many seconds starts a new line.
const PAUSE_SECONDS = 2

// The parts of a transcript in order: { at, to, text }, in seconds. Subtitles
// that roll (each repeats the line above it) say every line once, and a line
// that only says there is music goes. null when the text has no times.
export function transcriptCues(value, name = '') {
  const text = String(value ?? '').replace(/^\ufeff/u, '').replace(/\r\n?/gu, '\n')
  const lines = text.split('\n')
  let cues = /\.json$/iu.test(name) || /^\s*[[{]\s*["{]/u.test(text) ? jsonCues(text) : []
  if (!cues.length && /^\s*Dialogue\s*:/imu.test(text)) cues = assCues(lines)
  if (!cues.length && lines.some(line => ARROW.test(line))) cues = arrowCues(lines)
  if (!cues.length) cues = stampedCues(lines) ?? []
  const said = []
  let shown = []
  for (const [index, cue] of cues.entries()) {
    const words = cue.lines.map(line => line.replace(/[\u200b-\u200f\ufeff]/gu, '').replace(/\s+/gu, ' ').trim()).filter(line => line && !(line.length <= NOISE_CHARS && NOISE.test(line)))
    let again = Math.min(words.length, shown.length)
    while (again > 0 && !words.slice(0, again).every((line, at) => line === shown[shown.length - again + at])) again -= 1
    const fresh = paste(words.slice(again))
    shown = words
    if (!fresh) continue
    const to = cue.to ?? Math.max(cue.at, cues[index + 1]?.at ?? cue.at + Math.ceil(fresh.length / CHARS_A_SECOND))
    said.push({ at: cue.at, to: Math.max(cue.at, to), text: fresh })
  }
  return said.length ? said : null
}

// ── stretches ───────────────────────────────────────────────────────────────

// About as much as is said in two or three minutes: short enough to find
// again in the video, long enough to make sense on its own.
const STRETCH_CHARS = 700
const STRETCH_SECONDS = 180

// "12:30–15:02": where a stretch is in its video.
export const stretchName = (at, to) => `${clock(at)}–${clock(to)}`

// The parts put together into stretches: [{ at, to, section, text }], the
// section being the stretch's place in the video (stretchName).
export function transcriptStretches(cues) {
  const stretches = []
  let open = null
  for (const cue of cues ?? []) {
    if (open && (open.text.length + cue.text.length > STRETCH_CHARS || cue.to - open.at > STRETCH_SECONDS)) open = null
    if (!open) {
      open = { at: Math.floor(cue.at), to: cue.to, text: cue.text }
      stretches.push(open)
    } else {
      open.text += between(open.text, cue.at - open.to) + cue.text
      open.to = Math.max(open.to, cue.to)
    }
  }
  return stretches.map(({ at, to, text }) => ({ at, to: Math.ceil(to), section: stretchName(at, Math.ceil(to)), text }))
}
