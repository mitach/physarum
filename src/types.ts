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

/** A terminal program installed on this PC. */
export interface Shell {
  id: string
  name: string
}

export interface Pane {
  id: string
  agentId: string
  cwd: string
  title?: string
  /** Which shell a terminal pane runs. Unset follows the default. */
  shell?: string
  /** Claude conversation id, so the pane can resume after a restart. */
  sessionId?: string
  /** Used instead of the model in the agent's command. */
  model?: string
  /** Holds files the agent was given. */
  filesDir?: string
  /** Its agent can commit without asking. */
  mayCommit?: boolean
  /** Set when the pane works in its own copy of the project. */
  worktree?: { path: string; branch: string }
}

export interface Worktree {
  path: string
  branch: string
  /** Files with uncommitted changes. */
  changed: number
  /** Commits the project's branch doesn't have. */
  ahead: number
}

/** A merge that was undone because both sides changed the same lines. */
export interface Conflict {
  /** The branch or commit the worktree clashes with. */
  target: string
  files: string[]
}

export type Stage = 'todo' | 'working' | 'waiting' | 'review' | 'done'

/** A task on a project's board. */
export interface Card {
  id: string
  /** What the agent is told. The first line is the title. */
  text: string
  /** The project folder. */
  cwd: string
  stage: Stage
  /** Normal when unset. */
  priority?: 'high' | 'low'
  labels?: string[]
  /** The agent to start it with. Unset follows the board. */
  agentId?: string
  model?: string
  /** Paths of copies of the attached files, all in one folder. */
  files?: string[]
  /** The pane whose agent takes this task once it has finished its own. */
  after?: string
  /** Shared by cards that are attempts at the same task. */
  group?: string
  /** The agent that put this on the board. */
  addedBy?: string
  /** Used by the agent since `tokensFrom`. Only known for Claude. */
  tokens?: Tokens
  tokensFrom?: number
  /** What the agent said when it last stopped. Only known for Claude. */
  said?: string
  created: number
  /** When an agent was last given the task. */
  started?: number
  /** The agent's pane as last seen, kept after it closes so it can be reopened. */
  pane?: Pane
  /** A prompt for the open agent, which couldn't be started with it. */
  unsent?: string
  /** When the card came to its column. */
  since?: number
  /** Time spent in Working before that, in milliseconds. */
  worked?: number
  history?: CardEvent[]
  check?: { run: string; state: 'running' | 'passed' | 'failed'; output: string }
  aiReview?: { run: string; state: 'running' | 'done' | 'failed'; agent: string; text: string }
}

export interface Tokens {
  /** Read for the first time. */
  input: number
  output: number
  /** Read again from the cache, which costs far less. */
  cached: number
}

/** A run through chosen tasks while nobody is there. Kept until the next one is planned. */
export interface Night {
  started: number
  /** When to stop, whatever is left. */
  until: number
  cards: string[]
  atOnce: number
  /** Claude can commit without asking. */
  mayCommit: boolean
  /** Tasks whose agent couldn't be opened. */
  failed: string[]
  /** Tasks that were worked on and checked. */
  finished: string[]
  /** Tasks sent back once because their checks failed. */
  fixed: string[]
  /** Until when agents rest after a usage limit, by agent. */
  resting: Record<string, number>
  ended?: number
  reason?: 'finished' | 'time' | 'stopped' | 'closed'
  /** Whether you have seen how it went. */
  seen?: boolean
}

export type AlertKind = 'waiting' | 'finished' | 'checks' | 'night'

/** Text to start tasks from. */
export interface Template {
  id: string
  name: string
  text: string
}

/** Something that happened to a card: it moved to a column, or `note` says what. */
export interface CardEvent {
  at: number
  stage?: Stage
  note?: string
  detail?: string
}

export interface Workspace {
  id: string
  name: string
  cwd: string
  tree: Tree | null
  panes: Record<string, Pane>
  focused: string | null
  /** Agents added to this tab each get a git worktree. */
  isolate?: boolean
}

export interface Preset {
  id: string
  name: string
  cwd: string
  tabs: number
  /** Panes per tab, keyed by PaneKind. */
  counts: Record<string, number>
  isolate?: boolean
}

export interface SavedState {
  version: 1
  agents: Agent[]
  presets: Preset[]
  workspaces: Workspace[]
  activeId: string | null
  recentDirs: string[]
  fontSize: number
  /** Default shell, also opened when an agent quits. */
  shell: string
  cards: Card[]
  /** Whether the board is showing. */
  board: boolean
  /** The agent that new tasks start with. */
  cardAgent: string
  /** Started tasks each get a git worktree. */
  isolateCards: boolean
  /** The command that checks finished tasks, by project. */
  checks: Record<string, string>
  templates: Template[]
  /** Whether agents can put tasks on the board. */
  agentTasks: boolean
  night: Night | null
  /** Where to announce what. */
  alerts: Record<AlertKind, { pc: boolean; phone: boolean }>
}

export interface SpawnRequest {
  id: string
  cwd: string
  command: string
  sessionId?: string
  /** A task for the agent to begin with. */
  prompt?: string
  model?: string
  filesDir?: string
  mayCommit?: boolean
  canAddTasks: boolean
  shell: string
  cols: number
  rows: number
}

/** What an agent says it is doing. */
export interface AgentEvent {
  /** failed: an error stopped it. blocked: so did a usage limit or server problem, which will pass. */
  type: 'working' | 'needs-input' | 'done' | 'idle' | 'failed' | 'blocked'
  sessionId?: string
  message?: string | null
}

/** Raw terminal bytes, or a change in what the pane is running. */
export type PaneOutput = ArrayBuffer | { shell: true } | { exit: number }
