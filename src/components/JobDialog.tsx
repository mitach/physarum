import { useState } from 'react'
import { api } from '../api'
import { startCard } from '../board'
import { cardTitle, duration, projectKey, shortCount } from '../cards'
import { clashing, missing, tasksOf } from '../jobplan'
import { decide, decisions, endJob, goAway, pauseJob, resumeJob, startJob, tellLead, WHY } from '../lead'
import { isShort } from '../memory'
import { nextTime } from '../nightly'
import { checksFor, takesModel } from '../review'
import { actions, activeWorkspace, folderName, knownProjects, notify, paneOf, useStore } from '../store'
import type { Ask, Card, Job, JobLimits, PlannedTask } from '../types'
import { CheckState, RoleTag } from './CardParts'
import { Confirm } from './Confirm'
import { Icon } from './Icon'
import { JobMap } from './JobMap'
import { Modal } from './Modal'

const close = () => useStore.setState({ dialog: null })
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Give a lead a job, answer it, and see how it goes. */
export function JobDialog() {
  const jobs = useStore((s) => s.jobs)
  const open = useStore((s) => s.jobOpen)
  // Without a choice, it is about the project in view.
  const here = projectKey(useStore((s) => activeWorkspace(s)?.cwd) ?? '')
  const job = open === 'new' ? undefined : (jobs.find((j) => j.id === open) ?? jobs.find((j) => projectKey(j.cwd) === here))
  return (
    <Modal title="Lead" className={job || jobs.length ? 'wide' : 'medium'} key={jobs.length ? 1 : 0}>
      {jobs.length > 0 && <Leads jobs={jobs} open={job?.id} />}
      {job ? <Running key={job.id} job={job} /> : <Setup key="new" />}
    </Modal>
  )
}

/** All leads, one for each project. */
function Leads({ jobs, open }: { jobs: Job[]; open?: string }) {
  const cards = useStore((s) => s.cards)
  const most = useStore((s) => s.leadsAtOnce)
  return (
    <nav className="leads" aria-label="Leads">
      <div>
        {jobs.map((j) => {
          const tasks = tasksOf(cards, j).filter((c) => !c.lost)
          const done = tasks.filter((c) => c.stage === 'done').length
          const busy = tasks.filter((c) => c.stage === 'working').length
          const calls = j.asks.length > 0 || j.state === 'ready'
          return (
            <button key={j.id} className={`${j.id === open ? 'on' : ''} ${calls ? 'calls' : ''}`} aria-current={j.id === open} title={j.cwd} onClick={() => actions.openJob(j.id)}>
              <strong>{folderName(j.cwd)}</strong>
              <small>{j.state === 'ready' ? 'Ready for you' : j.asks.length ? 'Needs you' : j.state === 'paused' ? 'Paused' : j.state === 'planning' ? 'Planning' : busy ? `${busy} at work` : 'Working'}</small>
              <progress aria-label={`Tasks accepted in ${folderName(j.cwd)}`} max={tasks.length || 1} value={done} />
            </button>
          )
        })}
        <button className={open ? 'new' : 'new on'} aria-current={!open} onClick={() => actions.openJob('new')}><Icon name="add" size={15} />New lead</button>
      </div>
      {jobs.length > 1 && (
        <label title="Fewer agents need less memory and fewer tokens">Agents at work, all leads together
          <select value={most} onChange={(e) => useStore.setState({ leadsAtOnce: +e.target.value })}>
            <option value={0}>No limit</option>
            {[1, 2, 3, 4, 6, 8, 12].map((n) => <option key={n} value={n}>At most {n}</option>)}
          </select>
        </label>
      )}
    </nav>
  )
}

const LEVELS: [JobLimits['level'], string][] = [
  ['steps', 'Ask me before every step'],
  ['key', 'Ask me at important points'],
  ['alone', 'Work alone once I approve the plan']
]

