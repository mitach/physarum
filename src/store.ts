import { create } from 'zustand'
import { api } from './api'
import type { Plan } from './plan'
import { follow, forgetWorktree, moveCard, promptFor, remember, retire, sameProject, stamp, uniqueProjects } from './cards'
import type { Agent, AgentEvent, Card, Conflict, Job, Pane, PhoneLink, Preset, SavedState, Shell, Stage, Template, Tree, Workspace, Worktree } from './types'
import type { OpenMenu } from './components/Menu'
import { atRest, bothLead, join } from './joining'
import { DEFAULT_ROLES } from './roles'
import { applyTheme } from './themes'
import { LEAD_NOTE } from './trouble'
import { putBack, rejoin } from './undo'
import { grid, ids, insert, move, neighbor, remove, resize, swap, type Edge } from './layout'

/** attention: finished, or asking for something, while you were elsewhere. */
export type Status = 'working' | 'quiet' | 'attention' | 'exited'
export type Dialog = 'launcher' | 'palette' | 'settings' | 'shortcuts' | 'worktrees' | 'task' | 'review' | 'checks' | 'templates' | 'plan' | 'night' | 'job' | 'team' | 'inbox' | 'report' | 'usage' | 'memory' | 'join' | 'chores' | null

export const MAX_PANES = 16
const MAX_LOG = 200
const FONT = { min: 8, max: 28, initial: 13 }

export const DEFAULT_AGENTS: Agent[] = [
  { id: 'claude', name: 'Claude', command: 'claude', color: '#e08a63' },
  { id: 'codex', name: 'Codex', command: 'codex', color: '#63b3a4' },
  { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' }
]

const DEFAULT_TEMPLATES: Template[] = [
  { id: 'bug', name: 'Fix a bug', text: 'Fix this bug. Find the cause first, then add a test that fails without the fix.\n' },
  { id: 'tests', name: 'Write tests', text: 'Write tests for the code below. Cover the edge cases, follow the style of the existing tests, and run them.\n' },
  { id: 'refactor', name: 'Clean up code', text: 'Simplify the code below without changing what it does. Run the tests before and after.\n' }
]

export const DEFAULT_ALERTS: SavedState['alerts'] = {
  waiting: { pc: true, phone: true },
  finished: { pc: true, phone: false },
  checks: { pc: false, phone: false },
  night: { pc: true, phone: true }
}

/** What a browser pane counts as. It isn't among the agents, since there is nothing to set up. */
export const BROWSER: Agent = { id: 'browser', name: 'Browser', command: '', color: '#7ea6d8' }
export const BUILT_IN_AGENTS = new Set([...DEFAULT_AGENTS, BROWSER].map((a) => a.id))

export const shortBranch = (branch: string) => branch.replace(/^physarum\//, '')

const uid = () => crypto.randomUUID()
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path

export interface State extends SavedState {
  ready: boolean
  shells: Shell[]
  dialog: Dialog
  /** The job that the lead's dialog shows, or a new one. Null for that of the project in view. */
  jobOpen: string | 'new' | null
  broadcast: boolean
  /** Every project's tasks are showing in place of the terminals. */
  fullBoard: boolean
  plan: Plan | null
  /** The only project the full board shows, if any. */
  boardProject: string | null
  zoomed: string | null
  /** Tabs whose terminals are running. Restored tabs start when first opened. */
  started: Record<string, true>
  status: Record<string, Status>
  /** The last thing each pane's agent reported, for those that do. */
  activity: Record<string, AgentEvent['type']>
  /** Tasks for panes that are about to start. */
  prompts: Record<string, string>
  /** The card open in a dialog. None when writing a new one. */
  editing: string | null
  /** Why a card's last merge didn't work. */
  problems: Record<string, { conflict?: Conflict; error?: string }>
  /** Bumped to replace a pane's process with a fresh one. */
  generation: Record<string, number>
  confirmClose: string | null
  /** asked: whether to close while agents work. waiting: closes when they have finished. */
  closing: 'asked' | 'waiting' | null
  menu: OpenMenu | null
  /** A pane, tab or divider is being dragged. */
  dragging: boolean
  /** The tab or pane whose name is being changed. */
  renaming: string | null
  /** The pane that is being searched. */
  finding: string | null
  notice: string | null
  /** What the notice is about can be undone. */
  noticeUndo: boolean
  /** What was closed or deleted last and can come back, such as "the tab demo". */
  undoable: string | null
  /** What this PC has, in bytes. */
  memory: { free: number; total: number } | null
  /** The connected phone. */
  phoneLink: PhoneLink | null
  /** Shown while something slow happens. */
  busy: string | null
}

export const useStore = create<State>()(() => ({
  version: 1,
  agents: DEFAULT_AGENTS,
  presets: [],
  workspaces: [],
  activeId: null,
  recentDirs: [],
  fontSize: FONT.initial,
  terminalFont: '',
  theme: 'forest',
  accent: 'amber',
  shell: 'powershell',
  cards: [],
  board: false,
  cardAgent: 'claude',
  isolateCards: true,
  checks: {},
  templates: DEFAULT_TEMPLATES,
  chores: [],
  roles: DEFAULT_ROLES,
  doneMeans: {},
  lessons: {},
  agentTasks: true,
  night: null,
  jobs: [],
  leadsAtOnce: 0,
  keepFree: 1,
  memory: null,
  jobOpen: null,
  alerts: DEFAULT_ALERTS,
  phone: { away: true, answers: false },
  phoneLink: null,
  ready: false,
  shells: [],
  dialog: null,
  broadcast: false,
  fullBoard: false,
  boardProject: null,
  plan: null,
  zoomed: null,
  started: {},
  status: {},
  activity: {},
  prompts: {},
  editing: null,
  problems: {},
  generation: {},
  confirmClose: null,
  closing: null,
  menu: null,
  dragging: false,
  renaming: null,
  finding: null,
  notice: null,
  noticeUndo: false,
  undoable: null,
  busy: null
}))

const get = useStore.getState
const set = useStore.setState

export const activeWorkspace = (s: State = get()) => s.workspaces.find((w) => w.id === s.activeId)
export const paneOf = (s: State, paneId: string) => s.workspaces.find((w) => w.panes[paneId])?.panes[paneId]
export const agentFor = (s: State, pane: Pane): Agent =>
  pane.agentId === BROWSER.id ? BROWSER : s.agents.find((a) => a.id === pane.agentId) ?? { id: pane.agentId, name: 'Shell', command: '', color: '#8b9bb4' }

/** Folders of open tabs, tasks and recent tabs, each once. */
export function knownProjects(): string[] {
  const s = get()
  return uniqueProjects([...s.workspaces.map((w) => w.cwd), ...s.cards.map((c) => c.cwd), ...s.recentDirs])
}

function patch(id: string, fn: (w: Workspace) => Partial<Workspace>): void {
  set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, ...fn(w) } : w)) }))
}

