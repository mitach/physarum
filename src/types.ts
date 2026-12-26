import type { AccentId, ThemeId } from './themes'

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
  /** The web page it shows instead of a terminal. Empty before one was chosen. */
  url?: string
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
  /** Its agent can edit files without asking. */
  mayEdit?: boolean
  /** Its agent leads a job. */
  lead?: boolean
  /** Its agent works on a job with others. */
  team?: boolean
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
  /** The role its agent takes on. */
  role?: string
  /** Paths of copies of the attached files, all in one folder. */
  files?: string[]
  /** The pane whose agent takes this task once it has finished its own. */
  after?: string
  /** Shared by cards that are attempts at the same task. */
  group?: string
  /** The job this is part of, by the id of the job's own card. */
  job?: string
  /** This card is the running job itself, and its pane the lead's. */
  lead?: boolean
  /** The lead's name for the task, such as T1, and those of tasks that must be done first. */
  task?: string
  needs?: string[]
  /** Files and folders the task will change. Others that do too have to wait. */
  touches?: string[]
  /** The other attempt at the same task of a job. */
  rival?: string
  /** The other attempt was kept. */
  lost?: boolean
  /** How many messages its agent has sent to others. */
  sent?: number
  /** The folder whose branch this starts from and is merged into. Unset means the project. */
  base?: string
  /** The agent that put this on the board. */
  addedBy?: string
  /** The regular chore it came from. */
  chore?: string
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

export interface PlannedTask {
  id: string
  title: string
  details: string
  /** Ids of tasks that must be accepted first. */
  after: string[]
  role?: string
  /** Unset follows the role, then the job. */
  agent?: string
  model?: string
  /** Files and folders it will change. */
  files?: string[]
  /** Two agents do it, and the lead keeps the better result. */
  compete?: boolean
}

/** Something the lead wants from the user. */
export interface Ask {
  id: string
  /** The job whose lead asks. */
  job: string
  kind: 'plan' | 'change' | 'accept' | 'question'
  text: string
  tasks?: PlannedTask[]
  change?: { add: PlannedTask[]; change: PlannedTask[]; drop: string[] }
  /** The task to accept. */
  task?: string
}

export interface JobLimits {
  /** steps: approve everything. key: approve the plan and changes to it. alone: approve the plan. */
  level: 'steps' | 'key' | 'alone'
  atOnce: number
  minutes?: number
  /** Counts Claude only. */
  maxTokens?: number
  /** What Claude's agents may do without asking. */
  mayCommit: boolean
  mayEdit: boolean
  /** A second agent questions the plan before the user sees it. */
  debate?: boolean
  /** The lead may have two agents do an important task. */
  compete?: boolean
  /** Someone has to try the result before the job is finished. */
  tryIt?: boolean
}

/** Something the agents on a job want each other to know. */
export interface Note {
  id?: string
  by: string
  text: string
}

/** A goal that a lead agent splits up, hands out and puts back together. */
export interface Job extends JobLimits {
  /** Also the id of the job's card. */
  id: string
  cwd: string
  /** Where the job's branch is checked out. */
  dir: string
  branch: string
  /** The agent that tasks start with. */
  worker: string
  state: 'planning' | 'working' | 'paused' | 'ready'
  /** The state before it was paused, why that was, and the tasks that were interrupted. */
  before?: Job['state']
  why?: 'you' | 'time' | 'tokens' | 'lead' | 'closed'
  held: string[]
  asks: Ask[]
  /** What the lead hasn't been told yet. */
  news: string[]
  /** What the agents want each other to know. */
  notes?: Note[]
  /** How many characters of notes there were when the lead was last asked to tidy them. */
  tidied?: number
  /** Messages between agents that haven't arrived. */
  mail?: { to: string; from: string; text: string }[]
  /** When each task last stopped, as far as the lead knows. */
  told: Record<string, number>
  /** When panes that hit a usage limit try again. */
  rest?: Record<string, number>
  /** `by` is set on decisions. */
  log: { at: number; text: string; by?: 'you' | 'lead' }[]
  /** What the second agent said about the plan. */
  critique?: string
  /** Until when the user is away, so that the lead decides alone. */
  away?: number
  /** What has to be true before anything counts as done. */
  done?: string
  /** How the checks went on the job's branch, after everything accepted so far. */
  combined?: 'running' | 'passed' | 'failed'
  /** Trouble that was already pointed out, by card. */
  warned?: Record<string, string[]>
  /** Time and tokens used so far. */
  time: number
  tokens: number
}

export type AlertKind = 'waiting' | 'finished' | 'checks' | 'night'

/** Who an agent is on a team. */
export interface Role {
  id: string
  name: string
  color: string
  /** What the lead should use it for. */
  about: string
  /** What its agent is told. */
  text: string
  agentId?: string
  model?: string
  /** Whether the lead can use it. */
  on: boolean
}

/** Work that comes back regularly. */
export interface Chore {
  id: string
  cwd: string
  text: string
  every: 'day' | 'workday' | 'week' | 'month'
  /** Such as 09:00. */
  time: string
  /** When it is due next, and when it was last added. */
  next: number
  last?: number
  on: boolean
  agentId?: string
  /** Start an agent when it is due, rather than only adding a task. */
  start: boolean
  mayCommit: boolean
  mayEdit?: boolean
}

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
  /** Empty for the built-in choice. */
  terminalFont: string
  theme: ThemeId
  accent: AccentId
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
  chores: Chore[]
  roles: Role[]
  /** What has to be true before work counts as done, by project. */
  doneMeans: Record<string, string>
  /** What leads found out about a project, for the next one. */
  lessons: Record<string, string>
  /** Whether agents can put tasks on the board. */
  agentTasks: boolean
  night: Night | null
  /** One for each project at most. */
  jobs: Job[]
  /** How many agents all leads together may have at work. 0 for no limit. */
  leadsAtOnce: number
  /** Leads and the night start no more agents with less than this many GB free. 0 to never wait. */
  keepFree: number
  /** Where to announce what. */
  alerts: Record<AlertKind, { pc: boolean; phone: boolean }>
  /** away: only disturb the phone while nobody is at this PC. answers: do what is sent from it. */
  phone: { away: boolean; answers: boolean }
}

/** Another Physarum window, by its data folder. */
export interface OtherWindow {
  dir: string
  /** The one that opens without a folder of its own. */
  usual: boolean
  open: boolean
  /** Until version 0.12 there was only one job. */
  state: Pick<SavedState, 'workspaces'> & Partial<SavedState> & { job?: Job | null }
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
  mayEdit?: boolean
  lead?: boolean
  /** The agent works on a job with others. */
  team?: boolean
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
  /** What it wants to do, when that can be answered from the phone too. */
  question?: Question | null
}

export interface Question {
  id: number
  tool: string
  input: Record<string, unknown>
}

/** The connected phone, if there is one. */
export interface PhoneLink {
  bot: string | null
  name: string | null
}

/** Something the user sent from the phone. */
export interface Said {
  text: string | null
  button: string | null
  /** The message it is about. */
  about: number | null
}

export type Buttons = [label: string, data: string][][]

/** Something that happened in a browser pane. */
export interface PageEvent {
  url: string | null
  title: string | null
  loading: boolean | null
  popup: string | null
  key: string | null
}

export interface Bounds { x: number; y: number; width: number; height: number }

/** Raw terminal bytes, or a change in what the pane is running. */
export type PaneOutput = ArrayBuffer | { shell: true } | { exit: number }
