import { useState } from 'react'
import { startCard } from '../board'
import { listItems, STAGES } from '../cards'
import { actions, activeWorkspace, folderName, notify, useStore } from '../store'
import { Confirm } from './Confirm'
import { Modal } from './Modal'

/** Windows limits a command line to 32,767 characters, and the task is passed on one. */
const MAX_TEXT = 15000

const when = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Write a new task, or change the one being edited. */
export function TaskDialog() {
  const card = useStore((s) => s.cards.find((c) => c.id === s.editing))
  const [cwd] = useState(() => card?.cwd ?? activeWorkspace()?.cwd ?? useStore.getState().recentDirs[0])
  const [text, setText] = useState(card?.text ?? '')
  const [split, setSplit] = useState(false)
  const items = listItems(text)
  const many = !card && split && items.length > 1
  const close = () => useStore.setState({ dialog: null })

  const save = (start: boolean) => {
    if (!text.trim()) return
    if (card) actions.patchCard(card.id, { text: text.trim() })
    else {
      const ids = actions.addCards(cwd, many ? items : [text.trim()])
      if (!start) notify(many ? `Added ${ids.length} tasks to To do.` : 'Added to To do.')
      else if (!many) void startCard(ids[0])
    }
    close()
  }
  return (
    <Modal title={card ? 'Task' : 'New task'} className="medium">
      <h1>{card ? 'Task' : `New task in ${folderName(cwd)}`}</h1>
      <textarea
        data-autofocus
        rows={Math.min(14, Math.max(5, text.split('\n').length))}
        maxLength={MAX_TEXT}
        value={text}
        aria-label="Task"
        placeholder="What should the agent do? The first line is the title. Shift+Enter adds a line."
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
      {card?.started && <p className="tip">Changes here don't reach an agent that already has this task.</p>}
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
        {card && <Confirm sure="Delete this task" onConfirm={() => { actions.deleteCards([card.id]); close() }}>Delete...</Confirm>}
        <span className="grow" />
        {!card && <button disabled={!text.trim() || many} title="Ctrl+Enter" onClick={() => save(true)}>Add and start</button>}
        <button className="primary" disabled={!text.trim()} title="Enter" onClick={() => save(false)}>{card ? 'Save' : 'Add'}</button>
      </div>
    </Modal>
  )
}
