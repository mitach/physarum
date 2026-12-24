import { useEffect, useState, type DragEvent } from 'react'
import { giveCard, reopenCard, startCard } from '../board'
import { attempt, byPriority, cardTitle, currentCard, labelColor, matches, projectKey, sameProject, STAGES, uniqueProjects } from '../cards'
import { hint } from '../commands'
import { missing } from '../jobplan'
import { actions, agentFor, folderName, paneOf, shortBranch, useStore } from '../store'
import type { Card, Stage, Worktree } from '../types'
import { CheckState, FinishButtons, isLed, Problem, summary, Worked, RoleTag } from './CardParts'
import { Confirm } from './Confirm'
import { Icon } from './Icon'
import { openCardMenu } from './CardMenu'
import { useProject, useProjects, type Project } from './useProject'

export const CARD_DRAG = 'application/x-card'
const isCard = (e: DragEvent) => e.dataTransfer.types.includes(CARD_DRAG)

function drop(id: string, stage: Stage, before?: string): void {
  const card = useStore.getState().cards.find((c) => c.id === id)
  if (!card) return
  if (card.lead) return useStore.setState({ dialog: 'job' })
  if (stage === 'working' && card.stage === 'todo') return void startCard(id)
  actions.moveCard(id, stage, before)
}

/** Agents commit while they work, so look again whenever one finishes. */
const reviewing = (cards: Card[]) => cards.filter((c) => c.stage === 'review').map((c) => c.id).join()

/** One project's tasks, beside its terminals. */
export function Board({ cwd }: { cwd: string }) {
  const cards = useStore((s) => s.cards).filter((c) => sameProject(c.cwd, cwd))
  const checks = useStore((s) => s.checks[projectKey(cwd)])
  const [query, setQuery] = useState('')
  const { branch, worktrees, refresh } = useProject(cwd, reviewing(cards))
  return (
    <aside className="board" aria-label="Tasks" onMouseEnter={() => void refresh()}>
      <header>
        <h2 className="grow">Tasks</h2>
        <button title={`Have an agent suggest tasks${hint('plan')}`} onClick={() => actions.open('plan')}>Plan</button>
        <button title={`Have a lead split up a big job and run it${hint('job')}`} onClick={() => actions.open('job')}>Lead</button>
        <button title={`New task${hint('task')}`} onClick={() => actions.open('task')}>Add</button>
        <button className="icon" aria-label="All projects" title={`All projects, full screen${hint('full-board')}`} onClick={() => actions.showFullBoard(true)}><Icon name="maximize" size={14} /></button>
        <button className="icon" aria-label="Hide tasks" title={`Hide${hint('board')}`} onClick={actions.toggleBoard}><Icon name="close" size={14} /></button>
      </header>
      {cards.length > 0 && <Search value={query} onChange={setQuery} />}
      <Columns cards={cards} query={query} onQuery={setQuery} projects={{ [projectKey(cwd)]: { branch: branch ?? null, worktrees } }} refresh={refresh} urgentFirst />
      <footer>
        <StartWith />
        <label className={`check inline ${branch === null ? 'off' : ''}`} title={branch === null ? 'This folder is not a git repository with a commit' : 'Each started task gets its own copy of the project'}>
          <Isolate disabled={branch === null} />
          Give each task its own worktree
        </label>
        <div className="row">
          <button className="checks grow" title={checks || 'Run a command when an agent finishes'} onClick={() => useStore.setState({ dialog: 'checks' })}>
            {checks ? `Checks: ${checks}` : 'Set up checks...'}
          </button>
          <button title={`Work through tasks while you are away${hint('night')}`} onClick={() => actions.open('night')}>Overnight...</button>
        </div>
      </footer>
    </aside>
  )
}

