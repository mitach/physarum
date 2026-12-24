import type { AgentEvent, Card, Night } from './types'

/** The next time a clock shows `time`, such as "07:00". */
export function nextTime(time: string, now: number): number {
  const [hours, minutes] = time.split(':').map(Number)
  const at = new Date(now)
  at.setHours(hours, minutes, 0, 0)
  if (at.getTime() <= now) at.setDate(at.getDate() + 1)
  return at.getTime()
}

/** The chosen tasks, and others that were started that night, such as from an agent's queue. A job and chores go their own way. */
export const ofNight = (cards: Card[], night: Night): Card[] =>
  cards.filter((c) => night.cards.includes(c.id) || (!c.job && !c.chore && (c.started ?? 0) >= night.started && (c.started ?? 0) <= (night.ended ?? Infinity)))

export type Outcome = 'ready' | 'you' | 'blocked' | 'working' | 'todo' | 'done'

export const OUTCOMES: { id: Outcome; name: string }[] = [
  { id: 'you', name: 'Needs you' },
  { id: 'blocked', name: 'Waiting to continue' },
  { id: 'ready', name: 'Ready to review' },
  { id: 'working', name: 'Still working' },
  { id: 'todo', name: 'Not started' },
  { id: 'done', name: 'Done' }
]

export function outcome(card: Card, night: Night, activity: Record<string, AgentEvent['type']>): Outcome {
  if (card.stage === 'todo') return night.failed.includes(card.id) ? 'you' : 'todo'
  if (card.stage === 'waiting') return card.pane && activity[card.pane.id] === 'blocked' && !night.ended ? 'blocked' : 'you'
  if (card.stage === 'review') return card.check?.state === 'failed' ? 'you' : 'ready'
  return card.stage
}
