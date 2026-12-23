import { create } from 'zustand'
import { api } from './api'
import type { Agent, Pane, Preset, SavedState, Shell, Tree, Workspace, Worktree } from './types'
import { grid, ids, insert, move, neighbor, remove, resize, swap, type Edge } from './layout'

/** attention: finished, or asking for something, while you were elsewhere. */
export type Status = 'working' | 'quiet' | 'attention' | 'exited'
export type Dialog = 'launcher' | 'palette' | 'settings' | 'shortcuts' | 'worktrees' | null

export const MAX_PANES = 16
const FONT = { min: 8, max: 28, initial: 13 }

export const DEFAULT_AGENTS: Agent[] = [
  { id: 'claude', name: 'Claude', command: 'claude', color: '#e08a63' },
  { id: 'codex', name: 'Codex', command: 'codex', color: '#63b3a4' },
  { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' }
]

export const BUILT_IN_AGENTS = new Set(DEFAULT_AGENTS.map((a) => a.id))

export const shortBranch = (branch: string) => branch.replace(/^physarum\//, '')

const uid = () => crypto.randomUUID()
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path

interface State extends SavedState {
  ready: boolean
  shells: Shell[]
  dialog: Dialog
  broadcast: boolean
  zoomed: string | null
  /** Tabs whose terminals are running. Restored tabs start when first opened. */
  started: Record<string, true>
  status: Record<string, Status>
  /** Bumped to replace a pane's process with a fresh one. */
  generation: Record<string, number>
  confirmClose: string | null
  notice: string | null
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
  shell: 'powershell',
  ready: false,
  shells: [],
  dialog: null,
  broadcast: false,
  zoomed: null,
  started: {},
  status: {},
  generation: {},
  confirmClose: null,
  notice: null,
  busy: null
}))

const get = useStore.getState
const set = useStore.setState

export const activeWorkspace = (s: State = get()) => s.workspaces.find((w) => w.id === s.activeId)
export const agentFor = (s: State, pane: Pane): Agent =>
  s.agents.find((a) => a.id === pane.agentId) ?? { id: pane.agentId, name: 'Shell', command: '', color: '#8b9bb4' }

function patch(id: string, fn: (w: Workspace) => Partial<Workspace>): void {
  set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, ...fn(w) } : w)) }))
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
  s.agents.flatMap((a) =>
    isTerminal(a) ? s.shells.map((x) => ({ key: `shell:${x.id}`, name: x.name, color: a.color })) : { key: a.id, name: a.name, color: a.color }
  )

function newPane(kind: string, cwd: string): Pane {
  if (kind.startsWith('shell:')) return { id: uid(), agentId: 'shell', cwd, shell: kind.slice('shell:'.length) }
  const agentId = kind
  const agent = get().agents.find((a) => a.id === agentId)
  const isClaude = /^claude(\.exe|\.cmd)?(\s|$)/i.test(agent?.command.trim() ?? '')
  return { id: uid(), agentId, cwd, ...(isClaude ? { sessionId: uid() } : {}) }
}

function omit<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  const next = { ...record }
  for (const k of keys) delete next[k]
  return next
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined
export function notify(notice: string): void {
  clearTimeout(noticeTimer)
  set({ notice })
  noticeTimer = setTimeout(() => set({ notice: null }), 4000)
}

/** Make a pane, in a worktree of its own when asked. Terminals always share the folder. */
async function preparePane(kind: string, cwd: string, isolate?: boolean): Promise<Pane> {
  const agent = kind.startsWith('shell:') ? undefined : get().agents.find((a) => a.id === kind)
  if (!isolate || !agent?.command) return newPane(kind, cwd)
  const made = await api.createWorktree(cwd, agent.name)
  return { ...newPane(kind, made.cwd), worktree: { path: made.path, branch: made.branch } }
}

/** Remove the worktrees of closed panes, except those that still hold work. */
async function releaseWorktrees(cwd: string, closed: Pane[]): Promise<void> {
  const open = get().workspaces.flatMap((w) => Object.values(w.panes))
  const branches = new Map(closed.flatMap((p) => (p.worktree ? [[p.worktree.branch, p.worktree.path] as const] : [])))
  const kept: string[] = []
  for (const [branch, path] of branches) {
    if (open.some((p) => p.cwd === path || p.cwd.startsWith(`${path}\\`))) continue
    // On an error the worktree is still there, so it counts as kept.
    const left = await api.removeWorktree(cwd, branch, false).catch(() => true)
    if (left) kept.push(shortBranch(branch))
  }
  if (kept.length) notify(`Kept ${kept.join(', ')}, which still ${kept.length === 1 ? 'has' : 'have'} work in ${kept.length === 1 ? 'it' : 'them'}. Find it under Worktrees.`)
}