function setCards(change: (cards: Card[]) => Card[]): void {
  const { cards } = get()
  const next = stamp(cards, change(cards), Date.now())
  if (next !== cards) set({ cards: next })
}

/** The built-in terminal entry, unless it was given a command to run. */
const isTerminal = (agent: Agent) => agent.id === 'shell' && !agent.command

const shellName = (s: State, id: string) => (s.shells.find((x) => x.id === id) ?? s.shells[0])?.name

export function paneName(s: State, pane: Pane): string {
  const agent = agentFor(s, pane)
  return (isTerminal(agent) && shellName(s, pane.shell ?? s.shell)) || agent.name
}

/** Something a pane can run: an agent's id, or `shell:<id>` for a certain shell. */
export interface PaneKind {
  key: string
  name: string
  color: string
}

export const paneKinds = (s: Pick<State, 'agents' | 'shells'>): PaneKind[] =>
  [
    ...s.agents.flatMap((a) =>
      isTerminal(a) ? s.shells.map((x) => ({ key: `shell:${x.id}`, name: x.name, color: a.color })) : { key: a.id, name: a.name, color: a.color }
    ),
    { key: BROWSER.id, name: BROWSER.name, color: BROWSER.color }
  ]

function newPane(kind: string, cwd: string): Pane {
  if (kind === BROWSER.id) return { id: uid(), agentId: kind, cwd, url: '' }
  if (kind.startsWith('shell:')) return { id: uid(), agentId: 'shell', cwd, shell: kind.slice('shell:'.length) }
  const agentId = kind
  const agent = get().agents.find((a) => a.id === agentId)
  const isClaude = /^("[^"]*[\\/]|[^\s"]*[\\/]|")?claude(\.exe|\.cmd)?"?(\s|$)/i.test(agent?.command.trim() ?? '')
  return { id: uid(), agentId, cwd, ...(isClaude ? { sessionId: uid() } : {}) }
}

function omit<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  const next = { ...record }
  for (const k of keys) delete next[k]
  return next
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined
export function notify(notice: string, noticeUndo = false): void {
  clearTimeout(noticeTimer)
  set({ notice, noticeUndo })
  noticeTimer = setTimeout(() => set({ notice: null, noticeUndo: false }), noticeUndo ? 8000 : 4000)
}

/** What can be undone, newest last. `run` returns false when it may work later. Gone when the app closes. */
const undos: { what: string; run: () => Promise<boolean> }[] = []
const MAX_UNDOS = 20
function canUndo(message: string, what: string, run: () => Promise<boolean>): void {
  undos.push({ what, run })
  if (undos.length > MAX_UNDOS) undos.shift()
  set({ undoable: what })
  notify(message, true)
}

/** Its old process may still be closing, so a pane that comes back needs a new name for its next one. */
const renew = (panes: Pane[]) => set((s) => ({ generation: { ...s.generation, ...Object.fromEntries(panes.map((p) => [p.id, Date.now()])) } }))

/** Closed panes as they can be opened again. Their worktree is made anew if closing removed it. */
async function revive(cwd: string, closed: Pane[], released: Promise<Set<string>>): Promise<Pane[]> {
  if (!closed.some((p) => p.worktree)) return closed
  const removed = await released
  const left = new Set((await api.listWorktrees(cwd)).map((t) => t.path))
  const made = new Map<string, Awaited<ReturnType<typeof api.createWorktree>>>()
  const back: Pane[] = []
  for (const pane of closed) {
    const { worktree } = pane
    if (!worktree || (left.has(worktree.path) && !removed.has(worktree.path)) || get().jobs.some((j) => j.branch === worktree.branch)) {
      back.push(pane)
      continue
    }
    // These started from the branch of a job, which only the lead can do.
    if (pane.team || pane.lead) continue
    const fresh = made.get(worktree.path) ?? (await api.createWorktree(cwd, shortBranch(worktree.branch).replace(/-\d+$/, '')))
    made.set(worktree.path, fresh)
    // Claude only finds a conversation again in the folder it was held in.
    const sessionId = pane.sessionId && (fresh.cwd === pane.cwd ? pane.sessionId : uid())
    back.push({ ...pane, cwd: fresh.cwd, sessionId, worktree: { path: fresh.path, branch: fresh.branch } })
  }
  return back
}

