import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { parse } from 'yaml'

import { apply, inject, limitTools, TOOL_GUIDE, TUTOR_TOOLS } from '../src/agent.js'
import { agentVersion, publishRuntime } from '../src/host/runtime.js'

test('the preset registers its tools with schemas DSH accepts and a guide section', async () => {
  const tools = []
  const sections = []
  apply({ tools: { register: definition => { tools.push(definition); return () => undefined } }, systemPrompt: { section: section => { sections.push(section); return () => undefined } } })
  assert.deepEqual(inject, ['tools', 'systemPrompt'])
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['aha_cheatsheet', 'aha_course', 'aha_learner', 'aha_methods', 'aha_quiz', 'aha_whiteboard'])
  assert.equal(sections[0].interpolate, false)
  assert.equal(sections[0].text, TOOL_GUIDE)

  const started = []
  const unpublish = publishRuntime({
    ready: Promise.resolve(),
    store: { readJson: async () => null, paths: { profile: () => 'profile.json' } },
    courses: { list: async () => [{ title: '线性代数', status: 'ready', archived: false, progress: { percent: 40 }, next: { title: '特征值' } }] },
    studio: { assist: request => { started.push(request); return { id: 'job_abcdefgh' } } },
    jobs: { get: () => null },
  })
  try {
    const board = tools.find(tool => tool.name === 'aha_whiteboard')
    const value = await board.execute({ topic: '特征值', request: '直观解释', mode: 'visualize' }, { signal: new AbortController().signal })
    assert.match(value.threadId, /^thd_/u)
    assert.equal(started[0].mode, 'visualize')
    assert.equal(started[0].newThreadId, value.threadId)
    assert.equal(board.output.presentationMeta({ mode: 'visualize' }, value).kind, 'aha-tutor/board')
    assert.match(board.output.render({}, value)[0].text, /side panel/u)

    const learner = tools.find(tool => tool.name === 'aha_learner')
    const summary = await learner.execute({}, { signal: new AbortController().signal })
    assert.match(summary, /线性代数 — 40% done, next: 特征值/u)
  } finally {
    unpublish()
  }
})

test('the tutor sees and can call its own tools and the read-only ones of its preset, nothing else', () => {
  // DSH hands some tools to every agent, whatever the preset declares. Its
  // Computer use (on by default since 0.3) runs any code: a tutor said to be
  // read-only could rewrite the learner's files without asking.
  const agent = { id: 'an agent' }
  const seen = ['read', 'glob', 'aha_quiz', 'cua_run_code', 'bash', 'write', 'mcp__notes__save'].map(name => ({ name }))
  const asked = []
  const roots = []
  limitTools({ tools: { setRoot: root => { roots.push(root); return () => undefined } }, on: () => undefined })
  assert.equal(roots.length, 1)
  const [root] = roots
  // DSH gives the root what each agent is registered to see.
  const removed = root.include({
    get: (name, scope) => { asked.push(scope); return seen.find(tool => tool.name === name) },
    getAll: scope => { asked.push(scope); return seen },
  })
  assert.deepEqual(root.getAll(agent).map(tool => tool.name), ['read', 'glob', 'aha_quiz'], 'what the model is told of')
  assert.equal(root.get('read', agent), seen[0])
  assert.equal(root.get('grep', agent), undefined, 'one that is not registered')
  for (const name of ['cua_run_code', 'bash', 'write', 'mcp__notes__save']) assert.equal(root.get(name, agent), undefined, `${name} cannot be called either`)
  assert.ok(asked.length > 0 && asked.every(scope => scope === agent), 'each agent is asked about by itself')
  // Tools can also be put into the root itself; the list holds for them too.
  const course = { name: 'aha_course' }
  const drop = root.register(course)
  root.register({ name: 'edit' })
  assert.equal(root.get('aha_course', agent), course)
  assert.equal(root.get('edit', agent), undefined)
  drop()
  removed()
  assert.deepEqual(root.getAll(agent), [])
})

test('the tutor is not told how to operate apps either', async () => {
  // Computer use explains itself to every agent, offered or not: most of the
  // tutor's system prompt on DSH 0.4.0-rc.1. DSH adds no section without text,
  // and tells a conversation that has had its text that it no longer applies;
  // it says nothing about a section that is simply gone.
  const handlers = new Map()
  limitTools({ tools: { setRoot: () => () => undefined }, on: (event, handler) => handlers.set(event, handler) })
  const guide = { name: 'aha-tutor:tools', order: 2950, text: TOOL_GUIDE }
  const computerUse = { name: 'computer-use:dsh-cua', order: 3000, interpolate: false, text: 'Use cua to observe and operate native applications.' }
  const assembly = { sections: [guide, computerUse], contexts: [{ name: 'cwd', text: '' }], variables: {} }
  const assembled = await handlers.get('system-prompt/assemble')(assembly, {}, async () => assembly)
  assert.deepEqual(assembled, { ...assembly, sections: [guide, { ...computerUse, text: '' }] })
  const without = { ...assembly, sections: [guide] }
  assert.deepEqual(await handlers.get('system-prompt/assemble')(without, {}, async () => without), without)
})

test('a DSH without tool registries, or a preset that has its own, keeps the tutor working', () => {
  // DSH 0.2 has no registry to choose; Computer use is off there.
  const on = () => assert.fail('nothing is taken out of the prompt when nothing is kept out of the tools')
  assert.doesNotThrow(() => limitTools({ tools: { register: () => undefined }, on }))
  // Someone who edited the preset in DSH's settings gave it a registry: DSH
  // takes one a preset, and theirs stands.
  const warnings = []
  assert.doesNotThrow(() => limitTools({ tools: { setRoot() { throw new Error('Only one root tool registry may be installed in each scope') } }, on, logger: { warn: (...line) => warnings.push(line.join(' ')) } }))
  assert.match(warnings.join('\n'), /Only one root tool registry/u)
})