function hasRoom(w: Workspace): boolean {
  if (ids(w.tree).length < MAX_PANES) return true
  notify(`A tab holds up to ${MAX_PANES} panes. Open a new tab for more.`)
  return false
}

export const actions = {
  /** Open `tabs` tabs, each tiling the requested number of every agent. */
  async launch({ name, cwd, tabs, counts, isolate }: Omit<Preset, 'id'>): Promise<void> {
    if (get().busy) return
    let s = get()
    const kinds = paneKinds(s).flatMap(({ key }) => Array<string>(counts[key] ?? 0).fill(key)).slice(0, MAX_PANES)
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
    s = get()
    const base = name.trim() || folderName(cwd)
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
    set({
      workspaces: [...s.workspaces, ...created],
      activeId: created[0].id,
      started: { ...s.started, ...Object.fromEntries(created.map((w) => [w.id, true as const])) },
      recentDirs: [cwd, ...s.recentDirs.filter((d) => d !== cwd)].slice(0, 8),
      dialog: null,
      zoomed: null
    })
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

  placePane(workspaceId: string, pane: Pane, edge?: Edge): void {
    const w = get().workspaces.find((x) => x.id === workspaceId)
    if (!w) return void releaseWorktrees(pane.cwd, [pane])
    patch(w.id, () => ({
      panes: { ...w.panes, [pane.id]: pane },
      // Without a direction, re-tile so panes added in a row stay usable sizes.
      tree: edge ? insert(w.tree, w.focused, pane.id, edge) : grid([...ids(w.tree), pane.id]),
      focused: pane.id
    }))
    set({ zoomed: null })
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

  closePane(paneId: string): void {
    const w = get().workspaces.find((x) => x.panes[paneId])
    if (!w) return
    const tree = remove(w.tree, paneId)
    if (!tree) return actions.closeWorkspace(w.id)
    const order = ids(w.tree)
    const next = order[order.indexOf(paneId) + 1] ?? order[order.indexOf(paneId) - 1]
    patch(w.id, () => ({
      tree,
      panes: omit(w.panes, [paneId]),
      focused: w.focused === paneId ? next : w.focused
    }))
    set((s) => ({
      status: omit(s.status, [paneId]),
      generation: omit(s.generation, [paneId]),
      zoomed: s.zoomed === paneId ? null : s.zoomed
    }))
    void releaseWorktrees(w.cwd, [w.panes[paneId]])
  },

  requestCloseWorkspace(id: string): void {
    const w = get().workspaces.find((x) => x.id === id)
    if (!w) return
    const running = get().started[id] && Object.keys(w.panes).some((p) => get().status[p] !== 'exited')
    if (running) set({ confirmClose: id })
    else actions.closeWorkspace(id)
  },

  closeWorkspace(id: string): void {
    const closing = get().workspaces.find((w) => w.id === id)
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
        generation: omit(s.generation, gone)
      }
    })
    if (closing) void releaseWorktrees(closing.cwd, Object.values(closing.panes))
  },

  activate(id: string): void {
    set((s) => ({ activeId: id, zoomed: null, started: { ...s.started, [id]: true } }))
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
      status: { ...s.status, [paneId]: 'quiet' }
    }))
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
  clearAttention(paneId: string): void {
    if (get().status[paneId] === 'attention') actions.setStatus(paneId, 'quiet')
  },

  open: (dialog: Dialog) => set((s) => ({ dialog: s.dialog === dialog ? null : dialog })),
  toggleBroadcast: () => set((s) => ({ broadcast: !s.broadcast })),
  zoomFont: (step: number) =>
    set((s) => ({ fontSize: step ? Math.min(FONT.max, Math.max(FONT.min, s.fontSize + step)) : FONT.initial })),
  saveSettings: (settings: Pick<State, 'agents' | 'shell'>) => set(settings),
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
  shell: s.shell
})

/** Load saved state, then write changes back shortly after they happen. */
export async function hydrate(): Promise<void> {
  const [saved, shells] = await Promise.all([api.loadState(), api.listShells()])
  if (saved) set({ ...saved, started: saved.activeId ? { [saved.activeId]: true } : {} })
  set({ ready: true, shells })

  const keys = Object.keys(snapshot(get())) as (keyof SavedState)[]
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    return api.saveState(snapshot(get()))
  }
  useStore.subscribe((now, before) => {
    if (keys.every((k) => now[k] === before[k])) return
    clearTimeout(timer)
    timer = setTimeout(save, 400)
  })
  api.onClosing(save)
}