/** Make a pane, in a worktree of its own when asked. Terminals always share the folder. */
async function preparePane(kind: string, cwd: string, isolate?: boolean): Promise<Pane> {
  const agent = kind.startsWith('shell:') ? undefined : get().agents.find((a) => a.id === kind)
  if (!isolate || !agent?.command) return newPane(kind, cwd)
  const made = await api.createWorktree(cwd, agent.name)
  return { ...newPane(kind, made.cwd), worktree: { path: made.path, branch: made.branch } }
}

/** Remove the worktrees of closed panes, except those that still hold work. Returns the removed ones. */
async function releaseWorktrees(cwd: string, closed: Pane[]): Promise<Set<string>> {
  const open = get().workspaces.flatMap((w) => Object.values(w.panes))
  const branches = new Map(closed.flatMap((p) => (p.worktree ? [[p.worktree.branch, p.worktree.path] as const] : [])))
  const kept: string[] = []
  const removed = new Set<string>()
  for (const [branch, path] of branches) {
    // A job needs its branch even while the lead's pane is closed.
    if (get().jobs.some((j) => j.branch === branch)) continue
    if (open.some((p) => p.cwd === path || p.cwd.startsWith(`${path}\\`))) continue
    // On an error the worktree is still there, so it counts as kept.
    const left = await api.removeWorktree(cwd, branch, false).catch(() => true)
    if (left) kept.push(shortBranch(branch))
    else {
      removed.add(path)
      actions.forgetWorktree(path)
    }
  }
  if (kept.length) notify(`Kept ${kept.join(', ')}, which still ${kept.length === 1 ? 'has' : 'have'} work in ${kept.length === 1 ? 'it' : 'them'}. Find it under Worktrees.`, get().noticeUndo)
  return removed
}

/** Tabs with the given panes, named after `base` and numbered when that is taken. */
function newTabs(s: State, cwd: string, base: string, rows: Pane[][], isolate?: boolean): Partial<State> {
  const taken = new Set(s.workspaces.map((w) => w.name))
  const created = rows.map((panes): Workspace => {
    let label = base
    for (let i = 2; taken.has(label); i++) label = `${base} ${i}`
    taken.add(label)
    return {
      id: uid(),
      name: label,
      cwd,
      tree: grid(panes.map((p) => p.id)),
      panes: Object.fromEntries(panes.map((p) => [p.id, p])),
      focused: panes[0].id,
      isolate
    }
  })
  return {
    workspaces: [...s.workspaces, ...created],
    activeId: created[0].id,
    started: { ...s.started, ...Object.fromEntries(created.map((w) => [w.id, true as const])) },
    recentDirs: [cwd, ...s.recentDirs.filter((d) => d !== cwd)].slice(0, 8),
    dialog: null,
    zoomed: null
  }
}

function hasRoom(w: Workspace): boolean {
  if (ids(w.tree).length < MAX_PANES) return true
  notify(`A tab holds up to ${MAX_PANES} panes. Open a new tab for more.`)
  return false
}

/** Writes the state right away. Set once it was loaded. */
let save = (): Promise<void> => Promise.resolve()

