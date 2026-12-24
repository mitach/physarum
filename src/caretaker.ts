import { api } from './api'
import { startCard } from './board'
import { currentCard } from './cards'
import { nextDue, NOTHING, saysNothing } from './chores'
import { isSettled } from './review'
import { actions, notify, paneOf, useStore } from './store'
import type { Card, Chore } from './types'

const get = useStore.getState
const TICK_MS = 5000
/** Chores never crowd out what you are doing. */
const AT_ONCE = 2

const NOTE =
  `\n\nThis is a regular chore, and nobody may be watching. When something is unclear, make a careful choice and mention it at the end. Keep the changes small and easy to review. Commands may have to be approved, and that can take until someone is back. So read and change files with your own tools instead of the shell, and run commands one at a time, without cd or chaining them. If nothing needs doing, change no files and begin your answer with "${NOTHING}".`

const patch = (id: string, change: Partial<Chore>) => useStore.setState((s) => ({ chores: s.chores.map((c) => (c.id === id ? { ...c, ...change } : c)) }))
const openCard = (chore: Chore) => get().cards.find((c) => c.chore === chore.id && c.stage !== 'done')

/** Put a chore on the board, and start it if it may start by itself. */
export async function runChore(chore: Chore): Promise<void> {
  if (openCard(chore)) return
  const [id] = actions.addCards(chore.cwd, [chore.text], { chore: chore.id, agentId: chore.agentId, addedBy: 'the caretaker' })
  patch(chore.id, { last: Date.now() })
  if (!chore.start) return notify(`Time for a chore: ${chore.text.split('\n', 1)[0]}`)
  const problem = await startCard(id, { quiet: true, isolate: true, note: NOTE, mayCommit: chore.mayCommit, mayEdit: chore.mayEdit })
  if (problem) actions.noteOnCard(id, 'Could not be started', problem)
}

/** Finished chores that were looked at, so that one you bring back stays. */
const looked = new Set<string>()

/** A chore that found nothing to do shouldn't ask for a review. */
async function putAway(card: Card): Promise<void> {
  const tree = card.pane?.worktree
  if (tree) {
    const found = (await api.listWorktrees(card.cwd)).find((w) => w.path === tree.path)
    if (found?.ahead || found?.changed) return
  }
  const now = get().cards.find((c) => c.id === card.id)
  if (now?.stage !== 'review') return
  actions.noteOnCard(card.id, 'Nothing needed doing')
  actions.moveCard(card.id, 'done')
  const pane = card.pane && paneOf(get(), card.pane.id)
  if (!pane || currentCard(get().cards, pane.id)?.id !== card.id) return
  actions.closePane(pane.id, false)
  if (tree && !(await api.removeWorktree(card.cwd, tree.branch, false).catch(() => true))) actions.forgetWorktree(tree.path)
}

async function step(): Promise<void> {
  const s = get()
  const idle = s.cards.find((c) => c.chore && c.stage === 'review' && c.check?.state !== 'running' && saysNothing(c.said) && isSettled(c.id) && !looked.has(c.id))
  if (idle) {
    looked.add(idle.id)
    await putAway(idle)
  }
  if (s.busy) return
  const now = Date.now()
  const busy = s.cards.filter((c) => c.chore && c.stage === 'working').length
  const mayStart = busy < AT_ONCE && (!s.night || !!s.night.ended)
  const due = s.chores.find((c) => c.on && c.next <= now && (mayStart || !c.start || openCard(c)))
  if (!due) return
  // One that is still open isn't added again. It simply gets its next turn.
  if (openCard(due)) return patch(due.id, { next: nextDue(due.every, due.time, now) })
  patch(due.id, { next: nextDue(due.every, due.time, now) })
  await runChore(due)
}

/** Chores that came due while Physarum was closed run once when it opens. */
export function watchChores(): void {
  let stepping = false
  setInterval(() => {
    if (stepping || !get().chores.length) return
    stepping = true
    void step()
      .catch((e) => console.error('A chore had a problem', e))
      .finally(() => (stepping = false))
  }, TICK_MS)
}
