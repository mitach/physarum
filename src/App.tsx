import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Board, FullBoard } from './components/Board'
import { Broadcast } from './components/Broadcast'
import { ConfirmClose, ConfirmQuit, Shortcuts } from './components/Dialogs'
import { JobDialog } from './components/JobDialog'
import { Launcher } from './components/Launcher'
import { Menu } from './components/Menu'
import { Notice } from './components/Notice'
import { Palette } from './components/Palette'
import { Rail } from './components/Rail'
import { Settings } from './components/Settings'
import { StatusBar } from './components/StatusBar'
import { TabBar } from './components/TabBar'
import { Worktrees } from './components/Worktrees'
import { ChecksDialog } from './components/ChecksDialog'
import { NightDialog } from './components/NightDialog'
import { PlanDialog } from './components/PlanDialog'
import { ReviewDialog } from './components/ReviewDialog'
import { TaskDialog } from './components/TaskDialog'
import { ChoresDialog } from './components/ChoresDialog'
import { Inbox } from './components/Inbox'
import { ReportDialog } from './components/ReportDialog'
import { JoinDialog } from './components/JoinDialog'
import { MemoryDialog } from './components/MemoryDialog'
import { UsageDialog } from './components/UsageDialog'
import { TeamDialog } from './components/TeamDialog'
import { TemplatesDialog } from './components/TemplatesDialog'
import { WorkspaceView } from './components/WorkspaceView'
import { commandFor } from './commands'
import { api } from './api'
import { copyMarked, marked } from './copying'
import { activeWorkspace, useStore } from './store'
import { TerminalSession } from './terminals'