export const actions = {
  /** Save and close the app, whatever is going on. */
  async quit(): Promise<void> {
    // Count the time worked until now.
    set(({ jobs, cards }) => ({ jobs: jobs.map((job) => ({ ...job, held: [...new Set([...job.held, ...cards.filter((c) => c.job === job.id && !c.lead && c.stage === 'working').map((c) => c.id)])] })) }))
    setCards((cards) => cards.map((c) => (c.stage === 'working' ? { ...c, stage: 'waiting' } : c)))
    set((s) => (s.night && !s.night.ended ? { night: { ...s.night, ended: Date.now(), reason: 'closed', resting: {} } } : s))
    await save().finally(api.quit)
  },

  /** Open `tabs` tabs, each tiling the requested number of every agent. */
  async launch({ name, cwd, tabs, counts, isolate }: Omit<Preset, 'id'>): Promise<void> {
    if (get().busy) return
    const kinds = paneKinds(get()).flatMap(({ key }) => Array<string>(counts[key] ?? 0).fill(key)).slice(0, MAX_PANES)
    if (!kinds.length) return
    const rows: Pane[][] = []
    if (isolate) set({ busy: 'Creating worktrees...' })
    try {
      for (let i = 0; i < tabs; i++) {
        const row: Pane[] = []
        rows.push(row)
        for (const kind of kinds) row.push(await preparePane(kind, cwd, isolate))
      }
    } catch (e) {
      await releaseWorktrees(cwd, rows.flat())
      return notify(`Could not create a worktree. ${e}`)
    } finally {
      set({ busy: null })
    }
    set((s) => ({ ...newTabs(s, cwd, name.trim() || folderName(cwd), rows, isolate), fullBoard: false }))
  },

  /** New tab in the current folder, or the launcher when there isn't one yet. */
  quickLaunch(kind: string, count: number): void {
    const cwd = activeWorkspace()?.cwd ?? get().recentDirs[0]
    if (!cwd) return set({ dialog: 'launcher' })
    void actions.launch({ name: '', cwd, tabs: 1, counts: { [kind]: count }, isolate: activeWorkspace()?.isolate })
  },

  async addPane(kind: string, edge?: Edge, isolate = activeWorkspace()?.isolate): Promise<void> {
    const w = activeWorkspace()
    if (!w) return set({ dialog: 'launcher' })
    if (get().busy || !hasRoom(w)) return
    const from = w.focused ? w.panes[w.focused] : undefined
    const isAgent = !!get().agents.find((a) => a.id === kind)?.command
    // A terminal joins the focused pane's worktree; another agent never should.
    const cwd = from && !(from.worktree && isAgent) ? from.cwd : w.cwd
    if (isolate && isAgent) set({ busy: 'Creating a worktree...' })
    try {
      const pane = await preparePane(kind, cwd, isolate)
      if (!isAgent && from?.worktree) pane.worktree = from.worktree
      actions.placePane(w.id, pane, edge)
    } catch (e) {
      notify(`Could not create a worktree. ${e}`)
    } finally {
      set({ busy: null })
    }
  },

  /** With `quiet`, whatever has the keyboard keeps it. */
  placePane(workspaceId: string, pane: Pane, edge?: Edge, quiet = false): void {
    const w = get().workspaces.find((x) => x.id === workspaceId)
    if (!w) return void releaseWorktrees(pane.cwd, [pane])
    patch(w.id, () => ({
      panes: { ...w.panes, [pane.id]: pane },
      // Without a direction, re-tile so panes added in a row stay usable sizes.
      tree: edge ? insert(w.tree, w.focused, pane.id, edge) : grid([...ids(w.tree), pane.id]),
      focused: quiet ? (w.focused ?? pane.id) : pane.id
    }))
    if (!quiet) set({ zoomed: null })
  },

  /** Open a pane in one of its project's tabs, or in a new tab when those are full. */
  openPane(cwd: string, pane: Pane, quiet = false): void {
    const s = get()
    if (quiet) {
      // A tab that hasn't been opened yet would start all of its agents.
      const job = s.jobs.find((j) => sameProject(j.cwd, cwd))
      const lead = job && s.cards.find((c) => c.id === job.id)?.pane?.id
      const fits = s.workspaces.filter((w) => s.started[w.id] && sameProject(w.cwd, cwd) && ids(w.tree).length < MAX_PANES)
      const w = fits.find((w) => lead && w.panes[lead]) ?? fits[0]
      if (w) return actions.placePane(w.id, pane, undefined, true)
      const { dialog, zoomed, activeId } = s
      return set({ ...newTabs(s, cwd, folderName(cwd), [[pane]]), ...(activeId ? { dialog, zoomed, activeId } : {}) })
    }
    if (paneOf(s, pane.id)) return actions.reveal(pane.id)
    const active = activeWorkspace(s)
    const w = [...(active ? [active] : []), ...s.workspaces].find((w) => sameProject(w.cwd, cwd) && ids(w.tree).length < MAX_PANES)
    if (!w) return set(newTabs(s, cwd, folderName(cwd), [[pane]]))
    if (w.id !== s.activeId) actions.activate(w.id)
    actions.placePane(w.id, pane)
    set({ dialog: null, fullBoard: s.fullBoard })
  },

  /** Open a new agent that begins with a card's task. */
  async openForCard(card: Card, agentId: string, isolate: boolean, { note = '', quiet, mayCommit, mayEdit, team }: { note?: string; quiet?: boolean; mayCommit?: boolean; mayEdit?: boolean; team?: boolean } = {}): Promise<string | undefined> {
    if (get().busy) return undefined
    set({ busy: isolate ? 'Creating a worktree...' : 'Starting the agent...' })
    try {
      const pane = await preparePane(agentId, card.base ?? card.cwd, isolate)
      const now = get()
      const wanted = now.cards.some((c) => c.id === card.id) && (!card.job || card.lead || now.jobs.some((j) => j.id === card.job && j.state === 'working'))
      if (!wanted) {
        // Removed, or its job paused or ended, while the worktree was made.
        if (pane.worktree) void api.removeWorktree(card.base ?? card.cwd, pane.worktree.branch, false).catch(() => {})
        return undefined
      }
      const filesDir = card.files?.[0]?.replace(/\\[^\\]+$/, '')
      actions.openWith(card, { ...pane, model: card.model, filesDir, mayCommit, mayEdit, team }, promptFor(card) + note, quiet)
      return undefined
    } catch (e) {
      const problem = `Could not create a worktree. ${e}`
      notify(problem)
      return problem
    } finally {
      set({ busy: null })
    }
  },
  /** Open a pane that begins with a prompt about a card. */
  openWith(card: Card, pane: Pane, prompt: string, quiet = false): void {
    set((s) => ({ prompts: { ...s.prompts, [pane.id]: prompt } }))
    const now = Date.now()
    const tokensFrom = card.pane?.id === pane.id ? card.tokensFrom : now
    actions.patchCard(card.id, { stage: 'working', pane, started: now, tokensFrom, unsent: undefined, after: undefined })
    actions.openPane(card.cwd, pane, quiet)
  },
  /** Bring back a card's closed agent with something new to do. */
  reopenWith(card: Card, prompt: string, quiet = false): void {
    if (card.pane) actions.openWith(card, card.pane, prompt, quiet)
  },
  /** Start an open pane's agent again with something to do. */
  restartWith(paneId: string, prompt: string): void {
    const s = get()
    const w = s.workspaces.find((x) => x.panes[paneId])
    if (!w) return
    set({ prompts: { ...s.prompts, [paneId]: prompt } })
    // A tab that hasn't been opened since the app started has nothing running yet.
    if (s.started[w.id]) actions.restartPane(paneId)
    else set({ started: { ...s.started, [w.id]: true } })
  },

  /** Begin a job: a lead in a tab and branch of its own. Returns what went wrong, if anything. */
  async openLead(job: Job, agentId: string, model: string | undefined, prompt: string): Promise<string | undefined> {
    if (get().busy) return 'Something else is still starting. Try again in a moment.'
    set({ busy: 'Creating a branch for the job...' })
    try {
      const made = await api.createWorktree(job.cwd, 'job')
      const pane: Pane = { ...newPane(agentId, made.cwd), title: 'Lead', model, lead: true, worktree: { path: made.path, branch: made.branch } }
      set((s) => ({
        ...newTabs(s, job.cwd, s.jobs.length ? `${folderName(job.cwd)} job` : 'Job', [[pane]]),
        fullBoard: false,
        board: true,
        prompts: { ...s.prompts, [pane.id]: prompt },
        jobs: [...s.jobs, { ...job, dir: made.cwd, branch: made.branch }],
        jobOpen: job.id
      }))
      const now = Date.now()
      actions.patchCard(job.id, { stage: 'working', pane, started: now, tokensFrom: now })
      return undefined
    } catch (e) {
      return `Could not create a branch for the job. ${e}`
    } finally {
      set({ busy: null })
    }
  },
  /** `by` marks it as a decision someone made. */
  noteOnJob(id: string, text: string, by?: 'you' | 'lead'): void {
    set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, log: [...j.log, { at: Date.now(), text, ...(by && { by }) }].slice(-MAX_LOG) } : j)) }))
  },
  /** Pass something from the user on to the lead, which goes back to work if it had finished. */
  tellLead(id: string, text: string): void {
    const job = get().jobs.find((j) => j.id === id)
    if (!job) return
    set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, news: [...j.news, `The user says: ${text}`], state: j.state === 'ready' ? 'working' : j.state } : j)) }))
    if (job.state === 'ready') setCards((cards) => cards.map((c) => (c.id === job.id ? { ...c, stage: 'working' } : c)))
  },
  /** The task a starting pane should begin with. Restarting the pane won't repeat it. */
  takePrompt(paneId: string): string | undefined {
    const prompt = get().prompts[paneId]
    if (prompt !== undefined) set((s) => ({ prompts: omit(s.prompts, [paneId]) }))
    return prompt
  },

  addCards(cwd: string, texts: string[], details: Partial<Card> = {}): string[] {
    const cards = texts.map((text, i): Card => ({ ...details, id: uid(), text, cwd, stage: 'todo', created: Date.now() + i }))
    setCards((all) => [...all, ...cards])
    return cards.map((c) => c.id)
  },
  patchCard: (id: string, change: Partial<Card>) => setCards((cards) => cards.map((c) => (c.id === id ? { ...c, ...change } : c))),
  noteOnCard: (id: string, note: string, detail?: string) =>
    setCards((cards) => cards.map((c) => (c.id === id ? remember(c, { at: Date.now(), note, detail }) : c))),
  setProblem: (id: string, problem?: State['problems'][string]) =>
    set((s) => ({ problems: problem ? { ...s.problems, [id]: problem } : omit(s.problems, [id]) })),
  deleteCards: (gone: string[]) => setCards((cards) => cards.filter((c) => !gone.includes(c.id))),
  /** Delete cards on the user's word, who can take it back. */
  discardCards(gone: string[]): void {
    const before = get().cards
    const what = gone.length === 1 ? 'the task' : `${gone.length} tasks`
    actions.deleteCards(gone)
    canUndo(`Deleted ${what}.`, what, async () => {
      setCards((cards) => putBack(cards, before, gone))
      return true
    })
  },
  /** Bring back what was closed or deleted last. */
  async undo(): Promise<void> {
    if (get().busy) return
    const last = undos.pop()
    if (!last) return notify('There is nothing to undo.')
    set({ busy: `Bringing back ${last.what}...`, notice: null, noticeUndo: false })
    try {
      if (!(await last.run())) undos.push(last)
    } catch (e) {
      undos.push(last)
      notify(`Could not bring back ${last.what}. ${e}`)
    } finally {
      set({ busy: null, undoable: undos.at(-1)?.what ?? null })
    }
  },
  moveCard: (id: string, stage: Stage, before?: string) => setCards((cards) => moveCard(cards, id, stage, before)),
  followCard(paneId: string, event: AgentEvent['type']): void {
    setCards((cards) => follow(cards, paneId, event))
  },
  forgetWorktree: (path: string) => setCards((cards) => forgetWorktree(cards, path)),
  editCard: (id: string) => set({ dialog: 'task', editing: id }),
  reviewCard: (id: string) => set({ dialog: 'review', editing: id }),
  toggleBoard: () => set((s) => ({ board: !s.board || s.fullBoard, fullBoard: false })),
  showFullBoard: (fullBoard: boolean) => set({ fullBoard }),
  saveTemplate(text: string): void {
    const name = text.split('\n', 1)[0].slice(0, 50)
    set((s) => ({ templates: [...s.templates.filter((t) => t.name !== name), { id: uid(), name, text }] }))
    notify(`Saved the template "${name}".`)
  },

  /** Show a web page beside a pane, in the tab's browser if it has one. */
  browse(url: string, beside: string): void {
    const w = get().workspaces.find((x) => x.panes[beside])
    if (!w) return
    const open = Object.values(w.panes).find((p) => p.agentId === BROWSER.id)
    if (open) {
      actions.patchPane(open.id, { url })
      set((s) => ({ generation: { ...s.generation, [open.id]: (s.generation[open.id] ?? 0) + 1 }, zoomed: null }))
      return actions.focus(open.id)
    }
    if (!hasRoom(w)) return
    actions.focus(beside)
    actions.placePane(w.id, { ...newPane(BROWSER.id, w.cwd), url }, 'right')
  },
  patchPane(paneId: string, change: Partial<Pane>): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (w) patch(w.id, () => ({ panes: { ...w.panes, [paneId]: { ...w.panes[paneId], ...change } } }))
  },

  /** Put an agent back to work in a worktree whose pane was closed. */
  openWorktree({ path, branch }: Worktree): void {
    const w = activeWorkspace()
    if (!w || !hasRoom(w)) return
    const name = shortBranch(branch).replace(/-\d+$/, '')
    const agents = get().agents.filter((a) => a.command)
    const agent = agents.find((a) => a.name.toLowerCase() === name) ?? agents[0]
    actions.placePane(w.id, { ...newPane(agent?.id ?? 'shell', path), worktree: { path, branch } })
    set({ dialog: null })
  },

  /** Show a pane, wherever it is. */
  reveal(paneId: string): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (!w) return
    set({ dialog: null })
    actions.activate(w.id)
    actions.focus(paneId)
  },

  /** With `release` off, its worktree is left for the caller to deal with. */
  closePane(paneId: string, release = true): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (!w) return
    const tree = remove(w.tree, paneId)
    if (!tree) return actions.closeWorkspace(w.id, release)
    const { cards } = get()
    const order = ids(w.tree)
    const next = order[order.indexOf(paneId) + 1] ?? order[order.indexOf(paneId) - 1]
    setCards((cards) => retire(cards, [w.panes[paneId]]))
    patch(w.id, () => ({
      tree,
      panes: omit(w.panes, [paneId]),
      focused: w.focused === paneId ? next : w.focused
    }))
    set((s) => ({
      status: omit(s.status, [paneId]),
      activity: omit(s.activity, [paneId]),
      generation: omit(s.generation, [paneId]),
      zoomed: s.zoomed === paneId ? null : s.zoomed
    }))
    if (!release) return
    const pane = w.panes[paneId]
    const released = releaseWorktrees(w.cwd, [pane])
    const name = pane.title ?? paneName(get(), pane)
    canUndo(`Closed ${name}.`, name, async () => {
      const now = get().workspaces.find((x) => x.id === w.id)
      if (paneOf(get(), paneId)) return true
      if (now && !hasRoom(now)) return false
      const [back] = await revive(w.cwd, [pane], released)
      if (!back) {
        notify(`${name} was part of a job, so only its lead can start it again.`)
        return true
      }
      renew([back])
      setCards((all) => rejoin(all, cards, [back]))
      const place = get().workspaces.find((x) => x.id === w.id)
      if (place) {
        if (place.id !== get().activeId) actions.activate(place.id)
        actions.placePane(place.id, back, 'right')
        // Exactly where it was, if nothing has moved since.
        if (place.tree === tree) patch(place.id, () => ({ tree: w.tree }))
      } else actions.openPane(w.cwd, back)
      return true
    })
  },

  requestCloseWorkspace(id: string): void {
    const w = get().workspaces.find((x) => x.id === id)
    if (!w) return
    const running = get().started[id] && Object.keys(w.panes).some((p) => get().status[p] !== 'exited')
    if (running) set({ confirmClose: id })
    else actions.closeWorkspace(id)
  },

  closeWorkspace(id: string, release = true): void {
    const { cards, workspaces } = get()
    const index = workspaces.findIndex((w) => w.id === id)
    const closing = workspaces[index]
    if (closing) setCards((cards) => retire(cards, Object.values(closing.panes)))
    set((s) => {
      const i = s.workspaces.findIndex((w) => w.id === id)
      if (i < 0) return s
      const gone = Object.keys(s.workspaces[i].panes)
      const workspaces = s.workspaces.filter((w) => w.id !== id)
      const next = s.activeId === id ? (workspaces[Math.min(i, workspaces.length - 1)]?.id ?? null) : s.activeId
      return {
        workspaces,
        activeId: next,
        confirmClose: null,
        zoomed: null,
        started: { ...omit(s.started, [id]), ...(next ? { [next]: true as const } : {}) },
        status: omit(s.status, gone),
        activity: omit(s.activity, gone),
        generation: omit(s.generation, gone)
      }
    })
    if (!closing || !release) return
    const released = releaseWorktrees(closing.cwd, Object.values(closing.panes))
    const what = `the tab ${closing.name}`
    canUndo(`Closed ${what}.`, what, async () => {
      // One that was opened again from its card has a place already.
      const panes = (await revive(closing.cwd, Object.values(closing.panes), released)).filter((p) => !paneOf(get(), p.id))
      if (!panes.length) {
        notify('Nothing was left to bring back. Its panes are open elsewhere, or were part of a job.')
        return true
      }
      renew(panes)
      const tree = Object.keys(closing.panes).filter((id) => !panes.some((p) => p.id === id)).reduce(remove, closing.tree)
      const tab = { ...closing, tree, panes: Object.fromEntries(panes.map((p) => [p.id, p])), focused: panes.find((p) => p.id === closing.focused)?.id ?? panes[0].id }
      setCards((all) => rejoin(all, cards, panes))
      set((s) => ({ workspaces: s.workspaces.toSpliced(index, 0, tab) }))
      actions.activate(tab.id)
      return true
    })
  },

  activate(id: string): void {
    set((s) => ({ activeId: id, zoomed: null, fullBoard: false, started: { ...s.started, [id]: true } }))
    const focused = activeWorkspace()?.focused
    if (focused) actions.clearAttention(focused)
  },

  cycle(step: number): void {
    const { workspaces, activeId } = get()
    if (!workspaces.length) return
    const i = workspaces.findIndex((w) => w.id === activeId)
    actions.activate(workspaces[(i + step + workspaces.length) % workspaces.length].id)
  },

  activateIndex(i: number): void {
    const w = get().workspaces[i]
    if (w) actions.activate(w.id)
  },

  reorderWorkspace(id: string, before: string): void {
    set((s) => {
      const from = s.workspaces.findIndex((w) => w.id === id)
      const to = s.workspaces.findIndex((w) => w.id === before)
      if (from < 0 || to < 0 || from === to) return s
      const workspaces = [...s.workspaces]
      const [w] = workspaces.splice(from, 1)
      workspaces.splice(to, 0, w)
      return { workspaces }
    })
  },

  renameWorkspace(id: string, name: string): void {
    if (name.trim()) patch(id, () => ({ name: name.trim() }))
  },

  /** Open a tab with the same folder, panes and layout, each with a fresh agent. */
  duplicateWorkspace(id: string): void {
    const w = get().workspaces.find((x) => x.id === id)
    if (!w) return
    const counts: Record<string, number> = {}
    for (const p of Object.values(w.panes)) {
      const kind = p.agentId === 'shell' ? `shell:${p.shell ?? get().shell}` : p.agentId
      counts[kind] = (counts[kind] ?? 0) + 1
    }
    void actions.launch({ name: w.name, cwd: w.cwd, tabs: 1, counts, isolate: w.isolate })
  },
  renamePane(paneId: string, title: string): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (w) patch(w.id, () => ({ panes: { ...w.panes, [paneId]: { ...w.panes[paneId], title: title.trim() || undefined } } }))
  },

  focus(paneId: string): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (!w) return
    if (w.focused !== paneId) patch(w.id, () => ({ focused: paneId }))
    actions.clearAttention(paneId)
  },

  focusNeighbor(edge: Edge): void {
    const w = activeWorkspace()
    const next = w?.focused ? neighbor(w.tree, w.focused, edge) : null
    if (!next) return
    set((s) => ({ zoomed: s.zoomed ? next : null }))
    actions.focus(next)
  },

  /** Jump to the next pane that finished or is asking for something. */
  focusAttention(): void {
    const s = get()
    const at = s.workspaces.findIndex((w) => w.id === s.activeId)
    const order = [...s.workspaces.slice(at), ...s.workspaces.slice(0, Math.max(0, at))]
    for (const w of order) {
      const pane = ids(w.tree).find((p) => s.status[p] === 'attention')
      if (!pane) continue
      return actions.reveal(pane)
    }
    notify('No agents are waiting for you.')
  },

  setTree(id: string, fn: (t: Tree) => Tree): void {
    patch(id, (w) => ({ tree: w.tree && fn(w.tree) }))
  },
  resizeSplit: (id: string, path: number[], index: number, delta: number) =>
    actions.setTree(id, (t) => resize(t, path, index, delta)),
  dropPane(id: string, pane: string, target: string, edge: Edge | 'center'): void {
    actions.setTree(id, (t) => (edge === 'center' ? swap(t, pane, target) : move(t, pane, target, edge)))
    actions.focus(pane)
  },
  tile(): void {
    const w = activeWorkspace()
    if (w) patch(w.id, () => ({ tree: grid(ids(w.tree)) }))
    set({ zoomed: null })
  },
  toggleZoom(paneId = activeWorkspace()?.focused ?? null): void {
    if (paneId) actions.focus(paneId)
    set((s) => ({ zoomed: s.zoomed ? null : paneId }))
  },

  restartPane(paneId: string): void {
    set((s) => ({
      generation: { ...s.generation, [paneId]: (s.generation[paneId] ?? 0) + 1 },
      status: { ...s.status, [paneId]: 'quiet' },
      activity: omit(s.activity, [paneId])
    }))
    actions.followCard(paneId, 'idle')
  },

  /** Follow the conversation when /clear or /resume switches a pane to another one. */
  setSession(paneId: string, sessionId: string): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (w && w.panes[paneId].sessionId !== sessionId) {
      patch(w.id, () => ({ panes: { ...w.panes, [paneId]: { ...w.panes[paneId], sessionId } } }))
    }
  },

  setStatus(paneId: string, status: Status): void {
    if (get().status[paneId] !== status) set((s) => ({ status: { ...s.status, [paneId]: status } }))
  },
  setActivity(paneId: string, type: AgentEvent['type']): void {
    if (get().activity[paneId] !== type) set((s) => ({ activity: { ...s.activity, [paneId]: type } }))
    actions.followCard(paneId, type)
  },
  clearAttention(paneId: string): void {
    if (get().status[paneId] === 'attention') actions.setStatus(paneId, 'quiet')
  },

  /** Bring in what another window holds. Returns what went wrong, if anything. */
  async joinWindow(dir: string, name: string): Promise<string | undefined> {
    const { state } = await api.takeWindow(dir)
    const both = bothLead(get(), state)
    if (both.length) return `Both windows have a lead for ${both.map(folderName).join(', ')}. End one of the two jobs first.`
    const own = await api.dataFolder()
    const before = snapshot(get())
    set(join(before, { ...state, ...atRest(state, LEAD_NOTE) }, name, dir, own))
    // Only once it is safe here may it go there.
    try {
      await save()
      await api.retireWindow(dir)
    } catch (e) {
      // Otherwise both windows could start the same agents.
      set({ agents: before.agents, workspaces: before.workspaces, cards: before.cards, jobs: before.jobs, presets: before.presets, chores: before.chores, roles: before.roles, templates: before.templates })
      return `Nothing was brought in. ${e}`
    }
    notify(`Brought in ${name}. Its leads are paused until you press Continue.`)
    return undefined
  },

  open(dialog: Dialog): void {
    // A task needs a project to belong to.
    if ((dialog === 'task' || dialog === 'plan' || dialog === 'job') && !activeWorkspace() && !get().recentDirs.length) dialog = 'launcher'
    set((s) => ({ dialog: s.dialog === dialog ? null : dialog, editing: null, jobOpen: null }))
  },
  /** Show one job, or the start of a new one. */
  openJob: (id: string | 'new') => set({ dialog: 'job', editing: null, jobOpen: id }),
  toggleBroadcast: () => set((s) => ({ broadcast: !s.broadcast })),
  zoomFont: (step: number) =>
    set((s) => ({ fontSize: step ? Math.min(FONT.max, Math.max(FONT.min, s.fontSize + step)) : FONT.initial })),
  /** An agent used its tool to put a task on its project's board. */
  taskFromAgent(paneId: string, text: string): void {
    const s = get()
    const w = s.workspaces.find((x) => x.panes[paneId])
    if (!w || !s.agentTasks) return
    const addedBy = paneName(s, w.panes[paneId])
    actions.addCards(w.cwd, [text], { addedBy })
    notify(`${addedBy} added a task: ${text.split('\n', 1)[0].slice(0, 80)}`)
  },
  saveSettings: (settings: Pick<State, 'agents' | 'shell' | 'agentTasks' | 'alerts'>) => set(settings),
  savePreset: (preset: Omit<Preset, 'id'>) =>
    set((s) => ({ presets: [...s.presets.filter((p) => p.name !== preset.name), { ...preset, id: uid() }] })),
  deletePreset: (id: string) => set((s) => ({ presets: s.presets.filter((p) => p.id !== id) }))
}

