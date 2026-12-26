import { useEffect, useState } from 'react'
import { api } from '../api'
import { gigabytes, isShort } from '../memory'
import { stayOpen, unfinished } from '../closing'
import { projectKey, sameProject, shortCount } from '../cards'
import { actions, activeWorkspace, agentFor, folderName, useStore } from '../store'
import { Icon } from './Icon'

/** What all of your agents are doing, and where the open tab stands. */
export function StatusBar() {
  const state = useStore()
  const active = activeWorkspace(state)
  const cwd = active?.cwd
  const [branch, setBranch] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    const look = () => void (cwd ? api.gitProject(cwd) : Promise.resolve(null)).then((p) => current && setBranch(p ? (p.branch ?? 'no branch') : null), () => {})
    look()
    window.addEventListener('focus', look)
    return () => {
      current = false
      window.removeEventListener('focus', look)
    }
  }, [cwd])

  const agents = state.workspaces.flatMap((w) => (state.started[w.id] ? Object.values(w.panes) : [])).filter((p) => agentFor(state, p).command)
  const needs = agents.filter((p) => state.status[p.id] === 'attention' || state.activity[p.id] === 'needs-input').length
  const working = agents.filter((p) => state.status[p.id] === 'working').length
  const idle = agents.length - needs - working
  const here = cwd ? state.cards.filter((c) => sameProject(c.cwd, cwd)) : []
  const tokens = here.reduce((n, c) => n + (c.tokens ? c.tokens.input + c.tokens.output : 0), 0)
  const left = state.closing === 'waiting' ? unfinished(state).length : 0
  const checks = cwd && state.checks[projectKey(cwd)]
  return (
    <footer className="statusbar" aria-label="Status">
      {cwd && <span title={cwd}><Icon name="folder" />{folderName(cwd)}</span>}
      {branch && <button title="Worktrees of this project" onClick={() => actions.open('worktrees')}><Icon name="branch" />{branch}</button>}
      <span className="grow" />
      {state.closing === 'waiting' && <button className="needs" title="Click to keep Physarum open" onClick={stayOpen}><Icon name="clock" />{left ? `Closes when ${left} more ${left === 1 ? 'finishes' : 'finish'}` : 'Closing...'}</button>}
      {needs > 0 && <button className="needs" onClick={actions.focusAttention}><Icon name="bell" />{needs} {needs === 1 ? 'agent needs' : 'agents need'} you</button>}
      {working > 0 && <span style={{ '--agent': 'var(--info)' } as React.CSSProperties}><i className="dot" />{working} at work</span>}
      {idle > 0 && <span style={{ '--agent': 'var(--dim)' } as React.CSSProperties}><i className="dot quiet" />{idle} idle</span>}
      {state.memory && <button className={isShort(state) ? 'needs' : ''} title="Free memory on this PC. Click to see what each project uses" onClick={() => actions.open('memory')}><Icon name="chart" />{gigabytes(state.memory.free)} free</button>}
      {tokens > 0 && <button title="Claude tokens used by the tasks on this project's board, without those read from the cache. Click for all usage" onClick={() => actions.open('usage')}><Icon name="chart" />{shortCount(tokens)} tokens</button>}
      {checks && <button title={`Runs when an agent finishes: ${checks}`} onClick={() => useStore.setState({ dialog: 'checks' })}><Icon name="shield" />Checks on</button>}
    </footer>
  )
}
