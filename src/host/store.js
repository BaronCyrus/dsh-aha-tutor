// Local JSON storage under $DSH_HOME/aha-tutor. Every path is built from a
// validated id, never from user text, so names stay legal on Windows and
// macOS and nothing can escape the data directory. Writes are atomic
// (temp file + rename) and serialized per file; Windows renames that fail
// while an indexer or antivirus holds the target are retried.

import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { assertId } from '../core/ids.js'

export const DATA_DIR_NAME = 'aha-tutor'
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])

export function resolveDshHome(env = process.env) {
  return typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME : join(homedir(), '.dsh')
}

export function resolveProjectsRoot(env = process.env) {
  return join(homedir(), 'AhaTutor', 'projects')
}

const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms) })

async function renameWithRetry(from, to, attempts = 8) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!RETRYABLE.has(error?.code) || attempt >= attempts) throw error
      await sleep(15 * 2 ** attempt)
    }
  }
}

export async function writeFileAtomic(path, data) {
  const temp = `${path}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.tmp`
  await writeFile(temp, data)
  try {
    await renameWithRetry(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => undefined)
    throw error
  }
}

export function createStore({ root }) {
  if (typeof root !== 'string' || !root) throw new TypeError('store root is required')
  const queues = new Map()

  // Serialize every write to the same file; reads see completed writes.
  const exclusive = (path, task) => {
    const previous = queues.get(path) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(task)
    const tail = run.catch(() => undefined)
    queues.set(path, tail)
    tail.then(() => { if (queues.get(path) === tail) queues.delete(path) })
    return run
  }

  const paths = {
    root,
    courses: () => join(root, 'courses'),
    courseDir: id => join(root, 'courses', assertId(id, 'crs')),
    course: id => join(paths.courseDir(id), 'course.json'),
    progress: id => join(paths.courseDir(id), 'progress.json'),
    // The questions the learner got wrong, with a copy of each (see core/mistakes.js).
    mistakes: id => join(paths.courseDir(id), 'mistakes.json'),
    intake: id => join(paths.courseDir(id), 'intake.json'),
    proposal: id => join(paths.courseDir(id), 'proposal.json'),
    // Taking the course on to a new goal, while that is under way, and the
    // course as it was before the last time (see host/upgrade.js).
    upgrade: id => join(paths.courseDir(id), 'upgrade.json'),
    beforeUpgrade: id => join(paths.courseDir(id), 'before-upgrade.json'),
    // The whole-course deck of versions before 1.10; decks are per unit now.
    cards: id => join(paths.courseDir(id), 'cards.json'),
    unitCardsDir: id => join(paths.courseDir(id), 'cards'),
    unitCards: (id, unitId) => join(paths.courseDir(id), 'cards', `${assertId(unitId, 'unt')}.json`),
    boardsDir: id => join(paths.courseDir(id), 'boards'),
    practiceDir: id => join(paths.courseDir(id), 'practice'),
    sheetsDir: id => join(paths.courseDir(id), 'sheets'),
    board: (id, lessonId) => join(paths.courseDir(id), 'boards', `${assertId(lessonId, 'les')}.json`),
    practice: (id, lessonId) => join(paths.courseDir(id), 'practice', `${assertId(lessonId, 'les')}.json`),
    asidesDir: id => join(paths.courseDir(id), 'asides'),
    handoutsDir: id => join(paths.courseDir(id), 'handouts'),
    quizzesDir: id => join(paths.courseDir(id), 'quizzes'),
    drillsDir: id => join(paths.courseDir(id), 'drills'),
    asides: (id, lessonId) => join(paths.courseDir(id), 'asides', `${assertId(lessonId, 'les')}.json`),
    sheet: (id, unitId) => join(paths.courseDir(id), 'sheets', `${assertId(unitId, 'unt')}.json`),
    handout: (id, lessonId) => join(paths.courseDir(id), 'handouts', `${assertId(lessonId, 'les')}.json`),
    unitQuiz: (id, unitId) => join(paths.courseDir(id), 'quizzes', `${assertId(unitId, 'unt')}.json`),
    // The latest set of questions on one concept (「练这个知识点」).
    drill: (id, conceptId) => join(paths.courseDir(id), 'drills', `${assertId(conceptId, 'cpt')}.json`),
    materials: () => join(root, 'materials'),
    // The library's folders (names by id); a material names its own.
    folders: () => join(root, 'folders.json'),
    // The learner's methods (host/methods.js).
    methods: () => join(root, 'methods.json'),
    // The parts of courses used as materials (host/course-material.js).
    courseCuts: () => join(root, 'course-cuts.json'),
    materialDir: id => join(root, 'materials', assertId(id, 'mat')),
    material: id => join(paths.materialDir(id), 'meta.json'),
    materialChunks: id => join(paths.materialDir(id), 'chunks.json'),
    materialBlob: id => join(paths.materialDir(id), 'original.bin'),
    // Pictures pasted into a question (即时答疑), kept with its thread, not
    // in the library (see host/pictures.js).
    pictures: () => join(root, 'pictures'),
    pictureDir: id => join(root, 'pictures', assertId(id, 'pic')),
    picture: id => join(paths.pictureDir(id), 'meta.json'),
    pictureBlob: id => join(paths.pictureDir(id), 'original.bin'),
    collection: kind => join(root, assertKind(kind)),
    item: (kind, id) => join(root, assertKind(kind), `${assertId(id, KIND_PREFIX[kind])}.json`),
    // Exam prep (see host/exams.js): an exam's requirements and paper
    // structure, its mock papers, the learner's attempt at each, and the
    // mistake book of an exam without a course.
    exams: () => join(root, 'exams'),
    examDir: id => join(root, 'exams', assertId(id, 'exm')),
    exam: id => join(paths.examDir(id), 'exam.json'),
    examProposal: id => join(paths.examDir(id), 'proposal.json'),
    examPapers: id => join(paths.examDir(id), 'papers'),
    examPaper: (id, paperId) => join(paths.examDir(id), 'papers', `${assertId(paperId, 'ppr')}.json`),
    examAttempts: id => join(paths.examDir(id), 'attempts'),
    examAttempt: (id, paperId) => join(paths.examDir(id), 'attempts', `${assertId(paperId, 'ppr')}.json`),
    examMistakes: id => join(paths.examDir(id), 'mistakes.json'),
    // The papers the learner wants to be able to do (host/test-papers.js):
    // their questions, pictures of their pages with the text lying on them,
    // and the variants written of a question.
    testPapers: () => join(root, 'testpapers'),
    testPaperDir: id => join(root, 'testpapers', assertId(id, 'epr')),
    testPaper: id => join(paths.testPaperDir(id), 'paper.json'),
    // What each part of it was read as, so that one nobody could read can be
    // read again alone.
    testPaperReading: id => join(paths.testPaperDir(id), 'reading.json'),
    testPaperPage: (id, n) => join(paths.testPaperDir(id), 'pages', `p${pageNumber(n)}.jpg`),
    testPaperLines: (id, n) => join(paths.testPaperDir(id), 'pages', `p${pageNumber(n)}.json`),
    testPaperVariants: (id, questionId) => join(paths.testPaperDir(id), 'variants', `${assertId(questionId, 'qst')}.json`),
    profile: () => join(root, 'profile.json'),
    plan: () => join(root, 'plan.json'),
    prefs: () => join(root, 'prefs.json'),
    ttsCache: () => join(root, 'tts-cache'),
  }

  async function readJson(path, fallback = null) {
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      if (error?.code === 'ENOENT') return fallback
      if (error instanceof SyntaxError) return fallback
      throw error
    }
  }

  // Read once what is under way with the file is done, a removal too.
  const readSettled = (path, fallback = null) => exclusive(path, () => readJson(path, fallback))

  function writeJson(path, value) {
    return exclusive(path, async () => {
      await mkdir(join(path, '..'), { recursive: true })
      await writeFileAtomic(path, `${JSON.stringify(value, null, 1)}\n`)
      return value
    })
  }

  // Read-modify-write under the file's lock.
  function updateJson(path, fallback, mutate) {
    return exclusive(path, async () => {
      const current = await readJson(path, fallback)
      const next = (await mutate(current)) ?? current
      await mkdir(join(path, '..'), { recursive: true })
      await writeFileAtomic(path, `${JSON.stringify(next, null, 1)}\n`)
      return next
    })
  }

  function writeBlob(path, data) {
    return exclusive(path, async () => {
      await mkdir(join(path, '..'), { recursive: true })
      await writeFileAtomic(path, data)
    })
  }

  async function readBlob(path) {
    try {
      return await readFile(path)
    } catch (error) {
      if (error?.code === 'ENOENT') return null
      throw error
    }
  }

  // The size of a file; 0 when there is none.
  async function blobSize(path) {
    try {
      return (await stat(path)).size
    } catch (error) {
      if (error?.code === 'ENOENT') return 0
      throw error
    }
  }

  // The bytes [from, to) of a file, fewer at its end; null when there is
  // none. A book of 200 MB is never read whole to show one page.
  async function readBlobPart(path, from, to) {
    let file
    try {
      file = await open(path)
    } catch (error) {
      if (error?.code === 'ENOENT') return null
      throw error
    }
    try {
      const data = Buffer.alloc(Math.max(0, Math.min(to, (await file.stat()).size) - from))
      let size = 0
      while (size < data.length) {
        const { bytesRead } = await file.read(data, size, data.length - size, from + size)
        if (!bytesRead) break
        size += bytesRead
      }
      return data.subarray(0, size)
    } finally {
      await file.close()
    }
  }

  async function removeDir(path) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await rm(path, { recursive: true, force: true })
        return
      } catch (error) {
        if (!RETRYABLE.has(error?.code) || attempt >= 6) throw error
        await sleep(30 * 2 ** attempt)
      }
    }
  }

  async function listIds(dir, prefix) {
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      return entries
        .map(entry => (entry.isDirectory() ? entry.name : entry.name.replace(/\.json$/u, '')))
        .filter(name => name.startsWith(`${prefix}_`) && /^[a-z]{2,6}_[a-z0-9]{6,40}$/u.test(name))
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
  }

  // The JSON files of a folder copied into another one, which nobody reads
  // yet. Without the folder there is nothing to copy.
  async function copyFiles(from, to) {
    let names
    try {
      names = (await readdir(from)).filter(name => name.endsWith('.json'))
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    if (names.length) await mkdir(to, { recursive: true })
    for (const name of names) await copyFile(join(from, name), join(to, name))
  }

  async function exists(path) {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }

  // Deleting one file waits for a reader to let go of it, as for a folder.
  const removeFile = path => exclusive(path, () => removeDir(path))

  return Object.freeze({ paths, readJson, readSettled, writeJson, updateJson, writeBlob, readBlob, readBlobPart, blobSize, removeFile, removeDir, copyFiles, listIds, exists })
}

// Standalone collections (not tied to one course).
export const KIND_PREFIX = Object.freeze({
  assist: 'thd',
  shorts: 'sht',
  decks: 'dck',
  sheets: 'chs',
})

function pageNumber(n) {
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new TypeError('invalid page')
  return n
}

function assertKind(kind) {
  if (!Object.hasOwn(KIND_PREFIX, kind)) throw new TypeError(`unknown collection "${kind}"`)
  return kind
}
