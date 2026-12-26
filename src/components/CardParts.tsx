import { useEffect, useState } from 'react'
import { ask, COMMIT_PROMPT, resolvePrompt } from '../board'
import { duration, shortCount, workedFor } from '../cards'
import { fixChecks, mergeCard } from '../review'
import { actions, paneOf, useStore, type State } from '../store'
import type { Card, Worktree } from '../types'

/** How long the agent has worked on a card, counting along while it does. */
export function Worked({ card }: { card: Card }) {
  const [, tick] = useState(0)
  const working = card.stage === 'working'
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(timer)
  }, [working])
  const time = workedFor(card, Date.now())
  const { tokens } = card
  if (time < 1000 && !working) return null
  return (
    <span title={tokens && `${tokens.input.toLocaleString()} read, ${tokens.output.toLocaleString()} written, ${tokens.cached.toLocaleString()} read again from the cache`}>
      Worked {duration(time)}{tokens && `, ${shortCount(tokens.input + tokens.output)} tokens`}
    </span>
  )
}

export function RoleTag({ id }: { id?: string }) {
  const role = useStore((s) => s.roles.find((r) => r.id === id))
  return role ? <span className="role" style={{ '--c': role.color } as React.CSSProperties} title={role.about}>{role.name}</span> : null
}

export function CheckState({ card }: { card: Card }) {
  if (!card.check) return null
  const text = { running: 'Checks running...', passed: 'Checks passed', failed: 'Checks failed' }[card.check.state]
  return <small className={`check-${card.check.state}`}>{text}</small>
}

export const summary = (w: Worktree) =>
  w.changed ? `${w.changed} ${w.changed === 1 ? 'file' : 'files'} not committed`
  : w.ahead ? `${w.ahead} new ${w.ahead === 1 ? 'commit' : 'commits'}`
  : 'Nothing to merge'

export function Problem({ card, target }: { card: Card; target?: string | null }) {
  const problem = useStore((s) => s.problems[card.id])
  if (!problem) return null
  return (
    <small className="error" role="alert">
      {problem.conflict ? `Nothing was merged. It conflicts with ${target} in ${problem.conflict.files.join(', ')}.` : problem.error}
    </small>
  )
}

/** Whether the lead of a running job deals with a card. */
export const isLed = (s: State, card: Card) => !!card.job && !card.lead && s.jobs.some((j) => j.id === card.job)

/** What can be done with finished work. */
export function FinishButtons({ card, target, worktree, refresh }: { card: Card; target?: string | null; worktree?: Worktree; refresh: () => Promise<void> }) {
  const pane = useStore((s) => (card.pane ? paneOf(s, card.pane.id) : undefined))
  const conflict = useStore((s) => s.problems[card.id]?.conflict)
  const [merging, setMerging] = useState(false)
  const failed = card.check?.state === 'failed'
  if (useStore((s) => isLed(s, card))) return <small>The lead of the job deals with this.</small>
  return (
    <>
      {pane && failed && <button onClick={() => fixChecks(card)}>Ask to fix</button>}
      {pane && !card.lead && !!worktree?.changed && (
        <button onClick={() => ask(pane.id, COMMIT_PROMPT, 'Asked the agent to commit. Merge once it has finished.')}>Ask to commit</button>
      )}
      {pane && conflict && (
        <button onClick={() => card.lead ? actions.tellLead(card.id, `Merging the job into ${conflict.target} conflicts in ${conflict.files.join(', ')}. Add a task that merges ${conflict.target} into its own branch and resolves this so that both sides are kept. Then finish the job again.`) : ask(pane.id, resolvePrompt(conflict.target), 'Asked the agent to resolve the conflict. Merge again once it has finished.')}>Ask to resolve</button>
      )}
      {worktree && worktree.ahead > 0 && !worktree.changed && (
        <button
          className={failed ? '' : 'primary'}
          disabled={merging}
          onClick={async () => {
            setMerging(true)
            await mergeCard(card, worktree.branch, target ?? 'your branch')
            setMerging(false)
            await refresh()
          }}
        >
          {failed ? 'Merge anyway' : 'Merge'}
        </button>
      )}
      <button title="Finish without merging" onClick={() => actions.moveCard(card.id, 'done')}>Done</button>
    </>
  )
}
