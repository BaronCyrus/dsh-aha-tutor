// Host entry of 「开窍 · AI 私人老师」 (dsh-aha-tutor).
// Wires the tutoring services to DSH: the LLM runtime, credentials for cloud
// voices, DSH's Voice Input for spoken questions, an RPC channel and HTTP
// routes for the browser page, and a runtime handle for the teacher preset's
// tools.

import { join } from 'node:path'

import { credentialKey } from '@deepseek-ai/dsh-credentials'

import { createCourses } from './host/courses.js'
import { createExams } from './host/exams.js'
import { createExports } from './host/exports.js'
import { createFiling } from './host/filing.js'
import { createFolders } from './host/folders.js'
import { TutorError } from './host/generate.js'
import { fontRoute, materialRoute, pdfjsRoute, pictureRoute, speechRoute, ttsRoute, uploadRoute } from './host/http.js'
import { createJobs } from './host/jobs.js'
import { createLearner } from './host/learner.js'
import { createLessons } from './host/lessons.js'
import { createLlmPort } from './host/llm.js'
import { createMethods } from './host/methods.js'
import { createMerger } from './host/merge.js'
import { createMistakes } from './host/mistakes.js'
import { createOriginals } from './host/originals.js'
import { createPapers } from './host/papers.js'
import { createPluginManager } from './host/plugin-version.js'
import { createProjects } from './host/projects.js'
import { createResearch } from './host/research.js'
import { createRoutes, createRpcHandler } from './host/rpc.js'
import { publishRuntime } from './host/runtime.js'
import { createSamples } from './host/samples.js'
import { createKeyStore, createPrefs, createSettingsService } from './host/settings.js'
import { createSpeechInput } from './host/speech.js'
import { createStore, DATA_DIR_NAME, resolveDshHome } from './host/store.js'
import { createPictures } from './host/pictures.js'
import { createStudio } from './host/studio.js'
import { createPaperShelf } from './host/test-paper-shelf.js'
import { createTestPapers } from './host/test-papers.js'
import { createTts } from './host/tts.js'
import { createUpgrades } from './host/upgrade.js'

export const name = 'aha-tutor'
export const inject = ['llm']
export const CHANNEL = '/aha-tutor'

