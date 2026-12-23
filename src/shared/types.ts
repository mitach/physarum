export type Dir = 'row' | 'col'

/** A tab's layout: panes at the leaves, `sizes` are fractions that sum to 1. */
export type Tree =
  | { type: 'leaf'; id: string }
  | { type: 'split'; dir: Dir; children: Tree[]; sizes: number[] }

export interface Agent {
  id: string
  name: string
  /** Typed into the shell when the pane opens. Empty means a plain shell. */
  command: string
  color: string
}

export interface Pane {
  id: string
  agentId: string
  cwd: string
  title?: string
  /** Claude conversation id, so the pane can resume after a restart. */
  sessionId?: string
}

export interface Workspace {
  id: string
  name: string
  cwd: string
  tree: Tree | null
  panes: Record<string, Pane>
  focused: string | null
}

export interface Preset {
  id: string
  name: string
  cwd: string
  tabs: number
  counts: Record<string, number>
}

export interface SavedState {
  version: 1
  agents: Agent[]
  presets: Preset[]
  workspaces: Workspace[]
  activeId: string | null
  recentDirs: string[]
  fontSize: number
}

export interface SpawnRequest {
  id: string
  cwd: string
  command: string
  sessionId?: string
  cols: number
  rows: number
}

/** What an agent says it is doing. */
export interface AgentEvent {
  type: 'working' | 'needs-input' | 'done' | 'idle'
  sessionId?: string
}

/** `reports` is true when the agent sends AgentEvents itself. */
export type SpawnResult = { ok: true; reports: boolean } | { ok: false; error: string }

export interface Api {
  homeDir: string
  loadState(): Promise<SavedState | null>
  saveState(state: SavedState): void
  pickFolder(current?: string): Promise<string | null>
  spawn(req: SpawnRequest): Promise<SpawnResult>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  kill(id: string): void
  onData(cb: (id: string, data: string) => void): void
  onExit(cb: (id: string, code: number) => void): void
  onAgentEvent(cb: (id: string, event: AgentEvent) => void): void
  readClipboard(): Promise<string>
  writeClipboard(text: string): void
  openExternal(url: string): void
  focusWindow(): void
}
