import { useState } from 'react'
import { cancelPlan, makePlan } from '../plan'
import { takesModel } from '../review'
import { actions, activeWorkspace, folderName, knownProjects, notify, useStore } from '../store'
import { Modal } from './Modal'

/** Describe something big, and have an agent suggest the tasks. */
export function PlanDialog() {
  const plan = useStore((s) => s.plan)
  const agents = useStore((s) => s.agents).filter((a) => takesModel(a.command))
  const projects = knownProjects()
  const [cwd, setCwd] = useState(() => plan?.cwd ?? useStore.getState().boardProject ?? activeWorkspace()?.cwd ?? projects[0])
  const [goal, setGoal] = useState(plan?.goal ?? '')
  const [agentId, setAgentId] = useState(agents[0]?.id ?? '')
  const chosen = plan?.tasks.filter((t) => t.on && t.text.trim()) ?? []
  const edit = (i: number, change: { text?: string; on?: boolean }) =>
    useStore.setState({ plan: plan && { ...plan, tasks: plan.tasks.map((t, j) => (i === j ? { ...t, ...change } : t)) } })

  if (plan?.state === 'ready') {
    return (
      <Modal title="Plan" className="medium">
        <h1>Plan for {folderName(plan.cwd)}</h1>
        <p>Change or leave out what you like. Nothing starts until you start it.</p>
        {plan.tasks.map((t, i) => (
          <div className="planned" key={i}>
            <input type="checkbox" aria-label={`Include task ${i + 1}`} checked={t.on} onChange={() => edit(i, { on: !t.on })} />
            <textarea aria-label={`Task ${i + 1}`} rows={Math.min(7, Math.max(2, Math.ceil(t.text.length / 75) + t.text.split('\n').length - 1))} value={t.text} onChange={(e) => edit(i, { text: e.target.value })} />
          </div>
        ))}
        <div className="buttons">
          <button onClick={cancelPlan}>Start over</button>
          <span className="grow" />
          <button
            className="primary"
            disabled={!chosen.length}
            onClick={() => {
              actions.addCards(plan.cwd, chosen.map((t) => t.text.trim()))
              useStore.setState({ plan: null, dialog: null })
              notify(`Added ${chosen.length} ${chosen.length === 1 ? 'task' : 'tasks'} to To do.`)
            }}
          >
            Add {chosen.length} {chosen.length === 1 ? 'task' : 'tasks'}
          </button>
        </div>
      </Modal>
    )
  }
  const running = plan?.state === 'running'
  return (
    <Modal title="Plan" className="medium">
      <h1>Plan with AI</h1>
      <p>Describe something big. An agent reads the project without changing it and suggests tasks, which you can edit before adding them. This uses your tokens.</p>
      {plan?.state === 'failed' && <p className="error" role="alert">That didn't produce a plan. {plan.error}</p>}
      <textarea data-autofocus rows={6} disabled={running} value={goal} aria-label="Goal" placeholder="Add dark mode to the whole app..." onChange={(e) => setGoal(e.target.value)} />
      <div className="fields">
        {projects.length > 1 && (
          <label><span>Project</span>
            <select disabled={running} value={cwd} onChange={(e) => setCwd(e.target.value)}>
              {projects.map((p) => <option key={p} value={p} title={p}>{folderName(p)}</option>)}
            </select>
          </label>
        )}
        <label><span>Agent</span>
          <select disabled={running} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <div className="buttons">
        {running && <span className="grow tip">Reading the project. You can close this and carry on.</span>}
        {running && <button onClick={cancelPlan}>Stop</button>}
        {!running && <button className="primary" disabled={!goal.trim() || !agentId || !cwd} onClick={() => void makePlan(cwd, goal.trim(), agentId)}>Make a plan</button>}
      </div>
    </Modal>
  )
}
