import type { AgentEvent, Card, Pane, Stage } from './types'

export const STAGES: { id: Stage; name: string }[] = [
  { id: 'todo', name: 'To do' },
  { id: 'working', name: 'Working' },
  { id: 'waiting', name: 'Needs you' },
  { id: 'review', name: 'Review' },
  { id: 'done', name: 'Done' }
]

/** Windows paths ignore case, and a folder can be written with or without a trailing slash. */
const key = (cwd: string) => cwd.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
export const sameProject = (a: string, b: string) => key(a) === key(b)

export const cardTitle = (card: Card) => card.text.split('\n', 1)[0]

/** The card a pane is on: the last one it was given. */
export function currentCard(cards: Card[], paneId: string): Card | undefined {
  return cards.filter((c) => c.pane?.id === paneId).reduce<Card | undefined>((a, b) => (a && (a.started ?? 0) > (b.started ?? 0) ? a : b), undefined)
}

const change = (cards: Card[], card: Card, next: Partial<Card>) => cards.map((c) => (c === card ? { ...c, ...next } : c))

/** Move a pane's card to match what its agent reports. Returns the same array when nothing changes. */
export function follow(cards: Card[], paneId: string, event: AgentEvent['type']): Card[] {
  const card = currentCard(cards, paneId)
  if (!card || card.stage === 'done') return cards
  const stage: Stage =
    event === 'working' ? 'working'
    : event === 'needs-input' ? 'waiting'
    : event === 'done' ? 'review'
    // Interrupted, or the agent quit.
    : card.stage === 'working' ? 'waiting'
    : card.stage
  // A task that hasn't been sent isn't being worked on, whatever the agent does.
  if (stage === card.stage || card.unsent) return cards
  return change(cards, card, { stage })
}

/** Remember closed panes on their cards, so the agent can be reopened. */
export function retire(cards: Card[], closed: Pane[]): Card[] {
  return cards.map((c) => {
    const pane = closed.find((p) => p.id === c.pane?.id)
    return pane ? { ...c, pane, stage: c.stage === 'working' ? 'waiting' : c.stage } : c
  })
}

/** Forget agents whose worktree was removed. Unfinished tasks go back to the start. */
export function forgetWorktree(cards: Card[], path: string): Card[] {
  return cards.map((c) => {
    if (c.pane?.worktree?.path !== path) return c
    const { pane: _, unsent: __, ...rest } = c
    return { ...rest, stage: c.stage === 'working' || c.stage === 'waiting' ? 'todo' : c.stage }
  })
}

/** Put a card in a column, above another card or at the end. */
export function moveCard(cards: Card[], id: string, stage: Stage, before?: string): Card[] {
  const card = cards.find((c) => c.id === id)
  if (!card || before === id) return cards
  const { pane, unsent, ...rest } = card
  const moved: Card = stage === 'todo' ? { ...rest, stage } : { ...rest, pane, stage, unsent: stage === 'done' ? undefined : unsent }
  const others = cards.filter((c) => c !== card)
  const at = others.findIndex((c) => c.id === before)
  return at < 0 ? [...others, moved] : [...others.slice(0, at), moved, ...others.slice(at)]
}

/** Lines of a pasted list, without bullets, numbers or checkboxes. */
export const listItems = (text: string) =>
  text.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])?\s*(?:\[[ xX]?\]\s*)?/, '').trim()).filter(Boolean)
