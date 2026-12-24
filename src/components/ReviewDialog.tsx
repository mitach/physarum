import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { attempt, cardTitle, STAGES } from '../cards'
import { parseDiff, type FileDiff } from '../diff'
import { highlight } from '../highlight'
import { cancelChecks, cancelReview, checksFor, keepAttempt, runChecks, runReview, sendBack, takesModel } from '../review'
import { actions, agentFor, shortBranch, useStore } from '../store'
import type { Card } from '../types'
import { CheckState, FinishButtons, Problem, summary } from './CardParts'
import { Confirm } from './Confirm'
import { Modal } from './Modal'
import { useProject } from './useProject'

/** Files past this many lines in total start closed, which keeps huge diffs quick. */
const OPEN_LINES = 3000

export function ReviewDialog() {
  const card = useStore((s) => s.cards.find((c) => c.id === s.editing))
  // Merging or sending the task back moves it on, which ends the review.
  const over = card?.stage !== 'review'
  useEffect(() => {
    if (over) useStore.setState((s) => (s.dialog === 'review' ? { dialog: null } : s))
  }, [over])
  return card && !over ? <Review key={card.id} card={card} /> : null
}

function Review({ card }: { card: Card }) {
  const agents = useStore((s) => s.agents)
  const all = useStore((s) => s.cards)
  const attempts = card.group ? all.filter((c) => c.group === card.group && c.pane).toSorted((a, b) => a.created - b.created) : []
  const reviewers = agents.filter((a) => takesModel(a.command))
  // Parts of a job are compared with what the job has so far.
  const base = card.base ?? card.cwd
  const { branch: target, worktrees, refresh } = useProject(base, card.stage)
  const [reviewer, setReviewer] = useState(reviewers[0]?.id)
  const [comment, setComment] = useState('')
  const [changes, setChanges] = useState<{ patch: string; truncated: boolean } | null>(null)
  const [error, setError] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const own = card.pane?.worktree
  const worktree = worktrees.find((w) => w.path === own?.path)

  useEffect(() => {
    api.listChanges(base, own?.branch).then(setChanges, (e) => setError(String(e)))
  }, [base, own?.branch])
  const files = useMemo(() => parseDiff(changes?.patch ?? ''), [changes])
  const open = useMemo(() => {
    let lines = 0
    return files.map((f) => (lines += f.lines.length) <= OPEN_LINES)
  }, [files])

  const add = (text: string) => {
    setComment((c) => `${c}${c && !c.endsWith('\n') ? '\n' : ''}${text}`)
    requestAnimationFrame(() => {
      const at = box.current
      if (!at) return
      at.focus()
      at.setSelectionRange(at.value.length, at.value.length)
    })
  }
  const addLine = useRef((path: string, line: number) => add(`${path}:${line}: `)).current
  const command = checksFor(card.cwd)
  const { check, aiReview } = card

  return (
    <Modal title="Review" className="review">
      <header>
        <h1 title={card.text}>{cardTitle(card)}</h1>
        <p>
          {own
            ? `${shortBranch(own.branch)}${worktree ? `, ${summary(worktree).toLowerCase()}` : ''}. Everything it would add to ${target ?? 'your branch'}.`
            : 'This task has no worktree, so these are all uncommitted changes in the project folder.'}
        </p>
        {attempts.length > 1 && (
          <div className="attempts" role="group" aria-label="Attempts">
            {attempts.map((c) => (
              <button key={c.id} aria-pressed={c.id === card.id} disabled={c.stage !== 'review'} onClick={() => actions.reviewCard(c.id)}>
                {agentFor(useStore.getState(), c.pane!).name}{c.pane!.model && ` ${c.pane!.model}`}, {attempt(all, c)}
                {c.stage !== 'review' && `: ${STAGES.find((s) => s.id === c.stage)!.name.toLowerCase()}`}
                {c.check && c.check.state !== 'running' && `, checks ${c.check.state}`}
              </button>
            ))}
          </div>
        )}
      </header>
      <div className="diff" tabIndex={0} aria-label="Changes">
        {error && <p className="error" role="alert">{error}</p>}
        {!changes && !error && <p>Loading...</p>}
        {changes && !files.length && <p>Nothing has changed.</p>}
        {files.map((f, i) => <File key={f.path} file={f} initiallyOpen={open[i]} onLine={addLine} />)}
        {changes?.truncated && <p>There are more changes than can be shown here.</p>}
      </div>
      <aside>
        {card.said && (
          <section>
            <h2>What its agent says</h2>
            <blockquote>{card.said}</blockquote>
          </section>
        )}
        <section>
          <h2>Checks</h2>
          {command ? <p className="mono">{command}</p> : <p>Set a command such as your tests to run when an agent finishes.</p>}
          <CheckState card={card} />
          {check?.output && <pre>{check.output}</pre>}
          <div className="card-actions">
            {command && check?.state !== 'running' && <button onClick={() => void runChecks(card.id)}>{check ? 'Run again' : 'Run now'}</button>}
            {check?.state === 'running' && <button onClick={() => cancelChecks(card.id)}>Stop</button>}
            {!command && <button onClick={() => useStore.setState({ dialog: 'checks' })}>Set up...</button>}
          </div>
        </section>
        <section>
          <h2>AI review</h2>
          {aiReview?.state === 'running' && <p>{aiReview.agent} is reading the changes...</p>}
          {!aiReview && <p>A second agent looks for problems. It can't change anything, and uses your tokens.</p>}
          {aiReview?.text && <pre className={aiReview.state === 'failed' ? 'error' : ''}>{aiReview.text}</pre>}
          <div className="card-actions">
            {aiReview?.state === 'running' ? (
              <button onClick={() => cancelReview(card)}>Stop</button>
            ) : (
              reviewers.length > 0 && (
                <>
                  <button disabled={!changes || !files.length} onClick={() => void runReview(card.id, reviewer, changes!.patch)}>{aiReview ? 'Review again' : 'Ask for a review'}</button>
                  <select aria-label="Reviewer" value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
                    {reviewers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </>
              )
            )}
            {aiReview?.state === 'done' && <button onClick={() => add(aiReview.text)}>Add to comment</button>}
          </div>
        </section>
        {card.pane && (
          <section>
            <h2>Send back</h2>
            <textarea ref={box} rows={6} value={comment} aria-label="Comment for the agent" placeholder="What should change? Click a line in the changes to mention it." onChange={(e) => setComment(e.target.value)} />
            <div className="card-actions">
              <button disabled={!comment.trim()} onClick={() => sendBack(card, comment.trim())}>Send back to agent</button>
            </div>
          </section>
        )}
      </aside>
      <footer>
        <span className="grow"><Problem card={card} target={target} /></span>
        {attempts.length > 1 && worktree && worktree.ahead > 0 && !worktree.changed && (
          <Confirm sure="Merge this and delete the other attempts" onConfirm={() => void keepAttempt(card, worktree.branch, target ?? 'your branch')}>Keep this one...</Confirm>
        )}
        <FinishButtons card={card} target={target} worktree={worktree} refresh={refresh} />
      </footer>
    </Modal>
  )
}

const File = memo(function File({ file, initiallyOpen, onLine }: { file: FileDiff; initiallyOpen: boolean; onLine: (path: string, line: number) => void }) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <section className="file">
      <button className="file-name" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">{file.from && `${file.from} → `}{file.path}</span>
        {file.kind !== 'changed' && <span>{file.kind}</span>}
        {file.added > 0 && <span className="plus">+{file.added}</span>}
        {file.removed > 0 && <span className="minus">-{file.removed}</span>}
      </button>
      {open && file.binary && <p className="tip">Not a text file.</p>}
      {open && file.lines.length > 0 && (
        <div className="lines">
          {file.lines.map((l, i) => (
            <div key={i} className={`line ${l.type}`} title={l.line ? 'Click to mention this line' : undefined} onClick={() => l.line && !getSelection()?.toString() && onLine(file.path, l.line)}>
              <i>{l.line}</i>
              <span>{l.type === 'hunk' ? `… ${l.text}` : highlight(l.text || ' ', file.path).map(([kind, text], j) => (kind ? <span key={j} className={`t-${kind}`}>{text}</span> : text))}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
})
