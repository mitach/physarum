import { useState } from 'react'
import { keyLabels } from '../commands'
import { actions, activeWorkspace, MAX_PANES, useStore } from '../store'
import { Modal } from './Modal'

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

function Stepper({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (n: number) => void }) {
  return (
    <span className="stepper">
      <button type="button" aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <output aria-label={label}>{value}</output>
      <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </span>
  )
}

export function Launcher({ inline = false }: { inline?: boolean }) {
  const { agents, presets, recentDirs } = useStore()
  const [cwd, setCwd] = useState(() => activeWorkspace()?.cwd ?? recentDirs[0] ?? '')
  const [name, setName] = useState('')
  const [tabs, setTabs] = useState(1)
  const [counts, setCounts] = useState<Record<string, number>>({ claude: 2 })
  const total = agents.reduce((n, a) => n + (counts[a.id] ?? 0), 0)
  const valid = cwd.trim() !== '' && total > 0
  const request = { name, cwd: cwd.trim(), tabs, counts }

  const body = (
    <form
      className="launcher"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) actions.launch(request)
      }}
    >
      <h1>{inline ? 'Open your first tab' : 'New tab'}</h1>
      {presets.length > 0 && (
        <div className="presets">
          {presets.map((p) => (
            <span key={p.id} className="preset">
              <button type="button" title={p.cwd} onClick={() => actions.launch(p)}>{p.name}</button>
              <button type="button" className="icon" aria-label={`Delete preset ${p.name}`} onClick={() => actions.deletePreset(p.id)}>×</button>
            </span>
          ))}
        </div>
      )}
      <label>
        Project folder
        <span className="with-button">
          <input value={cwd} list="recent-dirs" spellCheck={false} autoFocus data-autofocus placeholder="C:\path\to\project" onChange={(e) => setCwd(e.target.value)} />
          <button type="button" onClick={async () => setCwd((await window.api.pickFolder(cwd || window.api.homeDir)) ?? cwd)}>Browse</button>
        </span>
        <datalist id="recent-dirs">{recentDirs.map((d) => <option key={d} value={d} />)}</datalist>
      </label>
      <label>
        Tab name
        <input value={name} placeholder="Uses the folder name" onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset>
        <legend>Panes in each tab</legend>
        {agents.map((a) => {
          const n = counts[a.id] ?? 0
          return (
            <div className="row" key={a.id}>
              <span className="swatch" style={{ background: a.color }} />
              <span className="grow">{a.name}</span>
              <Stepper label={`${a.name} panes`} value={n} min={0} max={n + MAX_PANES - total} onChange={(v) => setCounts({ ...counts, [a.id]: v })} />
            </div>
          )
        })}
        <div className="row rule">
          <span className="grow">Number of tabs</span>
          <Stepper label="Number of tabs" value={tabs} min={1} max={8} onChange={(v) => setTabs(clamp(v, 1, 8))} />
        </div>
      </fieldset>
      <div className="buttons">
        <button
          type="button"
          disabled={!valid || !name.trim()}
          title={name.trim() ? 'Keep this setup for next time' : 'Enter a tab name to save this as a preset'}
          onClick={() => actions.savePreset({ ...request, name: name.trim() })}
        >
          Save preset
        </button>
        <button className="primary" disabled={!valid}>
          Open {tabs > 1 ? `${tabs} tabs, ${total * tabs} panes` : total === 1 ? '1 pane' : `${total} panes`}
        </button>
      </div>
      {inline && (
        <p className="tip">
          Later, {keyLabels('Ctrl+Shift+Digit4').map((k) => <kbd key={k}>{k}</kbd>)} opens four Claude sessions in the current folder.
        </p>
      )}
    </form>
  )
  return inline ? <div className="welcome">{body}</div> : <Modal title="New tab">{body}</Modal>
}
