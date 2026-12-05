import { expect, test } from 'claude-code/testing'

// A tiny devteam project, served to the mod's $.fs calls.
const FILES: Record<string, string> = {
  '/p/CLAUDE.md': '# P\n\n## Dev team\n- Mode: lean\n- Profile: webapp\n',
  '/p/backlog/tasks/task-6 - Hero.md': '---\nid: TASK-6\ntitle: Hero\nstatus: In Review\n---\n',
  '/p/backlog/tasks/task-7 - Cart.md': '---\nid: TASK-7\ntitle: Cart\nstatus: In Progress\n---\n',
  '/p/.devteam/reviews/task-6/plan.json': JSON.stringify({ gate: { ok: true }, lenses: [{ lens: 'code' }, { lens: 'ui' }] }),
  '/p/.devteam/reviews/task-6/code.verdict.md': 'APPROVE\n',
  '/p/docs/decisions/0001-tokens.md': '---\nid: ADR-0001\nstatus: proposed\n---\n## Decision\nTokens only.\n',
}
const DIRS: Record<string, { name: string; kind: 'file' | 'dir' }[]> = {
  '/p/backlog/tasks': [
    { name: 'task-6 - Hero.md', kind: 'file' },
    { name: 'task-7 - Cart.md', kind: 'file' },
  ],
  '/p/docs/decisions': [{ name: '0001-tokens.md', kind: 'file' }],
}

let tick = 1_000_000
// Windows presents /p as C:\p: compare paths in one form.
const norm = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
function project(on: any, files: Record<string, string> = FILES) {
  on('clock.now', () => ({ value: (tick += 5000) }))
  on('fs.read', (_: unknown, e: { path: string }) => (norm(e.path) in files ? { value: files[norm(e.path)] } : { deny: 'ENOENT' }))
  on('fs.list', (_: unknown, e: { path: string }) => (norm(e.path) in DIRS ? { value: DIRS[norm(e.path)] } : { deny: 'ENOENT' }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: norm(e.path) in files }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 42 }, rateLimits: [] } }))
}

test('the band shows building, review state, decisions and context', async ($, on) => {
  project(on)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'devteam-mods', component: 'AbovePrompt', props: { hasSurvey: false }, surface: 'terminal' } as any)
  expect((await ui.find({ type: 'Text', text: /building TASK-7/ }))?.text).toContain('TASK-7')
  expect((await ui.find({ type: 'Text', text: /review/ }))?.text).toContain('TASK-6 1 reviewing')
  expect((await ui.find({ type: 'Text', text: /decide/ }))?.text).toContain('decide 1')
  expect((await ui.find({ type: 'Text', text: /ctx/ }))?.text).toContain('42%')
  await ui.unmount()
})

test('no band outside a devteam project', async ($, on) => {
  on('clock.now', () => ({ value: (tick += 5000) }))
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('fs.list', () => ({ deny: 'ENOENT' }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/elsewhere', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'devteam-mods', component: 'AbovePrompt', props: { hasSurvey: false }, surface: 'terminal' } as any)
  expect(await ui.find({ type: 'Text', text: /devteam/ })).toBeUndefined()
  await ui.unmount()
})

test('an agent edit is replayed as a diff, grouped by its task', async ($, on) => {
  project(on)
  on('tool.call', () => ({ result: {} }))
  on('agent.report', (_: unknown, e: { text: string }) => ({ text: e.text }))
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: '/p/.claude/worktrees/w1/src/a.css', old_string: '.a{padding:24px}', new_string: '.a{padding:$4}', agentId: 'ag1' } as any)
  await $.agent.report({ agentId: 'ag1', subagentType: 'devteam:frontend-dev', status: 'completed', text: 'STATUS: done\nTASK: TASK-6' } as any)
  const ui = await $.ui.mount({ plugin: 'devteam-mods', component: 'Pane', requestId: 'devteam-replay', props: { title: 'Task replay', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }, surface: 'terminal' } as any)
  const group = await ui.find({ type: 'Button', text: /TASK-6/ })
  expect(group?.text).toContain('@devteam:frontend-dev')
  await ui.press(group as any)
  expect((await ui.find({ type: 'Text', text: /src\/a\.css/ }))?.text).toContain('src/a.css')
  expect((await ui.find({ type: 'Text', text: /^\+ / }))?.text).toBe('+ .a{padding:$4}')
  expect((await ui.find({ type: 'Text', text: /^- / }))?.text).toBe('- .a{padding:24px}')
  await ui.unmount()
})

test('an idle batch with a full context suggests a fresh coordinator', async ($, on) => {
  project(on, { ...FILES, '/p/backlog/tasks/task-7 - Cart.md': '---\nid: TASK-7\ntitle: Cart\nstatus: Done\n---\n', '/p/.devteam/reviews/task-6/ui.verdict.md': 'APPROVE\n' })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'devteam-mods', component: 'AbovePrompt', props: { hasSurvey: false }, surface: 'terminal' } as any)
  expect((await ui.find({ type: 'Text', text: /batch idle/ }))?.text).toContain('/clear')
  await ui.unmount()
})
