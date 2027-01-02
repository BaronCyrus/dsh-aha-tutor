// What an Anki deck of the learner's says: the flashcards and mistakes as
// the host keeps them (export/anki) turned into the decks core/anki.js puts
// in a file, in the learner's language. Framework-free so it can be tested
// without a browser; AnkiExport.jsx draws the figures and saves the file.

import { hex, sha1, tagOf } from '../core/anki.js'
import { escapeHtml, markupHtml } from '../core/markup-html.js'
import { downloadName } from './api.js'

// The picture of a question's figure, named by what is drawn, so that the
// same figure is the same file in every export. Null without a figure. One that
// is printed on a paper (scan) is a part of its page.
export function figureName(item) {
  const drawn = item.plot ? JSON.stringify(item.plot) : item.svg ?? (item.scan?.areas?.length ? JSON.stringify([item.scan.paperId, item.scan.areas.map(({ page, left, top, right, bottom }) => [page, left, top, right, bottom])]) : null)
  return drawn ? `aha-${hex(sha1(new TextEncoder().encode(drawn))).slice(0, 24)}.${item.plot || item.svg ? 'png' : 'jpg'}` : null
}

// The figures the mistakes show, each once: [{ name, svg, plot, scan }].
export function figuresOf(mistakes) {
  const figures = new Map()
  for (const { item } of mistakes) {
    const name = figureName(item)
    if (name) figures.set(name, { name, svg: item.svg, plot: item.plot, ...(item.scan && !item.svg && !item.plot ? { scan: item.scan } : {}) })
  }
  return [...figures.values()]
}

// A deck file's name. Older versions of Anki take one called collection.apkg
// or backup-….apkg for a whole collection, which replaces the learner's own.
export function deckFileName(title) {
  const name = downloadName(title)
  return `${/^(?:collection|backup)/iu.test(name) ? 'aha-' : ''}${name}.apkg`
}

const lettered = option => `${option.id.toUpperCase()}. ${markupHtml(option.text)}`
const rows = list => list.map(html => `<div>${html}</div>`).join('')

function questionHtml(t, item, drawn) {
  const name = figureName(item)
  const figure = !name ? '' : drawn.has(name) ? `<p><img src="${name}" width="${drawn.get(name)}"></p>` : `<p>${markupHtml(`（${t('figureMissing')}）`)}</p>`
  return [markupHtml(item.prompt), figure, item.kind === 'multi' ? `<p>${markupHtml(t('pickSeveral'))}</p>` : '', rows((item.options ?? []).map(lettered))].join('')
}

// The key, in full: options with their text, steps in their order.
function answerHtml(item) {
  const options = ids => (Array.isArray(ids) ? ids : [ids]).map(id => item.options?.find(option => option.id === id)).filter(Boolean)
  if (item.kind === 'choice' || item.kind === 'multi') return rows(options(item.answer).map(lettered))
  if (item.kind === 'order') return `<ol>${options(item.answer).map(option => `<li>${markupHtml(option.text)}</li>`).join('')}</ol>`
  if (item.kind === 'number') return markupHtml(`${item.answer}${item.unit ? ` ${item.unit}` : ''}`)
  return markupHtml(Array.isArray(item.answer) ? item.answer.join(' / ') : item.answer)
}

const line = (...parts) => markupHtml(parts.filter(Boolean).join(' · '))

function missedCard(t, title, missed, drawn) {
  const { item, place } = missed
  const key = answerHtml(item)
  const why = markupHtml(item.explanation)
  const answered = missed.answered.trim()
  return {
    id: missed.id,
    front: questionHtml(t, item, drawn),
    // An open question without a model answer has its explanation there.
    back: key || why,
    extra: [key && why ? `<div><b>${markupHtml(t('reportExplanation'))}</b></div><div>${why}</div>` : '', answered ? `<div>${markupHtml(t('mistakeLastAnswer', { answer: answered }))}</div>` : ''].join(''),
    source: line(title, t(`mistakeFrom_${place.kind}`), place.name === title ? '' : place.name, t('mistakeWrongTimes', { count: missed.wrong })),
    tags: [`${tagOf(t('ankiRoot'))}::${tagOf(t('mistakeBook'))}`],
    createdAt: missed.createdAt,
    changedAt: missed.changedAt,
  }
}

// value: what export/anki returned. drawn: name → width (CSS pixels) of the
// figures there is a picture of. → the decks for ankiPackage; a course's
// units are decks inside the course's, in their order.
export function ankiDecks(t, value, { drawn = new Map() } = {}) {
  const root = t('ankiRoot')
  const { title, units, decks, mistakes } = value
  const out = decks.map(deck => {
    const unit = deck.unit
    const own = unit ? `${String(unit.n).padStart(String(units).length, '0')} ${unit.title}` : units ? t('ankiWholeCourse') : null
    const source = unit ? line(title, `${t('unitN', { n: unit.n })} ${unit.title}`) : line(title)
    return {
      path: [root, title, ...(own ? [own] : [])],
      cards: deck.cards.map(card => ({
        id: `${deck.id}|${deck.createdAt ?? ''}|${card.id}`,
        // Anki takes no card without a front.
        front: markupHtml(card.front) || escapeHtml(card.front),
        back: markupHtml(card.back),
        source,
        tags: tagOf(card.tag) ? [`${tagOf(root)}::${tagOf(card.tag)}`] : [],
        createdAt: deck.createdAt,
        srs: card.srs,
      })),
    }
  })
  if (mistakes.length) out.push({ path: [root, title, t('mistakeBook')], cards: mistakes.map(missed => missedCard(t, title, missed, drawn)) })
  return out
}