function Limits({ value, onChange }: { value: JobLimits; onChange: (change: Partial<JobLimits>) => void }) {
  return (
    <>
      <label><span>Agents at the same time</span>
        <select value={value.atOnce} onChange={(e) => onChange({ atOnce: +e.target.value })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select>
      </label>
      <label><span>Pause after (minutes)</span>
        <input type="number" min={1} value={value.minutes ?? ''} placeholder="No limit" onChange={(e) => onChange({ minutes: +e.target.value || undefined })} />
      </label>
      <label><span>Pause after (thousand tokens)</span>
        <input type="number" min={1} value={value.maxTokens ? value.maxTokens / 1000 : ''} placeholder="No limit" onChange={(e) => onChange({ maxTokens: +e.target.value * 1000 || undefined })} />
      </label>
    </>
  )
}

const doneFor = (cwd?: string) => useStore.getState().doneMeans[projectKey(cwd ?? '')] ?? ''

/** Kept while you look at something else. */
let draft = ''

function Setup() {
  const agents = useStore((s) => s.agents).filter((a) => takesModel(a.command))
  const jobs = useStore((s) => s.jobs)
  const all = knownProjects()
  // Each project has one lead at most.
  const projects = all.filter((p) => !jobs.some((j) => projectKey(j.cwd) === projectKey(p)))
  const [cwd, setCwd] = useState(() => [useStore.getState().boardProject, activeWorkspace()?.cwd].find((p) => p && projects.some((x) => projectKey(x) === projectKey(p))) ?? projects[0])
  const [goal, setGoal] = useState(draft)
  const [agentId, setAgentId] = useState(agents[0]?.id ?? '')
  const [model, setModel] = useState('')
  const [worker, setWorker] = useState(agents[0]?.id ?? '')
  const [limits, setLimits] = useState<JobLimits>({ level: 'key', atOnce: 3, mayCommit: true, mayEdit: false, debate: false, compete: false, tryIt: false })
  const [error, setError] = useState('')
  const lessons = useStore((s) => s.lessons[projectKey(cwd ?? '')] ?? '')
  const [done, setDone] = useState(() => doneFor(cwd))
  const busy = useStore((s) => s.busy !== null)
  const set = (change: Partial<JobLimits>) => setLimits({ ...limits, ...change })
  const names = agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)
  if (!agents.length) return (
    <>
      <h1>Give a lead a job</h1>
      <p>A lead has to be Claude or Codex, and neither is among your agents.</p>
      <div className="buttons"><button className="primary" onClick={() => useStore.setState({ dialog: 'settings' })}>Open settings</button></div>
    </>
  )
  if (all.length && !projects.length) return (
    <>
      <h1>Every open project has a lead</h1>
      <p>To give another project one, open the project in a tab first.</p>
      <div className="buttons"><button className="primary" onClick={() => actions.open('launcher')}>Open a project</button></div>
    </>
  )
  return (
    <>
      <h1>Give a lead a job</h1>
      <p>Describe something big. A lead agent splits it up, has other agents do the parts, reviews their work and combines it on a branch of its own. You approve the plan first, and merge the result yourself.</p>
      <textarea data-autofocus rows={4} value={goal} aria-label="Goal" placeholder="Add user accounts, with sign up, login and a profile page..." onChange={(e) => setGoal((draft = e.target.value))} />
      <div className="fields">
        {projects.length > 1 && (
          <label><span>Project</span>
            <select value={cwd} onChange={(e) => { if (done === doneFor(cwd)) setDone(doneFor(e.target.value)); setCwd(e.target.value) }}>{projects.map((p) => <option key={p} value={p} title={p}>{folderName(p)}</option>)}</select>
          </label>
        )}
        <label><span>Lead</span><select value={agentId} onChange={(e) => setAgentId(e.target.value)}>{names}</select></label>
        <label><span>Agents for the tasks</span><select value={worker} onChange={(e) => setWorker(e.target.value)}>{names}</select></label>
        <label><span>Freedom</span>
          <select value={limits.level} onChange={(e) => set({ level: e.target.value as JobLimits['level'] })}>{LEVELS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        </label>
      </div>
      <label className="notes-top block"><span>Done means (optional)</span>
        <textarea rows={2} value={done} placeholder="There are tests for it. It works in dark mode. The README is up to date." onChange={(e) => setDone(e.target.value)} />
      </label>
      <fieldset className="extras">
        <legend>Take more care, for more tokens</legend>
        <Extra name="Question the plan" about="A second agent looks for holes in it before you see it." on={!!limits.debate} onChange={(debate) => set({ debate })} />
        <Extra name="Let agents compete" about="Two agents do an important task, and the lead keeps the better one." on={!!limits.compete} onChange={(compete) => set({ compete })} />
        <Extra name="Try the result" about="An agent starts it and uses it like you would before the job ends." on={!!limits.tryIt} onChange={(tryIt) => set({ tryIt })} />
      </fieldset>
      {lessons && (
        <details className="notes-top">
          <summary>What earlier leads learned about this project</summary>
          <textarea rows={6} aria-label="What earlier leads learned" value={lessons} onChange={(e) => useStore.setState((s) => ({ lessons: { ...s.lessons, [projectKey(cwd ?? '')]: e.target.value } }))} />
        </details>
      )}
      <details className="notes-top">
        <summary>Limits, model and team</summary>
        <div className="fields">
          <Limits value={limits} onChange={set} />
          <label><span>Lead's model</span><input value={model} spellCheck={false} placeholder="Its default model" onChange={(e) => setModel(e.target.value)} /></label>
        </div>
        <Roles />
      </details>
      <label className="check inline">
        <input type="checkbox" checked={limits.mayCommit} onChange={(e) => set({ mayCommit: e.target.checked })} />
        Let Claude's agents commit their own work without asking
      </label>
      <label className="check inline">
        <input type="checkbox" checked={limits.mayEdit} onChange={(e) => set({ mayEdit: e.target.checked })} />
        Let Claude's agents edit files in their own worktrees without asking
      </label>
      <p className="tip notes-top">
        Agents ask you about everything else they normally ask about, and the lead can't answer that for you.
        {cwd && !checksFor(cwd) && ' No checks are set up for this project, so nothing tests the work automatically.'} A job uses more tokens than one agent would.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons">
        <button className="primary" disabled={!goal.trim() || !cwd || !agentId || busy} onClick={async () => {
          const problem = await startJob({ ...limits, done: done.trim() || undefined, cwd, goal: goal.trim(), agentId, model: model.trim() || undefined, worker })
          if (!problem) draft = ''
          setError(problem ?? '')
        }}>Start the lead</button>
      </div>
    </>
  )
}

function Extra({ name, about, on, onChange }: { name: string; about: string; on: boolean; onChange: (on: boolean) => void }) {
  return <label className={on ? 'on' : ''}><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span><strong>{name}</strong><small>{about}</small></span></label>
}

/** Hand the job over for a while. */
function Away({ job }: { job: Job }) {
  const [until, setUntil] = useState('07:00')
  if (job.away) return <p className="away">You are away until {clock(job.away)}. The lead decides alone. <button onClick={() => goAway(job.id)}>I'm back</button></p>
  return (
    <form className="row away" onSubmit={(e) => { e.preventDefault(); goAway(job.id, nextTime(until, Date.now())) }}>
      <label className="grow" htmlFor="away-until">Going away? The lead decides alone until</label>
      <input id="away-until" type="time" required value={until} onChange={(e) => setUntil(e.target.value)} />
      <button>Go on without me</button>
    </form>
  )
}

/** Who the lead can choose from. */
function Roles() {
  const roles = useStore((s) => s.roles).filter((r) => r.on)
  return (
    <div className="role-list">
      {roles.length ? roles.map((r) => <RoleTag key={r.id} id={r.id} />) : <small>The lead has no roles to give out.</small>}
      <button className="link" onClick={() => useStore.setState({ dialog: 'team' })}>Edit the team</button>
    </div>
  )
}

const STATE: Record<Job['state'], string> = { planning: 'The lead is planning', working: 'Working', paused: 'Paused', ready: 'Ready for your review' }

function Running({ job }: { job: Job }) {
  const state = useStore()
  const card = state.cards.find((c) => c.id === job.id)
  const tasks = tasksOf(state.cards, job)
  const counted = tasks.filter((c) => !c.lost)
  const [message, setMessage] = useState('')
  const [limits, setLimits] = useState<Partial<JobLimits>>({})
  const done = counted.filter((c) => c.stage === 'done').length
  const chat = card?.pane && paneOf(state, card.pane.id)
  const next = { ...job, ...limits }
  const over = (job.why === 'time' && next.minutes === job.minutes) || (job.why === 'tokens' && next.maxTokens === job.maxTokens)
  return (
    <>
      <h1 title={card?.text}>{card ? cardTitle(card) : 'The job'}</h1>
      <div className="job-head">
        <span className="job-state">{STATE[job.state]}</span>
        {counted.length > 0 && <progress aria-label="Tasks accepted" max={counted.length} value={done} />}
        <span>
          {counted.length > 0 && `${done} of ${counted.length} tasks accepted, `}{duration(job.time)}{job.minutes && ` of ${job.minutes} min`}{job.tokens > 0 && `, ${shortCount(job.tokens)}${job.maxTokens ? ` of ${shortCount(job.maxTokens)}` : ''} Claude tokens`}
        </span>
      </div>
      {tasks.length > 0 && <JobMap job={job} tasks={tasks} />}
      <div className="job-parts"><div>
      {job.asks.map((a) => <Request key={a.id} ask={a} />)}
      {job.state === 'paused' && (
        <section className="night-group">
          <p>{WHY[job.why ?? 'you']} {over && 'Raise the limit to go on.'}</p>
          <details open={job.why === 'time' || job.why === 'tokens'}>
            <summary>Change its limits</summary>
            <div className="fields"><Limits value={{ ...job, ...limits }} onChange={(change) => setLimits({ ...limits, ...change })} /></div>
          </details>
        </section>
      )}
      {job.state === 'ready' && card && (
        <section className="night-group">
          {card.said && <blockquote>{card.said}</blockquote>}
          <CheckState card={card} />
          <div className="buttons"><button className="primary" onClick={() => actions.reviewCard(card.id)}>Review and merge</button></div>
        </section>
      )}
      {tasks.length > 0 && (
        <section className="night-group" aria-label="Tasks">
          <h2>Tasks</h2>
          {tasks.map((c) => <Task key={c.id} card={c} job={job} />)}
        </section>
      )}
      {!!job.notes?.length && (
        <details className="night-group">
          <summary>Shared notes ({job.notes.length})</summary>
          {job.notes.map((n, i) => <small className="note" key={i}><strong>{n.by}</strong> {n.text}</small>)}
        </details>
      )}
      {job.state === 'working' && <Away job={job} />}
      <section className="night-group">
        <h2>Tell the lead something</h2>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!message.trim()) return
            tellLead(job.id, message.trim())
            setMessage('')
          }}
        >
          <input className="grow" aria-label="Message to the lead" value={message} placeholder="Use the existing button styles" onChange={(e) => setMessage(e.target.value)} />
          <button disabled={!message.trim()}>Send</button>
          {chat && <button type="button" onClick={() => actions.reveal(chat.id)}>Open its terminal</button>}
        </form>
        {job.news.length > 0 && job.state !== 'paused' && <p className="tip">{job.news.length} {job.news.length === 1 ? 'message waits' : 'messages wait'} until the lead is free and you aren't typing in its terminal.</p>}
      </section>
      </div><Log job={job} /></div>
      <div className="buttons">
        <Confirm sure="End it and keep what was made" onConfirm={() => { endJob(job.id); close() }}>End job...</Confirm>
        <span className="grow" />
        {job.state === 'paused'
          ? <button className="primary" disabled={over} onClick={() => resumeJob(job.id, limits)}>Continue</button>
          : job.state !== 'ready' && <button onClick={() => pauseJob(job.id, 'you')}>Pause everything</button>}
      </div>
    </>
  )
}

