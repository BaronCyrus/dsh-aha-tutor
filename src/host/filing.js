// Filing: the subject the library and the course list are grouped by, and a
// material's genre (core/subjects.js). What is new comes filed, by the call
// that writes a material's brief or a course's outline. What is from before
// that, or came in without such a call, is filed here when the learner asks,
// many things in one call; and anything can be filed by hand.

import { cleanMethods } from '../core/methods.js'
import { cleanGenre, cleanSubject, fileAs, fileByLearner, isOwnSubject, ownSubjects, saidFiling, unfiled } from '../core/subjects.js'
import { introOnly } from '../core/video.js'
import { materialKind } from './context.js'
import { generateJson, TutorError } from './generate.js'
import { filingPrompt } from './prompts.js'

// Things filed in one call, calls made at the same time, and how much of
// each thing a call is shown.
export const FILING_BATCH = 40
const WORKERS = 2
const ABOUT_CHARS = 200
const JOB_KEY = 'filing'

const words = (value, max) => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max)
const gone = () => new TutorError('not-found', 'Not found')

export function createFiling({ store, llm, jobs, uiLanguage = () => 'zh-CN' }) {
  async function records() {
    const read = async (dir, prefix, path) => (await Promise.all((await store.listIds(dir, prefix)).map(id => store.readJson(path(id), null).catch(() => null)))).filter(Boolean)
    const [materials, courses] = await Promise.all([read(store.paths.materials(), 'mat', store.paths.material), read(store.paths.courses(), 'crs', store.paths.course)])
    // The files of a paper to learn from are filed with it.
    return { materials: materials.filter(meta => !meta.paperOnly), courses }
  }

  // The learner's own subjects, for a model to choose from: those of what is
  // in the library, of their courses and of their methods.
  async function own(all) {
    const { materials, courses } = all ?? await records()
    const { methods } = cleanMethods(await store.readJson(store.paths.methods(), null))
    return ownSubjects([...materials, ...courses, ...methods.map(({ subject }) => ({ filing: { subject } }))])
  }

  // What nobody has filed yet. A course without an outline so far is filed
  // when that is written.
  const pendingOf = ({ materials, courses }) => [
    ...materials.filter(unfiled).map(record => ({ what: 'material', record })),
    ...courses.filter(course => unfiled(course) && (course.units?.length || course.skeleton)).map(record => ({ what: 'course', record })),
  ]

  // How much there is to file and the calls it takes, the learner's own
  // subjects, and the job at work on it, if any.
  async function state() {
    const all = await records()
    const pending = pendingOf(all)
    return {
      materials: pending.filter(({ what }) => what === 'material').length,
      courses: pending.filter(({ what }) => what === 'course').length,
      calls: Math.ceil(pending.length / FILING_BATCH),
      own: await own(all),
      job: jobs.running(JOB_KEY),
    }
  }

  async function aboutMaterial(meta) {
    const brief = introOnly(meta) ? null : meta.brief
    if (brief?.summary) return `${words(brief.summary, ABOUT_CHARS)} Topics: ${words((brief.topics ?? []).slice(0, 8).join('; '), ABOUT_CHARS)}`
    const chunks = (await store.readJson(store.paths.materialChunks(meta.id), []).catch(() => [])) ?? []
    return words(chunks.slice(0, 3).map(chunk => chunk.text).join(' '), ABOUT_CHARS)
  }

  const aboutCourse = course => `${words(course.subtitle || course.goal, ABOUT_CHARS)} Units: ${words((course.units?.length ? course.units : course.skeleton.units ?? []).slice(0, 10).map(unit => unit.title).join('; '), ABOUT_CHARS)}`

  async function lineOf({ what, record }, index) {
    const kind = what === 'course' ? '' : ` (${introOnly(record) ? 'a video' : materialKind(record)})`
    return `${index + 1}. ${what} ${JSON.stringify(words(record.title || record.goal, 160))}${kind}: ${what === 'course' ? aboutCourse(record) : await aboutMaterial(record)}`
  }

  const pathOf = ({ what, record }) => (what === 'course' ? store.paths.course(record.id) : store.paths.material(record.id))

  // One call: what it said of each of its things, by their place in it.
  async function askAbout(batch, known, signal) {
    const items = (await Promise.all(batch.map(lineOf))).join('\n')
    return generateJson(llm, {
      purpose: 'quick',
      effort: 'lowest',
      prompt: filingPrompt({ items, own: known, language: uiLanguage() }),
      maxTokens: 4000,
      signal,
      normalize: (raw, { last = false } = {}) => {
        const said = new Map()
        for (const entry of Array.isArray(raw) ? raw : raw?.items ?? []) {
          const at = Math.round(Number(entry?.n)) - 1
          if (!batch[at] || said.has(at)) continue
          const one = saidFiling(entry, { genre: batch[at].what === 'material', known })
          if (one.subject !== undefined) said.set(at, one)
        }
        if (!said.size || (!last && said.size < batch.length / 2)) throw new Error(`Only ${said.size} of the ${batch.length} items were filed. Give one entry for every number.`)
        return said
      },
    })
  }

  // 分学科: everything nobody has filed yet, saved call by call. A call that
  // fails leaves its things for the next time.
  function fileAll() {
    return jobs.start('library/file', async api => {
      const all = await records()
      const known = await own(all)
      const pending = pendingOf(all)
      const batches = []
      for (let start = 0; start < pending.length; start += FILING_BATCH) batches.push(pending.slice(start, start + FILING_BATCH))
      const total = batches.length
      let done = 0
      let failure = null
      const result = { filed: 0, unclear: 0 }
      api.progress(done, total, 'filing')
      const worker = async () => {
        while (batches.length) {
          api.signal.throwIfAborted()
          const batch = batches.shift()
          try {
            for (const [at, said] of await askAbout(batch, known, api.signal)) {
              // Filed by the learner, or deleted, while the model was at it.
              const kept = await store.updateJson(pathOf(batch[at]), null, value => {
                if (!value) throw gone()
                return unfiled(value) ? fileAs(value, said) : value
              }).catch(error => (error?.code === 'not-found' ? null : Promise.reject(error)))
              if (kept) result[kept.filing?.subject ? 'filed' : 'unclear'] += 1
            }
          } catch (error) {
            if (api.signal.aborted) throw error
            failure ??= error
          }
          done += 1
          api.progress(done, total, 'filing')
        }
      }
      await Promise.all(Array.from({ length: Math.min(WORKERS, total) }, worker))
      if (failure && !result.filed && !result.unclear) throw failure
      return { ...result, left: pending.length - result.filed - result.unclear }
    }, { key: JOB_KEY })
  }

  // What the learner set by hand, checked: null for none, else one of the
  // app's or a name of theirs, spelled as they spelled it before.
  async function choice({ subject, genre }) {
    const set = {}
    if (subject !== undefined) {
      const name = subject === null ? null : cleanSubject(subject)
      if (subject !== null && !name) throw new TutorError('subject-name', 'Give the subject a name')
      set.subject = isOwnSubject(name) ? (await own()).find(known => known.toLowerCase() === name.toLowerCase()) ?? name : name
    }
    if (genre !== undefined) {
      set.genre = genre === null ? null : cleanGenre(genre)
      if (genre !== null && !set.genre) throw new TutorError('invalid', 'Unknown genre')
    }
    return set
  }

  async function setMaterial({ id, subject, genre }) {
    const set = await choice({ subject, genre })
    return {
      material: await store.updateJson(store.paths.material(id), null, value => {
        if (!value) throw gone()
        return fileByLearner(value, set)
      }),
    }
  }

  // Not a change to the course itself: its place among the courses, by when
  // they last changed, stays.
  async function setCourse({ courseId, subject }) {
    const set = await choice({ subject })
    const course = await store.updateJson(store.paths.course(courseId), null, value => {
      if (!value) throw gone()
      return fileByLearner(value, set)
    })
    return { courseId, filing: course.filing }
  }

  return Object.freeze({ own: () => own(), choice, state, fileAll, setMaterial, setCourse })
}
