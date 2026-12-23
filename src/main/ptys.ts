import { statSync } from 'node:fs'
import { spawn, type IPty } from 'node-pty'
import type { SpawnRequest, SpawnResult } from '../shared/types'
import { withClaudeHooks, withClaudeSession } from './claude'
import type { AgentHooks } from './hooks'

// Set when the app itself is launched from an agent's terminal. Passing these on
// would make each pane believe it is nested inside that session.
const DROP_ENV = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SSE_PORT',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_RENDERER_URL',
  'NODE_ENV'
]

const FLUSH_MS = 8

export class Ptys {
  private live = new Map<string, IPty>()

  constructor(
    private emit: (channel: 'pty:data' | 'pty:exit', id: string, payload: string | number) => void,
    private hooks: () => AgentHooks | null
  ) {}

  spawn(req: SpawnRequest): SpawnResult {
    try {
      if (!statSync(req.cwd).isDirectory()) throw new Error()
    } catch {
      return { ok: false, error: `Folder not found: ${req.cwd}` }
    }

    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && !DROP_ENV.includes(k)) env[k] = v
    }
    env.TERM_PROGRAM = 'orchestrator'
    env.COLORTERM = 'truecolor'

    const base = withClaudeSession(req.command.trim(), req.sessionId)
    const hooks = this.hooks()
    const hooked = hooks && withClaudeHooks(base, hooks.settingsPath)
    if (hooks && hooked) Object.assign(env, hooks.env(req.id))
    const command = hooked ?? base
    const windows = process.platform === 'win32'
    const file = windows ? 'powershell.exe' : process.env.SHELL || '/bin/bash'
    // The agent runs inside a shell, so quitting it leaves a usable prompt.
    const args = windows
      ? ['-NoLogo', ...(command ? ['-NoExit', '-Command', command] : [])]
      : command
        ? ['-ilc', `${command}; exec "$0" -il`]
        : ['-il']

    let pty: IPty
    try {
      pty = spawn(file, args, {
        name: 'xterm-256color',
        cwd: req.cwd,
        cols: Math.max(2, req.cols),
        rows: Math.max(2, req.rows),
        env
      })
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    this.live.set(req.id, pty)

    // Agents redraw in many tiny writes; batching keeps IPC cheap with many panes.
    let buffer = ''
    let timer: NodeJS.Timeout | null = null
    const flush = () => {
      timer = null
      if (buffer) this.emit('pty:data', req.id, buffer)
      buffer = ''
    }
    pty.onData((data) => {
      buffer += data
      timer ??= setTimeout(flush, FLUSH_MS)
    })
    pty.onExit(({ exitCode }) => {
      if (timer) clearTimeout(timer)
      flush()
      this.live.delete(req.id)
      this.emit('pty:exit', req.id, exitCode)
    })
    return { ok: true, reports: !!hooked }
  }

  write(id: string, data: string): void {
    this.live.get(id)?.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    if (cols < 2 || rows < 2) return
    try {
      this.live.get(id)?.resize(cols, rows)
    } catch {
      // The process exited between the layout change and this call.
    }
  }

  kill(id: string): void {
    const pty = this.live.get(id)
    this.live.delete(id)
    try {
      pty?.kill()
    } catch {
      // Already gone.
    }
  }

  killAll(): void {
    for (const id of [...this.live.keys()]) this.kill(id)
  }
}
