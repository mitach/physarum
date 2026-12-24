import { cardTitle } from '../cards'
import { arrange, vein } from '../jobmap'
import { clashing, missing } from '../jobplan'
import { actions, paneOf, shortBranch, useStore } from '../store'
import type { Card, Job } from '../types'
import { Icon, Logo, type IconName } from './Icon'

const WIDTH = 152
const HEIGHT = 48
const GAP = 14
const ENDS = 60
const PAD = 14

type Look = 'waits' | 'next' | 'working' | 'asks' | 'review' | 'done' | 'lost'
const ICON: Record<Look, IconName> = { waits: 'clock', next: 'play', working: 'spark', asks: 'bell', review: 'eye', done: 'check', lost: 'close' }

/** The job as a living network: it grows from the lead through the tasks into the branch. */
export function JobMap({ job, tasks }: { job: Job; tasks: Card[] }) {
  const state = useStore()
  const spots = arrange(tasks)
  const cols = Math.max(1, ...spots.map((s) => s.col))
  const tallest = Math.max(1, ...spots.map((s) => spots.filter((x) => x.col === s.col).length))
  // Spread out over the dialog, but keep lines short in a small job.
  const room = (820 - ENDS * 2 - PAD * 2 - WIDTH) / Math.max(1, cols - 1)
  const step = Math.min(WIDTH + 90, Math.max(WIDTH + 24, room))
  const width = PAD * 2 + ENDS * 2 + step * (cols - 1) + WIDTH
  const height = tallest * (HEIGHT + GAP) + PAD * 2
  const middle = height / 2
  const at = new Map(spots.map((s) => [s.id, { x: PAD + ENDS + (s.col - 1) * step, y: middle + s.row * (HEIGHT + GAP) }]))
  const look = (c: Card): Look =>
    c.lost ? 'lost'
    : c.stage === 'done' ? 'done'
    : c.stage === 'review' ? 'review'
    : c.stage === 'waiting' ? 'asks'
    : c.stage === 'working' ? 'working'
    : missing(state.cards, c).length || clashing(state.cards, c).length ? 'waits' : 'next'
  const needed = new Set(tasks.flatMap((t) => t.needs ?? []))
  const lines = tasks.flatMap((t) => {
    const to = at.get(t.task!)!
    const from = (t.needs ?? []).filter((n) => at.has(n))
    const mood = look(t)
    const lit = mood === 'done' ? 'fed' : mood === 'waits' || mood === 'next' || mood === 'lost' ? '' : 'live'
    const into = from.length
      ? from.map((n) => ({ key: `${n}-${t.task}`, d: vein(at.get(n)!.x + WIDTH, at.get(n)!.y, to.x, to.y, n + t.task), mood: lit }))
      : [{ key: `lead-${t.task}`, d: vein(PAD + 40, middle, to.x, to.y, t.task!), mood: lit }]
    return needed.has(t.task!) || mood === 'lost' ? into : [...into, { key: `${t.task}-end`, d: vein(to.x + WIDTH, to.y, width - PAD - 40, middle, t.task!), mood: mood === 'done' ? 'fed' : '' }]
  })
  const still = job.state === 'paused'
  return (
    <div className={`job-map ${still ? 'still' : ''}`} tabIndex={0} role="group" aria-label="Map of the job">
      <div style={{ width, height }}>
        <svg width={width} height={height} aria-hidden="true">
          {lines.map((l) => <path key={l.key} d={l.d} className={l.mood} />)}
          {lines.filter((l) => l.mood === 'live').map((l) => <path key={`${l.key}-flow`} d={l.d} className="flow" />)}
        </svg>
        <button className={`map-end ${job.state === 'planning' ? 'live' : ''}`} style={{ left: PAD, top: middle - 20 }} title="The lead's terminal" onClick={() => { const pane = state.cards.find((c) => c.id === job.id)?.pane; if (pane && paneOf(state, pane.id)) actions.reveal(pane.id) }}>
          <Logo size={22} />
        </button>
        {tasks.map((t) => {
          const spot = at.get(t.task!)!
          const role = state.roles.find((r) => r.id === t.role)
          const mood = look(t)
          const pane = t.pane && paneOf(state, t.pane.id)
          return (
            <button key={t.id} className={`map-task ${mood}`} style={{ left: spot.x, top: spot.y - HEIGHT / 2, width: WIDTH, height: HEIGHT, '--c': role?.color ?? 'var(--dim)' } as React.CSSProperties} title={`${t.task}: ${cardTitle(t)}`} onClick={() => (pane ? actions.reveal(pane.id) : actions.editCard(t.id))}>
              <span>{cardTitle(t)}</span>
              <small><Icon name={ICON[mood]} size={12} />{t.task}{role && ` ${role.name}`}</small>
            </button>
          )
        })}
        <span className={`map-end ${job.state === 'ready' ? 'live' : ''}`} style={{ left: width - PAD - 40, top: middle - 20 }} title={`Everything accepted is on ${shortBranch(job.branch)}`}><Icon name="branch" size={18} /></span>
      </div>
    </div>
  )
}
