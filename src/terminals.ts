import { drafted } from './drafting'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import { alert, alertPhone, type Alert } from './alerts'
import { isLocal } from './address'
import { api } from './api'
import { copiedBy } from './copying'
import { cardTitle, currentCard } from './cards'
import { askPhone } from './phone'
import { actions, activeWorkspace, agentFor, paneName, useStore } from './store'
import { terminalTheme } from './themes'
import type { AgentEvent, PaneOutput } from './types'

const fontStack = (font: string) => `${font ? `"${font.replace(/["\\]/g, '')}", ` : ''}"Cascadia Code", "Cascadia Mono", Consolas, monospace`

/** Output pauses this long before an agent counts as finished. */
const QUIET_MS = 2500
/** Shorter bursts are redraws, not work worth announcing. */
const MIN_WORK_MS = 3000
/** Output right after a keypress or resize is an echo or repaint. */
const ECHO_MS = 500
const SETTLE_MS = 1500
/** An agent that reports begins its first task well within this, unless it has a question. */
const BEGIN_MS = 8000

/** How often to report what was drawn. Well below the limit in ptys.rs. */
const DRAWN_STEP = 128 * 1024

/** Terminals about to be set up. Each takes a moment, so the window shows first and they follow. */
const upcoming: { urgent: boolean; run: () => void }[] = []
let timer: ReturnType<typeof setTimeout> | undefined
function setUpNext(): void {
  timer = undefined
  upcoming.splice(Math.max(0, upcoming.findIndex((u) => u.urgent)), 1)[0]?.run()
  if (upcoming.length) timer = setTimeout(setUpNext)
}
/** Set up a terminal soon, the urgent one first. Returns a way to call it off. */
export function setUpSoon(urgent: boolean, run: () => void): () => void {
  const entry = { urgent, run }
  upcoming.push(entry)
  // A frame first, so that everything around the terminals is already there.
  // There may be none while the screen is off or locked, so it isn't waited for long.
  timer ??= setTimeout(() => {
    const go = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      timer = setTimeout(setUpNext)
    }
    const frame = requestAnimationFrame(go)
    timer = setTimeout(go, 500)
  })
  return () => {
    if (upcoming.includes(entry)) upcoming.splice(upcoming.indexOf(entry), 1)
  }
}

/**
 * Take down a terminal's fast drawing. The addon (0.19) leaves the timer of its blinking cursor
 * running, which keeps everything it drew with in memory and goes on drawing. With one more for
 * each tab left and each pane closed, the window got slower by the hour.
 */
function takeDown(addon: WebglAddon): void {
  const { _renderer } = addon as unknown as { _renderer?: { _cursorBlinkStateManager?: { dispose(): void } } }
  // First, or taking it down could still start another.
  _renderer?._cursorBlinkStateManager?.dispose()
  addon.dispose()
}

/**
 * The letters drawn so far, in every color, which terminals in view share. The addon merges its
 * pages once there are 16, and from then on draws everything again for any change, for good.
 * Agents fill that many in a long run, so everyone starts with an empty one before that.
 */
const MOST_PAGES = 12
let emptying = false
function watchLetters(addon: WebglAddon): void {
  const { _renderer } = addon as unknown as { _renderer?: { _charAtlas?: { pages: unknown[] } } }
  addon.onAddTextureAtlasCanvas(() => {
    if (emptying || (_renderer?._charAtlas?.pages.length ?? 0) < MOST_PAGES) return
    emptying = true
    // Not in the middle of drawing. It is only gone once nobody uses it.
    setTimeout(() => {
      emptying = false
      const drawn = [...live.values()].filter((s) => s.isDrawn)
      for (const s of drawn) s.setVisible(false)
      for (const s of drawn) s.setVisible(true)
    })
  })
}

const live = new Map<string, TerminalSession>()
useStore.subscribe((now, before) => {
  if (now.theme !== before.theme || now.terminalFont !== before.terminalFont) for (const s of live.values()) s.restyle()
})

api.onAgentEvent((id, event) => live.get(id)?.report(event))
api.onAgentTask((id, task) => actions.taskFromAgent(id.split(':')[0], task))
api.onNotificationClick((open) => {
  if (open === 'night') useStore.setState({ dialog: 'night' })
  else if (open.startsWith('job:')) actions.openJob(open.slice(4))
  else actions.reveal(open)
})