/** Every project's tasks, in place of the terminals. */
export function FullBoard() {
  const all = useStore((s) => s.cards)
  const state = useStore()
  const project = state.boardProject
  const cards = project ? all.filter((c) => sameProject(c.cwd, project)) : all
  const [query, setQuery] = useState('')
  const withCards = uniqueProjects(all.map((c) => c.cwd))
  const { projects, refresh } = useProjects(withCards, reviewing(all))
  // Typing should not reach a terminal you can't see.
  useEffect(() => (document.activeElement as HTMLElement | null)?.blur(), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !useStore.getState().dialog && actions.showFullBoard(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <section className="board full" aria-label="All tasks" onMouseEnter={() => void refresh()}>
      <header>
        <h2>Tasks</h2>
        <select aria-label="Show project" value={project ?? ''} onChange={(e) => useStore.setState({ boardProject: e.target.value || null })}>
          <option value="">All projects</option>
          {uniqueProjects([...withCards, ...(project ? [project] : [])]).map((p) => <option key={p} value={p}>{folderName(p)}</option>)}
        </select>
        <Search value={query} onChange={setQuery} />
        <span className="grow" />
        <StartWith />
        <label className="check" title="Each started task gets its own copy of its project"><Isolate /> Own worktree</label>
        <button title={`Have an agent suggest tasks${hint('plan')}`} onClick={() => actions.open('plan')}>Plan</button>
        <button title={`Have a lead split up a big job and run it${hint('job')}`} onClick={() => actions.open('job')}>Lead</button>
        <button title={`Work through tasks while you are away${hint('night')}`} onClick={() => actions.open('night')}>Overnight</button>
        <button className="primary" title={`New task${hint('task')}`} onClick={() => actions.open('task')}>Add</button>
        <button className="icon" aria-label="Back to terminals" title="Back to terminals (Esc)" onClick={() => actions.showFullBoard(false)}><Icon name="close" /></button>
      </header>
      <Columns cards={cards} query={query} onQuery={setQuery} projects={projects} refresh={refresh} showProject={!project} />
    </section>
  )
}

function Search({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input
      className="search"
      type="search"
      aria-label="Search tasks"
      placeholder="Search, or #label"
      value={value}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !value) return
        e.stopPropagation()
        onChange('')
      }}
    />
  )
}

