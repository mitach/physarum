import { alert } from './alerts'
import { api } from './api'
import { mustWait, startedAgent } from './memory'
import { startCard } from './board'
import { byPriority, currentCard, nextCard } from './cards'
import { ofNight, OUTCOMES, outcome } from './nightly'
import { fixChecks, isSettled } from './review'
import { actions, notify, paneOf, useStore } from './store'
import type { Card, Night } from './types'

const get = useStore.getState
const TICK_MS = 1000
/** Usage limits last hours, so there is no hurry to find out that one has passed. */
const REST_MS = 30 * 60_000

const NOTE =
  '\n\nNobody is at the computer to answer questions. When something is unclear, make a sensible choice and mention it at the end. ' +
  'Commit your work on this branch when you are done. You are already in the right folder, so use plain git commands without cd or -C.'

const running = () => {
  const { night } = get()
  return night && !night.ended ? night : null
}
const change = (next: Partial<Night>) => useStore.setState((s) => ({ night: s.night && { ...s.night, ...next } }))
const agentOf = (card: Card) => card.pane?.agentId ?? card.agentId ?? get().cardAgent
const isBlocked = (card: Card) => card.stage === 'waiting' && !!card.pane && get().activity[card.pane.id] === 'blocked'

export async function startNight(cards: string[], atOnce: number, until: number, mayCommit: boolean): Promise<void> {
  useStore.setState({ night: { started: Date.now(), until, cards, atOnce, mayCommit, failed: [], finished: [], fixed: [], resting: {} } })
  await api.keepAwake(true).catch((e) => notify(String(e)))
}

export function endNight(reason: Night['reason']): void {
  if (!running()) return
  change({ ended: Date.now(), reason, resting: {} })
  void api.keepAwake(get().jobs.some((j) => j.away)).catch(() => {})
  const s = get()
  const found = ofNight(s.cards, s.night!).map((c) => outcome(c, s.night!, s.activity))
  const counts = OUTCOMES.flatMap(({ id, name }) => {
    const n = found.filter((o) => o === id).length
    return n ? [`${name}: ${n}`] : []
  })
  if (reason !== 'stopped') alert({ kind: 'night', title: 'The night run is over', body: counts.join(', '), open: 'night' })
}

/** Try blocked agents again now instead of when their rest is over. */
export const wakeAgents = () => change({ resting: Object.fromEntries(Object.keys(running()?.resting ?? {}).map((agent) => [agent, Date.now()])) })

/** Restart an agent that hit a limit. Its terminal may be showing a menu, where typing could choose something. */
function resume(card: Card): void {
  actions.restartWith(card.pane!.id, 'Continue with the task where you left off.')
  actions.patchCard(card.id, { stage: 'working' })
}

/** Deal with a task whose agent has stopped and whose checks have run. */
async function finish(card: Card, night: Night): Promise<void> {
  const pane = card.pane && paneOf(get(), card.pane.id)
  if (pane && card.check?.state === 'failed' && !night.fixed.includes(card.id)) {
    change({ fixed: [...night.fixed, card.id] })
    if (fixChecks(card, true)) return
  }
  const tree = card.pane?.worktree
  const found = tree && (await api.listWorktrees(card.cwd).catch(() => [])).find((w) => w.path === tree.path)
  const now = get().cards.find((c) => c.id === card.id)
  // Someone may be up and have sent it back meanwhile.
  if (now?.stage !== 'review' || !running()) return
  if (found && !found.ahead && !found.changed) actions.noteOnCard(card.id, 'Finished without changing any files')
  change({ finished: [...running()!.finished, card.id] })
  // Its work is safe in its branch, so make room. It can be reopened from the card.
  if (pane && found?.ahead && !found.changed && !nextCard(get().cards, pane.id) && currentCard(get().cards, pane.id)?.id === card.id) actions.closePane(pane.id, false)
}

async function step(night: Night): Promise<void> {
  if (Date.now() >= night.until) return endNight('time')
  const s = get()
  const tonight = ofNight(s.cards, night)
  const chosen = tonight.filter((c) => night.cards.includes(c.id))

  for (const card of chosen) {
    if (card.stage === 'review' && !night.finished.includes(card.id) && isSettled(card.id)) return finish(card, night)
  }

  // An agent that hits a limit rests, and so do others like it.
  const blocked = chosen.filter(isBlocked)
  const restedAt = (card: Card) => night.resting[agentOf(card)] ?? 0
  const rested = (card: Card) => restedAt(card) <= Date.now()
  for (const card of blocked) {
    // Only running into it after the last rest starts a new one.
    if ((card.since ?? 0) > restedAt(card)) return change({ resting: { ...night.resting, [agentOf(card)]: Date.now() + REST_MS } })
  }

  const busy = tonight.filter((c) => c.stage === 'working' || c.check?.state === 'running' || (c.stage === 'review' && chosen.includes(c) && !night.finished.includes(c.id)))
  const waiting = byPriority(chosen.filter((c) => c.stage === 'todo' && !c.after && !night.failed.includes(c.id)))
  if (!busy.length && !blocked.length && !waiting.length) return endNight('finished')
  if (busy.length >= night.atOnce || s.busy) return

  const again = blocked.find(rested)
  if (again) return resume(again)
  const next = waiting.find(rested)
  if (!next) return
  if (mustWait(get(), busy.length)) return
  startedAgent()
  const problem = await startCard(next.id, { quiet: true, isolate: true, note: NOTE, mayCommit: night.mayCommit })
  if (problem && running()) {
    actions.noteOnCard(next.id, 'Could not be started', problem)
    change({ failed: [...running()!.failed, next.id] })
  }
}

/** Keep the night going. Does next to nothing while there is none. */
export function watchNight(): void {
  let stepping = false
  setInterval(() => {
    const night = running()
    if (!night || stepping) return
    stepping = true
    void step(night)
      .catch((e) => console.error('The night run had a problem', e))
      .finally(() => (stepping = false))
  }, TICK_MS)
}
