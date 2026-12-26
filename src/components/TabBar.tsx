import type { KeyboardEvent } from 'react'
import { api } from '../api'
import { hint, keyLabels } from '../commands'
import { ids } from '../layout'
import { actions, agentFor, folderName, useStore } from '../store'
import type { Job } from '../types'
import { Editable } from './Editable'
import { Icon, Logo } from './Icon'
import { openMainMenu, openTabMenu } from './MainMenu'

/** Arrows move along the tabs, Enter opens one and Delete closes it. */
function onTabKey(e: KeyboardEvent<HTMLElement>, id: string): void {
  if (e.target !== e.currentTarget) return
  const to = { ArrowLeft: e.currentTarget.previousElementSibling, ArrowRight: e.currentTarget.nextElementSibling, Home: e.currentTarget.parentElement!.firstElementChild, End: e.currentTarget.parentElement!.lastElementChild }[e.key]
  if (to instanceof HTMLElement) to.focus()
  else if (e.key === 'Enter' || e.key === ' ') actions.activate(id)
  else if (e.key === 'Delete') actions.requestCloseWorkspace(id)
  else return
  e.preventDefault()
}

const calls = (j: Job) => j.asks.length > 0 || j.state === 'ready'

/** How the leads are doing. Many of them share one. */
function JobPills({ jobs }: { jobs: Job[] }) {
  if (jobs.length > 3) {
    const waiting = jobs.filter(calls)
    return <button className={`pill ${waiting.length ? 'waiting' : ''}`} onClick={() => actions.openJob((waiting[0] ?? jobs[0]).id)}><Icon name="lead" size={14} />{jobs.length} leads{waiting.length > 0 && `, ${waiting.length} ${waiting.length === 1 ? 'needs' : 'need'} you`}</button>
  }
  const text = (j: Job) => (j.state === 'ready' ? 'Job ready' : j.asks.length ? 'Lead needs you' : j.state === 'paused' ? 'Job paused' : 'Job running')
  const brief = (j: Job) => (j.state === 'ready' ? 'ready' : j.asks.length ? 'needs you' : j.state === 'paused' ? 'paused' : 'running')
  return jobs.map((j) => (
    <button key={j.id} className={`pill ${calls(j) ? 'waiting' : ''}`} title={j.cwd} onClick={() => actions.openJob(j.id)}>
      <Icon name="lead" size={14} />{jobs.length === 1 ? text(j) : <><strong>{folderName(j.cwd)}</strong> {brief(j)}</>}
    </button>
  ))
}

export function TabBar() {
  const state = useStore()
  const { workspaces, activeId, status, started, jobs, night } = state
  const waiting = Object.values(status).filter((s) => s === 'attention').length
  return (
    <header className="tabbar" data-tauri-drag-region>
      <button className="main-menu" aria-label="Main menu" title="Main menu" aria-haspopup="menu" aria-expanded={state.menu?.label === 'Main menu'} data-menu onClick={openMainMenu}>
        <Logo size={20} />
      </button>
      <h1 className="unseen">Physarum</h1>
      <div className="tabs" data-tauri-drag-region>
        <div className="tab-list" role="tablist" aria-label="Open projects">
        {workspaces.map((w) => (
          <div
            key={w.id}
            role="tab"
            aria-selected={w.id === activeId}
            tabIndex={w.id === activeId ? 0 : -1}
            onKeyDown={(e) => onTabKey(e, w.id)}
            className={`tab ${w.id === activeId ? 'active' : ''} ${started[w.id] ? '' : 'asleep'}`}
            draggable
            onDragStart={(e) => e.dataTransfer.setData('application/x-tab', w.id)}
            onDragOver={(e) => e.dataTransfer.types.includes('application/x-tab') && e.preventDefault()}
            onDrop={(e) => actions.reorderWorkspace(e.dataTransfer.getData('application/x-tab'), w.id)}
            onMouseDown={(e) => e.button === 0 && actions.activate(w.id)}
            onAuxClick={(e) => e.button === 1 && actions.requestCloseWorkspace(w.id)}
            onContextMenu={(e) => openTabMenu(e, w)}
            title={started[w.id] ? w.cwd : `${w.cwd} (starts when opened)`}
          >
            <span className="minimap">
              {ids(w.tree).map((p) => (
                <i key={p} className={status[p] ?? ''} style={{ background: agentFor(state, w.panes[p]).color }} />
              ))}
            </span>
            <Editable id={w.id} value={w.name} label="Tab name" onSave={(v) => actions.renameWorkspace(w.id, v)} />
            {/* A tab can't hold other controls. With the keyboard, Delete closes it. */}
            <button className="icon" tabIndex={-1} aria-hidden="true" aria-label={`Close ${w.name}`} onMouseDown={(e) => e.stopPropagation()} onClick={() => actions.requestCloseWorkspace(w.id)}>
              <Icon name="close" size={13} />
            </button>
          </div>
        ))}
        </div>
        <button className="icon new-tab" aria-label="New tab" title={`New tab${hint('launcher')}`} onClick={() => actions.open('launcher')}>
          <Icon name="add" />
        </button>
      </div>
      <div className="tools" data-tauri-drag-region>
        {waiting > 0 && (
          <button className="pill waiting" title={`Go to the next one${hint('attention')}`} onClick={actions.focusAttention}>
            <Icon name="bell" size={14} />{waiting} waiting
          </button>
        )}
        <JobPills jobs={jobs} />
        {night && !night.ended && <button className="pill waiting" onClick={() => actions.open('night')}><Icon name="night" size={14} />Night run</button>}
        {night?.ended && !night.seen && <button className="pill waiting" onClick={() => actions.open('night')}><Icon name="night" size={14} />Night summary</button>}
        <button className="find" title="All commands, panes and tasks" onClick={() => actions.open('palette')}>
          <Icon name="search" size={14} />Search<kbd>{keyLabels('Ctrl+Shift+KeyP').join(' ')}</kbd>
        </button>
      </div>
      <div className="window-controls">
        <button aria-label="Minimize window" onClick={api.minimize}><svg viewBox="0 0 10 10"><path d="M0 5.5h10" /></svg></button>
        <button aria-label="Maximize or restore window" onClick={api.toggleMaximize}><svg viewBox="0 0 10 10"><path d="M.5.5h9v9h-9z" /></svg></button>
        <button aria-label="Close window" className="close" onClick={api.close}><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" /></svg></button>
      </div>
    </header>
  )
}