/** One xterm bound to one process. */
export class TerminalSession {
  readonly term: Terminal
  private fit = new FitAddon()
  private search = new SearchAddon()
  private webgl: WebglAddon | null = null
  private ptyId: string
  private observer: ResizeObserver
  private fitTimer: ReturnType<typeof setTimeout> | undefined
  private quietTimer: ReturnType<typeof setTimeout> | undefined
  private workingSince = 0
  private ignoreUntil = 0
  /** The agent reports its own state, so its output says nothing about it. */
  private reports = false
  private agentQuit = false
  private dead = false
  private starting = true
  /** How much someone has typed without sending it. */
  private drafted = 0
  private escaped = false
  private pasting = false
  /** Keys pressed while a message is being sent. They would end up inside it. */
  private late: string[] | null = null
  private disposed = false
  /** Counts up whenever the agent begins or stops something. */
  private turn = 0
  /** The last turn the phone was told about. */
  private told = 0
  /** Bytes drawn that the process hasn't heard of. */
  private undone = 0

  constructor(
    private paneId: string,
    generation: number,
    private host: HTMLElement
  ) {
    this.ptyId = `${paneId}:${generation}`
    this.term = new Terminal({
      theme: terminalTheme(useStore.getState().theme),
      fontFamily: fontStack(useStore.getState().terminalFont),
      fontSize: useStore.getState().fontSize,
      scrollback: 8000,
      overviewRuler: { width: 8 },
      cursorBlink: true,
      allowProposedApi: true,
      windowsPty: navigator.userAgent.includes('Windows') ? { backend: 'conpty', buildNumber: 22621 } : undefined
    })
    this.term.loadAddon(this.fit)
    this.term.loadAddon(this.search)
    this.term.loadAddon(new WebLinksAddon((e, url) => (isLocal(url) && !e.ctrlKey ? actions.browse(url, this.paneId) : api.openExternal(url))))
    // Claude and others copy by asking the terminal to. Only the one in use may, or agents
    // at work elsewhere would replace what was just copied.
    this.term.parser.registerOscHandler(52, (data) => {
      const text = document.hasFocus() && host.contains(document.activeElement) ? copiedBy(data) : null
      if (text) api.writeClipboard(text)
      return true
    })
    this.term.open(host)
    this.term.attachCustomKeyEventHandler((e) => this.onKey(e))
    this.term.onData((data) => {
      if (this.dead) {
        if (data === '\r') actions.restartPane(this.paneId)
        return
      }
      if (this.late && !this.pasting) this.late.push(data)
      else this.input(data)
    })
    this.term.onResize(({ cols, rows }) => {
      this.quietFor(SETTLE_MS)
      api.resize(this.ptyId, cols, rows)
    })
    this.term.onBell(() => this.alert('waiting'))
    live.set(this.ptyId, this)
    this.fitNow()
    this.observer = new ResizeObserver(() => {
      clearTimeout(this.fitTimer)
      this.fitTimer = setTimeout(() => this.fitNow(), 60)
    })
    this.observer.observe(host)
    void this.start()
  }

  static forPane(paneId: string): TerminalSession | undefined {
    for (const s of live.values()) if (s.paneId === paneId) return s
    return undefined
  }

  /** False once the agent has quit and left a shell. */
  get hasAgent(): boolean {
    return !this.agentQuit && !this.dead
  }

  get isStarting(): boolean {
    return this.starting
  }
  /** Sending a message now would send what someone is typing along with it. */
  get isDrafting(): boolean {
    return this.drafted > 0
  }

  private input(data: string): void {
    this.quietFor(ECHO_MS)
    if (!this.pasting) this.noticeTyping(data)
    api.write(this.ptyId, data)
  }

  private noticeTyping(data: string): void {
    // A key pressed at a question answers it, and leaves nothing behind.
    const answer = useStore.getState().activity[this.paneId] === 'needs-input'
    this.drafted = Math.min(drafted(this.drafted, data, this.escaped), answer ? this.drafted : Infinity)
    this.escaped = data === '\x1b'
  }

