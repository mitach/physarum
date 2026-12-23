import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')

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
  const dir = mkdtempSync(join(tmpdir(), 'orchestrator-test-'))
  const data = join(dir, 'data')
  const logs = join(dir, 'logs')
  const project = join(dir, 'demo project')
  for (const d of [data, logs, project]) mkdirSync(d)
  const command = `node "${join(root, 'tests/fake-agent.mjs')}"`
  const seed = {
    version: 1,
    agents: [
      { id: 'claude', name: 'Claude', command, color: '#e08a63' },
      { id: 'codex', name: 'Codex', command, color: '#63b3a4' },
      { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' }
    ],
    presets: [], workspaces: [], activeId: null, recentDirs: [], fontSize: 13
  }
  writeFileSync(join(data, 'state.json'), JSON.stringify(seed))
  return {
    project,
    data,
    agents: () => readdirSync(logs).map((f) => ({ pid: parseInt(f), log: readFileSync(join(logs, f), 'utf8') })),
    state: () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')),
    async launch() {
      const app = await _electron.launch({
        args: [root],
        env: { ...process.env, ORCHESTRATOR_DATA_DIR: data, FAKE_AGENT_LOGS: logs, ELECTRON_RUN_AS_NODE: undefined }
      })
      const page = await app.firstWindow()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      return { app, page, errors }
    },
    clean: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

export const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
export const panes = (page) => page.locator('.workspace:not(.hidden) .pane')

export async function openTab(page, project, extra = async () => {}) {
  await page.getByPlaceholder('C:\\path\\to\\project').fill(project)
  await extra()
  await page.locator('.launcher button.primary').click()
}
