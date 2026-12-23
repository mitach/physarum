import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { actions, activeWorkspace, agentFor, notify, shortBranch, useStore } from '../store'
import { TerminalSession } from '../terminals'
import type { Conflict, Worktree } from '../types'
import { Modal } from './Modal'

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

function summary({ changed, ahead }: Worktree): string {
  const parts = [ahead && count(ahead, 'new commit'), changed && `${count(changed, 'file')} not committed`].filter(Boolean)
  return parts.length ? parts.join(', ') : 'Nothing new'
}

const resolvePrompt = (target: string) =>
  `Merge ${target} into your current branch with git and resolve the conflicts so that the changes from both sides are kept. ` +
  'Check that the result works, then commit the merge. If the two sides truly contradict each other, ask me which to keep.'

export function Worktrees() {
  const state = useStore()
  const cwd = activeWorkspace(state)?.cwd
  const [target, setTarget] = useState<string | null>(null)
  const [items, setItems] = useState<Worktree[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState<(Conflict & { branch: string }) | null>(null)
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
    setConflict(null)
    try {
      await work()
      await refresh()
    } catch (e) {
      setError(String(e))
    }
    setBusy(false)
    setDiscarding(null)
  }
  const ask = (paneId: string, prompt: string, message: string) => {
    TerminalSession.forPane(paneId)?.submit(prompt)
    actions.reveal(paneId)
    notify(message)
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
        const clash = conflict?.branch === w.branch ? conflict : null
        const empty = !w.changed && !w.ahead
        return (
          <div className="row worktree" key={w.branch} data-branch={w.branch}>
            <span className="grow" title={w.path}>
              <strong>{shortBranch(w.branch)}</strong>
              <small>{summary(w)}{panes.length ? ', open' : ''}</small>
              {clash && (
                <small className="error" role="alert">
                  Nothing was merged. It conflicts with {target} in {clash.files.join(', ')}.
                  {!agent && ' Open its agent, then merge again to have it resolve this.'}
                </small>
              )}
            </span>
            {w.changed > 0 && agent && (
              <button
                disabled={busy}
                onClick={() => ask(agent.id, 'Commit all of your work on this branch with a clear message.', 'Asked the agent to commit. Merge once it has finished.')}
              >
                Ask to commit
              </button>
            )}
            {clash && agent && (
              <button
                disabled={busy}
                onClick={() => ask(agent.id, resolvePrompt(clash.target), 'Asked the agent to resolve the conflict. Merge again once it has finished.')}
              >
                Ask to resolve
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
                const clash = await api.mergeWorktree(cwd, w.branch)
                if (clash) setConflict({ ...clash, branch: w.branch })
                else notify(`Merged ${shortBranch(w.branch)} into ${target}.`)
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
