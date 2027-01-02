// The learner's methods where they are at work: a tag beside what was taught,
// explained or said of an answer names the method it goes by and where the
// learner has it from. A click opens the method (MethodCard.jsx), to read it,
// to go to where it is from, or to improve it with the question at hand.

import { createContext, useContext, useEffect, useMemo, useState } from 'react'

import { useApp } from './hooks.js'
import { sourceWords } from './method-words.js'

// { open(request) }, see MethodCard. Without it a tag is only read, as on a
// quiz in DSH's own conversation.
export const MethodsContext = createContext(null)

// The methods that may be at work in a place (host/methods.js usedIn). The
// answer is kept for a moment, since every question of a round asks for its
// course's, and asked for again once a method was changed.
const KEPT_MS = 15_000
const NONE = Object.freeze([])
const asked = new WeakMap()
const listeners = new Set()

function askMethods(api, key) {
  if (!asked.has(api)) asked.set(api, new Map())
  const answers = asked.get(api)
  const known = answers.get(key)
  if (known && Date.now() - known.at < KEPT_MS) return known.value
  const value = Promise.resolve().then(() => api.call('method/used', JSON.parse(key))).then(answer => answer?.methods ?? NONE)
  answers.set(key, { at: Date.now(), value })
  value.catch(() => answers.delete(key))
  if (answers.size > 50) answers.delete(answers.keys().next().value)
  return value
}

// A method was changed, here or on another part of the page.
export function methodsChanged(api) {
  asked.delete(api)
  for (const listener of [...listeners]) listener()
}

// Calls back when one was.
export function useMethodsChanged(onChange) {
  useEffect(() => {
    listeners.add(onChange)
    return () => { listeners.delete(onChange) }
  }, [onChange])
}

// scope: { courseId, lessonId, unitId } of what is shown, or nothing where no
// course says what subject it is of. wanted: nothing is asked for before.
export function useMethods(scope, wanted = true) {
  const { api } = useApp()
  const { courseId, lessonId, unitId } = scope ?? {}
  const key = wanted ? JSON.stringify(courseId ? { courseId, lessonId, unitId } : {}) : ''
  const [state, setState] = useState({ key: '', methods: NONE })
  const [version, setVersion] = useState(0)
  useMethodsChanged(useMemo(() => () => setVersion(value => value + 1), []))
  useEffect(() => {
    if (!key) return undefined
    let live = true
    askMethods(api, key).then(methods => { if (live) setState({ key, methods }) }, () => undefined)
    return () => { live = false }
  }, [api, key, version])
  return state.key === key ? state.methods : NONE
}

// Most tags in one place.
const SHOWN = 3

// A tag for each of some methods. misfits: those that are not enough for the
// question here, which the learner is asked to mend; lacks: what the teacher
// found missing. about: the question at hand, or a function that gives it, for
// a method to be improved with (see MethodCard). onOpen: what else a click
// does.
export function MethodTags({ methods, misfits = NONE, lacks = '', scope = null, about = null, onOpen }) {
  const { t } = useApp()
  const card = useContext(MethodsContext)
  const shown = [...misfits, ...methods.filter(method => !misfits.includes(method))].slice(0, SHOWN)
  if (!shown.length) return null
  return shown.map(method => {
    const astray = misfits.includes(method)
    const from = sourceWords(t, method)
    const words = <>
      <span aria-hidden="true">📐</span>
      <b>{astray ? t('methodMisfit', { name: t('courseQuoted', { name: method.title }) }) : method.title}</b>
      <span className="aha-methodTagFrom">{astray && card ? t('methodMisfitDo') : from}</span>
    </>
    const look = { className: 'aha-methodTag', 'data-misfit': astray ? 'true' : undefined, title: [`${method.title} · ${from}`, astray ? lacks : '', card ? t(astray ? 'methodMisfitHint' : 'methodTagOpen') : ''].filter(Boolean).join('\n') }
    if (!card) return <span key={method.id} {...look}>{words}</span>
    return <button key={method.id} type="button" {...look} onClick={event => {
      event.stopPropagation()
      onOpen?.()
      card.open({ id: method.id, scope, about, view: astray ? 'try' : 'method' })
    }}>{words}</button>
  })
}
