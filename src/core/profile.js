// The learner profile: what the learner wrote, which every course uses, and
// what the tutor noted in each course, which only that course uses.
//
// The learner's part is theirs alone: what they write on the profile page,
// plus the background and how they want to be taught (the style, written in
// the settings, see teaching-style.js), which the tutor fills in until the
// learner writes their own. The tutor's goals, strengths, weak
// spots and notes belong to the course they were noted in. Before they did,
// the tutor wrote them into the learner's lists; reading such a profile
// moves the tutor's entries to `earlier`, which no prompt uses and which the
// learner can delete or keep as their own.

import { text } from './course-model.js'
import { cleanStyle, GUESS_CHARS } from './teaching-style.js'

export const PROFILE_VERSION = 2
// The lists the learner and the tutor both keep.
export const PROFILE_LISTS = Object.freeze(['goals', 'strengths', 'weaknesses'])
// The kinds of entries one can delete or keep: the lists and the notes.
export const PROFILE_FIELDS = Object.freeze([...PROFILE_LISTS, 'notes'])

export const LIST_ITEMS = 8
export const ITEM_CHARS = 160
export const NOTE_CHARS = 200
// The learner's notes, and the tutor's in one course.
export const MY_NOTES = 12
export const COURSE_NOTES = 12
// The tutor's notes from before courses had their own (the old limit).
const EARLIER_NOTES = 30
// How many deleted entries of each kind the tutor is kept from noting again.
const REMOVED_KEPT = 20
// How many courses keep the tutor's entries: the most recently noted.
const COURSES_KEPT = 60
// How many of the tutor's notes in a course a prompt shows.
const PROMPT_NOTES = 6

const COURSE_ID = /^crs_[a-z0-9]{6,40}$/u

const capOf = field => (field === 'notes' ? NOTE_CHARS : ITEM_CHARS)

// Distinct, trimmed entries, the first `max`; undefined when value is not a
// list. Only strings are entries.
export function entryList(value, { max = LIST_ITEMS, chars = ITEM_CHARS } = {}) {
  if (!Array.isArray(value)) return undefined
  return [...new Set(value.filter(item => typeof item === 'string').map(item => text(item, chars)).filter(Boolean))].slice(0, max)
}

// The latest `max` distinct notes.
function noteList(value, max) {
  return [...new Set((Array.isArray(value) ? value : []).map(note => text(typeof note === 'string' ? note : note?.text, NOTE_CHARS)).filter(Boolean))].slice(-max)
}

function entries(value, { notes = MY_NOTES } = {}) {
  return {
    ...Object.fromEntries(PROFILE_LISTS.map(field => [field, entryList(value?.[field]) ?? []])),
    notes: noteList(value?.notes, notes),
  }
}

const isEmpty = value => PROFILE_FIELDS.every(field => !value[field].length)

export function emptyProfile() {
  return cleanProfile({ version: PROFILE_VERSION })
}

// A profile as stored, in the current shape whatever shape it was stored in.
export function cleanProfile(raw) {
  const profile = raw && typeof raw === 'object' ? raw : {}
  const current = profile.version === PROFILE_VERSION
  let mine
  let earlier
  if (current) {
    mine = entries(profile)
    earlier = entries(profile.earlier, { notes: EARLIER_NOTES })
  } else {
    // An older profile: the learner's own entries stay theirs; the tutor's
    // came from some course no one knows.
    const all = entries({ ...profile, notes: [] })
    const own = Object.fromEntries(PROFILE_LISTS.map(field => [field, (entryList(profile.own?.[field]) ?? []).filter(item => all[field].includes(item))]))
    const oldNotes = Array.isArray(profile.notes) ? profile.notes : []
    mine = { ...own, notes: noteList(oldNotes.filter(note => note?.source === 'user'), MY_NOTES) }
    earlier = {
      ...Object.fromEntries(PROFILE_LISTS.map(field => [field, all[field].filter(item => !own[field].includes(item))])),
      notes: noteList(oldNotes.filter(note => note?.source !== 'user'), EARLIER_NOTES),
    }
  }
  const courses = Object.entries(profile.courses && typeof profile.courses === 'object' ? profile.courses : {})
    .filter(([id]) => COURSE_ID.test(id))
    .map(([id, value]) => [id, { title: text(value?.title, 160), ...entries(value, { notes: COURSE_NOTES }), at: typeof value?.at === 'string' ? value.at : null }])
    .filter(([, value]) => !isEmpty(value))
    .sort((a, b) => String(b[1].at ?? '').localeCompare(String(a[1].at ?? '')))
    .slice(0, COURSES_KEPT)
  return {
    version: PROFILE_VERSION,
    // What the learner likes to be called; a lesson's opening uses it once.
    name: text(profile.name, 20).replace(/[\r\n]+/gu, ' '),
    background: text(profile.background, 600),
    preferences: {
      style: profile.own?.style === true ? cleanStyle(profile.preferences?.style) : text(profile.preferences?.style, GUESS_CHARS),
      pace: ['slow', 'normal', 'fast'].includes(profile.preferences?.pace) ? profile.preferences.pace : 'normal',
    },
    // Whether the learner wrote the background and the style themselves.
    own: { background: profile.own?.background === true, style: profile.own?.style === true },
    ...mine,
    courses: Object.fromEntries(courses),
    earlier,
    // The tutor's entries the learner deleted: never noted again.
    removed: Object.fromEntries(PROFILE_FIELDS.map(field => [field, (Array.isArray(profile.removed?.[field]) ? profile.removed[field] : []).map(item => text(item, capOf(field))).filter(Boolean).slice(-REMOVED_KEPT)])),
    updatedAt: profile.updatedAt ?? null,
  }
}

// What a prompt is told about the learner, in one course or (with no
// courseId) in none: the learner's part, then what the tutor noted in that
// course. Other courses' entries and the earlier ones are never shown.
export function profileForCourse(profile, courseId) {
  const course = courseId ? profile?.courses?.[courseId] : null
  const merged = field => [...new Set([...(profile?.[field] ?? []), ...(course?.[field] ?? [])])]
  return {
    name: profile?.name ?? '',
    background: profile?.background ?? '',
    preferences: { ...(profile?.preferences ?? {}) },
    ...Object.fromEntries(PROFILE_LISTS.map(field => [field, merged(field)])),
    notes: [...(profile?.notes ?? []), ...(course?.notes ?? []).slice(-PROMPT_NOTES)],
  }
}
