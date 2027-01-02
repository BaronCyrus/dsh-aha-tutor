// Tools of the 「开窍 · AI 私人老师」 conversation preset. Loaded once per
// preset revision and shared by every teacher session; the work itself is
// done by the host row's services (see host/runtime.js).

import { defineTool } from '@deepseek-ai/dsh-tools'

import { orderOptions } from './core/choice-order.js'
import { normalizePractice, text } from './core/course-model.js'
import { newId } from './core/ids.js'
import { cleanMethods, methodIndex, methodsText, pickMethods } from './core/methods.js'
import { cleanSubject } from './core/subjects.js'
import { readProfile, readTeaching } from './host/context.js'
import { generateJson } from './host/generate.js'
import { detectLanguage, quizPrompt, styleNote } from './host/prompts.js'
import { versionIn } from './host/manifest.js'
import { getRuntime, noteAgentVersion } from './host/runtime.js'

noteAgentVersion(versionIn(new URL('../package.json', import.meta.url)))

export const name = 'aha-tutor-agent'
export const inject = ['tools', 'systemPrompt']

export const TOOL_GUIDE = `## Teaching tools (Aha Tutor)
- aha_whiteboard: explain a concept, solve a problem step by step, or visualize an idea on a narrated handwriting whiteboard in the side panel. Prefer it over long chat answers whenever a picture, a formula derivation or a worked example would help. After calling it, reply with at most two sentences; never repeat the board in chat.
- aha_quiz: check understanding with a few interactive questions. The learner answers them right below your reply, once it ends. Use it after explaining something important, or when the learner asks for questions on a topic. The learner's next message reports each question with their answer, the right answer when they missed it and the grading of open answers; then correct each mistake: say what they probably thought, why it fails and how to get it right (on aha_whiteboard when it needs working), and fill the gaps.
- aha_course: when the learner wants to learn a whole subject systematically, design a personal course in Aha Tutor instead of teaching everything in chat.
- aha_cheatsheet: make a printable cheat sheet before exams or at the end of a topic.
- aha_methods: the learner's own methods for solving and answering questions. Look them up before you solve, explain or mark an exam-style question, and go by the one that fits.
- aha_learner: read what Aha remembers about the learner (background, goals, weak spots, active courses) before planning or when personalizing.
You can read the files in the learner's workspace but not change them, and nothing the learner allows changes that. When they want a file changed, say so, give them the finished text to paste, and tell them that a new DSH session in Standard mode (标准模式) can edit files.
Teach for understanding: ask what the learner already knows, check often, and do not just hand over homework answers.`

// Everything the tutor may call: its own tools and the read-only ones its
// preset declares (cordis.patch.yml).
export const TUTOR_TOOLS = Object.freeze([
  'aha_whiteboard', 'aha_quiz', 'aha_course', 'aha_cheatsheet', 'aha_methods', 'aha_learner',
  'read', 'read_image', 'glob', 'grep', 'web_search', 'web_fetch', 'ask_user_question',
])

// The section of the system prompt in which DSH explains its Computer use.
const COMPUTER_USE = 'computer-use:dsh-cua'

// DSH hands some tools to every agent, whatever its preset declares: its
// Computer use, on by default since 0.3, runs any code, so a tutor said to be
// read-only could rewrite the learner's files. A preset keeps them out by
// choosing the registry its agents' tools come from, as DSH's own chat preset
// does. This one offers what is on the list of what each agent would see.
// DSH 0.2 has no such choice; Computer use is off there.
export function limitTools(ctx) {
  if (typeof ctx.tools.setRoot !== 'function') return
  const allowed = new Set(TUTOR_TOOLS)
  const sources = new Set()
  const root = {
    include(source) {
      sources.add(source)
      return () => { sources.delete(source) }
    },
    register: tool => root.include({ get: toolName => (toolName === tool.name ? tool : undefined), getAll: () => [tool] }),
    get: (toolName, agent) => (allowed.has(toolName) ? [...sources].map(source => source.get(toolName, agent)).find(Boolean) : undefined),
    getAll: agent => [...sources].flatMap(source => source.getAll(agent)).filter(tool => allowed.has(tool.name)),
  }
  try {
    ctx.tools.setRoot(root)
  } catch (error) {
    // The learner gave the preset a registry in DSH's settings: theirs stands.
    ctx.logger?.warn?.('aha-tutor could not limit the tutor to its own tools: %s', error?.message)
    return
  }
  // It is explained to every agent too, offered or not, in some 20,000
  // characters sent with every request. Emptied rather than taken out: DSH then
  // tells conversations that have had it that it no longer applies.
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembly = await next()
    return { ...assembly, sections: assembly.sections.map(section => (section.name === COMPUTER_USE ? { ...section, text: '' } : section)) }
  })
}

