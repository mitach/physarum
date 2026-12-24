import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const exe = process.env.PHYSARUM_EXE ?? join(root, 'src-tauri/target/release/physarum.exe')

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((r) => server.close(r))
  return port
}

/** Start the real app and attach to its WebView2 page. */
export async function start(data, env = {}) {
  const port = await freePort()
  const child = spawn(exe, {
    env: { ...process.env, ...env, PHYSARUM_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }
  })
  const exited = once(child, 'exit')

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
        await page.getByLabel('Close window').dispatchEvent('click')
        const done = await Promise.race([exited.then(() => true), sleep(8000)])
        if (!done) {
          child.kill()
          throw new Error('The app did not close')
        }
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
    presets: [], workspaces: [], activeId: null, recentDirs: [], fontSize: 13
  }
  writeFileSync(join(data, 'state.json'), JSON.stringify(seed))
  return {
    /** A Claude whose name gives it away, so it is asked to report its state. */
    claude: `"${join(bin, 'claude.cmd')}"`,
    project,
    data,
    agents: () => readdirSync(logs).map((f) => ({ id: f.replace('.log', ''), log: readFileSync(join(logs, f), 'utf8') })),
    state: () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')),
    launch: () => start(data, { FAKE_AGENT_LOGS: logs }),
    clean: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

export const alive = (id) => readdirSync('\\\\.\\pipe\\').includes(id)
export const panes = (page) => page.locator('.workspace:not(.hidden) .pane')

export async function openTab(page, project, extra = async () => {}) {
  await page.getByPlaceholder('C:\\path\\to\\project').fill(project)
  await extra()
  await page.locator('.launcher button.primary').click()
}
