// Where a method is from, in the learner's words: on its tag, on its card and
// in a Skill file. Framework-free, so it can be tested without a browser.

// A stretch of a video is called by where it starts: "12:30–15:02" → 12:30.
const startOf = title => /^(\d+(?::\d{2})+)\s*[–-]/u.exec(title ?? '')?.[1]

// What a place in a material is called after the material's title (see
// placeName in core/pages.js). Nothing for a photo, which is one place.
export function placeText(t, { unit, place, label, title, key }) {
  const start = startOf(title)
  if (start) return start
  if (key) return t('courseQuoted', { name: title })
  if (unit === 'page') return t('pageN', { page: label ?? place })
  if (unit === 'slide') return t('slideN', { slide: place })
  return unit === 'picture' ? '' : title || t('placeN', { n: place })
}

// In a few words, for a tag: its first source, and how many places there are.
// Nothing but the title when nobody knows where in it.
export function sourceWords(t, { sources = [] }) {
  const [first] = sources
  if (!first) return t('methodTagOwn')
  const count = sources.reduce((sum, source) => sum + Math.max(1, source.places?.length ?? 1), 0)
  const from = t('methodTagFrom', { name: t('courseQuoted', { name: first.title }), place: first.places?.length ? placeText(t, first.places[0]) : '' }).trim()
  if (count < 2) return from
  const more = t('methodTagMore', { count })
  return `${from}${/\w$/u.test(from) || more.startsWith('(') ? ' ' : ''}${more}`
}

// All of it, for a file that is read elsewhere.
export const sourcesText = (t, sources = []) => sources.map(source => [t('courseQuoted', { name: source.title }), (source.places ?? []).map(place => placeText(t, place)).filter(Boolean).join(t('listJoin'))].filter(Boolean).join(' ')).join(t('methodFromJoin'))