function StartWith() {
  const cardAgent = useStore((s) => s.cardAgent)
  const agents = useStore((s) => s.agents).filter((a) => a.command)
  return (
    <label className="row">
      Start with
      <select className="grow" value={agents.some((a) => a.id === cardAgent) ? cardAgent : agents[0]?.id} onChange={(e) => useStore.setState({ cardAgent: e.target.value })}>
        {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  )
}

function Isolate({ disabled }: { disabled?: boolean }) {
  const on = useStore((s) => s.isolateCards)
  return <input type="checkbox" disabled={disabled} checked={on && !disabled} onChange={(e) => useStore.setState({ isolateCards: e.target.checked })} />
}

interface ColumnsProps {
  cards: Card[]
  query: string
  onQuery: (query: string) => void
  projects: Record<string, Project>
  refresh: () => Promise<void>
  showProject?: boolean
  /** Below each other only the first stages can be seen, so what waits for the user goes on top. */
  urgentFirst?: boolean
}

function Columns({ cards, query, onQuery, projects, refresh, showProject, urgentFirst }: ColumnsProps) {
  const agents = useStore((s) => s.agents)
  const [over, setOver] = useState<Stage | null>(null)
  const found = cards.filter((c) => matches(c, query, agents.find((a) => a.id === (c.pane?.agentId ?? c.agentId))?.name))
  const urgent = urgentFirst && found.some((c) => c.stage === 'waiting')
  const stages = urgent ? STAGES.toSorted((a, b) => +(b.id === 'waiting') - +(a.id === 'waiting')) : STAGES
  return (
    <div className="stages">
      {stages.map(({ id, name }) => {
        const column = found.filter((c) => c.stage === id)
        const here = id === 'todo' ? byPriority(column) : column
        return (
          <section
            key={id}
            aria-label={name}
            className={`card-stage ${id === 'waiting' ? 'needs' : id} ${over === id ? 'over' : ''}`}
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
              <i className="stage-dot" />
              <span className="grow">{name} {here.length > 0 && <span className="count">{here.length}</span>}</span>
              {id === 'done' && here.length > 0 && <Confirm sure={`Delete these ${here.length}`} onConfirm={() => actions.discardCards(here.map((c) => c.id))}>Clear...</Confirm>}
            </h3>
            {here.map((c) => {
              const project = projects[projectKey(c.cwd)]
              return (
                <CardView
                  key={c.id}
                  card={c}
                  target={project?.branch}
                  worktree={project?.worktrees.find((w) => w.path === c.pane?.worktree?.path)}
                  refresh={refresh}
                  showProject={showProject}
                  onLabel={(l) => onQuery(`#${l}`)}
                />
              )
            })}
            {id === 'todo' && !cards.length && <div className="empty"><Icon name="tasks" />Add a task, then start it or drag it onto an agent.<button className="primary" onClick={() => actions.open('task')}>Write a task</button></div>}
            {id === 'todo' && cards.length > 0 && !found.length && <p className="tip">No tasks match.</p>}
          </section>
        )
      })}
    </div>
  )
}

interface CardProps {
  card: Card
  /** What finished work merges into. */
  target?: string | null
  worktree?: Worktree
  refresh: () => Promise<void>
  showProject?: boolean
  onLabel: (label: string) => void
}

function CardView({ card, target, worktree, refresh, showProject, onLabel }: CardProps) {
  const pane = useStore((s) => (card.pane ? paneOf(s, card.pane.id) : undefined))
  const agent = useStore((s) => (card.pane ? agentFor(s, card.pane) : s.agents.find((a) => a.id === card.agentId)))
  const busy = useStore((s) => s.busy !== null)
  const review = card.stage === 'review'
  const stopped = card.pane && !pane && card.stage !== 'todo' && card.stage !== 'done'
  const model = card.pane ? card.pane.model : card.model
  const led = useStore((s) => isLed(s, card))
  const waits = useStore((s) => (led && card.stage === 'todo' ? missing(s.cards, card).join(', ') : ''))
  const tries = useStore((s) => attempt(s.cards, card))
  const stop = useStore((s) => card.stage === 'waiting' && card.pane && ['failed', 'blocked'].includes(s.activity[card.pane.id]))
  const asks = useStore((s) => card.stage === 'waiting' && !!card.pane && s.activity[card.pane.id] === 'needs-input')
  const queue = useStore((s) => {
    const ahead = card.after && paneOf(s, card.after)
    if (!ahead) return null
    const held = currentCard(s.cards, ahead.id)
    const name = [agentFor(s, ahead).name, ahead.worktree && shortBranch(ahead.worktree.branch)].filter(Boolean).join(', ')
    return `Next for ${name}${held?.stage === 'review' && held.check?.state === 'failed' ? ', once its checks pass' : ''}`
  })
  const facts = [
    card.lead ? 'Job' : led && card.task,
    showProject && folderName(card.cwd),
    agent ? `${agent.name}${model ? ` ${model}` : ''}` : model,
    card.pane?.worktree && shortBranch(card.pane.worktree.branch),
    stopped && 'closed',
    tries,
    card.addedBy && `added by ${card.addedBy}`,
    card.files?.length && `${card.files.length} ${card.files.length === 1 ? 'file' : 'files'}`
  ].filter(Boolean)
  return (
    <article
      className={`card ${card.stage}`}
      style={{ '--agent': (card.pane && agent?.color) ?? 'var(--line)' } as React.CSSProperties}
      draggable
      onDragStart={(e) => e.dataTransfer.setData(CARD_DRAG, card.id)}
      data-card={card.id}
      onContextMenu={(e) => openCardMenu(e, card)}
    >
      <div className="card-head">
        <button className="card-title" title={pane ? 'Go to its terminal' : 'Open task'} onClick={() => (pane ? actions.reveal(pane.id) : actions.editCard(card.id))}>
          {cardTitle(card)}
        </button>
        <button className="icon" aria-label="Open task" title="Open task" onClick={() => actions.editCard(card.id)}><Icon name="edit" size={14} /></button>
      </div>
      {(card.priority || card.role || !!card.labels?.length) && (
        <div className="labels">
          {card.priority && <span className={`priority ${card.priority}`}>{card.priority === 'high' ? 'High priority' : 'Low priority'}</span>}
          <RoleTag id={card.role} />
          {card.labels?.map((l) => (
            <button key={l} style={{ '--label': labelColor(l) } as React.CSSProperties} title={`Show only ${l}`} onClick={() => onLabel(l)}>{l}</button>
          ))}
        </div>
      )}
      {facts.length > 0 && <small>{facts.join(', ')}</small>}
      {stop && <small className="error">{card.said || 'An error stopped the agent.'}</small>}
      {asks && <small>Asks you something in its terminal</small>}
      {queue && <small className="queued">{queue}</small>}
      {card.unsent && <small>Send the task once the agent is ready.</small>}
      {card.stage !== 'todo' && <small><Worked card={card} /></small>}
      {waits && <small>Waits for {waits}</small>}
      {review && !led && worktree && <small>{summary(worktree)}</small>}
      {review && <CheckState card={card} />}
      {review && <Problem card={card} target={target} />}
      <div className="card-actions">
        {(card.stage === 'todo' || (card.stage === 'waiting' && !card.pane)) && <button disabled={busy || !!waits} onClick={() => void startCard(card.id)}>Start</button>}
        {queue && <button onClick={() => actions.patchCard(card.id, { after: undefined })}>Leave queue</button>}
        {card.unsent && pane && <button className="primary" onClick={() => giveCard(card.id, pane.id)}>Send task</button>}
        {card.stage === 'waiting' && pane && !card.unsent && !card.lead && <button className={asks ? 'primary' : ''} onClick={() => actions.reveal(pane.id)}>{asks ? 'Answer' : 'Go to it'}</button>}
        {card.lead && !review && <button onClick={() => useStore.setState({ dialog: 'job' })}>Open job</button>}
        {stopped && !card.lead && <button onClick={() => reopenCard(card.id)}>Reopen</button>}
        {review && <button onClick={() => actions.reviewCard(card.id)}>Review</button>}
        {review && <FinishButtons card={card} target={target} worktree={worktree} refresh={refresh} />}
      </div>
    </article>
  )
}
