import { api } from './api'
import { cardTitle } from './cards'
import { actions, agentFor, folderName, notify, paneName, type State, useStore } from './store'

/** Something that closing the app would cut short. */
export interface Unfinished {
  id: string
  what: string
  /** What it is doing. */
  doing: string
  pane?: string
}

/** Everything that would be cut short, or left without an answer. */
export function unfinished(s: State): Unfinished[] {
  const list: Unfinished[] = []
  for (const w of s.workspaces) {
    if (!s.started[w.id]) continue
    for (const pane of Object.values(w.panes)) {
      if (!agentFor(s, pane).command || s.status[pane.id] === 'exited') continue
      const asks = s.activity[pane.id] === 'needs-input'
      if (!asks && s.activity[pane.id] !== 'working' && s.status[pane.id] !== 'working') continue
      list.push({ id: pane.id, what: pane.title ?? paneName(s, pane), doing: asks ? `asks you something in ${w.name}` : `is working in ${w.name}`, pane: pane.id })
    }
  }
  for (const c of s.cards) {
    if (c.check?.state === 'running') list.push({ id: `check-${c.id}`, what: cardTitle(c), doing: 'is being checked' })
    if (c.aiReview?.state === 'running') list.push({ id: `review-${c.id}`, what: cardTitle(c), doing: 'is being reviewed' })
  }
  if (s.night && !s.night.ended) list.push({ id: 'night', what: 'The night run', doing: 'is not over' })
  for (const j of s.jobs) if (j.state === 'planning' || j.state === 'working') list.push({ id: j.id, what: s.jobs.length > 1 ? `The job in ${folderName(j.cwd)}` : 'The job', doing: 'is not finished' })
  return list
}

/** Between two steps, such as an agent and its checks, there is a moment without any work. */
const CALM_MS = 5000

let calm: ReturnType<typeof setTimeout> | undefined
const stopWaiting = () => {
  clearTimeout(calm)
  calm = undefined
}

/** The window was asked to close. Returns whether it can right away. */
export function mayClose(): boolean {
  if (!unfinished(useStore.getState()).length) return true
  useStore.setState({ closing: 'asked', menu: null })
  return false
}

export function closeWhenDone(): void {
  useStore.setState({ closing: 'waiting' })
  look(useStore.getState())
}

export function stayOpen(): void {
  const waited = useStore.getState().closing === 'waiting'
  stopWaiting()
  useStore.setState({ closing: null })
  if (waited) notify('Physarum stays open.')
}

function look(s: State): void {
  if (s.closing !== 'waiting' || unfinished(s).length) return stopWaiting()
  calm ??= setTimeout(() => {
    calm = undefined
    const now = useStore.getState()
    if (now.closing === 'waiting' && !unfinished(now).length) void actions.quit()
  }, CALM_MS)
}

export function watchClosing(): void {
  api.onClosing(() => {
    if (mayClose()) return void actions.quit()
    api.keepOpen()
  })
  useStore.subscribe((now) => {
    if (now.closing === 'waiting' || calm) look(now)
  })
}
