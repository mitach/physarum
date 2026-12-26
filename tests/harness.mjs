import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const exe = process.env.PHYSARUM_EXE ?? join(root, 'src-tauri/target/release/physarum.exe')

/** Start the real app and attach to its WebView2 page. */
export async function start(data, env = {}) {
  // WebView2 picks a free port and writes it here. Picking one for it can give two suites that
  // run at the same time the same port, and one of them the other's window.
  const portFile = join(data, 'webview/EBWebView/DevToolsActivePort')
  rmSync(portFile, { force: true })
  const child = spawn(exe, {
    env: { ...process.env, PHYSARUM_WINDOWS: join(data, 'none'), ...env, PHYSARUM_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=0' }
  })
  const exited = once(child, 'exit')

  const port = await until('the port', () => {
    try {
      return Number(readFileSync(portFile, 'utf8').split('\n')[0])
    } catch {
      return 0
    }
  })
  const browser = await until('the window', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null))
  const page = await until('the page', () => browser.contexts()[0]?.pages()[0])
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.app').waitFor()
  return {
    page,
    errors,
    pid: child.pid,
    app: {
      page,
      /** Close the way a person does, so saving on exit is covered too. */
      async close() {
        if (child.exitCode !== null) return
        // The window may be gone already, with only its process still on the way out.
        await page.getByLabel('Close window').dispatchEvent('click').catch(() => {})
        // It asks first while agents work.
        await Promise.race([exited, page.getByRole('button', { name: 'Close now', exact: true }).click({ timeout: 8000 }).catch(() => {})])
        const done = await Promise.race([exited.then(() => true), sleep(8000)])
        if (!done) {
          child.kill()
          throw new Error('The app did not close')
        }
        // WebView2 outlives the window for a moment. It holds on to its files, and would
        // keep its old port when the app starts again.
        await until('WebView2 to quit', () => fetch(`http://127.0.0.1:${port}/json/version`).then(() => false, () => true))
      }
    }
  }
}

export async function until(what, check, timeout = 20000) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`)
    await sleep(100)
  }
}

export function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'physarum-test-'))
  const data = join(dir, 'data')
  const logs = join(dir, 'logs')
  const project = join(dir, 'demo project')
  const bin = join(dir, 'bin')
  for (const d of [data, logs, project, bin]) mkdirSync(d)
  // Installed the way npm does it, so the app starts it as it would the real one.
  copyFileSync(join(root, 'tests/fake-agent.mjs'), join(bin, 'agent.mjs'))
  writeFileSync(join(bin, 'codex.cmd'), '@ECHO off\r\nSET "_prog=node"\r\n"%_prog%"  "%dp0%\\agent.mjs" %*\r\n')
  copyFileSync(join(bin, 'codex.cmd'), join(bin, 'claude.cmd'))
  const command = `node "${join(root, 'tests/fake-agent.mjs')}"`
  const seed = {
    version: 1,
    agents: [
      { id: 'claude', name: 'Claude', command, color: '#e08a63' },
      { id: 'codex', name: 'Codex', command: `"${join(bin, 'codex.cmd')}"`, color: '#63b3a4' },
      { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' }
    ],
    presets: [], workspaces: [], activeId: null, recentDirs: [], fontSize: 13,
    // How much memory is free on this PC must not decide how a test goes.
    keepFree: 0
  }
  writeFileSync(join(data, 'state.json'), JSON.stringify(seed))
  return {
    /** A Claude whose name gives it away, so it is asked to report its state. */
    claude: `"${join(bin, 'claude.cmd')}"`,
    project,
    data,
    // Oldest first. Their names are process ids, which say nothing about the order.
    agents: () =>
      readdirSync(logs)
        .map((f) => ({ id: f.replace('.log', ''), at: statSync(join(logs, f)).birthtimeMs, log: readFileSync(join(logs, f), 'utf8') }))
        .sort((a, b) => a.at - b.at),
    state: () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')),
    launch: (env) => start(data, { FAKE_AGENT_LOGS: logs, ...env }),
    // WebView2 can write to its cache for a while after it has closed.
    clean: () => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  }
}

export const alive = (id) => readdirSync('\\\\.\\pipe\\').includes(id)
export const panes = (page) => page.locator('.workspace:not(.hidden) .pane')

export async function openTab(page, project, extra = async () => {}) {
  await page.getByPlaceholder('C:\\path\\to\\project').fill(project)
  await extra()
  await page.locator('.launcher button.primary').click()
}
