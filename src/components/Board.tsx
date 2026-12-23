import { useState, type DragEvent } from 'react'
import { giveCard, reopenCard, startCard } from '../board'
import { cardTitle, projectKey, sameProject, STAGES } from '../cards'
import { hint } from '../commands'
import { actions, agentFor, paneOf, shortBranch, useStore } from '../store'
import type { Card, Stage, Worktree } from '../types'
import { CheckState, FinishButtons, Problem, summary, Worked } from './CardParts'
import { Confirm } from './Confirm'
import { useProject } from './useProject'

export const CARD_DRAG = 'application/x-card'
const isCard = (e: DragEvent) => e.dataTransfer.types.includes(CARD_DRAG)

function drop(id: string, stage: Stage, before?: string): void {
  const card = useStore.getState().cards.find((c) => c.id === id)
  if (!card) return
  if (stage === 'working' && card.stage === 'todo') return void startCard(id)
  actions.moveCard(id, stage, before)
}

/** One project's tasks, beside its terminals. */
export function Board({ cwd }: { cwd: string }) {
  const state = useStore()
  const cards = state.cards.filter((c) => sameProject(c.cwd, cwd))
  const [over, setOver] = useState<Stage | null>(null)
  const agents = state.agents.filter((a) => a.command)

  // Agents commit while they work, so look again whenever one finishes.
  const reviewing = cards.filter((c) => c.stage === 'review').map((c) => c.id).join()
  const { branch, worktrees, refresh } = useProject(cwd, reviewing)
  const checks = state.checks[projectKey(cwd)]

  return (
    <aside className="board" aria-label="Tasks" onMouseEnter={() => void refresh()}>
      <header>
        <h2 className="grow">Tasks</h2>
        <button title={`New task${hint('task')}`} onClick={() => actions.open('task')}>Add</button>
        <button className="icon" aria-label="Hide tasks" title={`Hide${hint('board')}`} onClick={actions.toggleBoard}>×</button>
      </header>
      <div className="stages">
        {STAGES.map(({ id, name }) => {
          const here = cards.filter((c) => c.stage === id)
          return (
            <section
              key={id}
              aria-label={name}
              className={`card-stage ${over === id ? 'over' : ''}`}
              onDragOver={(e) => {
                if (!isCard(e)) return
                e.preventDefault()
                setOver(id)
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
              onDrop={(e) => {
                setOver(null)
                const onto = (e.target as HTMLElement).closest<HTMLElement>('[data-card]')?.dataset.card
                if (isCard(e)) drop(e.dataTransfer.getData(CARD_DRAG), id, onto)
              }}
            >
              <h3>
                <span className="grow">{name} {here.length > 0 && <span className="count">{here.length}</span>}</span>
                {id === 'done' && here.length > 0 && <Confirm sure="Delete finished tasks" onConfirm={() => actions.deleteCards(here.map((c) => c.id))}>Clear...</Confirm>}
              </h3>
              {here.map((c) => (
                <CardView key={c.id} card={c} target={branch} worktree={worktrees.find((w) => w.path === c.pane?.worktree?.path)} refresh={refresh} />
              ))}
              {id === 'todo' && !cards.length && <p className="tip">Add a task, then start it or drag it onto an agent.</p>}
            </section>
          )
        })}
      </div>
      <footer>
        <label className="row">
          Start with
          <select className="grow" value={agents.some((a) => a.id === state.cardAgent) ? state.cardAgent : agents[0]?.id} onChange={(e) => useStore.setState({ cardAgent: e.target.value })}>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className={`check inline ${branch === null ? 'off' : ''}`} title={branch === null ? 'This folder is not a git repository with a commit' : 'Each started task gets its own copy of the project'}>
          <input type="checkbox" disabled={branch === null} checked={state.isolateCards && branch !== null} onChange={(e) => useStore.setState({ isolateCards: e.target.checked })} />
          Give each task its own worktree
        </label>
        <button className="checks" title={checks || 'Run a command when an agent finishes'} onClick={() => useStore.setState({ dialog: 'checks' })}>
          {checks ? `Checks: ${checks}` : 'Set up checks...'}
        </button>
      </footer>
    </aside>
  )
}

interface CardProps {
  card: Card
  /** What finished work merges into. */
  target?: string | null
  worktree?: Worktree
  refresh: () => Promise<void>
}

function CardView({ card, target, worktree, refresh }: CardProps) {
  const pane = useStore((s) => (card.pane ? paneOf(s, card.pane.id) : undefined))
  const agent = useStore((s) => card.pane && agentFor(s, card.pane))
  const busy = useStore((s) => s.busy !== null)
  const review = card.stage === 'review'
  const stopped = card.pane && !pane && card.stage !== 'todo' && card.stage !== 'done'
  return (
    <article
      className={`card ${card.stage}`}
      style={{ '--agent': agent?.color ?? 'var(--line)' } as React.CSSProperties}
      draggable
      onDragStart={(e) => e.dataTransfer.setData(CARD_DRAG, card.id)}
      data-card={card.id}
    >
      <div className="card-head">
        <button className="card-title" title={pane ? 'Go to its terminal' : 'Open task'} onClick={() => (pane ? actions.reveal(pane.id) : actions.editCard(card.id))}>
          {cardTitle(card)}
        </button>
        <button className="icon" aria-label="Open task" title="Open task" onClick={() => actions.editCard(card.id)}>⋯</button>
      </div>
      {agent && (
        <small>
          {[agent.name, card.pane?.worktree && shortBranch(card.pane.worktree.branch), stopped && 'closed'].filter(Boolean).join(', ')}
        </small>
      )}
      {card.unsent && <small>Send the task once the agent is ready.</small>}
      {card.stage !== 'todo' && <small><Worked card={card} /></small>}
      {review && worktree && <small>{summary(worktree)}</small>}
      {review && <CheckState card={card} />}
      {review && <Problem card={card} target={target} />}
      <div className="card-actions">
        {(card.stage === 'todo' || (card.stage === 'waiting' && !card.pane)) && <button disabled={busy} onClick={() => void startCard(card.id)}>Start</button>}
        {card.unsent && pane && <button className="primary" onClick={() => giveCard(card.id, pane.id)}>Send task</button>}
        {stopped && <button onClick={() => reopenCard(card.id)}>Reopen</button>}
        {review && <button onClick={() => actions.reviewCard(card.id)}>Review</button>}
        {review && <FinishButtons card={card} target={target} worktree={worktree} refresh={refresh} />}
      </div>
    </article>
  )
}