const snapshot = (s: State): SavedState => ({
  version: 1,
  agents: s.agents,
  presets: s.presets,
  workspaces: s.workspaces,
  activeId: s.activeId,
  recentDirs: s.recentDirs,
  fontSize: s.fontSize,
  terminalFont: s.terminalFont,
  theme: s.theme,
  accent: s.accent,
  shell: s.shell,
  cards: s.cards,
  board: s.board,
  cardAgent: s.cardAgent,
  isolateCards: s.isolateCards,
  checks: s.checks,
  templates: s.templates,
  chores: s.chores,
  roles: s.roles,
  doneMeans: s.doneMeans,
  lessons: s.lessons,
  agentTasks: s.agentTasks,
  night: s.night,
  jobs: s.jobs,
  leadsAtOnce: s.leadsAtOnce,
  keepFree: s.keepFree,
  alerts: s.alerts,
  phone: s.phone
})

/** Load saved state, then write changes back shortly after they happen. */
export async function hydrate(): Promise<void> {
  const [loaded, shells] = await Promise.all([api.loadState(), api.listShells()])
  const { job, ...saved } = (loaded ?? {}) as SavedState & { job?: Job | null }
  // Agents and checks stop with the app, so nothing is running yet.
  const { cards, jobs } = atRest({ ...saved, job }, LEAD_NOTE)
  if (loaded) set({ ...saved, jobs, cards, started: saved.activeId ? { [saved.activeId]: true } : {} })
  applyTheme(get().theme, get().accent)
  set({ ready: true, shells })
  // Without readable state there is no telling which files are still needed.
  if (loaded) api.keepAttachments(cards.flatMap((c) => c.files?.[0]?.split('\\').at(-2) ?? []))

  // The app closed without getting to end its night.
  const { night } = get()
  if (night && !night.ended) {
    const last = Math.max(night.started, ...cards.filter((c) => night.cards.includes(c.id)).map((c) => c.history?.at(-1)?.at ?? 0))
    set({ night: { ...night, ended: last, reason: 'closed', resting: {} } })
  }

  const keys = Object.keys(snapshot(get())) as (keyof SavedState)[]
  let timer: ReturnType<typeof setTimeout> | undefined
  save = () => {
    clearTimeout(timer)
    return api.saveState(snapshot(get()))
  }
  useStore.subscribe((now, before) => {
    if (keys.every((k) => now[k] === before[k])) return
    clearTimeout(timer)
    timer = setTimeout(save, 400)
  })
}