/** What happened, newest first. */
function Log({ job }: { job: Job }) {
  const [only, setOnly] = useState(false)
  const list = job.log.filter((l) => !only || l.by).toReversed()
  return (
    <section className="night-group" aria-label="What happened">
      <h2>
        <span className="grow">What happened</span>
        <button className="link" aria-pressed={only} onClick={() => setOnly(!only)}>{only ? 'Show all' : 'Only decisions'}</button>
        {only && list.length > 0 && <button className="link" onClick={() => { api.writeClipboard(decisions(job)); notify('Copied the decisions.') }}>Copy</button>}
      </h2>
      <div className="job-log">
        {list.map((l, i) => <div key={job.log.length - i} className={l.by ? 'decision' : ''}><time>{clock(l.at)}</time>{l.by === 'lead' && 'The lead: '}{l.text}</div>)}
        {!list.length && <p className="tip">Nothing was decided yet.</p>}
      </div>
    </section>
  )
}

function Task({ card, job }: { card: Card; job: Job }) {
  const state = useStore()
  const waits = missing(state.cards, card)
  const held = clashing(state.cards, card)
  const asking = card.pane && state.activity[card.pane.id] === 'needs-input'
  const text =
    card.lost ? `Thrown away, ${card.rival} was kept`
    : card.stage === 'todo' ? (waits.length ? `Waits for ${waits.join(', ')}` : held.length ? `Waits for ${held.join(', ')}, same files` : job.level === 'steps' ? 'Ready to start' : isShort(state) ? 'Waits for free memory' : 'Next')
    : card.stage === 'working' ? 'Being worked on'
    : card.stage === 'waiting' ? (asking ? 'Needs your permission' : 'Stopped')
    : card.stage === 'review' ? 'The lead reviews it'
    : 'Accepted'
  return (
    <div className="row job-task">
      <strong>{card.task}</strong>
      <span className="grow">{cardTitle(card)}</span>
      <RoleTag id={card.role} />
      <small className={asking ? 'error' : ''}>{text}</small>
      {card.stage === 'todo' && !waits.length && !held.length && job.level === 'steps' && job.state === 'working' && <button disabled={state.busy !== null} onClick={() => void startCard(card.id, { quiet: true })}>Start</button>}
      {card.pane && card.stage !== 'done' && paneOf(state, card.pane.id) && <button onClick={() => actions.reveal(card.pane!.id)}>Terminal</button>}
    </div>
  )
}

