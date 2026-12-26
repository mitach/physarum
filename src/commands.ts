import type { IconName } from './components/Icon'
import { actions, activeWorkspace, BUILT_IN_AGENTS, paneKinds, useStore } from './store'

export interface Command {
  id: string
  title: string
  group: 'Open' | 'Panes' | 'Tabs' | 'Agents' | 'View'
  /** Modifiers plus a KeyboardEvent.code, so shortcuts work on any keyboard layout. */
  keys?: string
  run: () => void
}

const focusedPane = () => activeWorkspace()?.focused

export const COMMANDS: Command[] = [
  { id: 'launcher', group: 'Open', title: 'New tab...', keys: 'Ctrl+Shift+KeyT', run: () => actions.open('launcher') },
  { id: 'undo', group: 'Open', title: 'Undo closing or deleting', keys: 'Ctrl+Shift+KeyZ', run: () => void actions.undo() },
  { id: 'palette', group: 'Open', title: 'Command palette', keys: 'Ctrl+Shift+KeyP', run: () => actions.open('palette') },
  ...[1, 2, 3, 4, 6, 8].map(
    (n): Command => ({
      id: `claude-${n}`,
      group: 'Open',
      title: n === 1 ? 'New tab with 1 Claude session' : `New tab with ${n} Claude sessions`,
      keys: `Ctrl+Shift+Digit${n}`,
      run: () => actions.quickLaunch('claude', n)
    })
  ),
  { id: 'add-claude', group: 'Panes', title: 'Add Claude pane', keys: 'Ctrl+Shift+KeyA', run: () => void actions.addPane('claude') },
  { id: 'add-codex', group: 'Panes', title: 'Add Codex pane', keys: 'Ctrl+Shift+KeyX', run: () => void actions.addPane('codex') },
  { id: 'add-isolated', group: 'Panes', title: 'Add Claude in its own worktree', keys: 'Ctrl+Shift+KeyD', run: () => void actions.addPane('claude', undefined, true) },
  { id: 'add-shell', group: 'Panes', title: 'Add terminal pane', keys: 'Ctrl+Shift+KeyS', run: () => void actions.addPane('shell') },
  { id: 'add-browser', group: 'Panes', title: 'Add browser pane', keys: 'Ctrl+Shift+Digit9', run: () => void actions.addPane('browser', 'right') },
  { id: 'split-right', group: 'Panes', title: 'Split right with a terminal', keys: 'Ctrl+Shift+KeyE', run: () => void actions.addPane('shell', 'right') },
  { id: 'split-down', group: 'Panes', title: 'Split down with a terminal', keys: 'Ctrl+Shift+KeyO', run: () => void actions.addPane('shell', 'bottom') },
  { id: 'focus-left', group: 'Panes', title: 'Focus pane to the left', keys: 'Ctrl+Shift+ArrowLeft', run: () => actions.focusNeighbor('left') },
  { id: 'focus-right', group: 'Panes', title: 'Focus pane to the right', keys: 'Ctrl+Shift+ArrowRight', run: () => actions.focusNeighbor('right') },
  { id: 'focus-up', group: 'Panes', title: 'Focus pane above', keys: 'Ctrl+Shift+ArrowUp', run: () => actions.focusNeighbor('top') },
  { id: 'focus-down', group: 'Panes', title: 'Focus pane below', keys: 'Ctrl+Shift+ArrowDown', run: () => actions.focusNeighbor('bottom') },
  { id: 'zoom', group: 'Panes', title: 'Maximize or restore pane', keys: 'Ctrl+Shift+Enter', run: () => actions.toggleZoom() },
  { id: 'tile', group: 'Panes', title: 'Tile panes evenly', keys: 'Ctrl+Shift+KeyG', run: () => actions.tile() },
  { id: 'restart', group: 'Panes', title: 'Restart pane', keys: 'Ctrl+Shift+KeyR', run: () => { const p = focusedPane(); if (p) actions.restartPane(p) } },
  { id: 'find', group: 'Panes', title: 'Find in terminal', keys: 'Ctrl+Shift+KeyF', run: () => useStore.setState({ finding: focusedPane() ?? null }) },
  { id: 'close-pane', group: 'Panes', title: 'Close pane', keys: 'Ctrl+Shift+KeyW', run: () => { const p = focusedPane(); if (p) actions.closePane(p) } },
  { id: 'next-tab', group: 'Tabs', title: 'Next tab', keys: 'Ctrl+Tab', run: () => actions.cycle(1) },
  { id: 'prev-tab', group: 'Tabs', title: 'Previous tab', keys: 'Ctrl+Shift+Tab', run: () => actions.cycle(-1) },
  ...Array.from({ length: 9 }, (_, i): Command => ({
    id: `tab-${i + 1}`,
    group: 'Tabs',
    title: `Go to tab ${i + 1}`,
    keys: `Ctrl+Digit${i + 1}`,
    run: () => actions.activateIndex(i)
  })),
  { id: 'rename-tab', group: 'Tabs', title: 'Rename tab', run: () => useStore.setState((s) => ({ renaming: s.activeId })) },
  { id: 'close-tab', group: 'Tabs', title: 'Close tab', keys: 'Ctrl+Shift+KeyQ', run: () => { const w = activeWorkspace(); if (w) actions.requestCloseWorkspace(w.id) } },
  { id: 'task', group: 'Agents', title: 'New task', keys: 'Ctrl+Shift+KeyK', run: () => actions.open('task') },
  { id: 'plan', group: 'Agents', title: 'Plan tasks with AI', keys: 'Ctrl+Shift+KeyY', run: () => actions.open('plan') },
  { id: 'job', group: 'Agents', title: 'Lead: have a big job split up and done', keys: 'Ctrl+Shift+KeyH', run: () => actions.open('job') },
  { id: 'night', group: 'Agents', title: 'Overnight: work through tasks while you are away', keys: 'Ctrl+Shift+KeyU', run: () => actions.open('night') },
  { id: 'board', group: 'Agents', title: 'Show or hide tasks', keys: 'Ctrl+Shift+KeyL', run: () => actions.toggleBoard() },
  { id: 'full-board', group: 'Agents', title: 'Tasks of all projects', keys: 'Ctrl+Shift+KeyJ', run: () => actions.showFullBoard(!useStore.getState().fullBoard) },
  { id: 'inbox', group: 'Agents', title: 'Inbox: everything that waits for you', keys: 'Ctrl+Shift+KeyI', run: () => actions.open('inbox') },
  { id: 'report', group: 'Agents', title: 'Report: what got done in every project', run: () => actions.open('report') },
  { id: 'chores', group: 'Agents', title: 'Chores: work that comes back regularly', run: () => actions.open('chores') },
  { id: 'usage', group: 'Agents', title: 'Usage: tokens by day, project and model', run: () => actions.open('usage') },
  { id: 'memory', group: 'Agents', title: 'Memory: what each project uses', run: () => actions.open('memory') },
  { id: 'join', group: 'Open', title: 'Bring in another Physarum window...', run: () => actions.open('join') },
  { id: 'team', group: 'Agents', title: 'Your team: roles for agents...', run: () => actions.open('team') },
  { id: 'templates', group: 'Agents', title: 'Task templates...', run: () => actions.open('templates') },
  { id: 'broadcast', group: 'Agents', title: 'Send a prompt to several panes', keys: 'Ctrl+Shift+KeyB', run: () => actions.toggleBroadcast() },
  { id: 'worktrees', group: 'Agents', title: 'Worktrees: review and merge', keys: 'Ctrl+Shift+KeyM', run: () => actions.open('worktrees') },
  { id: 'attention', group: 'Agents', title: 'Go to the next waiting agent', keys: 'Ctrl+Shift+KeyN', run: () => actions.focusAttention() },
  { id: 'font-up', group: 'View', title: 'Larger text', keys: 'Ctrl+Equal', run: () => actions.zoomFont(1) },
  { id: 'font-down', group: 'View', title: 'Smaller text', keys: 'Ctrl+Minus', run: () => actions.zoomFont(-1) },
  { id: 'font-reset', group: 'View', title: 'Reset text size', keys: 'Ctrl+Digit0', run: () => actions.zoomFont(0) },
  { id: 'settings', group: 'View', title: 'Agents and settings', keys: 'Ctrl+Comma', run: () => actions.open('settings') },
  { id: 'shortcuts', group: 'View', title: 'Keyboard shortcuts', keys: 'Ctrl+Shift+Slash', run: () => actions.open('shortcuts') }
]

