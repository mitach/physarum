import { api } from './api'
import { projectKey } from './cards'
import { projectOf } from './spending'
import { useStore, type State } from './store'

const GB = 1024 ** 3
const LOOK_MS = 5000
/** An agent needs a while to take what it needs, so the next one waits until that shows. */
const SETTLE_MS = 15_000
const ROOM = 2 * GB

export const gigabytes = (bytes: number): string => (bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`)

let last = 0
/** Remember that an agent was started just now. */
export const startedAgent = (): void => void (last = Date.now())

export const isShort = (s: Pick<State, 'memory' | 'keepFree'>): boolean => !!s.memory && s.keepFree > 0 && s.memory.free < s.keepFree * GB

/** Whether another agent should wait. With none at work one may always start, or nothing would ever go on. */
export function mustWait(s: Pick<State, 'memory' | 'keepFree'>, atWork: number, now = Date.now()): boolean {
  if (!s.memory || !s.keepFree || !atWork) return false
  return isShort(s) || (s.memory.free < s.keepFree * GB + ROOM && now - last < SETTLE_MS)
}

export interface Use { project: string; bytes: number; panes: number }
/** What each project's panes use, most first. Agents in worktrees count for their project. */
export function byProject(s: Pick<State, 'workspaces'>, panes: Record<string, number>): Use[] {
  const found = new Map<string, Use>()
  for (const [id, bytes] of Object.entries(panes)) {
    const pane = s.workspaces.flatMap((w) => Object.values(w.panes)).find((p) => p.id === id.split(':')[0])
    if (!pane) continue
    const project = projectOf(pane.cwd)
    const use = found.get(projectKey(project)) ?? { project, bytes: 0, panes: 0 }
    found.set(projectKey(project), { ...use, bytes: use.bytes + bytes, panes: use.panes + 1 })
  }
  return [...found.values()].sort((a, b) => b.bytes - a.bytes)
}

export function watchMemory(): void {
  const look = () => void api.memory(false).then((m) => m && useStore.setState({ memory: { free: m.free, total: m.total } }), () => {})
  look()
  setInterval(look, LOOK_MS)
}
