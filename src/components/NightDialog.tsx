import { useEffect, useState } from 'react'
import { api } from '../api'
import { reopenCard } from '../board'
import { byPriority, cardTitle, duration, projectKey, sameProject, shortCount, uniqueProjects, workedFor } from '../cards'
import { endNight, startNight, wakeAgents } from '../night'
import { nextTime, ofNight, OUTCOMES, outcome } from '../nightly'
import { checksFor } from '../review'
import { actions, activeWorkspace, folderName, paneOf, useStore } from '../store'
import type { Card, Night } from '../types'
import { CheckState } from './CardParts'
import { Modal } from './Modal'

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const count = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`

/** Set up a night of work, follow it, or see how it went. */
export function NightDialog() {
  const night = useStore((s) => s.night)
  useEffect(() => {
    if (night?.ended && !night.seen) useStore.setState({ night: { ...night, seen: true } })
  }, [night])
  return (
    <Modal title="Overnight" className="medium">
      {night ? <Progress night={night} /> : <Setup />}
    </Modal>
  )
}

function Setup() {
  const cards = byPriority(useStore((s) => s.cards).filter((c) => c.stage === 'todo' && !c.after && !c.job))
  const agents = useStore((s) => s.agents)
  const cardAgent = useStore((s) => s.cardAgent)
  const projects = uniqueProjects(cards.map((c) => c.cwd))
  const here = useStore.getState().boardProject ?? activeWorkspace()?.cwd
  const [left, setLeft] = useState<Record<string, boolean>>({})
  const [atOnce, setAtOnce] = useState(2)
  const [mayCommit, setMayCommit] = useState(true)
  const [until, setUntil] = useState('07:00')
  /** Whether each project can have worktrees. Agents nobody watches shouldn't share a folder. */
  const [git, setGit] = useState<Record<string, boolean>>({})
  const list = projects.map(projectKey).join('|')
  useEffect(() => {
    let current = true
    void Promise.all(projects.map(async (p) => [projectKey(p), (await api.gitProject(p).catch(() => null)) !== null] as const)).then((all) => current && setGit(Object.fromEntries(all)))
    return () => void (current = false)
  }, [list])
  const isOn = (c: Card) => git[projectKey(c.cwd)] && (left[c.id] ?? (!here || sameProject(c.cwd, here)))
  const chosen = cards.filter(isOn)
  const unchecked = uniqueProjects(chosen.map((c) => c.cwd)).filter((p) => !checksFor(p))
  if (!cards.length) {
    return (
      <>
        <h1>Overnight</h1>
        <p>Agents work through your tasks while you are away. Add some tasks to To do first.</p>
        <div className="buttons"><button className="primary" data-autofocus onClick={() => actions.open('task')}>New task</button></div>
      </>
    )
  }
  return (
    <>
      <h1>Overnight</h1>
      <p>Agents work through these tasks while you are away, each in its own worktree. Nothing is merged. In the morning you get a summary.</p>
      {projects.map((p) => (
        <section className="night-group" key={p}>
          <h2>{folderName(p)}</h2>
          {git[projectKey(p)] === false && <p className="tip">Needs a git repository with a commit.</p>}
          {cards.filter((c) => sameProject(c.cwd, p)).map((c) => (
            <label className="check inline" key={c.id}>
              <input type="checkbox" disabled={!git[projectKey(p)]} checked={!!isOn(c)} onChange={(e) => setLeft({ ...left, [c.id]: e.target.checked })} />
              <span className="grow">{cardTitle(c)}</span>
              <small>{agents.find((a) => a.id === (c.agentId ?? cardAgent))?.name}</small>
            </label>
          ))}
        </section>
      ))}
      <div className="fields">
        <label><span>Agents at the same time</span>
          <select value={atOnce} onChange={(e) => setAtOnce(+e.target.value)}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select>
        </label>
        <label><span>Stop at</span><input type="time" required value={until} onChange={(e) => setUntil(e.target.value)} /></label>
      </div>
      <label className="check inline">
        <input type="checkbox" checked={mayCommit} onChange={(e) => setMayCommit(e.target.checked)} />
        Let Claude commit its own work without asking. Otherwise each task stops there until you answer.
      </label>
      <ul className="tip notes">
        <li>Agents still ask before doing what they normally ask about. That task then waits for you, and the others go on. To be asked less, change the agent's command in Settings, such as <code>claude --permission-mode acceptEdits</code>.</li>
        <li>{unchecked.length ? `No checks are set up for ${unchecked.map(folderName).join(', ')}, so nothing tests that work.` : 'If the checks fail, the agent gets one try to fix it.'}</li>
        <li>After a usage limit, agents try again every 30 minutes.</li>
        <li>The PC stays awake, but closing a laptop's lid can still put it to sleep. Leave Physarum open.</li>
      </ul>
      <div className="buttons">
        <button
          className="primary"
          disabled={!chosen.length || !until}
          onClick={() => {
            void startNight(chosen.map((c) => c.id), atOnce, nextTime(until, Date.now()), mayCommit)
            useStore.setState({ dialog: null })
          }}
        >
          Start {count(chosen.length)}
        </button>
      </div>
    </>
  )
}

const ENDINGS: Record<NonNullable<Night['reason']>, string> = {
  finished: 'All tasks were dealt with.',
  time: 'It reached the time you set.',
  stopped: 'You stopped it.',
  closed: 'It ended because Physarum was closed.'
}

function Progress({ night }: { night: Night }) {
  const state = useStore()
  const cards = ofNight(state.cards, night)
  const of = (card: Card) => outcome(card, night, state.activity)
  const tokens = cards.reduce((n, c) => n + (c.tokens ? c.tokens.input + c.tokens.output : 0), 0)
  const resting = Object.values(night.resting).filter((t) => t > Date.now())
  const count = OUTCOMES.flatMap(({ id, name }) => {
    const n = cards.filter((c) => of(c) === id).length
    return n ? [`${n} ${id === 'you' && n > 1 ? 'need you' : name.toLowerCase()}`] : []
  })
  return (
    <>
      <h1>{night.ended ? 'How the night went' : `Working until ${clock(night.until)}`}</h1>
      <p>
        {night.ended && `${clock(night.started)} to ${clock(night.ended)}. ${ENDINGS[night.reason ?? 'closed']} `}
        {count.join(', ')}{tokens > 0 && `. Claude used ${shortCount(tokens)} tokens`}.
      </p>
      {resting.length > 0 && (
        <p className="row"><span className="grow">Stopped by a usage limit or a server problem. Trying again at {clock(Math.min(...resting))}.</span><button onClick={wakeAgents}>Try now</button></p>
      )}
      {OUTCOMES.map(({ id, name }) => {
        const group = cards.filter((c) => of(c) === id)
        return group.length > 0 && (
          <section className="night-group" key={id} aria-label={name}>
            <h2>{name}</h2>
            {group.map((c) => <Result key={c.id} card={c} open={!!c.pane && !!paneOf(state, c.pane.id)} />)}
          </section>
        )
      })}
      <div className="buttons">
        {night.ended && <button onClick={() => actions.open('report')}>Report on all projects</button>}
        {night.ended
          ? <button onClick={() => useStore.setState({ night: null })}>Plan another night</button>
          : <button title="Agents that are working carry on, but no more tasks start" onClick={() => endNight('stopped')}>End now</button>}
      </div>
    </>
  )
}

/** One task: what happened, in the agent's own words where it left some. */
function Result({ card, open }: { card: Card; open: boolean }) {
  const last = card.history?.findLast((e) => e.note)
  const worked = workedFor(card, Date.now())
  return (
    <article className="night-task">
      <div className="row">
        <strong className="grow">{cardTitle(card)}</strong>
        {card.stage === 'review' && <button onClick={() => actions.reviewCard(card.id)}>Review</button>}
        {open && card.stage !== 'done' && <button onClick={() => actions.reveal(card.pane!.id)}>Terminal</button>}
        {!open && card.stage === 'waiting' && card.pane && <button onClick={() => reopenCard(card.id)}>Reopen</button>}
      </div>
      {worked > 0 && <small>Worked {duration(worked)}</small>}
      <CheckState card={card} />
      {open && card.stage === 'waiting' && !card.said && <small>Waiting for your answer in its terminal</small>}
      {last && !/^Checks (passed|failed)$/.test(last.note!) && <small>{last.note}{last.detail && `: ${last.detail}`}</small>}
      {card.said && card.stage !== 'working' && <blockquote>{card.said}</blockquote>}
    </article>
  )
}
