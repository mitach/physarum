import { api } from '../api'
import { hint } from '../commands'
import { ids } from '../layout'
import { actions, agentFor, useStore } from '../store'
import { Editable } from './Editable'

export function TabBar() {
  const state = useStore()
  const { workspaces, activeId, status, started } = state
  const waiting = Object.values(status).filter((s) => s === 'attention').length
  return (
    <header className="tabbar" data-tauri-drag-region>
      <div className="tabs" role="tablist" data-tauri-drag-region>
        {workspaces.map((w) => (
          <div
            key={w.id}
            role="tab"
            aria-selected={w.id === activeId}
            className={`tab ${w.id === activeId ? 'active' : ''} ${started[w.id] ? '' : 'asleep'}`}
            draggable
            onDragStart={(e) => e.dataTransfer.setData('application/x-tab', w.id)}
            onDragOver={(e) => e.dataTransfer.types.includes('application/x-tab') && e.preventDefault()}
            onDrop={(e) => actions.reorderWorkspace(e.dataTransfer.getData('application/x-tab'), w.id)}
            onMouseDown={(e) => e.button === 0 && actions.activate(w.id)}
            onAuxClick={(e) => e.button === 1 && actions.requestCloseWorkspace(w.id)}
            title={started[w.id] ? w.cwd : `${w.cwd} (starts when opened)`}
          >
            <span className="minimap">
              {ids(w.tree).map((p) => (
                <i key={p} className={status[p] ?? ''} style={{ background: agentFor(state, w.panes[p]).color }} />
              ))}
            </span>
            <Editable value={w.name} label="Tab name" onSave={(v) => actions.renameWorkspace(w.id, v)} />
            <button className="icon" aria-label={`Close ${w.name}`} onMouseDown={(e) => e.stopPropagation()} onClick={() => actions.requestCloseWorkspace(w.id)}>
              ×
            </button>
          </div>
        ))}
        <button className="icon new-tab" aria-label="New tab" title={`New tab${hint('launcher')}`} onClick={() => actions.open('launcher')}>
          +
        </button>
      </div>
      <div className="tools" data-tauri-drag-region>
        {waiting > 0 && (
          <button className="waiting" title={`Go to the next one${hint('attention')}`} onClick={actions.focusAttention}>
            {waiting} waiting
          </button>
        )}
        {state.job && <button className={state.job.asks.length || state.job.state === 'ready' ? 'waiting' : ''} onClick={() => actions.open('job')}>{state.job.state === 'ready' ? 'Job ready' : state.job.asks.length ? 'Lead needs you' : state.job.state === 'paused' ? 'Job paused' : 'Job running'}</button>}
        {state.night && !state.night.ended && <button className="waiting" onClick={() => actions.open('night')}>Night run</button>}
        {state.night?.ended && !state.night.seen && <button className="waiting" onClick={() => actions.open('night')}>Night summary</button>}
        <button title={`Show or hide tasks${hint('board')}`} aria-pressed={state.board} onClick={actions.toggleBoard}>Tasks</button>
        <button title={`Send a prompt to several panes${hint('broadcast')}`} onClick={actions.toggleBroadcast}>Broadcast</button>
        <button title={`All commands${hint('palette')}`} onClick={() => actions.open('palette')}>Commands</button>
        <button title={`Agents and settings${hint('settings')}`} onClick={() => actions.open('settings')}>Settings</button>
      </div>
      <div className="window-controls">
        <button aria-label="Minimize window" onClick={api.minimize}><svg viewBox="0 0 10 10"><path d="M0 5.5h10" /></svg></button>
        <button aria-label="Maximize or restore window" onClick={api.toggleMaximize}><svg viewBox="0 0 10 10"><path d="M.5.5h9v9h-9z" /></svg></button>
        <button aria-label="Close window" className="close" onClick={api.close}><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" /></svg></button>
      </div>
    </header>
  )
}
