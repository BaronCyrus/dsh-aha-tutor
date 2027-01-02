// The learner's methods as Skill files, the format Claude, Codex and DSH's
// Standard mode read: a folder for each subject with a SKILL.md in it, all in
// one archive. Where the folders go is up to the learner; the plugin writes
// nothing outside its own data.

import { isOwnSubject } from '../core/subjects.js'
import { sourcesText } from './method-words.js'
import { sortSubjects, subjectName } from './subjects.js'
import { buildZip } from './zip.js'

// The longest description a skill may have.
const DESCRIPTION_CHARS = 1000

// A skill's name, which is its folder's too: small Latin letters, digits and
// hyphens only. A subject of the learner's own gets a number made of its
// words, the same every time, so that a later export replaces an earlier one.
export function skillName(subject) {
  if (!subject) return 'aha-methods-general'
  if (!isOwnSubject(subject)) return `aha-methods-${subject}`
  const latin = subject.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '')
  let hash = 5381
  for (const char of subject) hash = ((hash * 33) ^ char.codePointAt(0)) >>> 0
  return `aha-methods-${[latin, hash.toString(36)].filter(Boolean).join('-')}`
}

// One subject's methods as a SKILL.md.
export function skillText(t, subject, methods) {
  const name = subject ? subjectName(t, subject) : t('methodGeneral')
  // No tags in a description: some readers refuse them.
  const description = t('skillDescription', { subject: name, titles: methods.map(method => method.title).join(t('listJoin')) }).replace(/[<>]/gu, ' ').slice(0, DESCRIPTION_CHARS)
  const list = (label, entries) => (entries.length ? [`**${t(label)}**`, entries.map(entry => `- ${entry}`).join('\n')] : [])
  return `${[
    // A JSON string is a YAML one as well.
    `---\nname: ${skillName(subject)}\ndescription: ${JSON.stringify(description)}\n---`,
    `# ${t('skillTitle', { subject: name })}`,
    t('skillUse'),
    ...methods.flatMap(method => [
      `## ${method.title}`,
      ...(method.when ? [`**${t('methodWhen')}** ${method.when}`] : []),
      ...(method.steps.length ? [`**${t('methodSteps')}**`, method.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')] : []),
      ...list('methodPhrases', method.phrases),
      ...list('methodPitfalls', method.pitfalls),
      ...(method.sources?.length ? [`**${t('methodSource')}** ${sourcesText(t, method.sources)}`] : []),
    ]),
  ].join('\n\n')}\n`
}

// The archive to download: { name, data, count }, a folder for each subject.
export function skillArchive(t, methods, date = new Date()) {
  const subjects = [...sortSubjects([...new Set(methods.map(method => method.subject).filter(Boolean))]), ...(methods.some(method => !method.subject) ? [null] : [])]
  const encoder = new TextEncoder()
  const entries = subjects.map(subject => ({ name: `${skillName(subject)}/SKILL.md`, data: encoder.encode(skillText(t, subject, methods.filter(method => (method.subject || null) === subject))) }))
  const only = subjects.length === 1 ? (subjects[0] ? subjectName(t, subjects[0]) : t('methodGeneral')) : ''
  return { name: `${t('skillFile', { subject: only }).replace(/[\\/:*?"<>|]+/gu, ' ').trim()}.zip`, data: buildZip(entries, date), count: methods.length }
}