test('the list of the tutor\'s tools is what its preset declares', () => {
  const NAMES = { 'dsh-tool-fs': ['read', 'read_image'], 'dsh-tool-fs-search': ['glob', 'grep'], 'dsh-tool-web': ['web_search', 'web_fetch'], 'dsh-tool-ask-user': ['ask_user_question'] }
  const rows = parse(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')).flatMap(entry => entry.insert ?? [])
  const declared = rows.find(row => row.id === 'preset-aha-tutor').config.plugins
    .filter(plugin => plugin.name.startsWith('@deepseek-ai/dsh-tool-'))
    .map(plugin => plugin.name.replace('@deepseek-ai/', ''))
  assert.deepEqual(declared.filter(name => !NAMES[name]), [], 'a tool package this test knows the tools of')
  const own = []
  apply({ tools: { register: tool => { own.push(tool.name) } }, systemPrompt: { section() {} } })
  assert.deepEqual([...TUTOR_TOOLS].sort(), [...own, ...declared.flatMap(name => NAMES[name])].sort())
})

test('the model is told where the learner finds what it made', async () => {
  // DSH shows it below the answer, once the answer is done (ui/conversation.jsx).
  const tools = new Map()
  apply({ tools: { register: tool => { tools.set(tool.name, tool) } }, systemPrompt: { section() {} } })
  const said = (name, args, value) => tools.get(name).output.render(args, value).map(part => part.text).join('')
  assert.match(said('aha_quiz', { topic: '质数' }, { count: 1, items: [{ prompt: '下列哪个是质数？' }] }), /below your reply[\s\S]*下列哪个是质数？/u)
  assert.match(said('aha_course', {}, { courseId: 'crs_1', goal: '学会几何' }), /below your reply/u)
  assert.match(said('aha_cheatsheet', {}, { sheetId: 'sht_1', title: '几何公式', sections: 4 }), /below your reply/u)
  assert.match(TOOL_GUIDE.split('\n').find(line => line.startsWith('- aha_quiz')), /below your reply/u)
})

test('the tutor\'s tools tell which version they are from, for the reminder to reopen DSH', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(agentVersion(), version)
})

test('the tutor knows that it cannot change files, and what can', () => {
  // Without this it asked the learner to grant write access, which the preset
  // does not have.
  const line = TOOL_GUIDE.split('\n').find(text => /files/u.test(text)) ?? ''
  assert.match(line, /read .* not change/u)
  assert.match(line, /Standard mode \(标准模式\)/u)
})

test('a conversation is told how the learner wants to be taught and what they have methods for, as it is by then', async () => {
  const handlers = new Map()
  const tools = new Map()
  apply({ tools: { register: tool => { tools.set(tool.name, tool) } }, systemPrompt: { section() {} }, on: (event, handler) => handlers.set(event, handler) })
  const guide = { name: 'aha-tutor:tools', order: 2950, text: TOOL_GUIDE }
  const other = { name: 'persona', order: 1, text: 'x' }
  const assemble = async () => (await handlers.get('system-prompt/assemble')({}, {}, async () => ({ sections: [other, guide], contexts: [] }))).sections
  // The host row may not be there (yet): the prompt is as it was.
  assert.deepEqual(await assemble(), [other, guide])

  const files = { 'profile.json': null, 'methods.json': null }
  const unpublish = publishRuntime({
    ready: Promise.resolve(),
    store: { readJson: async path => { if (files[path] instanceof Error) throw files[path]; return files[path] }, paths: { profile: () => 'profile.json', methods: () => 'methods.json' } },
  })
  try {
    assert.deepEqual(await assemble(), [other, guide], 'nothing set, nothing said')
    files['profile.json'] = { version: 2, preferences: { style: '先给结论' }, own: { style: true } }
    const method = (id, title, subject, on = true) => ({ id, title, when: `${title}的题`, steps: ['审题'], subject, on })
    files['methods.json'] = { methods: [method('mth_aaaaaa1', '历史四步法', 'history'), method('mth_bbbbbb2', '政治主体法', 'politics'), method('mth_cccccc3', '关掉的', 'history', false)] }
    const [first, second] = await assemble()
    assert.equal(first, other)
    assert.ok(second.text.startsWith(TOOL_GUIDE))
    assert.match(second.text, /<teaching_style>\n先给结论\n<\/teaching_style>[\s\S]*look it up with aha_methods before you answer[\s\S]*- 历史四步法 \(history\): 历史四步法的题\n- 政治主体法 \(politics\): 政治主体法的题$/u)
    const look = args => tools.get('aha_methods').execute(args)
    assert.match(await look({ subject: '历史', question: '分封制' }), /Go by the one that fits[\s\S]*\[1\] 历史四步法\nFrom: they wrote it themselves\nFor: 历史四步法的题\nSteps: \(1\) 审题$/u)
    assert.match(await look({}), /\[1\] 历史四步法[\s\S]*\[2\] 政治主体法/u)
    assert.match(await look({ subject: '数学' }), /no method of their own/u)
    files['methods.json'] = new Error('EACCES')
    assert.deepEqual(await assemble(), [other, guide], 'a file that cannot be read stops no conversation')
  } finally {
    unpublish()
  }
})
