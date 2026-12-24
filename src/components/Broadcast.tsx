import { useState } from 'react'
import { ids } from '../layout'
import { actions, activeWorkspace, agentFor, notify, paneName, useStore } from '../store'
import { TerminalSession } from '../terminals'

export function Broadcast() {
  const state = useStore()
  const w = activeWorkspace(state)
  const [text, setText] = useState('')
  // Overrides only: agents are included and shells excluded until you say otherwise.
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  if (!w) return null
  const panes = ids(w.tree).filter((id) => w.panes[id].agentId !== 'browser').map((id) => {
    const agent = agentFor(state, w.panes[id])
    return { id, agent, name: w.panes[id].title ?? paneName(state, w.panes[id]), on: picked[id] ?? agent.command !== '' }
  })
  const targets = panes.filter((p) => p.on)

  const send = () => {
    if (!text.trim() || !targets.length) return
    for (const p of targets) TerminalSession.forPane(p.id)?.submit(text)
    notify(`Sent to ${targets.length} ${targets.length === 1 ? 'pane' : 'panes'}.`)
    setText('')
  }
  return (
    <div className="broadcast">
      <div className="targets">
        {panes.map((p, i) => (
          <label key={p.id} className={p.on ? 'on' : ''} style={{ '--agent': p.agent.color } as React.CSSProperties}>
            <input type="checkbox" checked={p.on} onChange={() => setPicked({ ...picked, [p.id]: !p.on })} />
            {i + 1} {p.name}
          </label>
        ))}
      </div>
      <div className="with-button">
        <textarea
          autoFocus
          rows={Math.min(8, text.split('\n').length)}
          value={text}
          aria-label="Prompt to send"
          placeholder="Prompt for every selected pane. Shift+Enter adds a line, Esc closes."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') actions.toggleBroadcast()
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <button className="primary" disabled={!text.trim() || !targets.length} onClick={send}>Send to {targets.length}</button>
      </div>
    </div>
  )
}
