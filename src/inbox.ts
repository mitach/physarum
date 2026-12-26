import { cardTitle } from './cards'
import type { IconName } from './components/Icon'
import { WHY } from './lead'
import { paneName, type State } from './store'
import type { Ask, Card } from './types'

export interface Matter {
  id: string
  group: 'Needs an answer' | 'Something went wrong' | 'Ready for you'
  icon: IconName
  title: string
  detail?: string
  project: string
  at: number
  /** Answered right here. */
  ask?: Ask
  card?: Card
  /** The pane to show. */
  pane?: string
  open?: 'job' | 'night' | 'review'
  job?: string
}

/** Everything that waits for the user, in every project. */
export function matters(s: State): Matter[] {
  const list: Matter[] = []
  const { jobs, night } = s
  for (const job of jobs) {
    const card = s.cards.find((c) => c.id === job.id)
    const base = { project: job.cwd, at: job.log.at(-1)?.at ?? 0, open: 'job' as const, job: job.id }
    const goal = card ? cardTitle(card) : 'The job'
    for (const ask of job.asks) list.push({ ...base, id: ask.id, group: 'Needs an answer', icon: 'lead', title: goal, ask })
    if (job.state === 'ready') list.push({ ...base, id: `${job.id}-ready`, group: 'Ready for you', icon: 'lead', title: goal, detail: 'The whole job is done. Review and merge it.' })
    if (job.state === 'paused' && job.why !== 'you') list.push({ ...base, id: `${job.id}-paused`, group: 'Something went wrong', icon: 'pause', title: goal, detail: `The job is paused. ${WHY[job.why ?? 'you']}` })
  }
  const panes = new Set<string>()
  for (const card of s.cards) {
    if (card.lead || (card.stage !== 'waiting' && card.stage !== 'review')) continue
    const pane = card.pane && s.workspaces.some((w) => w.panes[card.pane!.id]) ? card.pane.id : undefined
    if (pane) panes.add(pane)
    const led = !!card.job && jobs.some((j) => j.id === card.job)
    const activity = pane && s.activity[pane]
    const base = { id: card.id, title: cardTitle(card), project: card.cwd, at: card.since ?? card.created, card, pane }
    if (card.stage === 'waiting') {
      if (activity === 'needs-input') list.push({ ...base, group: 'Needs an answer', icon: 'terminal', detail: 'Its agent asks for permission or an answer.' })
      else if (activity === 'blocked') list.push({ ...base, group: 'Something went wrong', icon: 'clock', detail: 'Its agent reached a usage limit.' })
      else if (!led && !card.unsent) list.push({ ...base, group: 'Something went wrong', icon: 'warn', detail: activity === 'failed' ? card.said || 'An error stopped its agent.' : 'It stopped before it was done.' })
    } else if (!led) {
      if (card.check?.state === 'failed') list.push({ ...base, group: 'Something went wrong', icon: 'warn', detail: 'Its checks failed.', open: 'review' })
      else if (card.check?.state !== 'running') list.push({ ...base, group: 'Ready for you', icon: 'check', detail: card.said?.split('\n')[0] || 'Finished, and waits for your review.', open: 'review' })
    }
  }
  for (const w of s.workspaces) {
    for (const p of Object.values(w.panes)) {
      if (s.status[p.id] !== 'attention' || panes.has(p.id) || p.lead) continue
      const asks = s.activity[p.id] === 'needs-input'
      list.push({ id: p.id, group: asks ? 'Needs an answer' : 'Ready for you', icon: 'terminal', title: p.title ?? paneName(s, p), detail: asks ? 'Asks for permission or an answer.' : 'Has stopped working.', project: p.cwd, at: 0, pane: p.id })
    }
  }
  if (night?.ended && !night.seen) list.push({ id: 'night', group: 'Ready for you', icon: 'night', title: 'Overnight summary', detail: `${night.finished.length} of ${night.cards.length} tasks finished.`, project: '', at: night.ended, open: 'night' })
  const order = ['Needs an answer', 'Something went wrong', 'Ready for you']
  return list.toSorted((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || b.at - a.at)
}
