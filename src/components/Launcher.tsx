import { useEffect, useState } from 'react'
import { api } from '../api'
import { keyLabels } from '../commands'
import { actions, activeWorkspace, folderName, MAX_PANES, paneKinds, useStore } from '../store'
import { Icon, Logo } from './Icon'
import { Modal } from './Modal'
import { MoldCanvas } from './MoldCanvas'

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
  const state = useStore()
  const { presets, recentDirs } = state
  const kinds = paneKinds(state)
  const [cwd, setCwd] = useState(() => activeWorkspace()?.cwd ?? recentDirs[0] ?? '')
  const [name, setName] = useState('')
  const [tabs, setTabs] = useState(1)
  const [counts, setCounts] = useState<Record<string, number>>({ claude: 2 })
  const [isolate, setIsolate] = useState(() => activeWorkspace()?.isolate ?? false)
  const [isRepo, setIsRepo] = useState(false)
  useEffect(() => {
    let current = true
    const timer = setTimeout(async () => {
      const project = cwd.trim() ? await api.gitProject(cwd.trim()) : null
      if (current) setIsRepo(!!project)
    }, 150)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [cwd])
  const total = kinds.reduce((n, k) => n + (counts[k.key] ?? 0), 0)
  const valid = cwd.trim() !== '' && total > 0 && !state.busy
  const request = { name, cwd: cwd.trim(), tabs, counts, isolate: isolate && isRepo }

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
              <button type="button" className="icon" aria-label={`Delete preset ${p.name}`} onClick={() => actions.deletePreset(p.id)}><Icon name="close" size={13} /></button>
            </span>
          ))}
        </div>
      )}
      <label>
        Project folder
        <span className="with-button">
          <input value={cwd} list="recent-dirs" spellCheck={false} autoFocus data-autofocus placeholder="C:\path\to\project" onChange={(e) => setCwd(e.target.value)} />
          <button type="button" onClick={async () => setCwd((await api.pickFolder(cwd)) ?? cwd)}><Icon name="folder" />Browse</button>
        </span>
        <datalist id="recent-dirs">{recentDirs.map((d) => <option key={d} value={d} />)}</datalist>
      </label>
      <label>
        Tab name
        <input value={name} placeholder="Uses the folder name" onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset>
        <legend>Panes in each tab</legend>
        {kinds.map((k) => {
          const n = counts[k.key] ?? 0
          return (
            <div className="row" key={k.key}>
              <span className="swatch" style={{ background: k.color }} />
              <span className="grow">{k.name}</span>
              <Stepper label={`${k.name} panes`} value={n} min={0} max={n + MAX_PANES - total} onChange={(v) => setCounts({ ...counts, [k.key]: v })} />
            </div>
          )
        })}
        <div className="row rule">
          <span className="grow">Number of tabs</span>
          <Stepper label="Number of tabs" value={tabs} min={1} max={8} onChange={(v) => setTabs(clamp(v, 1, 8))} />
        </div>
      </fieldset>
      <label className={`check ${isRepo ? '' : 'off'}`}>
        <input type="checkbox" checked={isolate && isRepo} disabled={!isRepo} onChange={(e) => setIsolate(e.target.checked)} />
        <span>
          Give each agent its own git worktree
          <small>{isRepo ? 'Agents work on separate branches from your last commit, so they can’t overwrite each other.' : 'Needs a project folder that is a git repository with a commit.'}</small>
        </span>
      </label>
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
  return inline ? (
    <div className="welcome">
      <MoldCanvas />
      <div className="hero">
        <div className="brand"><Logo size={24} />Physarum</div>
        <h1>Many agents.<br />One place to lead them.</h1>
        <p>Run coding agents side by side, hand them tasks from a board, and merge only what you like.</p>
        {recentDirs.length > 0 && (
          <ul className="recent">
            <li><h2>Recent projects</h2></li>
            {recentDirs.slice(0, 4).map((d) => (
              <li key={d}>
                <button type="button" aria-pressed={cwd === d} onClick={() => setCwd(d)}>
                  <Icon name="folder" /><span className="grow">{folderName(d)}<small title={d}>{d}</small></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {body}
    </div>
  ) : <Modal title="New tab">{body}</Modal>
}
