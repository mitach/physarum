import type { Agent, Card, Job, Pane, SavedState } from './types'

const key = (path: string) => path.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()

/** What a window had saved, after nothing in it runs any more. */
export function atRest(saved: Partial<SavedState> & { job?: Job | null }, leadNote: string): { cards: Card[]; jobs: Job[] } {
  // Until version 0.12 there was only one job.
  const jobs = (saved.jobs ?? (saved.job ? [saved.job] : [])).map((j): Job => {
    const job = { ...j, asks: j.asks.map((a) => ({ ...a, job: j.id })), combined: j.combined === 'running' ? undefined : j.combined }
    if (job.state === 'paused' || job.state === 'ready') return job
    const held = (saved.cards ?? []).filter((c) => c.job === job.id && !c.lead && c.stage === 'working').map((c) => c.id)
    return { ...job, state: 'paused', before: job.state, why: 'closed', away: undefined, held: [...new Set([...job.held, ...held])], rest: {} }
  })
  const cards = (saved.cards ?? []).map((c): Card => ({
    ...c,
    stage: c.stage === 'working' ? 'waiting' : c.stage,
    // Version 0.5 only saved whether it was unsent. Until version 0.12, a task that was too long
    // stayed unsent for good, even after the lead had told its agent what to do.
    unsent: !saved.jobs && c.job && c.history?.some((h) => h.note === leadNote) ? undefined : c.unsent && (typeof c.unsent === 'string' ? c.unsent : c.text),
    check: c.check?.state === 'running' ? undefined : c.check,
    aiReview: c.aiReview?.state === 'running' ? undefined : c.aiReview
  }))
  return { cards, jobs }
}

/** Projects that have a lead both here and there. Only one of the two can go on. */
export const bothLead = (mine: Pick<SavedState, 'jobs'>, theirs: Partial<SavedState> & { job?: Job | null }): string[] =>
  (theirs.jobs ?? (theirs.job ? [theirs.job] : [])).filter((j) => mine.jobs.some((x) => x.id !== j.id && key(x.cwd) === key(j.cwd))).map((j) => j.cwd)

/** Put what another window had into this one. What this one says about the same thing counts.
 *  `from` and `to` are the folders of the two windows, for the files of tasks. */
export function join(mine: SavedState, theirs: Partial<SavedState>, name: string, from: string, to: string): Partial<SavedState> {
  const renamed = new Map<string, string>()
  const agents: Agent[] = [...mine.agents]
  for (const a of theirs.agents ?? []) {
    const same = agents.find((x) => x.command === a.command && x.name === a.name) ?? agents.find((x) => x.id === a.id && x.command === a.command)
    if (same) renamed.set(a.id, same.id)
    // The same agent with other flags is another agent.
    else if (agents.some((x) => x.id === a.id)) {
      const id = `${a.id}-${name}`
      renamed.set(a.id, id)
      agents.push({ ...a, id, name: `${a.name} (${name})` })
    } else agents.push(a)
  }
  const agent = <T extends string | undefined>(id: T): T => (id && renamed.has(id) ? (renamed.get(id) as T) : id)
  const path = <T extends string | undefined>(file: T): T => (file && key(file).startsWith(`${key(from)}\\attachments\\`) ? (`${to.replace(/[\\/]+$/, '')}${file.slice(from.replace(/[\\/]+$/, '').length)}` as T) : file)
  const pane = (p: Pane): Pane => ({ ...p, agentId: agent(p.agentId), ...(p.filesDir && { filesDir: path(p.filesDir) }) })
  const fresh = <T extends { id: string }>(have: T[], list: T[] = []) => list.filter((x) => !have.some((h) => h.id === x.id))

  return {
    agents,
    workspaces: [...mine.workspaces, ...fresh(mine.workspaces, theirs.workspaces).map((w) => ({ ...w, panes: Object.fromEntries(Object.entries(w.panes).map(([id, p]) => [id, pane(p)])) }))],
    cards: [...mine.cards, ...fresh(mine.cards, theirs.cards).map((c) => ({ ...c, ...(c.agentId && { agentId: agent(c.agentId) }), ...(c.pane && { pane: pane(c.pane) }), ...(c.files && { files: c.files.map(path) }) }))],
    jobs: [...mine.jobs, ...fresh(mine.jobs, theirs.jobs).map((j) => ({ ...j, worker: agent(j.worker) }))],
    presets: [...mine.presets, ...fresh(mine.presets, theirs.presets)],
    chores: [...mine.chores, ...fresh(mine.chores, theirs.chores).map((c) => ({ ...c, ...(c.agentId && { agentId: agent(c.agentId) }) }))],
    roles: [...mine.roles, ...fresh(mine.roles, theirs.roles).map((r) => ({ ...r, ...(r.agentId && { agentId: agent(r.agentId) }) }))],
    templates: [...mine.templates, ...fresh(mine.templates, theirs.templates).filter((t) => !mine.templates.some((x) => x.name === t.name))],
    checks: { ...theirs.checks, ...mine.checks },
    doneMeans: { ...theirs.doneMeans, ...mine.doneMeans },
    lessons: { ...theirs.lessons, ...mine.lessons },
    recentDirs: [...mine.recentDirs, ...(theirs.recentDirs ?? []).filter((d) => !mine.recentDirs.some((x) => key(x) === key(d)))].slice(0, 12)
  }
}