export function apply(ctx) {
  const logger = ctx.logger
  const store = createStore({ root: join(resolveDshHome(), DATA_DIR_NAME) })
  const prefs = createPrefs(store)
  const keys = createKeyStore({ getCredentials: () => ctx.get?.('credentials'), credentialKey })
  const llm = createLlmPort({
    getLlm: () => ctx.llm ?? ctx.get?.('llm'),
    getDefault: () => ctx.get?.('agentDefaultModel')?.currentSelection?.(),
    getAttachments: () => ctx.get?.('attachments'),
    prefs,
    logger,
  })
  const ready = prefs.load().catch(() => undefined).then(() => llm.refreshCapabilities().catch(() => undefined))
  ctx.on?.('llm/adapters-updated', () => { llm.refreshCapabilities().catch(() => undefined) })

  let uiLanguage = 'zh-CN'
  const jobs = createJobs({ logger })
  const mistakes = createMistakes({ store })
  // The exam service needs lessons, which need the learner: the learner
  // reaches it once it exists.
  let exams = null
  const learner = createLearner({ store, llm, logger, mistakes, examInfo: () => exams?.planInfo() ?? [], examRemoved: change => exams?.removed(change) })
  const research = createResearch({ getWeb: () => ctx.get?.('web'), llm, logger })
  const pictures = createPictures({ store, llm, jobs })
  const filing = createFiling({ store, llm, jobs, uiLanguage: () => uiLanguage })
  const courses = createCourses({ store, llm, jobs, research, mistakes, pictures, filing, learner })
  const merger = createMerger({ store, llm, jobs, courses, learner, pictures })
  const papers = createPapers({ store })
  const shelf = createPaperShelf({ store })
  const upgrades = createUpgrades({ store, llm, jobs, courses, research, learner, pictures, testPapers: shelf })
  const lessons = createLessons({ store, llm, jobs, courses, learner, mistakes, pictures, papers, testPapers: shelf, uiLanguage: () => uiLanguage })
  const testPapers = createTestPapers({ store, llm, jobs, shelf, courses, filing, mistakes, uiLanguage: () => uiLanguage })
  exams = createExams({ store, llm, jobs, courses, lessons, pictures, research, mistakes, papers, uiLanguage: () => uiLanguage })
  const exporter = createExports({ store, courses, mistakes, papers })
  const folders = createFolders({ store })
  const originals = createOriginals({ store, jobs })
  const studio = createStudio({ store, llm, jobs, uiLanguage: () => uiLanguage, folders, filing, pictures, originals })
  const methods = createMethods({ store, llm, jobs, filing, pictures, uiLanguage: () => uiLanguage })
  const projects = createProjects({ store, llm, jobs, courses })
  const samples = createSamples({ dirUrl: new URL('../samples/', import.meta.url), courses })
  const tts = createTts({ cacheDir: store.paths.ttsCache(), getSecret: provider => keys.read(provider) })
  const plugin = createPluginManager()
  const settings = createSettingsService({ prefs, keys, llmPort: llm })
  // DSH's speechToText exists only while its Voice Input bundle is enabled.
  const speechInput = createSpeechInput({ getSpeech: () => ctx.get?.('speechToText'), logger })

  async function speak({ text, provider, signal }) {
    await ready
    const current = prefs.read()
    const chosen = provider ?? current.ttsProvider
    return tts.synthesize({ provider: chosen, config: current.tts?.[chosen] ?? {}, text, rate: 1, signal })
  }

  async function info(payload) {
    if (typeof payload?.language === 'string') uiLanguage = payload.language.startsWith('zh') ? 'zh-CN' : 'en'
    const installed = await plugin.installed().catch(() => ({ version: null, updatedTo: null }))
    return { ...installed, language: uiLanguage }
  }

  const routes = {
    ...createRoutes({ courses, merger, upgrades, lessons, learner, studio, folders, filing, methods, pictures, originals, projects, jobs, settings, tts: { speak }, plugin, info, speechInput, exams, exporter, testPapers }),
    'app/info': payload => info(payload),
    'samples/list': () => samples.list(),
    'samples/import': payload => samples.importSample({ id: payload.id }),
  }
  const handler = createRpcHandler(routes, { logger })

  // Shipped Connection versions read webServer from the caller's context; register
  // with this injected context so a first hot install mounts the channel.
  ctx.inject(['connection', 'webServer'], connectionCtx => {
    const service = connectionCtx.connection
    connectionCtx.effect(
      () => (typeof service.register === 'function' ? service.register(connectionCtx, CHANNEL, handler) : service.rpc.handle(CHANNEL, handler)),
      'aha-tutor: rpc channel',
    )
  })
  ctx.inject(['connection'], connectionCtx => {
    const fetchRoutes = connectionCtx.connection?.fetch
    if (typeof fetchRoutes?.register !== 'function') return
    connectionCtx.effect(() => fetchRoutes.register(uploadRoute({ studio, pictures, originals })), 'aha-tutor: upload route')
    connectionCtx.effect(() => fetchRoutes.register(ttsRoute({ speak })), 'aha-tutor: tts route')
    connectionCtx.effect(() => fetchRoutes.register(speechRoute({ speechInput })), 'aha-tutor: speech route')
    connectionCtx.effect(() => fetchRoutes.register(fontRoute()), 'aha-tutor: font route')
    connectionCtx.effect(() => fetchRoutes.register(pictureRoute({ pictures })), 'aha-tutor: picture route')
    connectionCtx.effect(() => fetchRoutes.register(materialRoute({ originals })), 'aha-tutor: material route')
    connectionCtx.effect(() => fetchRoutes.register(pdfjsRoute()), 'aha-tutor: pdf.js route')
  })

  // Services for the teacher preset's tools (src/agent.js).
  ctx.effect(() => publishRuntime({ store, llm, jobs, courses, lessons, learner, studio, ready }), 'aha-tutor: runtime')
  ctx.effect(() => () => jobs.dispose(), 'aha-tutor: jobs')
}

export { TutorError }
