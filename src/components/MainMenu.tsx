import type { MouseEvent } from 'react'
import { ids } from '../layout'
import { actions, paneKinds, useStore } from '../store'
import type { Workspace } from '../types'
import { item, openMenu, type MenuItem } from './Menu'

/** Everything the app can open in a tab. */
export const paneItems = (): MenuItem[] =>
  paneKinds(useStore.getState()).map((k) => ({ label: k.name, color: k.color, run: () => void actions.addPane(k.key) }))

/** The menu behind the logo: the whole app at a glance. */
export function openMainMenu(e: MouseEvent): void {
  const { presets, activeId, undoable } = useStore.getState()
  const tab = !!activeId
  const needsTab = (items: MenuItem[]) => items.map((i) => ({ ...i, disabled: !tab }))
  openMenu(e, {
    label: 'Main menu',
    wide: true,
    groups: [
      {
        title: 'New tab',
        items: [
          item('launcher', 'add', 'Choose folder and agents...'),
          item('claude-1', 'spark', '1 Claude session'),
          item('claude-2', 'spark', '2 Claude sessions'),
          item('claude-4', 'spark', '4 Claude sessions'),
          ...presets.slice(0, 4).map((p): MenuItem => ({ label: p.name, icon: 'template', run: () => void actions.launch(p) }))
        ]
      },
      {
        title: 'Add to this tab',
        items: needsTab([
          item('add-claude', 'spark', 'Claude'),
          item('add-codex', 'spark', 'Codex'),
          item('add-isolated', 'branch', 'Claude in its own worktree'),
          item('add-shell', 'terminal', 'Terminal'),
          item('add-browser', 'globe', 'Browser'),
          item('split-right', 'splitRight', 'Terminal to the right'),
          item('split-down', 'splitDown', 'Terminal below')
        ])
      },
      {
        title: 'Tasks',
        items: [item('task', 'add', 'New task'), item('plan', 'spark'), item('job', 'lead', 'Give a lead a job'), item('night', 'night', 'Work overnight'), item('inbox', 'bell', 'Inbox'), item('report', 'report', 'Report'), item('chores', 'chore', 'Chores'), item('usage', 'chart', 'Usage'), item('team', 'team', 'Your team'), item('board', 'tasks', 'Show or hide the board'), item('full-board', 'grid')]
      },
      {
        title: 'Tabs',
        items: needsTab([item('next-tab', 'arrow'), item('attention', 'bell', 'Next waiting agent'), item('close-tab', 'close')])
      },
      {
        title: 'This pane',
        items: needsTab([item('zoom', 'maximize'), item('tile', 'grid'), item('find', 'search'), item('restart', 'restart'), item('close-pane', 'close')])
      },
      {
        title: 'Physarum',
        items: [{ ...item('undo', 'undo', undoable ? `Bring back ${undoable}` : 'Undo'), disabled: !undoable }, item('palette', 'search'), item('worktrees', 'branch', 'Worktrees'), item('broadcast', 'broadcast', 'Broadcast a prompt'), item('join', 'add', 'Bring in another window'), item('memory', 'chart', 'Memory'), item('shortcuts', 'keyboard'), item('settings', 'settings', 'Settings')]
      }
    ]
  })
}

export function openTabMenu(e: MouseEvent, w: Workspace): void {
  openMenu(e, {
    label: `Tab ${w.name}`,
    groups: [
      { items: [{ label: 'Rename', icon: 'edit', run: () => useStore.setState({ renaming: w.id }) }, { label: 'Open another like it', icon: 'copy', run: () => actions.duplicateWorkspace(w.id) }] },
      { title: 'Add', items: paneItems().map((i) => ({ ...i, run: () => { actions.activate(w.id); i.run() } })) },
      {
        items: [
          { label: 'Close tab', icon: 'close', danger: true, run: () => actions.requestCloseWorkspace(w.id) }
        ]
      }
    ]
  })
}

export function openPaneMenu(e: MouseEvent, paneId: string): void {
  const s = useStore.getState()
  const w = s.workspaces.find((x) => x.panes[paneId])
  if (!w) return
  const zoomed = s.zoomed === paneId
  const alone = ids(w.tree).length === 1
  // The commands act on the focused pane, which a right click on the header makes this one.
  actions.focus(paneId)
  openMenu(e, {
    label: 'Pane',
    groups: [
      { items: [{ label: 'Rename', icon: 'edit', run: () => useStore.setState({ renaming: paneId }) }, item('find', 'search'), item('restart', 'restart', 'Restart'), { ...item('zoom', zoomed ? 'restore' : 'maximize', zoomed ? 'Restore' : 'Maximize'), disabled: alone && !zoomed }] },
      { title: 'Split with a terminal', items: [item('split-right', 'splitRight', 'Right'), item('split-down', 'splitDown', 'Down')] },
      { items: [{ ...item('close-pane', 'close', 'Close'), danger: true }] }
    ]
  })
}