const TOOL_SECTION = 'aha-tutor:tools'

// What the learner set for every answer: how they want to be taught, and
// which kinds of questions they have a method of their own for. '' when they
// set nothing.
async function learnerWishes() {
  const runtime = getRuntime()
  await runtime.ready
  const [{ style }, kept] = await Promise.all([readTeaching(runtime.store), runtime.store.readJson(runtime.store.paths.methods(), null)])
  const index = methodIndex(cleanMethods(kept).methods)
  return [
    styleNote(style),
    index ? `The learner has methods of their own for these kinds of questions. When one comes up, look it up with aha_methods before you answer, then go by it: call it by its name and take its steps in their order.\n${index}` : '',
  ].filter(Boolean).join('\n\n')
}

// They go behind the guide to the tools each time DSH puts the prompt
// together, so that a change holds from the next answer on (DSH tells a
// conversation that has begun). DSH 0.2 may not ask; aha_learner and
// aha_methods still tell of them there.
function tellWishes(ctx) {
  ctx.on?.('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembly = await next()
    const wishes = await learnerWishes().catch(() => '')
    return wishes ? { ...assembly, sections: assembly.sections.map(section => (section.name === TOOL_SECTION ? { ...section, text: `${section.text}\n\n${wishes}` } : section)) } : assembly
  })
}

const MODES = ['explain', 'solve', 'visualize']
const TIMELINES = ['intensive', 'balanced', 'relaxed']

async function waitForJob(jobs, id, signal, timeoutMs = 90_000) {
  const started = Date.now()
  for (;;) {
    signal?.throwIfAborted()
    const job = jobs.get(id)
    if (!job) throw new Error('The task was lost')
    if (job.status === 'done') return job.result
    if (job.status !== 'running') throw new Error(job.error?.message ?? 'The task failed')
    if (Date.now() - started > timeoutMs) throw new Error('The task is taking longer than expected')
    await new Promise(resolve => { setTimeout(resolve, 400) })
  }
}

