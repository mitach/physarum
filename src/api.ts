import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { Repo } from './report'
import type { Used } from './spending'
import type { AgentEvent, Bounds, Buttons, Conflict, OtherWindow, PageEvent, PaneOutput, PhoneLink, Said, SavedState, Shell, SpawnRequest, Tokens, Worktree } from './types'

/** Everything the page asks of the Rust side. */
export const api = {
  loadState: () => invoke<SavedState | null>('load_state'),
  /** Other Physarum windows on this PC, and the one in a folder. */
  otherWindows: () => invoke<OtherWindow[]>('other_windows'),
  windowIn: (dir: string) => invoke<OtherWindow>('window_in', { dir }),
  /** What a closed window holds. The files of its tasks are copied here. */
  takeWindow: (dir: string) => invoke<OtherWindow>('take_window', { dir }),
  /** Set its data aside, and return where it is now. */
  retireWindow: (dir: string) => invoke<string>('retire_window', { dir }),
  dataFolder: () => invoke<string>('data_folder'),
  saveState: (state: SavedState) => invoke<void>('save_state', { state }),
  /** Keep a copy of a file for a task, and return its path. */
  async saveAttachment(folder: string, file: File): Promise<string> {
    const name = file.name.replace(/[^\w.-]+/g, '-')
    return invoke('save_attachment', await file.arrayBuffer(), { headers: { 'x-folder': folder, 'x-name': name } })
  },
  /** Delete the attachments in every other folder. */
  keepAttachments: (folders: string[]) => void invoke('keep_attachments', { folders }),
  listShells: () => invoke<Shell[]>('list_shells'),
  pickFolder: (current?: string) => invoke<string | null>('pick_folder', { current }),

  /** `reports`: the agent sends AgentEvents itself. `prompted`: it was given the request's prompt. */
  spawn(request: SpawnRequest, onOutput: (output: PaneOutput) => void): Promise<{ reports: boolean; prompted: boolean }> {
    const output = new Channel<PaneOutput>()
    output.onmessage = onOutput
    return invoke('pty_spawn', { request, output })
  },
  write: (id: string, data: string) => void invoke('pty_write', { id, data }),
  resize: (id: string, cols: number, rows: number) => void invoke('pty_resize', { id, cols, rows }),
  /** Tell how much output has been drawn, so that more can follow. */
  drawn: (id: string, bytes: number) => void invoke('pty_drawn', { id, bytes }),
  kill: (id: string) => void invoke('pty_kill', { id }),
  onAgentEvent: (cb: (id: string, event: AgentEvent) => void) =>
    void listen<[string, AgentEvent]>('agent:event', ({ payload }) => cb(...payload)),

  onAgentTask: (cb: (id: string, task: string) => void) => void listen<[string, string]>('agent:task', ({ payload }) => cb(...payload)),
  /** The lead of a job used a tool, and waits for the answer. */
  onAgentCall: (cb: (id: number, pane: string, tool: string, args: Record<string, unknown>) => void) =>
    void listen<[number, string, string, Record<string, unknown>]>('agent:call', ({ payload }) => cb(...payload)),
  answerCall: (id: number, ok: boolean, text: string) => void invoke('answer_call', { id, ok, text }),
  /** What a Claude conversation used from a moment on. */
  tokensUsed: (session: string, from: number) => invoke<Tokens>('tokens_used', { session, from: new Date(from).toISOString() }),

  /** What Claude used on this PC from an ISO time on. */
  usageHistory: (days: number, from: string) => invoke<Used[]>('usage_history', { days, from }),
  /** What was committed in the repositories these folders are in. Counting lines takes longer. */
  workSince: (dirs: string[], from: number, countLines: boolean) => invoke<Repo[]>('work_since', { dirs, from, countLines }),
  /** Save a page, show it in the browser, and return its path. */
  openReport: (name: string, html: string) => invoke<string>('open_report', { name, html }),
  /** In bytes. `panes` also counts what each pane's programs use, by its process's id. */
  memory: (panes: boolean) => invoke<{ free: number; total: number; panes: Record<string, number> } | null>('memory_left', { panes }),
  /** Stop Windows from going to sleep. */
  keepAwake: (on: boolean) => invoke<void>('keep_awake', { on }),

  /** Null when the folder isn't a git repository with a commit. */
  gitProject: (dir: string) => invoke<{ branch: string | null } | null>('git_project', { dir }),
  createWorktree: (dir: string, label: string) =>
    invoke<{ path: string; cwd: string; branch: string }>('create_worktree', { dir, label }),
  listWorktrees: (dir: string) => invoke<Worktree[]>('list_worktrees', { dir }),
  /** Returns the conflict if there was one, in which case nothing was merged. */
  mergeWorktree: (dir: string, branch: string) => invoke<Conflict | null>('merge_worktree', { dir, branch }),
  /** Unless `discard` is set, a worktree that still holds work is kept and returned. */
  removeWorktree: (dir: string, branch: string, discard: boolean) =>
    invoke<Worktree | null>('remove_worktree', { dir, branch, discard }),

  /** What a worktree adds to the project, or without a branch, the project's uncommitted changes. */
  listChanges: (dir: string, branch?: string) => invoke<{ patch: string; truncated: boolean }>('list_changes', { dir, branch }),
  runCheck: (id: string, cwd: string, command: string) => invoke<{ ok: boolean; output: string }>('run_check', { id, cwd, command }),
  /** Have an agent answer a prompt. It can read the project but not change it. */
  runReview: (id: string, cwd: string, command: string, prompt: string) =>
    invoke<{ ok: boolean; output: string }>('run_review', { id, cwd, command, prompt }),
  stopJob: (id: string) => void invoke('stop_job', { id }),

  /** Open a page in a browser that lies over the window, hidden until it is placed. */
  openPage: (id: string, url: string, bounds: Bounds) => invoke<void>('browser_open', { id, url, bounds }),
  placePage: (id: string, bounds: Bounds, visible: boolean) => void invoke('browser_place', { id, bounds, visible }),
  /** `to` is an address, back, forward or reload. */
  goTo: (id: string, to: string) => void invoke('browser_go', { id, to }),
  closePage: (id: string) => void invoke('browser_close', { id }),
  onPageEvent: (cb: (id: string, event: PageEvent) => void) => void listen<[string, PageEvent]>('browser:event', ({ payload }) => cb(...payload)),
  /** Take the keyboard back from a page. */
  focusApp: () => void invoke('focus_app'),

  phoneStatus: () => invoke<PhoneLink>('phone_status'),
  /** Begin to connect a bot. Whoever sends it the code is linked. */
  pairPhone: (token: string) => invoke<{ bot: string; code: string }>('phone_pair', { token }),
  cancelPairing: () => void invoke('phone_cancel'),
  unlinkPhone: () => invoke<void>('phone_unlink'),
  /** Hear what is sent from the phone, and let Claude's questions be answered from there. */
  hearPhone(on: boolean): void {
    void invoke('phone_listen', { on })
    void invoke('hold_questions', { on })
  },
  /** Returns the message's id. With `edit`, changes that message instead. */
  sendToPhone: (text: string, buttons: Buttons = [], silent = false, edit?: number) => invoke<number>('phone_send', { text, buttons, silent, edit }),
  onPhoneLinked: (cb: (link: PhoneLink) => void) => void listen<PhoneLink>('phone:linked', (e) => cb(e.payload)),
  onPhoneFailed: (cb: (why: string) => void) => void listen<string>('phone:failed', (e) => cb(e.payload)),
  onPhoneSaid: (cb: (said: Said) => void) => void listen<Said>('phone:said', (e) => cb(e.payload)),
  /** False when the question isn't open any more. */
  answerQuestion: (id: number, decision: object) => invoke<boolean>('answer_question', { id, decision }),
  onQuestionAnswered: (cb: (id: number) => void) => void listen<number>('question:answered', (e) => cb(e.payload)),
  idleSeconds: () => invoke<number>('idle_seconds'),

  readClipboard: () => invoke<string>('read_clipboard'),
  writeClipboard: (text: string) => void invoke('write_clipboard', { text }),
  openExternal: (url: string) => void invoke('open_external', { url }),
  notify: (title: string, body: string, pane: string) => void invoke('notify', { title, body, pane }),
  onNotificationClick: (cb: (pane: string) => void) => void listen<string>('notification:click', (e) => cb(e.payload)),

  minimize: () => void getCurrentWindow().minimize(),
  toggleMaximize: () => void getCurrentWindow().toggleMaximize(),
  close: () => void getCurrentWindow().close(),
  /** The window was asked to close. It does so by itself unless `quit` or `keepOpen` follows soon. */
  onClosing: (cb: () => void) => void listen('app:closing', cb),
  keepOpen: () => void invoke('keep_open'),
  quit: () => void invoke('quit')
}
