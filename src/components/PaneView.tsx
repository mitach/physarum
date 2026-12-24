import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { Pane } from '../types'
import { hint } from '../commands'
import type { Edge } from '../layout'
import { actions, agentFor, folderName, paneName, shortBranch, useStore, type Status } from '../store'
import { giveCard } from '../board'
import { setUpSoon, TerminalSession } from '../terminals'
import { BrowserView } from './BrowserView'
import { CARD_DRAG } from './Board'
import { Editable } from './Editable'
import { Finder } from './Finder'
import { Icon } from './Icon'
import { openPaneMenu } from './MainMenu'

const DRAG_TYPE = 'application/x-pane'
const STATUS_TEXT: Record<Status, string> = { working: 'Working', quiet: 'Idle', attention: 'Waiting for you', exited: 'Ended' }

function zoneAt(e: DragEvent<HTMLElement>): Edge | 'center' {
  const r = e.currentTarget.getBoundingClientRect()
  const x = (e.clientX - r.left) / r.width
  const y = (e.clientY - r.top) / r.height
  const distances: [Edge, number][] = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]]
  const [edge, d] = distances.reduce((a, b) => (b[1] < a[1] ? b : a))
  return d < 0.28 ? edge : 'center'
}

interface Props {
  pane: Pane
  generation: number
  workspaceId: string
  focused: boolean
  visible: boolean
  zoomed: boolean
}

export function PaneView({ pane, generation, workspaceId, focused, visible, zoomed }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const session = useRef<TerminalSession | null>(null)
  const shown = useRef(visible)
  const color = useStore((s) => agentFor(s, pane).color)
  const name = useStore((s) => paneName(s, pane))
  const status = useStore((s) => s.status[pane.id] ?? 'quiet')
  const fontSize = useStore((s) => s.fontSize)
  const queued = useStore((s) => s.cards.filter((c) => c.after === pane.id).length)
  const finding = useStore((s) => s.finding === pane.id)
  const [zone, setZone] = useState<Edge | 'center' | null>(null)

  const page = pane.agentId === 'browser'
  useEffect(() => {
    if (page) return
    const callOff = setUpSoon(focused && visible, () => {
      const s = new TerminalSession(pane.id, generation, host.current!)
      session.current = s
      s.setVisible(shown.current)
      const state = useStore.getState()
      if (!state.fullBoard && !state.dialog && state.activeId === workspaceId && state.workspaces.find((w) => w.id === workspaceId)?.focused === pane.id) s.term.focus()
    })
    return () => {
      callOff()
      session.current?.dispose()
    }
    // The slot is keyed by pane and generation, so this runs once per process.
  }, [])
  useEffect(() => {
    shown.current = visible
    session.current?.setVisible(visible)
  }, [visible])
  useEffect(() => session.current?.setFontSize(fontSize), [fontSize])

  const dragging = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE)
  return (
    <section
      className={`pane ${focused ? 'focused' : ''} ${status}`}
      style={{ '--agent': color } as React.CSSProperties}
      data-pane={pane.id}
      onFocusCapture={() => actions.focus(pane.id)}
      onMouseDown={() => actions.focus(pane.id)}
      onDragOver={(e) => {
        const card = e.dataTransfer.types.includes(CARD_DRAG)
        if (!card && !dragging(e)) return
        e.preventDefault()
        setZone(card ? 'center' : zoneAt(e))
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setZone(null)}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(DRAG_TYPE)
        setZone(null)
        const card = e.dataTransfer.getData(CARD_DRAG)
        if (card) return giveCard(card, pane.id)
        if (from && from !== pane.id) actions.dropPane(workspaceId, from, pane.id, zoneAt(e))
      }}
    >
      <header draggable={!zoomed} onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, pane.id)} onDoubleClick={(e) => e.target === e.currentTarget && actions.toggleZoom(pane.id)} onContextMenu={(e) => openPaneMenu(e, pane.id)}>
        <span className={`dot ${status}`} title={STATUS_TEXT[status]} />
        <Editable id={pane.id} value={pane.title ?? name} label="Pane name" onSave={(v) => actions.renamePane(pane.id, v === name ? '' : v)} />
        {pane.worktree ? (
          <button className="branch" title={`Own copy of the project in ${pane.worktree.path}${hint('worktrees')}`} onClick={() => actions.open('worktrees')}>
            <Icon name="branch" size={12} />{shortBranch(pane.worktree.branch)}
          </button>
        ) : (
          <span className="where" title={pane.cwd}>{folderName(pane.cwd)}</span>
        )}
        {queued > 0 && <span className="queued" title="Tasks this agent takes when it has finished">{queued} next</span>}
        {status === 'attention' && <span className="flag">waiting</span>}
        <span className="pane-tools">
          <button className="icon" aria-label="Pane menu" title="More" data-menu onClick={(e) => openPaneMenu(e, pane.id)}><Icon name="more" size={14} /></button>
          <button className="icon" aria-label="Restart pane" title={`Restart${hint('restart')}`} onClick={() => actions.restartPane(pane.id)}><Icon name="restart" size={14} /></button>
          <button className="icon" aria-label={zoomed ? 'Restore pane' : 'Maximize pane'} title={`${zoomed ? 'Restore' : 'Maximize'}${hint('zoom')}`} onClick={() => actions.toggleZoom(pane.id)}>
            <Icon name={zoomed ? 'restore' : 'maximize'} size={14} />
          </button>
          <button className="icon" aria-label="Close pane" title={`Close${hint('close-pane')}`} onClick={() => actions.closePane(pane.id)}><Icon name="close" size={14} /></button>
        </span>
      </header>
      {page ? <BrowserView pane={pane} visible={visible} focused={focused} /> : <div className="term" ref={host} onContextMenu={() => void session.current?.pasteClipboard()} />}
      {finding && <Finder paneId={pane.id} />}
      {zone && <div className={`dropzone ${zone}`} />}
    </section>
  )
}