  /** The last lines on the screen, as plain text. */
  tail(lines: number): string {
    const buffer = this.term.buffer.active
    const text = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '').join('\n').trimEnd()
    return text.split('\n').slice(-lines).join('\n')
  }

  /** Stop what the agent is doing, the way a person would. */
  interrupt(): void {
    if (this.hasAgent) api.write(this.ptyId, '\x1b')
  }

  private async start(): Promise<void> {
    const state = useStore.getState()
    const pane = state.workspaces.find((w) => w.panes[this.paneId])?.panes[this.paneId]
    if (!pane) return
    this.quietFor(SETTLE_MS)
    const { cols, rows } = this.term
    const prompt = actions.takePrompt(this.paneId)
    let sent = false
    try {
      const { reports, prompted } = await api.spawn(
        {
          id: this.ptyId,
          cwd: pane.cwd,
          command: agentFor(state, pane).command,
          sessionId: pane.sessionId,
          prompt,
          model: pane.model,
          filesDir: pane.filesDir,
          mayCommit: pane.mayCommit,
          mayEdit: pane.mayEdit,
          lead: pane.lead,
          team: pane.team,
          canAddTasks: state.agentTasks,
          shell: pane.shell ?? state.shell,
          cols,
          rows
        },
        (output) => this.receive(output)
      )
      this.reports = reports && !this.agentQuit
      sent = prompted
      if (sent) this.expectWork()
      // Questions at startup, such as whether to trust the folder, aren't reported.
      if (sent && this.reports) {
        setTimeout(() => {
          if (!this.disposed && !useStore.getState().activity[this.paneId]) {
            actions.setActivity(this.paneId, 'needs-input')
          }
        }, BEGIN_MS)
      }
    } catch (e) {
      if (this.disposed) return
      this.term.writeln(`\x1b[31m${e}\x1b[0m`)
      return this.markDead()
    } finally {
      this.starting = false
      const card = !sent && currentCard(useStore.getState().cards, this.paneId)
      if (prompt && card) actions.patchCard(card.id, { stage: 'waiting', unsent: prompt })
    }
    if (this.disposed) return api.kill(this.ptyId)
    // The pane may have been resized while the process was starting.
    if (this.term.cols !== cols || this.term.rows !== rows) api.resize(this.ptyId, this.term.cols, this.term.rows)
  }

  private onKey(e: KeyboardEvent): boolean {
    if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true
    // Ctrl+C copies only when text is selected; otherwise it interrupts as usual.
    if (e.code === 'KeyC' && (e.shiftKey || this.term.hasSelection())) {
      if (this.term.hasSelection()) api.writeClipboard(this.term.getSelection())
      this.term.clearSelection()
      e.preventDefault()
      return false
    }
    if (e.code === 'KeyV') {
      e.preventDefault()
      void this.pasteClipboard()
      return false
    }
    return true
  }

  /** A right click copies what is marked, and pastes otherwise. */
  rightClick(): void {
    if (!this.term.hasSelection()) return void this.pasteClipboard()
    api.writeClipboard(this.term.getSelection())
    this.term.clearSelection()
  }

  async pasteClipboard(): Promise<void> {
    const text = await api.readClipboard()
    if (text && !this.dead) this.term.paste(text)
  }

  /** Paste a prompt and submit it. */
  submit(text: string): void {
    if (this.dead) return
    if (this.late) return void setTimeout(() => this.submit(text), 250)
    this.late = []
    this.pasting = true
    this.term.paste(text)
    this.pasting = false
    // Agents treat an Enter arriving with the paste as a newline inside it.
    setTimeout(() => {
      const late = this.late ?? []
      this.late = null
      if (!this.dead) api.write(this.ptyId, '\r')
      this.expectWork()
      if (!this.dead) for (const data of late) this.input(data)
    }, 200)
  }

  /** The agent was just given something to do, so even brief output is work. */
  private expectWork(): void {
    this.ignoreUntil = 0
    if (!this.reports && !this.dead) this.sawOutput()
  }

  private receive(output: PaneOutput): void {
    if (this.disposed) return
    if (output instanceof ArrayBuffer) return this.print(new Uint8Array(output))
    if ('exit' in output) return this.exited(output.exit)
    // The agent quit and left a shell behind, which can't report its status.
    this.agentQuit = true
    this.reports = false
    this.quietFor(SETTLE_MS)
    actions.setStatus(this.paneId, 'quiet')
    actions.setActivity(this.paneId, 'idle')
  }

  private print(data: Uint8Array): void {
    this.term.write(data, () => {
      this.undone += data.length
      if (this.undone < DRAWN_STEP) return
      api.drawn(this.ptyId, this.undone)
      this.undone = 0
    })
    if (!this.reports) this.sawOutput()
  }

  /** Agents that don't report count as working while they print, and as done after a pause. */
  private sawOutput(): void {
    const now = Date.now()
    if (now < this.ignoreUntil) return
    if (!this.workingSince) {
      this.workingSince = now
      this.turn++
    }
    if (now - this.workingSince >= MIN_WORK_MS) actions.followCard(this.paneId, 'working')
    if (useStore.getState().status[this.paneId] !== 'attention') actions.setStatus(this.paneId, 'working')
    clearTimeout(this.quietTimer)
    this.quietTimer = setTimeout(() => {
      const worked = Date.now() - QUIET_MS - this.workingSince
      this.workingSince = 0
      const card = currentCard(useStore.getState().cards, this.paneId)
      if (this.hasAgent && card?.stage === 'working') actions.followCard(this.paneId, 'done')
      if (worked >= MIN_WORK_MS) this.alert('finished')
      else if (useStore.getState().status[this.paneId] === 'working') actions.setStatus(this.paneId, 'quiet')
    }, QUIET_MS)
  }

  report(event: AgentEvent): void {
    if (event.sessionId) actions.setSession(this.paneId, event.sessionId)
    const card = event.message && currentCard(useStore.getState().cards, this.paneId)
    // A lead sums up its job itself.
    if (card && card.stage !== 'done' && !card.lead) actions.patchCard(card.id, { said: event.message! })
    // The same question is reported twice.
    if (event.type !== 'needs-input' || useStore.getState().activity[this.paneId] !== 'needs-input') this.turn++
    if (event.question) {
      const { question } = event
      // Told as a question, not as an alert about one.
      this.told = this.turn
      askPhone(this.paneId, question)
    }
    actions.setActivity(this.paneId, event.type)
    if (event.type === 'working') actions.setStatus(this.paneId, 'working')
    else if (event.type === 'idle') actions.setStatus(this.paneId, 'quiet')
    else this.alert(event.type === 'done' ? 'finished' : 'waiting')
  }

  private quietFor(ms: number): void {
    this.ignoreUntil = Math.max(this.ignoreUntil, Date.now() + ms)
  }

  /** Flag the pane unless you are already looking at it. */
  private alert(kind: 'waiting' | 'finished'): void {
    if (this.dead) return
    const state = useStore.getState()
    const w = activeWorkspace(state)
    const about = this.about(kind)
    const tell = about && this.told !== this.turn
    this.told = this.turn
    if ((document.hasFocus() && w?.focused === this.paneId) || state.status[this.paneId] === 'attention') {
      if (state.status[this.paneId] !== 'attention') actions.setStatus(this.paneId, 'quiet')
      if (tell) alertPhone(about)
      return
    }
    actions.setStatus(this.paneId, 'attention')
    if (tell) alert(about)
    else if (about) alert(about, false)
  }

  /** What to say about it, if it is an agent. */
  private about(kind: 'waiting' | 'finished'): Alert | undefined {
    const state = useStore.getState()
    const home = state.workspaces.find((x) => x.panes[this.paneId])
    const pane = home?.panes[this.paneId]
    if (!home || !pane || !agentFor(state, pane).command) return undefined
    const card = currentCard(state.cards, this.paneId)
    const name = pane.title ?? paneName(state, pane)
    const { turn } = this
    return { kind, title: `${name} ${kind === 'finished' ? 'has finished' : 'needs you'}`, body: card && card.stage !== 'done' ? cardTitle(card) : home.name, open: this.paneId, still: () => !this.disposed && this.turn === turn }
  }

  private exited(code: number): void {
    this.term.writeln(`\r\n\x1b[90mProcess ended (${code}). Press Enter to start it again.\x1b[0m`)
    this.markDead()
  }

  private markDead(): void {
    this.dead = true
    clearTimeout(this.quietTimer)
    actions.setStatus(this.paneId, 'exited')
    actions.setActivity(this.paneId, 'idle')
  }

  /** Take on the look chosen in Settings. */
  restyle(): void {
    const { theme, terminalFont } = useStore.getState()
    this.term.options.theme = terminalTheme(theme)
    this.term.options.fontFamily = fontStack(terminalFont)
    this.fitNow()
  }

  /** Select the next match, or the one before it. Returns whether there is any. */
  find(text: string, back = false, typing = false): boolean {
    if (!text) {
      this.search.clearDecorations()
      this.term.clearSelection()
      return false
    }
    return back ? this.search.findPrevious(text) : this.search.findNext(text, { incremental: typing })
  }

  setFontSize(size: number): void {
    this.term.options.fontSize = size
    this.fitNow()
  }

  get isDrawn(): boolean {
    return this.webgl !== null
  }

  /** Browsers cap GPU contexts at about 16, so only visible panes hold one. */
  setVisible(visible: boolean): void {
    if (visible && !this.webgl) {
      try {
        const addon = new WebglAddon()
        addon.onContextLoss(() => {
          takeDown(addon)
          if (this.webgl === addon) this.webgl = null
        })
        this.term.loadAddon(addon)
        this.webgl = addon
        watchLetters(addon)
      } catch {
        this.webgl = null // xterm falls back to its DOM renderer.
      }
    } else if (!visible && this.webgl) {
      takeDown(this.webgl)
      this.webgl = null
    }
  }

  private fitNow(): void {
    if (!this.disposed && this.host.clientWidth > 0 && this.host.clientHeight > 0) this.fit.fit()
  }

  dispose(): void {
    this.disposed = true
    this.observer.disconnect()
    clearTimeout(this.fitTimer)
    clearTimeout(this.quietTimer)
    live.delete(this.ptyId)
    api.kill(this.ptyId)
    this.setVisible(false)
    this.term.dispose()
  }
}
