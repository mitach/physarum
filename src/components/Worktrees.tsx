import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { actions, activeWorkspace, agentFor, notify, shortBranch, useStore } from '../store'
import { TerminalSession } from '../terminals'
import type { Worktree } from '../types'
import { Modal } from './Modal'

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

function summary({ changed, ahead }: Worktree): string {
  const parts = [ahead && count(ahead, 'new commit'), changed && `${count(changed, 'file')} not committed`].filter(Boolean)
  return parts.length ? parts.join(', ') : 'Nothing new'
}

export function Worktrees() {
  const state = useStore()
  const cwd = activeWorkspace(state)?.cwd
  const [target, setTarget] = useState<string | null>(null)
  const [items, setItems] = useState<Worktree[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!cwd) return setItems([])
    const project = await api.gitProject(cwd)
    setTarget(project ? (project.branch ?? 'the current commit') : null)
    setItems(project ? await api.listWorktrees(cwd) : [])
  }, [cwd])
  useEffect(() => {
    refresh().catch((e) => {
      setError(String(e))
      setItems([])
    })
  }, [refresh])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await work()
      await refresh()
    } catch (e) {
      setError(String(e))
    }
    setBusy(false)
    setDiscarding(null)
  }
  const openPanes = (w: Worktree) =>
    state.workspaces.flatMap((x) => Object.values(x.panes)).filter((p) => p.worktree?.branch === w.branch && p.worktree.path === w.path)

  return (
    <Modal title="Worktrees" className="medium">
      <h1>Worktrees</h1>
      <p>Separate copies of this project for your agents, each on its own branch. Merging brings an agent's commits into {target ?? 'your branch'}.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {items?.length === 0 && !error && (
        <p>{target ? 'None yet. Turn on separate worktrees when opening a tab.' : 'This tab’s folder is not a git repository with a commit.'}</p>
      )}
      {cwd && items?.map((w) => {
        const panes = openPanes(w)
        const agent = panes.find((p) => agentFor(state, p).command && TerminalSession.forPane(p.id)?.hasAgent)
        const empty = !w.changed && !w.ahead
        return (
          <div className="row worktree" key={w.branch} data-branch={w.branch}>
            <span className="grow" title={w.path}>
              <strong>{shortBranch(w.branch)}</strong>
              <small>{summary(w)}{panes.length ? ', open' : ''}</small>
            </span>
            {w.changed > 0 && agent && (
              <button
                disabled={busy}
                onClick={() => {
                  TerminalSession.forPane(agent.id)?.submit('Commit all of your work on this branch with a clear message.')
                  actions.reveal(agent.id)
                  notify('Asked the agent to commit. Merge once it has finished.')
                }}
              >
                Ask to commit
              </button>
            )}
            {panes.length > 0 ? (
              <button disabled={busy} onClick={() => actions.reveal(panes[0].id)}>Show</button>
            ) : (
              <>
                <button disabled={busy} onClick={() => actions.openWorktree(w)}>Open</button>
                <button
                  className={discarding === w.branch ? 'danger' : ''}
                  disabled={busy}
                  onClick={() => (empty || discarding === w.branch ? run(() => api.removeWorktree(cwd, w.branch, !empty)) : setDiscarding(w.branch))}
                >
                  {empty ? 'Remove' : discarding === w.branch ? 'Discard this work' : 'Discard...'}
                </button>
              </>
            )}
            <button
              className="primary"
              disabled={busy || w.changed > 0 || !w.ahead}
              title={w.changed ? 'Commit its changes first' : w.ahead ? undefined : 'No new commits'}
              onClick={() => run(async () => {
                await api.mergeWorktree(cwd, w.branch)
                notify(`Merged ${shortBranch(w.branch)} into ${target}.`)
              })}
            >
              Merge
            </button>
          </div>
        )
      })}
    </Modal>
  )
}