export function App() {
  const { ready, workspaces, activeId, started, dialog, broadcast, confirmClose, notice, noticeUndo, busy, menu } = useStore(
    useShallow(({ ready, workspaces, activeId, started, dialog, broadcast, confirmClose, notice, noticeUndo, busy, menu }) => ({ ready, workspaces, activeId, started, dialog, broadcast, confirmClose, notice, noticeUndo, busy, menu }))
  )
  const board = useStore((s) => s.board)
  const asked = useStore((s) => s.closing === 'asked')
  const fullBoard = useStore((s) => s.fullBoard)
  const active = useStore(activeWorkspace)
  const focused = active?.focused
  const modal = dialog !== null || confirmClose !== null || asked || fullBoard || menu !== null
  const typing = useStore((s) => s.renaming !== null || s.finding !== null)

  useEffect(() => {
    const isField = (t: EventTarget | null) => (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && !t.closest('.term, .welcome')
    // Capture phase, so shortcuts win over the focused terminal.
    const onKey = (e: KeyboardEvent) => {
      const command = commandFor(e)
      // In a text field these keys bring back what was typed there, except on the start screen after closing the last tab.
      if (!command || (command.id === 'undo' && isField(e.target))) return
      const { dialog, confirmClose, closing, fullBoard } = useStore.getState()
      // Pane shortcuts would change terminals you can't see.
      if (fullBoard && command.group === 'Panes') return
      if (confirmClose || closing === 'asked' || (dialog && command.id !== dialog)) return
      e.preventDefault()
      e.stopPropagation()
      if (useStore.getState().menu) useStore.setState({ menu: null })
      if (!e.repeat || /^(focus|font|next|prev)/.test(command.id)) command.run()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // A web page lies on top of everything, so it steps aside for what is dragged over it.
  useEffect(() => {
    const on = () => useStore.setState({ dragging: true })
    const off = () => useStore.setState({ dragging: false })
    window.addEventListener('dragstart', on)
    window.addEventListener('dragend', off)
    return () => {
      window.removeEventListener('dragstart', on)
      window.removeEventListener('dragend', off)
    }
  }, [])

  // Browser shortcuts such as reload, print or find make no sense here. Terminals
  // see their keys first, so Ctrl+R and friends still reach the shell.
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyC' && e.ctrlKey && !e.altKey && !isField(e.target) && copyMarked()) return e.preventDefault()
      // Marked text keeps the terminal from taking the keyboard back. Typing ends that.
      if (!e.ctrlKey && !e.altKey && e.key.length === 1 && document.activeElement === document.body && marked()) {
        getSelection()?.removeAllRanges()
        const { focused } = activeWorkspace(useStore.getState()) ?? {}
        if (focused) TerminalSession.forPane(focused)?.term.focus()
      }
      const editing = isField(e.target) && /^Key[ACVXYZ]$/.test(e.code)
      if (/^F\d+$/.test(e.key) || (e.ctrlKey && !e.altKey && !editing && /^(Key|Digit|Equal|Minus)/.test(e.code))) e.preventDefault()
    }
    const onMenu = (e: MouseEvent) => {
      if (isField(e.target) && !(e.target as HTMLElement).closest('.term')) return
      // Cards, tabs and panes have a menu of their own.
      const own = e.defaultPrevented
      e.preventDefault()
      const text = marked()
      if (text.trim() && !own) useStore.setState({ menu: { label: 'Text', x: e.clientX, y: e.clientY, groups: [{ items: [{ label: 'Copy', icon: 'copy', keys: 'Ctrl+KeyC', run: () => api.writeClipboard(text) }] }] } })
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('contextmenu', onMenu)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('contextmenu', onMenu)
    }
  }, [])

  // Return the keyboard to the focused terminal whenever nothing else needs it.
  useEffect(() => {
    if (!modal && !broadcast && !typing && focused) TerminalSession.forPane(focused)?.term.focus()
  }, [modal, broadcast, typing, focused, activeId])

  // Clicking a tab, a header or a button drops focus; typing should still land.
  useEffect(() => {
    const refocus = () =>
      requestAnimationFrame(() => {
        const s = useStore.getState()
        const at = document.activeElement
        if (s.dialog || s.confirmClose || s.closing === 'asked' || s.fullBoard || s.menu || at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || at instanceof HTMLSelectElement) return
        // Focusing the terminal would unmark text that is about to be copied.
        if (marked()) return
        // Losing the focus would take the question back.
        if (at?.matches('[data-asking]')) return
        const pane = activeWorkspace(s)?.focused
        if (pane) TerminalSession.forPane(pane)?.term.focus()
      })
    const events = ['click', 'dragend', 'focus'] as const
    for (const e of events) window.addEventListener(e, refocus)
    return () => events.forEach((e) => window.removeEventListener(e, refocus))
  }, [])

  if (!ready) return null
  return (
    <div className="app">
      <TabBar />
      <Rail />
      <div className="middle">
        <main className="stage">
          {workspaces.map((w) => started[w.id] && <WorkspaceView key={w.id} workspace={w} active={w.id === activeId && !fullBoard} />)}
          {!workspaces.length && dialog !== 'launcher' && <Launcher inline />}
        </main>
        {fullBoard && <FullBoard />}
        {board && active && !fullBoard && <Board key={active.cwd} cwd={active.cwd} />}
      </div>
      {broadcast && workspaces.length > 0 && <Broadcast />}
      {dialog === 'launcher' && <Launcher />}
      {dialog === 'palette' && <Palette />}
      {dialog === 'settings' && <Settings />}
      {dialog === 'worktrees' && <Worktrees />}
      {dialog === 'review' && <ReviewDialog />}
      {dialog === 'checks' && <ChecksDialog />}
      {dialog === 'job' && <JobDialog />}
      {dialog === 'night' && <NightDialog />}
      {dialog === 'plan' && <PlanDialog />}
      {dialog === 'templates' && <TemplatesDialog />}
      {dialog === 'team' && <TeamDialog />}
      {dialog === 'inbox' && <Inbox />}
      {dialog === 'chores' && <ChoresDialog />}
      {dialog === 'report' && <ReportDialog />}
      {dialog === 'usage' && <UsageDialog />}
      {dialog === 'join' && <JoinDialog />}
      {dialog === 'memory' && <MemoryDialog />}
      {dialog === 'task' && <TaskDialog />}
      {dialog === 'shortcuts' && <Shortcuts />}
      {confirmClose && <ConfirmClose id={confirmClose} />}
      {asked && <ConfirmQuit />}
      <StatusBar />
      {menu && <Menu menu={menu} />}
      {(busy || notice) && <Notice text={busy ?? notice ?? ''} busy={busy !== null} undo={noticeUndo} />}
    </div>
  )
}