export function apply(ctx) {
  limitTools(ctx)
  tellWishes(ctx)
  ctx.systemPrompt.section({ name: TOOL_SECTION, order: 2950, interpolate: false, text: TOOL_GUIDE })

  ctx.tools.register(defineTool({
    name: 'aha_whiteboard',
    description: 'Teach on Aha Tutor\'s narrated whiteboard in the side panel: the tutor writes by hand, draws diagrams and charts, and speaks. Returns immediately while the board streams to the learner.',
    parameters: {
      topic: { type: 'string', required: true, description: 'Short title of what the board covers' },
      request: { type: 'string', required: true, description: 'What exactly to explain, solve or visualize, with the learner\'s context (level, what confused them, the problem statement)' },
      mode: { type: 'string', enum: MODES, description: 'explain (default), solve (step-by-step problem solving) or visualize (charts, diagrams, animations)' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        threadId: { type: 'string', required: true },
        jobId: { type: 'string', required: true },
        title: { type: 'string', required: true },
      } },
      render: (args, value) => [{ type: 'text', text: `The whiteboard "${value.title}" is now being written for the learner in the side panel (Aha thread ${value.threadId}). Keep your chat reply to one or two sentences and do not repeat its content.` }],
      presentationMeta: (args, value) => ({ kind: 'aha-tutor/board', threadId: value.threadId, jobId: value.jobId, title: value.title, mode: MODES.includes(args.mode) ? args.mode : 'explain' }),
    },
    timeoutMs: 30_000,
    async execute(args) {
      const runtime = getRuntime()
      await runtime.ready
      const threadId = newId('thd')
      const job = runtime.studio.assist({ mode: MODES.includes(args.mode) ? args.mode : 'explain', request: `${text(args.topic, 200)}\n\n${text(args.request, 3800)}`, newThreadId: threadId })
      return { threadId, jobId: job.id, title: text(args.topic, 200) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'aha_quiz',
    description: 'Show the learner a short interactive quiz (multiple choice, fill-in, numeric or short answer). The answer key is not shown to you now; the learner\'s next message reports each answer with the key.',
    parameters: {
      topic: { type: 'string', required: true, description: 'What to test, including the scope just taught' },
      count: { type: 'integer', description: 'Number of questions, 2–8 (default 4)' },
      level: { type: 'string', description: 'Difficulty or learner level, e.g. beginner, exam-level' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        count: { type: 'integer', required: true },
        items: { type: 'json', required: true },
      } },
      render: (args, value) => [{ type: 'text', text: `The learner gets ${value.count} interactive question(s) on "${args.topic}" right below your reply, once it ends:\n${value.items.map((item, index) => `${index + 1}. ${item.prompt}`).join('\n')}\nWait for the learner's results before explaining the answers.` }],
      presentationMeta: (args, value) => ({ kind: 'aha-tutor/quiz', topic: text(args.topic, 200), items: value.items }),
    },
    timeoutMs: 150_000,
    async execute(args, exec) {
      const runtime = getRuntime()
      await runtime.ready
      const count = Math.min(8, Math.max(2, Math.round(Number(args.count) || 4)))
      const topic = text(args.topic, 600)
      const language = detectLanguage(topic)
      const quiz = await generateJson(runtime.llm, {
        purpose: 'quick',
        prompt: quizPrompt({ scopeTitle: `${topic}${args.level ? ` (${text(args.level, 80)})` : ''}`, outline: '', concepts: '', language, count, learner: await readTeaching(runtime.store, { said: topic }) }),
        maxTokens: 6000,
        signal: exec.signal,
        normalize: raw => {
          const set = normalizePractice(raw, [])
          if (!set.items.length) throw new Error('no questions')
          return { items: set.items.map(orderOptions) }
        },
      })
      return { count: quiz.items.length, items: quiz.items }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'aha_course',
    description: 'Design a personal, structured course in Aha Tutor (units, lessons, practice, projects) for a learning goal. Starts the blueprint and returns at once; the learner reviews and confirms it in Aha.',
    parameters: {
      goal: { type: 'string', required: true, description: 'The learning goal with the learner\'s context: why, current level, constraints' },
      timeline: { type: 'string', enum: TIMELINES, description: 'intensive (essentials first), balanced (default) or relaxed (no deadline)' },
      weeklyMinutes: { type: 'integer', description: 'Study time per week in minutes' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { courseId: { type: 'string', required: true }, goal: { type: 'string', required: true } } },
      render: (args, value) => [{ type: 'text', text: `Started designing a course in Aha Tutor for: ${value.goal}. The learner can open it from the card below your reply to review and confirm the blueprint.` }],
      presentationMeta: (args, value) => ({ kind: 'aha-tutor/course', courseId: value.courseId, goal: value.goal }),
    },
    timeoutMs: 120_000,
    async execute(args, exec) {
      const runtime = getRuntime()
      await runtime.ready
      const goal = text(args.goal, 2000)
      const started = runtime.courses.startCraft({ goal, quick: true })
      const { courseId } = await waitForJob(runtime.jobs, started.id, exec.signal)
      runtime.courses.submitIntake({ courseId, answers: {}, timeline: TIMELINES.includes(args.timeline) ? args.timeline : 'balanced', weeklyMinutes: args.weeklyMinutes })
      return { courseId, goal }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'aha_cheatsheet',
    description: 'Make a dense, printable cheat sheet on a topic (organized by theme, with formulas and pitfalls) and save it in Aha Tutor.',
    parameters: {
      topic: { type: 'string', required: true, description: 'Topic or exam scope' },
      focus: { type: 'string', description: 'What to emphasize' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { sheetId: { type: 'string', required: true }, title: { type: 'string', required: true }, sections: { type: 'integer', required: true } } },
      render: (args, value) => [{ type: 'text', text: `Saved the cheat sheet "${value.title}" (${value.sections} sections) in Aha Tutor; the learner can open and print it from the card below your reply.` }],
      presentationMeta: (args, value) => ({ kind: 'aha-tutor/sheet', sheetId: value.sheetId, title: value.title }),
    },
    timeoutMs: 200_000,
    async execute(args, exec) {
      const runtime = getRuntime()
      await runtime.ready
      const item = await runtime.studio.makeTopicSheet({ topic: args.topic, focus: args.focus, signal: exec.signal })
      return { sheetId: item.id, title: item.title, sections: item.sheet.sections.length }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'aha_methods',
    description: 'Look up the learner\'s own methods for solving and answering questions (steps, phrases that score, traps), distilled from their materials. Call it before you solve, explain or mark an exam-style question.',
    parameters: {
      subject: { type: 'string', description: 'The school subject, e.g. history, math, 政治; leave it out when you are not sure' },
      question: { type: 'string', description: 'The question or topic at hand, to find the methods that fit' },
    },
    output: {
      schema: { type: 'string' },
      render: (args, value) => [{ type: 'text', text: value }],
    },
    timeoutMs: 15_000,
    isConcurrencySafe: () => true,
    async execute(args) {
      const runtime = getRuntime()
      const { methods } = cleanMethods(await runtime.store.readJson(runtime.store.paths.methods(), null))
      const subject = cleanSubject(args.subject)
      const found = methodsText(pickMethods(methods, { subjects: subject ? [subject] : null, query: text(args.question, 2000) }), { own: [] })
      return found ? `The learner's own methods. Go by the one that fits the question at hand, say once where they have it from, by the title its "From" line gives, and leave out the rest without a word:\n\n${found}` : 'The learner has no method of their own for this.'
    },
  }))

  ctx.tools.register(defineTool({
    name: 'aha_learner',
    description: 'Read what Aha Tutor remembers about the learner: background, goals, strengths, weak spots, how they want to be taught and active courses.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (args, value) => [{ type: 'text', text: value }],
    },
    timeoutMs: 15_000,
    isConcurrencySafe: () => true,
    async execute() {
      const runtime = getRuntime()
      const profile = await readProfile(runtime.store)
      const courses = (await runtime.courses.list()).filter(course => course.status === 'ready' && !course.archived)
      const lines = []
      if (profile.background) lines.push(`Background: ${profile.background}`)
      if (profile.goals.length) lines.push(`Goals: ${profile.goals.join('; ')}`)
      if (profile.strengths.length) lines.push(`Strengths: ${profile.strengths.join('; ')}`)
      if (profile.weaknesses.length) lines.push(`Weak spots: ${profile.weaknesses.join('; ')}`)
      if (profile.preferences?.style) lines.push(`${profile.own.style ? 'Asked to be taught this way' : 'Prefers'}: ${profile.preferences.style}`)
      for (const note of profile.notes) lines.push(`Note: ${note}`)
      // What the tutor noted in a course is about that course only.
      for (const course of courses.slice(0, 6)) {
        lines.push(`Course: ${course.title} — ${course.progress.percent}% done${course.next ? `, next: ${course.next.title}` : ''}`)
        const noted = profile.courses[course.id]
        if (!noted) continue
        if (noted.goals.length) lines.push(`  Goals in this course: ${noted.goals.join('; ')}`)
        if (noted.strengths.length) lines.push(`  Strengths in this course: ${noted.strengths.join('; ')}`)
        if (noted.weaknesses.length) lines.push(`  Weak spots in this course: ${noted.weaknesses.join('; ')}`)
        for (const note of noted.notes.slice(-3)) lines.push(`  Note in this course: ${note}`)
      }
      return lines.length ? lines.join('\n') : 'Aha Tutor does not know anything about this learner yet.'
    },
  }))
}
