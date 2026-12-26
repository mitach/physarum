import type { AgentEvent, Card, CardEvent, Pane, Stage } from './types'

export const STAGES: { id: Stage; name: string }[] = [
  { id: 'todo', name: 'To do' },
  { id: 'working', name: 'Working' },
  { id: 'waiting', name: 'Needs you' },
  { id: 'review', name: 'Review' },
  { id: 'done', name: 'Done' }
]

/** Windows paths ignore case, and a folder can be written with or without a trailing slash. */
export const projectKey = (cwd: string) => cwd.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
export const sameProject = (a: string, b: string) => projectKey(a) === projectKey(b)

export const uniqueProjects = (cwds: string[]) => cwds.filter((cwd, i) => cwds.findIndex((other) => sameProject(cwd, other)) === i)

export const cardTitle = (card: Card) => card.text.split('\n', 1)[0]

const MAX_HISTORY = 100
export const remember = (card: Card, event: CardEvent): Card => ({ ...card, history: [...(card.history ?? []), event].slice(-MAX_HISTORY) })

/** Record when cards changed column, and how long each was worked on. */
export function stamp(before: Card[], after: Card[], now: number): Card[] {
  if (before === after) return after
  const old = new Map(before.map((c) => [c.id, c]))
  return after.map((card) => {
    const was = old.get(card.id)
    if (!was || was.stage === card.stage) return card
    return remember({ ...card, since: now, worked: workedFor(was, now) }, { at: now, stage: card.stage })
  })
}

export const workedFor = (card: Card, now: number) => (card.worked ?? 0) + (card.stage === 'working' ? now - (card.since ?? now) : 0)

export function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** The card a pane is on: the last one it was given. */
export function currentCard(cards: Card[], paneId: string): Card | undefined {
  return cards.filter((c) => c.pane?.id === paneId).reduce<Card | undefined>((a, b) => (a && (a.started ?? 0) > (b.started ?? 0) ? a : b), undefined)
}

const change = (cards: Card[], card: Card, next: Partial<Card>) => cards.map((c) => (c === card ? { ...c, ...next } : c))

/** Move a pane's card to match what its agent reports. Returns the same array when nothing changes. */
export function follow(cards: Card[], paneId: string, event: AgentEvent['type']): Card[] {
  const card = currentCard(cards, paneId)
  // A lead pauses all the time while its job goes on.
  if (!card || card.stage === 'done' || card.lead) return cards
  const stage: Stage =
    event === 'working' ? 'working'
    : event === 'needs-input' || event === 'failed' || event === 'blocked' ? 'waiting'
    : event === 'done' ? 'review'
    // Interrupted, or the agent quit.
    : card.stage === 'working' ? 'waiting'
    : card.stage
  // An agent that waits for its task isn't working on it, whatever it does.
  if (stage === card.stage || (card.unsent && card.stage !== 'working')) return cards
  return change(cards, card, { stage })
}

/** Remember closed panes on their cards, so the agent can be reopened. */
export function retire(cards: Card[], closed: Pane[]): Card[] {
  return cards.map((c) => {
    const pane = closed.find((p) => p.id === c.pane?.id)
    if (c.after && closed.some((p) => p.id === c.after)) return { ...c, after: undefined }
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
  const { pane, unsent, after, ...rest } = card
  const moved: Card = stage === 'todo' ? { ...rest, stage, after } : { ...rest, pane, stage, unsent: stage === 'done' ? undefined : unsent }
  const others = cards.filter((c) => c !== card)
  const at = others.findIndex((c) => c.id === before)
  return at < 0 ? [...others, moved] : [...others.slice(0, at), moved, ...others.slice(at)]
}

/** What an agent is told. */
export const promptFor = (card: Card) => (card.files?.length ? `${card.text}\n\nAttached files:\n${card.files.map((f) => `- ${f}`).join('\n')}` : card.text)

/** The task a pane's agent takes next. */
export const nextCard = (cards: Card[], paneId: string): Card | undefined => byPriority(cards.filter((c) => c.after === paneId && c.stage === 'todo'))[0]

/** Which attempt at its task a card is, such as "attempt 2 of 3". */
export function attempt(cards: Card[], card: Card): string | undefined {
  if (!card.group) return undefined
  const all = cards.filter((c) => c.group === card.group).toSorted((a, b) => a.created - b.created)
  return all.length > 1 ? `attempt ${all.indexOf(card) + 1} of ${all.length}` : undefined
}

export const shortCount = (n: number) => (n < 1000 ? `${n}` : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1)}M`)

const RANK = { high: 0, normal: 1, low: 2 }
/** Keeps your own order among equals. */
export const byPriority = (cards: Card[]) => cards.toSorted((a, b) => RANK[a.priority ?? 'normal'] - RANK[b.priority ?? 'normal'])

export const parseLabels = (text: string) => [...new Set(text.split(',').map((l) => l.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase()).filter(Boolean))]
/** The same label always gets the same color. */
export const labelColor = (label: string) => `hsl(${[...label].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 7)} 45% 68%)`

/** Whether a card has every word. `#word` only looks at labels. */
export function matches(card: Card, query: string, agent = ''): boolean {
  const text = `${card.text} ${agent} ${card.model ?? ''} ${card.labels?.join(' ') ?? ''} ${card.cwd.split('\\').pop()}`.toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => (w[0] === '#' ? !!card.labels?.some((l) => l.startsWith(w.slice(1))) : text.includes(w)))
}

/** Lines of a pasted list, without bullets, numbers or checkboxes. */
export const listItems = (text: string) =>
  text.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])?\s*(?:\[[ xX]?\]\s*)?/, '').trim()).filter(Boolean)
