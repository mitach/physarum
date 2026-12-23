import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { AgentEvent, PaneOutput, SavedState, Shell, SpawnRequest } from './types'

/** Everything the page asks of the Rust side. */
export const api = {
  loadState: () => invoke<SavedState | null>('load_state'),
  saveState: (state: SavedState) => invoke<void>('save_state', { state }),
  listShells: () => invoke<Shell[]>('list_shells'),
  pickFolder: (current?: string) => invoke<string | null>('pick_folder', { current }),

  /** `reports` is true when the agent sends AgentEvents itself. */
  spawn(request: SpawnRequest, onOutput: (output: PaneOutput) => void): Promise<{ reports: boolean }> {
    const output = new Channel<PaneOutput>()
    output.onmessage = onOutput
    return invoke('pty_spawn', { request, output })
  },
  write: (id: string, data: string) => void invoke('pty_write', { id, data }),
  resize: (id: string, cols: number, rows: number) => void invoke('pty_resize', { id, cols, rows }),
  kill: (id: string) => void invoke('pty_kill', { id }),
  onAgentEvent: (cb: (id: string, event: AgentEvent) => void) =>
    void listen<[string, AgentEvent]>('agent:event', ({ payload }) => cb(...payload)),

  readClipboard: () => invoke<string>('read_clipboard'),
  writeClipboard: (text: string) => void invoke('write_clipboard', { text }),
  openExternal: (url: string) => void invoke('open_external', { url }),
  notify: (title: string, body: string, pane: string) => void invoke('notify', { title, body, pane }),
  onNotificationClick: (cb: (pane: string) => void) => void listen<string>('notification:click', (e) => cb(e.payload)),

  minimize: () => void getCurrentWindow().minimize(),
  toggleMaximize: () => void getCurrentWindow().toggleMaximize(),
  close: () => void getCurrentWindow().close(),
  /** Run `save` when the window is closing, then quit. */
  onClosing: (save: () => Promise<void>) => void listen('app:closing', () => save().finally(() => invoke('quit')))
}