const TITLES: Record<Ask['kind'], string> = { plan: 'The plan', change: 'A change to the plan', accept: 'Merge into the job', question: 'A question' }

/** Something the lead waits for. */
export function Request({ ask }: { ask: Ask }) {
  const [comment, setComment] = useState('')
  const [tasks, setTasks] = useState(() => (ask.tasks ?? []).map((t) => ({ ...t, on: true })))
  const chosen = tasks.filter((t) => t.on && t.title.trim()).map(({ on: _, ...t }): PlannedTask => t)
  const edit = (i: number, change: Partial<(typeof tasks)[number]>) => setTasks(tasks.map((t, j) => (i === j ? { ...t, ...change } : t)))
  const { change } = ask
  const critique = useStore((s) => s.jobs.find((j) => j.id === ask.job)?.critique)
  const roles = useStore((s) => s.roles)
  const agents = useStore((s) => s.agents)
  return (
    <section className="request" aria-label={TITLES[ask.kind]}>
      <h2>{TITLES[ask.kind]}{ask.task && `: ${ask.task}`}</h2>
      <p>{ask.text}</p>
      {ask.kind === 'plan' && critique && <details><summary>What the second agent said about the first version</summary><p>{critique}</p></details>}
      {tasks.map((t, i) => (
        <div className="planned" key={t.id}>
          <input type="checkbox" aria-label={`Include ${t.id}`} checked={t.on} onChange={() => edit(i, { on: !t.on })} />
          <div className="grow">
            <div className="row">
              <input className="grow" aria-label={`Title of ${t.id}`} value={t.title} onChange={(e) => edit(i, { title: e.target.value })} />
              {t.compete && <small title="Two agents do this, and the lead keeps the better result">two attempts</small>}
              {(t.agent || t.model) && <small>{[agents.find((a) => a.id === t.agent)?.name, t.model].filter(Boolean).join(', ')}</small>}
              <select aria-label={`Role of ${t.id}`} value={t.role ?? ''} onChange={(e) => edit(i, { role: e.target.value || undefined })}>
                <option value="">No role</option>
                {roles.filter((r) => r.on || r.id === t.role).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <details>
              <summary>{t.id}{t.after.length > 0 && `, after ${t.after.join(', ')}`}</summary>
              {!!t.files?.length && <small className="note">Changes {t.files.join(', ')}</small>}
              <textarea aria-label={`Details of ${t.id}`} rows={5} value={t.details} onChange={(e) => edit(i, { details: e.target.value })} />
            </details>
          </div>
        </div>
      ))}
      {change && (
        <ul>
          {change.add.map((t) => <li key={t.id} title={t.details}>Add {t.id}: {t.title}</li>)}
          {change.change.map((t) => <li key={t.id} title={t.details}>Change {t.id}: {t.title}</li>)}
          {change.drop.map((id) => <li key={id}>Drop {id}</li>)}
        </ul>
      )}
      <textarea rows={2} aria-label={ask.kind === 'question' ? 'Your answer' : 'Comment'} placeholder={ask.kind === 'question' ? 'Your answer' : 'Comment, or what should be different'} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="buttons">
        {ask.kind === 'question' ? (
          <button className="primary" disabled={!comment.trim()} onClick={() => void decide(ask, true, comment)}>Answer</button>
        ) : (
          <>
            <button onClick={() => void decide(ask, false, comment)}>Decline</button>
            <button className="primary" disabled={ask.kind === 'plan' && !chosen.length} onClick={() => void decide(ask, true, comment, ask.kind === 'plan' ? chosen : undefined)}>
              {ask.kind === 'plan' ? `Approve ${chosen.length} ${chosen.length === 1 ? 'task' : 'tasks'}` : 'Approve'}
            </button>
          </>
        )}
      </div>
    </section>
  )
}
