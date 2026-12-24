import { useState } from 'react'
import { runChore } from '../caretaker'
import { IDEAS, nextDue, RHYTHMS } from '../chores'
import { activeWorkspace, folderName, knownProjects, useStore } from '../store'
import type { Chore } from '../types'
import { Icon } from './Icon'
import { Modal } from './Modal'

const save = (chores: Chore[]) => useStore.setState({ chores })
const when = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Work that comes back regularly. */
export function ChoresDialog() {
  const chores = useStore((s) => s.chores)
  const [editing, setEditing] = useState<Chore>()
  const start = (text = ''): void => {
    const cwd = useStore.getState().boardProject ?? activeWorkspace()?.cwd ?? knownProjects()[0] ?? ''
    setEditing({ id: crypto.randomUUID(), cwd, text, every: 'week', time: '09:00', next: 0, on: true, start: false, mayCommit: true })
  }
  if (editing) return <Modal title="Chores" className="medium"><Edit key={editing.id} chore={editing} onDone={() => setEditing(undefined)} /></Modal>
  return (
    <Modal title="Chores" className="medium">
      <h1>Chores</h1>
      <p>Work a project needs again and again. When it is time, Physarum adds it to the board, and can start an agent for it right away. You review the result like any other. One that came due while Physarum was closed runs when you open it.</p>
      {chores.map((c) => (
        <article className={`chore ${c.on ? '' : 'off'}`} key={c.id}>
          <input type="checkbox" className="switch" aria-label={`Turn on ${c.text.split('\n', 1)[0]}`} checked={c.on} onChange={() => save(chores.map((x) => (x === c ? { ...x, on: !x.on, next: nextDue(x.every, x.time, Date.now()) } : x)))} />
          <div className="grow">
            <strong>{c.text.split('\n', 1)[0]}</strong>
            <small>{folderName(c.cwd)}, {RHYTHMS.find((r) => r.id === c.every)!.name.toLowerCase().replace('monday', 'Monday').replace('friday', 'Friday')} at {c.time}{c.start && ', starts by itself'}</small>
            <small>{c.on ? `Next: ${when(c.next)}` : 'Turned off'}{c.last && `. Last: ${when(c.last)}`}</small>
          </div>
          <button onClick={() => void runChore(c)}>Run now</button>
          <button className="icon" aria-label={`Edit ${c.text.split('\n', 1)[0]}`} title="Edit" onClick={() => setEditing(c)}><Icon name="edit" /></button>
        </article>
      ))}
      <h2 className="notes-top">{chores.length ? 'Add another' : 'Begin with one of these'}</h2>
      <div className="ideas">
        {IDEAS.map((i) => <button key={i.name} onClick={() => start(i.text)}><strong>{i.name}</strong><small>{i.text.split('\n')[1].split('. ')[0]}.</small></button>)}
      </div>
      <div className="buttons"><button className="primary" onClick={() => start()}>New chore</button></div>
    </Modal>
  )
}

function Edit({ chore, onDone }: { chore: Chore; onDone: () => void }) {
  const [c, setC] = useState(chore)
  const agents = useStore((s) => s.agents).filter((a) => a.command)
  const projects = [...new Set([...knownProjects(), ...(c.cwd ? [c.cwd] : [])])]
  const known = useStore((s) => s.chores.some((x) => x.id === chore.id))
  const set = (change: Partial<Chore>) => setC({ ...c, ...change })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const done = { ...c, text: c.text.trim(), next: nextDue(c.every, c.time, Date.now()) }
        const all = useStore.getState().chores
        save(known ? all.map((x) => (x.id === c.id ? done : x)) : [...all, done])
        onDone()
      }}
    >
      <h1>{known ? 'Edit chore' : 'New chore'}</h1>
      <textarea data-autofocus autoFocus rows={7} aria-label="What to do" value={c.text} placeholder="What should be done each time? The first line is the title." onChange={(e) => set({ text: e.target.value })} />
      <div className="fields">
        <label><span>Project</span>
          <select value={c.cwd} onChange={(e) => set({ cwd: e.target.value })}>{projects.map((p) => <option key={p} value={p} title={p}>{folderName(p)}</option>)}</select>
        </label>
        <label><span>How often</span>
          <select value={c.every} onChange={(e) => set({ every: e.target.value as Chore['every'] })}>{RHYTHMS.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </label>
        <label><span>At</span><input type="time" required value={c.time} onChange={(e) => set({ time: e.target.value })} /></label>
        <label><span>Agent</span>
          <select value={c.agentId ?? ''} onChange={(e) => set({ agentId: e.target.value || undefined })}>
            <option value="">Same as the board</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <label className="check inline">
        <input type="checkbox" checked={c.start} onChange={(e) => set({ start: e.target.checked })} />
        Start by itself, in its own worktree. Uses tokens without asking first
      </label>
      <label className="check inline">
        <input type="checkbox" disabled={!c.start} checked={c.start && c.mayCommit} onChange={(e) => set({ mayCommit: e.target.checked })} />
        Let Claude commit its work there without asking
      </label>
      <label className="check inline">
        <input type="checkbox" disabled={!c.start} checked={c.start && !!c.mayEdit} onChange={(e) => set({ mayEdit: e.target.checked })} />
        Let Claude edit files there without asking
      </label>
      {c.start && <p className="tip notes-top">It still asks before running most commands, and waits until you answer.</p>}
      <div className="buttons">
        {known && <button type="button" onClick={() => { save(useStore.getState().chores.filter((x) => x.id !== c.id)); onDone() }}>Delete</button>}
        <span className="grow" />
        <button type="button" onClick={onDone}>Back</button>
        <button className="primary" disabled={!c.text.trim() || !c.cwd || !c.time}>Save</button>
      </div>
    </form>
  )
}
