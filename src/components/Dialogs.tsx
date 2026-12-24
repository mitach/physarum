import { useState } from 'react'
import { COMMANDS, keyLabels } from '../commands'
import { actions, BUILT_IN_AGENTS, useStore } from '../store'
import type { AlertKind } from '../types'
import { Modal } from './Modal'

const close = () => useStore.setState({ dialog: null, confirmClose: null })

export function ConfirmClose({ id }: { id: string }) {
  const w = useStore((s) => s.workspaces.find((x) => x.id === id))
  if (!w) return null
  const n = Object.keys(w.panes).length
  return (
    <Modal title="Close tab" className="small">
      <h1>Close {w.name}?</h1>
      <p>This stops {n === 1 ? 'its terminal' : `all ${n} of its terminals`}. Claude conversations stay available through claude --resume.{Object.values(w.panes).some((p) => p.worktree) && ' Worktrees that still have work in them are kept.'}</p>
      <div className="buttons">
        <button onClick={close}>Keep open</button>
        <button className="primary" data-autofocus onClick={() => actions.closeWorkspace(id)}>Close tab</button>
      </div>
    </Modal>
  )
}

const ALERTS: [AlertKind, string][] = [
  ['waiting', 'An agent needs you'],
  ['finished', 'An agent has finished'],
  ['checks', 'Checks failed'],
  ['night', 'A night run is over']
]

export function Settings() {
  const [agents, setAgents] = useState(() => useStore.getState().agents)
  const [shell, setShell] = useState(() => useStore.getState().shell)
  const [agentTasks, setAgentTasks] = useState(() => useStore.getState().agentTasks)
  const [alerts, setAlerts] = useState(() => useStore.getState().alerts)
  const shells = useStore((s) => s.shells)
  const edit = (i: number, change: Partial<(typeof agents)[number]>) =>
    setAgents(agents.map((a, j) => (i === j ? { ...a, ...change } : a)))
  const valid = agents.every((a) => a.name.trim())
  return (
    <Modal title="Agents and settings">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          actions.saveSettings({ shell, agentTasks, alerts, agents: agents.map((a) => ({ ...a, name: a.name.trim(), command: a.command.trim() })) })
          close()
        }}
      >
        <h1>Terminal</h1>
        <p>Opens for new terminal panes and when you quit an agent. You can still pick another one for any pane.</p>
        <select aria-label="Default terminal" value={shells.some((s) => s.id === shell) ? shell : shells[0]?.id} onChange={(e) => setShell(e.target.value)}>
          {shells.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <h1 className="section">Agents</h1>
        <p>The command each pane runs when it opens. Add flags here, such as a model. Panes already open change when restarted.</p>
        {agents.map((a, i) => (
          <div className="row agent" key={a.id}>
            <input type="color" aria-label={`${a.name} color`} value={a.color} onChange={(e) => edit(i, { color: e.target.value })} />
            <input aria-label="Agent name" value={a.name} placeholder="Name" onChange={(e) => edit(i, { name: e.target.value })} />
            <input className="mono" aria-label={`${a.name} command`} value={a.command} spellCheck={false} placeholder="Plain shell" onChange={(e) => edit(i, { command: e.target.value })} />
            {BUILT_IN_AGENTS.has(a.id) ? (
              <span className="icon" />
            ) : (
              <button type="button" className="icon" aria-label={`Remove ${a.name}`} onClick={() => setAgents(agents.filter((_, j) => j !== i))}>×</button>
            )}
          </div>
        ))}
        <button type="button" onClick={() => setAgents([...agents, { id: crypto.randomUUID(), name: '', command: '', color: '#b59bd1' }])}>Add agent</button>
        <label className="check inline">
          <input type="checkbox" checked={agentTasks} onChange={(e) => setAgentTasks(e.target.checked)} />
          Let Claude and Codex add tasks to the board. You still decide what starts.
        </label>
        <h1 className="section">Notifications</h1>
        <p>Shown on this PC while Physarum is in the background. A phone can't be connected yet, but your choices are kept for when it can.</p>
        <table className="alerts">
          <thead><tr><th /><th>This PC</th><th>Phone (later)</th></tr></thead>
          <tbody>
            {ALERTS.map(([kind, name]) => (
              <tr key={kind}>
                <td>{name}</td>
                {(['pc', 'phone'] as const).map((place) => (
                  <td key={place}>
                    <input type="checkbox" aria-label={`${name}: ${place === 'pc' ? 'this PC' : 'phone'}`} checked={alerts[kind][place]} onChange={(e) => setAlerts({ ...alerts, [kind]: { ...alerts[kind], [place]: e.target.checked } })} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="buttons">
          <button type="button" onClick={() => useStore.setState({ dialog: 'templates' })}>Task templates</button>
          <button type="button" onClick={() => useStore.setState({ dialog: 'shortcuts' })}>Keyboard shortcuts</button>
          <button className="primary" disabled={!valid}>Save</button>
        </div>
      </form>
    </Modal>
  )
}

export function Shortcuts() {
  const groups = [...new Set(COMMANDS.map((c) => c.group))]
  return (
    <Modal title="Keyboard shortcuts" className="wide">
      <h1>Keyboard shortcuts</h1>
      <div className="shortcut-groups">
        {groups.map((g) => (
          <section key={g}>
            <h2>{g}</h2>
            {COMMANDS.filter((c) => c.group === g && c.keys).map((c) => (
              <div className="row" key={c.id}>
                <span className="grow">{c.title}</span>
                {keyLabels(c.keys!).map((k) => <kbd key={k}>{k}</kbd>)}
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  )
}
