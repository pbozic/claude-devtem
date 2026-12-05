// devteam-mods: the factory at a glance above the prompt, and a replay of each agent's edits.
// Reads the project's own files through $.fs (no process, no model call): it costs no tokens.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AgentRec, EditRec, Status, View } from '../types'

const PANE = 'devteam-replay'
const status = atom({ plugin: 'devteam-mods', key: 'status' } as const, null, { shape: 'status-1' })
const edits = atom({ plugin: 'devteam-mods', key: 'edits' } as const, [], { shape: 'edits-1' })
const agents = atom({ plugin: 'devteam-mods', key: 'agents' } as const, {}, { shape: 'agents-1' })
const view = atom({ plugin: 'devteam-mods', key: 'view' } as const, { group: null, index: 0 } as View)
const hidden = atom({ plugin: 'devteam-mods', key: 'hidden' } as const, false)

const CAP = 4000
const cut = (s: string) => (s.length > CAP ? `${s.slice(0, CAP)}\n… (${s.length - CAP} more characters)` : s)

// Backlog.md front matter: just the scalar keys the band needs.
function front(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const o: Record<string, string> = {}
  for (const l of (m?.[1] ?? '').split(/\r?\n/)) {
    const kv = l.match(/^([\w-]+):\s*(.*)$/)
    const k = kv?.[1]
    if (k) o[k] = (kv?.[2] ?? '').trim().replace(/^['"]|['"]$/g, '')
  }
  return o
}

// The few lines that changed: common head and tail trimmed, one line of context each side.
function diff(a: string, b: string): { sign: string; text: string }[] {
  const x = a.split(/\r?\n/)
  const y = b.split(/\r?\n/)
  let head = 0
  while (head < x.length && head < y.length && x[head] === y[head]) head++
  let tail = 0
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++
  const out: { sign: string; text: string }[] = []
  if (head > 0) out.push({ sign: ' ', text: x[head - 1] ?? '' })
  for (const l of x.slice(head, x.length - tail)) out.push({ sign: '-', text: l })
  for (const l of y.slice(head, y.length - tail)) out.push({ sign: '+', text: l })
  if (tail > 0) out.push({ sign: ' ', text: x[x.length - tail] ?? '' })
  return out
}

let root = ''
let last = 0

async function text($: EngineInterface, path: string): Promise<string> {
  try {
    return (await $.fs.read(`${root}/${path}`)) as string
  } catch {
    return ''
  }
}
async function list($: EngineInterface, path: string): Promise<{ name: string; kind: string }[]> {
  try {
    return (await $.fs.list(`${root}/${path}`)) as { name: string; kind: string }[]
  } catch {
    return []
  }
}

// The factory's state, from CLAUDE(.local).md, backlog/, .devteam/ and docs/decisions/.
async function refresh($: EngineInterface, force = false): Promise<void> {
  const now = await $.clock.now()
  if (!root || (!force && now - last < 3000)) return
  last = now
  const md = `${await text($, 'CLAUDE.md')}\n${await text($, 'CLAUDE.local.md')}`
  if (!/^## Dev team/m.test(md)) {
    await update($, status, () => null)
    return
  }
  const field = (k: string) => md.match(new RegExp(`^- ${k}:[ \\t]*(\\S+)`, 'mi'))?.[1] ?? ''
  const tasks: { id: string; status: string }[] = []
  for (const f of (await list($, 'backlog/tasks')).filter(x => x.kind === 'file' && x.name.endsWith('.md'))) {
    const o = front(await text($, `backlog/tasks/${f.name}`))
    if (o.id) tasks.push({ id: o.id, status: (o.status ?? '').toLowerCase() })
  }
  const review: { id: string; state: string }[] = []
  for (const t of tasks.filter(x => x.status === 'in review')) {
    const dir = `.devteam/reviews/${t.id.toLowerCase()}`
    let plan: any = null
    try {
      plan = JSON.parse(await text($, `${dir}/plan.json`))
    } catch {}
    if (!plan) review.push({ id: t.id, state: 'not reviewed' })
    else if (plan.gate && plan.gate.ok === false) review.push({ id: t.id, state: 'gate failed' })
    else {
      let pending = 0
      let changes = 0
      for (const l of plan.lenses ?? []) {
        const v = await text($, `${dir}/${l.lens}.verdict.md`)
        if (!v) pending++
        else if (/\[(blocker|major)\]/i.test(v)) changes++
      }
      review.push({ id: t.id, state: pending ? `${pending} reviewing` : changes ? 'fixes' : 'approved' })
    }
  }
  let proposed = 0
  for (const f of (await list($, 'docs/decisions')).filter(x => /^\d{3,4}-.*\.md$/.test(x.name)))
    if (/^status:\s*proposed/m.test(await text($, `docs/decisions/${f.name}`))) proposed++
  let debt: number | null = null
  try {
    debt = JSON.parse(await text($, '.devteam/own.json')).debt?.items?.length ?? null
  } catch {}
  const s: Status = {
    mode: field('Mode') || 'lean',
    team: /^(yes|on|true)/i.test(field('Team')),
    building: tasks.filter(x => x.status === 'in progress').map(x => x.id),
    review,
    proposed,
    debt,
    red: Boolean(await text($, '.devteam/red.json')),
    at: now,
  }
  await update($, status, () => s)
}

function rel(p: string): string {
  const n = p.replace(/\\/g, '/')
  const r = root.replace(/\\/g, '/')
  return (n.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? n.slice(r.length + 1) : n).replace(/^\.claude\/worktrees\/[^/]+\//, '')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    root = e.cwd
    await $.command.register({ name: 'task-replay', description: "Step through an agent's edits, task by task (devteam)" })
    await $.command.register({ name: 'devteam-band', description: 'Show or hide the devteam band above the prompt' })
    await refresh($, true)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    await refresh($)
    return next(e)
  })

  // Who did what: an agent's report names its task ("TASK: TASK-6").
  // Observing only: nothing here may block a report or a tool call, so every bit of the mod's own work is caught.
  on('agent.report', async ($, e, next) => {
    try {
      const task = e.text.match(/TASK:\s*([A-Za-z]+-[\d.]+)/)?.[1] ?? e.text.match(/\b(TASK-[\d.]+)/i)?.[1] ?? null
      const rec: AgentRec = { type: e.subagentType, task }
      await update($, agents, all => ({ ...all, [e.agentId]: rec }))
      await refresh($, true)
    } catch {}
    return next(e)
  })

  // Record every edit, the main loop's and each subagent's, for the replay.
  on('tool.call', async ($, e, next) => {
    if (e.tool === 'Bash') {
      const ran = await next(e)
      try {
        if (/\.mjs\b|backlog\s/.test(e.command)) await refresh($, true)
      } catch {}
      return ran
    }
    if (e.tool !== 'Edit' && e.tool !== 'Write') return next(e)
    let before = ''
    try {
      before = e.tool === 'Write' ? ((await $.fs.read(e.file_path)) as string) : e.old_string
    } catch {}
    const ran = await next(e)
    try {
      const rec: EditRec = {
        at: await $.clock.now(),
        agent: e.agentId ?? 'main',
        file: rel(e.file_path),
        tool: e.tool,
        old: cut(before),
        new: cut(e.tool === 'Write' ? e.content : e.new_string),
      }
      await update($, edits, l => [...l, rec].slice(-400))
    } catch {}
    return ran
  })

  on('command.run', { command: 'devteam-band' }, async $ => {
    const now = await update($, hidden, h => !h)
    return { text: now ? 'devteam band hidden (/devteam-band shows it).' : 'devteam band shown.' }
  })

  on('command.run', { command: 'task-replay' }, async ($, e) => {
    const want = e.args.trim().toUpperCase()
    const all = await read($, agents)
    const hit = want ? Object.entries(all).find(([, a]) => a.task?.toUpperCase() === want)?.[0] : undefined
    await update($, view, () => ({ group: hit ?? null, index: 0 }))
    await $.ui.open({ id: PANE, title: 'Task replay' })
    return { text: hit ? `Replaying ${want}.` : want ? `No recorded edits for ${want} in this session; pick a group.` : 'Task replay opened.' }
  })

  // The band: one row, only in a devteam project.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, status)
    if (!s || e.props.hasSurvey || (await read($, hidden))) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    let pct: number | undefined
    try {
      pct = (await $.session.usage()).context.percent
    } catch {}
    const rev = s.review.map(r => `${r.id} ${r.state}`).join(', ')
    return (
      <Box>
        <Text color="claude" bold>devteam</Text>
        <Text dimColor> {s.mode}{s.team ? ' team' : ''}</Text>
        {s.red && <Text color="error" bold> RED BASE</Text>}
        {s.building.length > 0 && <Text> · building {s.building.join(', ')}</Text>}
        {rev && <Text color={s.review.some(r => r.state === 'approved') ? 'success' : s.review.some(r => /fail|fixes/.test(r.state)) ? 'warning' : 'text'}> · review {rev}</Text>}
        {s.proposed > 0 && <Text color="permission"> · decide {s.proposed}</Text>}
        {s.debt !== null && s.debt > 0 && <Text dimColor> · debt {s.debt}</Text>}
        {pct !== undefined && <Text color={pct >= 80 ? 'warning' : 'subtle'}> · ctx {Math.round(pct)}%</Text>}
        {pct !== undefined && pct >= 40 && (s.building.length === 0 && !s.review.some(r => /reviewing|fixes|fail/.test(r.state))
          ? <Text color="warning"> · batch idle: /clear → continue</Text>
          : pct >= 75 ? <Text color="warning"> · fresh session after this batch</Text> : null)}
        <Text> </Text>
        <Button key="replay" label="Replay" onPress={async () => { await update($, view, () => ({ group: null, index: 0 })); await $.ui.open({ id: PANE, title: 'Task replay' }) }} />
        <Button key="hide" label="Hide" onPress={() => update($, hidden, () => true)} />
      </Box>
    )
  })

  // The replay pane: pick a group (an agent's task, or your own session), then step through its edits.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const all = await read($, edits)
    const who = await read($, agents)
    const v = await read($, view)
    const name = (g: string) => (g === 'main' ? 'this session' : `${who[g]?.task ?? g.slice(0, 8)} @${who[g]?.type ?? 'agent'}`)
    const groups = [...new Set(all.map(x => x.agent))]
    if (!all.length) return <Text dimColor>No edits recorded yet in this session.</Text>
    if (!v.group || !groups.includes(v.group))
      return (
        <Box flexDirection="column">
          <Text bold>Whose edits?</Text>
          {groups.map(g => (
            <Button key={g} onPress={() => update($, view, () => ({ group: g, index: 0 }))}>
              {name(g)} <Text dimColor>{all.filter(x => x.agent === g).length} edit(s)</Text>
            </Button>
          ))}
        </Box>
      )
    const mine = all.filter(x => x.agent === v.group)
    const i = Math.min(v.index, mine.length - 1)
    const one = mine[i]
    if (!one) return <Text dimColor>No edits in this group.</Text>
    const lines = diff(one.old, one.new)
    const room = Math.max(4, (e.viewport?.rows ?? 30) - 8)
    const step = (d: number) => update($, view, cur => ({ ...cur, index: Math.max(0, Math.min(mine.length - 1, cur.index + d)) }))
    const markRead = async () => {
      const files = [...new Set(mine.map(x => x.file))]
      const task = who[v.group as string]?.task
      const prev = await text($, '.devteam/understanding.jsonl')
      const line = JSON.stringify({ at: new Date(await $.clock.now()).toISOString(), kind: 'read', what: [task ?? name(v.group as string)], paths: files })
      await $.fs.write(`${root}/.devteam/understanding.jsonl`, `${prev}${prev && !prev.endsWith('\n') ? '\n' : ''}${line}\n`)
      $.ui.toast(`Marked as read: ${files.length} file(s)${task ? ` of ${task}` : ''}. Next: "quiz ${task ?? 'it'}"`)
    }
    return (
      <Box flexDirection="column">
        <Text bold>
          {name(v.group)} · edit {i + 1}/{mine.length} · <Text color="suggestion">{one.file}</Text> <Text dimColor>({one.tool})</Text>
        </Text>
        {lines.slice(0, room).map(l => (
          <Text color={l.sign === '-' ? 'diffRemoved' : l.sign === '+' ? 'diffAdded' : 'subtle'} wrap="truncate-end">
            {l.sign} {l.text}
          </Text>
        ))}
        {lines.length > room && <Text dimColor>… {lines.length - room} more line(s)</Text>}
        <Box>
          <Button key="prev" label="Prev" hotkey="p" onPress={() => step(-1)} />
          <Button key="next" label="Next" hotkey="n" onPress={() => step(1)} />
          <Button key="back" label="Groups" hotkey="g" onPress={() => update($, view, () => ({ group: null, index: 0 }))} />
          <Button key="read" label="Mark read" hotkey="r" variant="primary" onPress={markRead} />
        </Box>
      </Box>
    )
  })
}