/** Built-in commands plus saved presets, each installed shell and any custom agents. */
export function allCommands(): Command[] {
  const state = useStore.getState()
  return [
    ...state.presets.map((p): Command => ({ id: `preset-${p.id}`, group: 'Open', title: `Open preset: ${p.name}`, run: () => void actions.launch(p) })),
    ...COMMANDS,
    ...paneKinds(state)
      .filter((k) => !BUILT_IN_AGENTS.has(k.key))
      .map((k): Command => ({ id: `add-${k.key}`, group: 'Panes', title: `Add ${k.name} pane`, run: () => void actions.addPane(k.key) }))
  ]
}

const byKeys = new Map(COMMANDS.filter((c) => c.keys).map((c) => [c.keys, c]))

export function commandFor(e: KeyboardEvent): Command | undefined {
  // AltGr reports as Ctrl+Alt and types characters, so never claim it.
  if (!e.ctrlKey || e.altKey || e.metaKey) return undefined
  const code = e.code === 'NumpadAdd' ? 'Equal' : e.code === 'NumpadSubtract' ? 'Minus' : e.code
  return byKeys.get(`Ctrl+${e.shiftKey ? 'Shift+' : ''}${code}`)
}

const LABELS: Record<string, string> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Equal: '+', Minus: '-', Comma: ',', Slash: '?'
}
export const keyLabels = (keys: string) =>
  keys.split('+').map((k) => LABELS[k] ?? k.replace(/^(Key|Digit)/, ''))
export const hint = (id: string) => {
  const keys = COMMANDS.find((c) => c.id === id)?.keys
  return keys ? ` (${keyLabels(keys).join('+')})` : ''
}

const ICONS: Record<string, IconName> = {
  launcher: 'add', 'add-isolated': 'branch', 'add-shell': 'terminal', 'add-browser': 'globe', 'split-right': 'splitRight', 'split-down': 'splitDown', zoom: 'maximize', tile: 'grid',
  undo: 'undo', restart: 'restart', find: 'search', 'close-pane': 'close', 'close-tab': 'close', 'rename-tab': 'edit', task: 'add', plan: 'spark', job: 'lead', night: 'night', board: 'tasks',
  'full-board': 'grid', templates: 'template', team: 'team', inbox: 'bell', report: 'report', usage: 'chart', memory: 'chart', join: 'add', chores: 'chore', broadcast: 'broadcast', worktrees: 'branch', attention: 'bell', settings: 'settings', shortcuts: 'keyboard'
}
export const iconFor = (id: string): IconName =>
  ICONS[id] ?? (id.startsWith('preset') ? 'template' : id.startsWith('add-shell') ? 'terminal' : /^(add|claude)-/.test(id) ? 'spark' : id.startsWith('font') ? 'eye' : 'arrow')
