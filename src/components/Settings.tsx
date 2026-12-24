import { useRef, useState } from 'react'
import { actions, BUILT_IN_AGENTS, useStore } from '../store'
import { ACCENTS, applyTheme, THEMES, type AccentId, type ThemeId } from '../themes'
import type { AlertKind } from '../types'
import { Icon, type IconName } from './Icon'
import { Modal } from './Modal'

const close = () => useStore.setState({ dialog: null })

const ALERTS: [AlertKind, string][] = [
  ['waiting', 'An agent needs you'],
  ['finished', 'An agent has finished'],
  ['checks', 'Checks failed'],
  ['night', 'A night run is over']
]
const PARTS: [string, IconName][] = [['Appearance', 'palette'], ['Terminal', 'terminal'], ['Agents', 'spark'], ['Notifications', 'bell']]

function look(theme: ThemeId, accent: AccentId): void {
  applyTheme(theme, accent)
  useStore.setState({ theme, accent })
}

export function Settings() {
  const [agents, setAgents] = useState(() => useStore.getState().agents)
  const [shell, setShell] = useState(() => useStore.getState().shell)
  const [agentTasks, setAgentTasks] = useState(() => useStore.getState().agentTasks)
  const [alerts, setAlerts] = useState(() => useStore.getState().alerts)
  const [part, setPart] = useState('Appearance')
  const panels = useRef<HTMLDivElement>(null)
  const { shells, theme, accent, fontSize, terminalFont } = useStore()
  const edit = (i: number, change: Partial<(typeof agents)[number]>) =>
    setAgents(agents.map((a, j) => (i === j ? { ...a, ...change } : a)))
  const valid = agents.every((a) => a.name.trim())
  const onScroll = () => {
    const box = panels.current!
    const parts = [...box.querySelectorAll('section')]
    // The last one may be too short to ever reach the top.
    const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
    setPart((end ? parts.at(-1) : parts.findLast((s) => s.offsetTop - box.offsetTop <= box.scrollTop + 60))?.dataset.part ?? 'Appearance')
  }
  return (
    <Modal title="Settings" className="settings">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          actions.saveSettings({ shell, agentTasks, alerts, agents: agents.map((a) => ({ ...a, name: a.name.trim(), command: a.command.trim() })) })
          close()
        }}
      >
        <nav aria-label="Settings">
          <h1>Settings</h1>
          {PARTS.map(([name, icon]) => (
            <button key={name} type="button" className={part === name ? 'on' : ''} aria-current={part === name || undefined} onClick={() => panels.current?.querySelector(`[data-part="${name}"]`)?.scrollIntoView()}>
              <Icon name={icon} />{name}
            </button>
          ))}
          <button type="button" className="spacer" onClick={() => useStore.setState({ dialog: 'team' })}><Icon name="team" />Your team</button>
          <button type="button" onClick={() => useStore.setState({ dialog: 'templates' })}><Icon name="template" />Task templates</button>
          <button type="button" onClick={() => useStore.setState({ dialog: 'shortcuts' })}><Icon name="keyboard" />Shortcuts</button>
        </nav>
        <div className="panels" ref={panels} onScroll={onScroll}>
          <section data-part="Appearance">
            <h2>Appearance</h2>
            <p>Changes show right away.</p>
            <div className="themes" role="group" aria-label="Theme">
              {THEMES.map((t) => (
                <button key={t.id} type="button" className="theme" aria-pressed={theme === t.id} onClick={() => look(t.id, accent)}>
                  <span className="preview" data-theme={t.id} data-accent={accent}><i /><i /><i /><i /></span>
                  <strong>{t.name}</strong>
                  <small>{t.about}</small>
                </button>
              ))}
            </div>
            <h3>Accent</h3>
            <div className="accents" role="group" aria-label="Accent color">
              {ACCENTS.map((a) => (
                <button key={a.id} type="button" className="accent" data-accent={a.id} aria-pressed={accent === a.id} onClick={() => look(theme, a.id)}><i />{a.name}</button>
              ))}
            </div>
          </section>
          <section data-part="Terminal">
            <h2>Terminal</h2>
            <label className="setting">
              <span>Default terminal<small>For new terminal panes, and when you quit an agent.</small></span>
              <select aria-label="Default terminal" value={shells.some((s) => s.id === shell) ? shell : shells[0]?.id} onChange={(e) => setShell(e.target.value)}>
                {shells.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="setting">
              <span>Font<small>Any font on this PC with letters of equal width.</small></span>
              <input value={terminalFont} spellCheck={false} placeholder="Cascadia Code" onChange={(e) => useStore.setState({ terminalFont: e.target.value })} />
            </label>
            <div className="setting">
              <span>Text size<small>Also with Ctrl and + or -.</small></span>
              <span className="stepper">
                <button type="button" aria-label="Smaller terminal text" onClick={() => actions.zoomFont(-1)}>−</button>
                <output>{fontSize}</output>
                <button type="button" aria-label="Larger terminal text" onClick={() => actions.zoomFont(1)}>+</button>
              </span>
            </div>
          </section>
          <section data-part="Agents">
            <h2>Agents</h2>
            <p>The command each pane runs when it opens. Add flags here, such as a model. Panes already open change when restarted.</p>
            {agents.map((a, i) => (
              <div className="row agent" key={a.id}>
                <input type="color" aria-label={`${a.name} color`} value={a.color} onChange={(e) => edit(i, { color: e.target.value })} />
                <input aria-label="Agent name" value={a.name} placeholder="Name" onChange={(e) => edit(i, { name: e.target.value })} />
                <input className="mono" aria-label={`${a.name} command`} value={a.command} spellCheck={false} placeholder="Plain shell" onChange={(e) => edit(i, { command: e.target.value })} />
                {BUILT_IN_AGENTS.has(a.id) ? (
                  <span className="icon" />
                ) : (
                  <button type="button" className="icon" aria-label={`Remove ${a.name}`} onClick={() => setAgents(agents.filter((_, j) => j !== i))}><Icon name="trash" /></button>
                )}
              </div>
            ))}
            <button type="button" onClick={() => setAgents([...agents, { id: crypto.randomUUID(), name: '', command: '', color: '#b59bd1' }])}><Icon name="add" />Add agent</button>
            <label className="check inline">
              <input type="checkbox" checked={agentTasks} onChange={(e) => setAgentTasks(e.target.checked)} />
              Let Claude and Codex add tasks to the board. You still decide what starts.
            </label>
          </section>
          <section data-part="Notifications">
            <h2>Notifications</h2>
            <p>Shown on this PC while Physarum is in the background. A phone can't be connected yet, but your choices are kept for when it can.</p>
            <table className="alerts">
              <thead><tr><th><span className="unseen">When</span></th><th>This PC</th><th>Phone (later)</th></tr></thead>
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
          </section>
        </div>
        <div className="buttons">
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary" disabled={!valid}>Save</button>
        </div>
      </form>
    </Modal>
  )
}
