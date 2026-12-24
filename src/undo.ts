import type { Card, Pane } from './types'

/** Put deleted cards back where they were, as far as the others are still in place. */
export function putBack(cards: Card[], before: Card[], gone: string[]): Card[] {
  const next = [...cards]
  before.forEach((card, i) => {
    if (!gone.includes(card.id) || next.some((c) => c.id === card.id)) return
    // Behind the nearest one that came before it.
    const previous = before.slice(0, i).findLast((b) => next.some((c) => c.id === b.id))
    next.splice(previous ? next.findIndex((c) => c.id === previous.id) + 1 : 0, 0, card)
  })
  return next
}

/** Give cards their agents and queues back. Cards that have moved on since are left alone. */
export function rejoin(cards: Card[], before: Card[], panes: Pane[]): Card[] {
  return cards.map((card) => {
    const was = before.find((b) => b.id === card.id)
    if (!was) return card
    if (was.after && !card.after && !card.pane && card.stage === 'todo' && panes.some((p) => p.id === was.after)) return { ...card, after: was.after }
    const pane = panes.find((p) => p.id === was.pane?.id)
    if (!pane || (card.pane && card.pane.id !== pane.id)) return card
    // Its worktree was removed, which sent the card back to the start.
    if (!card.pane) return card.stage === 'todo' || card.stage === was.stage ? { ...card, pane, stage: was.stage === 'working' ? 'waiting' : was.stage } : card
    return { ...card, pane }
  })
}
