import { useState, type ReactNode } from 'react'
import { api } from '../api'
import { giveCard, startCard } from '../board'
import { currentCard, cardTitle, listItems, parseLabels, sameProject, STAGES } from '../cards'
import { takesModel } from '../review'
import { MODELS } from '../roles'
import { actions, activeWorkspace, agentFor, folderName, knownProjects, notify, shortBranch, useStore } from '../store'
import type { Card, Pane } from '../types'
import { Confirm } from './Confirm'
import { Modal } from './Modal'

/** Windows limits a command line to 32,767 characters, and the task is passed on one. */
const MAX_TEXT = 15000
const MAX_TRIES = 6

const when = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const fileName = (path: string) => path.split('\\').pop()!

/** One at a time, since each creates a worktree. */
async function startAll(ids: string[]): Promise<void> {
  for (const id of ids) await startCard(id)
}

/** Write a new task, or change the one being edited. */
export function TaskDialog() {
  const state = useStore()
  const card = state.cards.find((c) => c.id === state.editing)
  const projects = knownProjects()
  const [cwd, setCwd] = useState(() => card?.cwd ?? ((state.fullBoard && state.boardProject) || activeWorkspace()?.cwd || projects[0]))
  const [text, setText] = useState(card?.text ?? '')
  const [split, setSplit] = useState(false)
  const [agentId, setAgentId] = useState(card?.agentId ?? '')
  const [model, setModel] = useState(card?.model ?? '')
  /** Agents that should each try the task, when there is more than one. */
  const [tries, setTries] = useState<{ agentId: string; model: string }[]>([])
  const [after, setAfter] = useState(card?.after ?? '')
  const [priority, setPriority] = useState<Card['priority'] | ''>(card?.priority ?? '')
  const [role, setRole] = useState(card?.role ?? '')
  const [labels, setLabels] = useState(card?.labels?.join(', ') ?? '')
  const [files, setFiles] = useState(card?.files ?? [])
  // Files stay together, so an agent can be given just this task's folder.
  const [folder] = useState(() => card?.files?.[0]?.split('\\').at(-2) ?? crypto.randomUUID())
  const [saving, setSaving] = useState(0)

  const agents = state.agents.filter((a) => a.command)
  const agent = agents.find((a) => a.id === (agentId || state.cardAgent)) ?? agents[0]
  const items = listItems(text)
  const many = !card && split && items.length > 1
  const ready = !!text.trim() && !saving
  const editable = !card || card.stage === 'todo'
  const open = state.workspaces.filter((w) => sameProject(w.cwd, cwd)).flatMap((w) => Object.values(w.panes)).filter((p) => agentFor(state, p).command)
  const describe = (p: Pane) => {
    const task = currentCard(state.cards, p.id)
    const doing = task && (task.stage === 'working' || task.stage === 'waiting') ? `: ${cardTitle(task).slice(0, 40)}` : ''
    return `${p.title ?? agentFor(state, p).name}${p.worktree ? `, ${shortBranch(p.worktree.branch)}` : ''}${doing}`
  }
  const known = [...new Set(state.cards.flatMap((c) => c.labels ?? []))]
  const close = () => useStore.setState({ dialog: null })

  const attach = async (picked: Iterable<File>) => {
    for (const file of picked) {
      setSaving((n) => n + 1)
      try {
        const path = await api.saveAttachment(folder, file)
        setFiles((all) => [...all, path])
      } catch (e) {
        notify(`Could not attach ${file.name}. ${e}`)
      }
      setSaving((n) => n - 1)
    }
  }
  const commandOf = (id: string) => agents.find((a) => a.id === id)?.command ?? ''
  const save = (start: boolean) => {
    if (!ready) return
    const details: Partial<Card> = {
      agentId: agentId || undefined,
      role: role || undefined,
      model: (takesModel(agent?.command ?? '') && model.trim()) || undefined,
      priority: priority || undefined,
      labels: parseLabels(labels),
      files
    }
    const queueAfter = (ids: string[]) => ids.forEach((id) => giveCard(id, after))
    if (card) {
      actions.patchCard(card.id, { ...details, text: text.trim(), ...(after ? {} : { after: undefined }) })
      if (after && after !== card.after) queueAfter([card.id])
    } else if (tries.length) {
      const group = crypto.randomUUID()
      const ids = tries.flatMap((t) => actions.addCards(cwd, [text.trim()], { ...details, agentId: t.agentId, model: (takesModel(commandOf(t.agentId)) && t.model.trim()) || undefined, group }))
      if (start) void startAll(ids)
      else notify(`Added ${ids.length} attempts to To do.`)
    } else if (after) {
      queueAfter(actions.addCards(cwd, many ? items : [text.trim()], details))
    } else {
      const ids = actions.addCards(cwd, many ? items : [text.trim()], details)
      if (!start) notify(many ? `Added ${ids.length} tasks to To do.` : 'Added to To do.')
      else if (!many) void startCard(ids[0])
    }
    close()
  }
  return (
    <Modal title={card ? 'Task' : 'New task'} className="medium">
      <div
        className="task"
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          void attach([...e.dataTransfer.files])
        }}
        onPaste={(e) => {
          // Spreadsheets and the like copy a picture along with the text.
          if (!e.clipboardData.files.length || e.clipboardData.types.includes('text/plain')) return
          e.preventDefault()
          void attach([...e.clipboardData.files])
        }}
      >
        <div className="task-head">
          <h1 className="grow">{card ? 'Task' : 'New task'}</h1>
          {!card && state.templates.length > 0 && (
            <select
              aria-label="Use a template"
              value=""
              onChange={(e) => {
                const template = state.templates.find((t) => t.id === e.target.value)
                if (template) setText(text.trim() ? `${template.text.trimEnd()}\n${text}` : template.text)
              }}
            >
              <option value="">Use a template...</option>
              {state.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
        </div>
        <textarea
          data-autofocus
          rows={Math.min(14, Math.max(5, text.split('\n').length))}
          maxLength={MAX_TEXT}
          value={text}
          aria-label="Task"
          placeholder="What should the agent do? The first line is the title. Shift+Enter adds a line. Paste or drop images and files here."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            save(e.ctrlKey)
          }}
        />
        {!card && items.length > 1 && (
          <label className="check inline">
            <input type="checkbox" checked={split} onChange={() => setSplit(!split)} />
            Make a separate task of each line ({items.length})
          </label>
        )}
        <div className="files">
          {files.map((f) => (
            <span key={f} title={f}>
              {fileName(f)}
              <button className="icon" aria-label={`Remove ${fileName(f)}`} onClick={() => setFiles(files.filter((x) => x !== f))}>×</button>
            </span>
          ))}
          <label className="button">
            {saving ? 'Attaching...' : 'Attach files'}
            <input type="file" multiple onChange={(e) => { void attach([...e.target.files!]); e.target.value = '' }} />
          </label>
        </div>
        <div className="fields">
          {!card && projects.length > 1 && (
            <Field name="Project">
              <select value={cwd} onChange={(e) => setCwd(e.target.value)}>
                {projects.map((p) => <option key={p} value={p} title={p}>{folderName(p)}</option>)}
              </select>
            </Field>
          )}
          {editable && !tries.length && (
            <Field name="Agent">
              <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">Same as the board</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )}
          {editable && !tries.length && takesModel(agent?.command ?? '') && (
            <Field name="Model">
              <input value={model} list="models" spellCheck={false} placeholder="Its default" onChange={(e) => setModel(e.target.value)} />
            </Field>
          )}
          {editable && !tries.length && (open.length > 0 || after) && (
            <Field name="Start">
              <select value={after} onChange={(e) => setAfter(e.target.value)}>
                <option value="">When I start it</option>
                {open.map((p) => <option key={p.id} value={p.id}>After {describe(p)}</option>)}
              </select>
            </Field>
          )}
          {editable && state.roles.length > 0 && (
            <Field name="Role">
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="">None</option>
                {state.roles.map((r) => <option key={r.id} value={r.id} title={r.about}>{r.name}</option>)}
              </select>
            </Field>
          )}
          <Field name="Priority">
            <select value={priority} onChange={(e) => setPriority(e.target.value as Card['priority'] | '')}>
              <option value="high">High</option>
              <option value="">Normal</option>
              <option value="low">Low</option>
            </select>
          </Field>
          <Field name="Labels">
            <input value={labels} list="labels" spellCheck={false} placeholder="bug, ui" onChange={(e) => setLabels(e.target.value)} />
            <datalist id="labels">{known.map((l) => <option key={l} value={l} />)}</datalist>
          </Field>
        </div>
        <datalist id="models">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
        {!card && (
          <div className="tries">
            {tries.map((t, i) => (
              <div className="row" key={i}>
                <span>Attempt {i + 1}</span>
                <select aria-label={`Agent for attempt ${i + 1}`} value={t.agentId} onChange={(e) => setTries(tries.map((x, j) => (i === j ? { ...x, agentId: e.target.value } : x)))}>
                  {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <input aria-label={`Model for attempt ${i + 1}`} value={t.model} list="models" spellCheck={false} disabled={!takesModel(commandOf(t.agentId))} placeholder="Its default model" onChange={(e) => setTries(tries.map((x, j) => (i === j ? { ...x, model: e.target.value } : x)))} />
                <button className="icon" aria-label={`Remove attempt ${i + 1}`} onClick={() => setTries(tries.length > 2 ? tries.filter((_, j) => j !== i) : [])}>×</button>
              </div>
            ))}
            <button
              disabled={many || tries.length >= MAX_TRIES}
              title="Several agents do the same task in their own worktrees, and you keep the best result"
              onClick={() => {
                const other = agents.find((a) => a.id !== agent.id) ?? agent
                setAfter('')
                setTries(tries.length ? [...tries, { agentId: agent.id, model: '' }] : [{ agentId: agent.id, model }, { agentId: other.id, model: '' }])
              }}
            >
              {tries.length ? 'Add attempt' : 'Compare several agents...'}
            </button>
          </div>
        )}
        {card?.started && <p className="tip section">Changes here don't reach an agent that already has this task.</p>}
        {card?.history && (
          <section className="history">
            <h2>History</h2>
            <ol>
              {card.history.map((h, i) => (
                <li key={i}>
                  <time>{when(h.at)}</time> <span>{h.note ?? `Moved to ${STAGES.find((s) => s.id === h.stage)?.name}`}</span>
                  {h.detail && <small>{h.detail}</small>}
                </li>
              ))}
            </ol>
          </section>
        )}
        <div className="buttons">
          {card && <Confirm sure="Delete this task" onConfirm={() => { close(); actions.discardCards([card.id]) }}>Delete...</Confirm>}
          <button disabled={!text.trim()} title="Keep this text to start other tasks from" onClick={() => actions.saveTemplate(text.trim())}>Save as template</button>
          <span className="grow" />
          {!card && <button disabled={!ready || many || !!after} title="Ctrl+Enter" onClick={() => save(true)}>{tries.length ? `Add and start all ${tries.length}` : 'Add and start'}</button>}
          <button className="primary" disabled={!ready} title="Enter" onClick={() => save(false)}>{card ? 'Save' : 'Add'}</button>
        </div>
      </div>
    </Modal>
  )
}

const Field = ({ name, children }: { name: string; children: ReactNode }) => <label><span>{name}</span>{children}</label>
