// What the classroom's side panel shows: progress through the lesson's goals
// and a transcript of what has been said so far, with the learner's questions;
// and the page of the textbook the teacher is on.
// Framework-free so it can be tested without a browser.

import { pageMentions } from '../../core/citations.js'
import { captionSentences } from './inline.js'

// steps: the board's own steps (no asides); mainIndex: the one being taught.
// Returns 'done' | 'current' | 'todo' per goal, or null when the board marks
// no goals (older lessons), in which case the goals are listed without state.
export function goalStates(steps, mainIndex, count, ended = false) {
  if (!count) return []
  if (!steps.some(step => Number.isInteger(step.goal))) return null
  if (ended) return Array(count).fill('done')
  const last = Array(count).fill(-1)
  steps.forEach((step, index) => {
    if (Number.isInteger(step.goal) && step.goal < count) last[step.goal] = Math.max(last[step.goal], index)
  })
  const current = steps[mainIndex]?.goal
  return last.map((lastIndex, goal) => {
    if (current === goal) return 'current'
    if (lastIndex >= 0 && mainIndex > lastIndex) return 'done'
    return 'todo'
  })
}

// steps: everything on the board in playing order, asides included; upto: the
// furthest step reached; asides: { id, kind, label, streaming, steps }.
// Entries: { key, kind: 'say' | 'question' | 'reexplain' | 'correction' |
// 'challenge', text, stepIndex, aside, pending, page, quote } — stepIndex is
// where clicking the entry jumps to, page the textbook page a question was
// asked at, quote what was selected to ask about.
export function transcriptEntries(steps, upto, asides = []) {
  const entries = []
  const kindOf = aside => (['question', 'correction', 'challenge'].includes(aside.kind) ? aside.kind : 'reexplain')
  const started = new Set()
  const owner = id => asides.find(aside => id.startsWith(`${aside.id}_`))
  const about = aside => ({ ...(aside.page ? { page: aside.page } : {}), ...(aside.quote ? { quote: aside.quote } : {}) })
  steps.forEach((step, stepIndex) => {
    if (stepIndex > upto) return
    if (step.aside) {
      const aside = owner(step.id)
      if (aside && !started.has(aside.id)) {
        started.add(aside.id)
        entries.push({ key: `${aside.id}:ask`, kind: kindOf(aside), text: aside.label, stepIndex, aside: true, ...about(aside) })
      }
    }
    if (step.say) entries.push({ key: step.id, kind: 'say', text: step.say, stepIndex, aside: step.aside === true })
  })
  // A question whose answer has not started yet still shows, as pending.
  for (const aside of asides) {
    if (aside.streaming && !aside.steps.length) entries.push({ key: `${aside.id}:ask`, kind: kindOf(aside), text: aside.label, stepIndex: -1, aside: true, pending: true, ...about(aside) })
  }
  return entries
}

// The furthest of the board's own steps the lesson has reached, by id. An
// answer inserted earlier in the lesson moves later steps down the list, and
// must not hide the lines already heard. steps: everything in playing order;
// index: the step playing; reachedId: the furthest one so far.
export function furthestStep(steps, index, reachedId = null) {
  let at = Math.min(index, steps.length - 1)
  while (at > 0 && steps[at]?.aside) at -= 1
  const id = steps[at]?.id
  if (!id) return reachedId
  return reachedId && steps.findIndex(step => step.id === reachedId) >= at ? reachedId : id
}

// The words an op writes on the board.
const opText = op => [op.text, op.title, op.caption, ...(op.items ?? []), ...(op.head ?? []), ...(op.rows ?? []).flat()].filter(value => typeof value === 'string').join('\n')

// The page the teacher named last, as printed ("12"; the first of a range),
// up to where the lesson is: the sentences said and the lines written of the
// step at `index`, and everything before it. null when none was named.
export function namedPage(steps, { index = 0, sentence = 0, op = 0 } = {}) {
  const last = text => pageMentions(text).at(-1)?.ends[0] ?? null
  for (let at = Math.min(index, steps.length - 1); at >= 0; at -= 1) {
    const step = steps[at]
    const now = at === index
    const said = last(now ? captionSentences(step.say).slice(0, sentence + 1).join('\n') : step.say)
    const page = said ?? last((step.ops ?? []).slice(0, now ? op + 1 : undefined).map(opText).join('\n'))
    if (page) return page
  }
  return null
}
