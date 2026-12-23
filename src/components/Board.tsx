import { useCallback, useEffect, useState, type DragEvent } from 'react'
import { api } from '../api'
import { ask, COMMIT_PROMPT, giveCard, reopenCard, resolvePrompt, startCard } from '../board'
import { cardTitle, sameProject, STAGES } from '../cards'
import { hint } from '../commands'
import { actions, agentFor, notify, paneOf, shortBranch, useStore } from '../store'
import type { Card, Conflict, Stage, Worktree } from '../types'
import { Confirm } from './Confirm'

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
  const [branch, setBranch] = useState<string | null | undefined>(undefined)
  const [worktrees, setWorktrees] = useState<Worktree[]>([])
  const agents = state.agents.filter((a) => a.command)

  const refresh = useCallback(async () => {
    const project = await api.gitProject(cwd)
    setBranch(project ? (project.branch ?? 'the current commit') : null)
    setWorktrees(project ? await api.listWorktrees(cwd).catch(() => []) : [])
  }, [cwd])
  // Agents commit while they work, so look again whenever one finishes.
  const reviewing = cards.filter((c) => c.stage === 'review').map((c) => c.id).join()
  useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh, reviewing])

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
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [error, setError] = useState('')
  const [merging, setMerging] = useState(false)
  useEffect(() => {
    setConflict(null)
    setError('')
  }, [card.stage])

  const merge = async () => {
    setMerging(true)
    setError('')
    try {
      const clash = await api.mergeWorktree(card.cwd, worktree!.branch)
      setConflict(clash)
      if (!clash) {
        notify(`Merged ${shortBranch(worktree!.branch)} into ${target}.`)
        actions.moveCard(card.id, 'done')
      }
    } catch (e) {
      setError(String(e))
    }
    setMerging(false)
    await refresh()
  }

  const review = card.stage === 'review'
  const changed = worktree?.changed ?? 0
  const ahead = worktree?.ahead ?? 0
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
          {agent.name}{card.pane?.worktree && `, ${shortBranch(card.pane.worktree.branch)}`}{stopped && ', closed'}
        </small>
      )}
      {card.unsent && <small>Send the task once the agent is ready.</small>}
      {review && worktree && (
        <small>
          {changed ? `${changed} ${changed === 1 ? 'file' : 'files'} not committed` : ahead ? `${ahead} new ${ahead === 1 ? 'commit' : 'commits'}` : 'Nothing to merge'}
        </small>
      )}
      {conflict && <small className="error" role="alert">Nothing was merged. It conflicts with {target} in {conflict.files.join(', ')}.</small>}
      {error && <small className="error" role="alert">{error}</small>}
      <div className="card-actions">
        {(card.stage === 'todo' || (card.stage === 'waiting' && !card.pane)) && <button disabled={busy} onClick={() => void startCard(card.id)}>Start</button>}
        {card.unsent && pane && <button className="primary" onClick={() => giveCard(card.id, pane.id)}>Send task</button>}
        {stopped && <button onClick={() => reopenCard(card.id)}>Reopen</button>}
        {review && pane && changed > 0 && (
          <button onClick={() => ask(pane.id, COMMIT_PROMPT, 'Asked the agent to commit. Merge once it has finished.')}>Ask to commit</button>
        )}
        {review && pane && conflict && (
          <button onClick={() => ask(pane.id, resolvePrompt(conflict.target), 'Asked the agent to resolve the conflict. Merge again once it has finished.')}>Ask to resolve</button>
        )}
        {review && ahead > 0 && !changed && <button className="primary" disabled={merging} onClick={() => void merge()}>Merge</button>}
        {review && <button title="Finish without merging" onClick={() => actions.moveCard(card.id, 'done')}>Done</button>}
      </div>
    </article>
  )
}
