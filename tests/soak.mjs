// Runs the app for a long time under steady use and watches its memory: node tests/soak.mjs [minutes]
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const { start, until } = await import('./harness.mjs')
const dir = mkdtempSync(join(tmpdir(), 'physarum-soak-'))
const project = join(dir, 'project')
mkdirSync(project)
const talk = join(dir, 'talk.mjs')
// About what a busy agent prints: redraws, colors, and now and then a lot at once.
writeFileSync(talk, `
let n = 0
setInterval(() => {
  n++
  process.stdout.write('\\r\\x1b[33m* Working... ' + n + '\\x1b[0m\\x1b[K')
  if (n % 5 === 0) process.stdout.write('\\r\\n\\x1b[32m+ added\\x1b[0m const value = compute(' + n + ')\\r\\n')
  if (n % 300 === 0) for (let i = 0; i < 400; i++) process.stdout.write('line ' + i + ' of a long file with some text in it\\r\\n')
}, 100)
`)
const PANES = 8
const ids = Array.from({ length: PANES }, (_, i) => `p${i}`)
const tree = (list, dir = 'row') => (list.length === 1 ? { type: 'leaf', id: list[0] } : { type: 'split', dir, sizes: [0.5, 0.5], children: [tree(list.slice(0, list.length / 2), dir === 'row' ? 'col' : 'row'), tree(list.slice(list.length / 2), dir === 'row' ? 'col' : 'row')] })
const cards = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, text: `Task number ${i}`, cwd: project, stage: ['todo', 'review', 'done'][i % 3], labels: ['bug'], created: i }))
const state = {
  version: 1, presets: [], recentDirs: [], fontSize: 13, board: true, cards,
  agents: [{ id: 'claude', name: 'Claude', command: `node "${talk}"`, color: '#e08a63' }, { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' }],
  workspaces: [{ id: 'w', name: 'w', cwd: project, tree: tree(ids), panes: Object.fromEntries(ids.map((id) => [id, { id, agentId: 'claude', cwd: project }])), focused: 'p0' }], activeId: 'w'
}

/** Memory and processor time of the app and its WebView2 by kind of process, without the agents. */
function usage(pid) {
  const script = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine; $ids = @(${pid}); for ($i = 0; $i -lt 4; $i++) { $ids += ($all | Where-Object { $ids -contains $_.ParentProcessId -and $_.Name -eq 'msedgewebview2.exe' }).ProcessId }; foreach ($id in ($ids | Select-Object -Unique)) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; $c = ($all | Where-Object ProcessId -eq $id).CommandLine; $type = if ($c -match '--type=(\\S+)') { $Matches[1] } elseif ($id -eq ${pid}) { 'app' } else { 'browser' }; if ($p) { "$type $($p.PrivateMemorySize64) $([int]($p.CPU * 1000))" } }`
  const rows = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(/\r?\n/).map((r) => r.split(' '))
  const parts = {}
  for (const [type, bytes] of rows) parts[type] = Math.round((parts[type] ?? 0) + bytes / 1e6)
  return { memory: rows.reduce((n, r) => n + r[1] / 1e6, 0) | 0, cpu: rows.reduce((n, r) => n + r[2] / 1000, 0), parts }
}

const minutes = +(process.argv[2] ?? 20)
const data = join(dir, 'data')
mkdirSync(data)
writeFileSync(join(data, 'state.json'), JSON.stringify(state))
const { app, page, pid, errors } = await start(data)
page.setDefaultTimeout(10_000)
const client = await page.context().newCDPSession(page)
const measure = async (minute) => {
  await client.send('HeapProfiler.collectGarbage')
  await sleep(1500)
  const { memory, parts } = usage(pid)
  const { nodes, jsEventListeners } = await client.send('Memory.getDOMCounters')
  const heap = Math.round((await client.send('Runtime.getHeapUsage')).usedSize / 1e6)
  console.log(JSON.stringify({ minute, memory, heap, nodes, listeners: jsEventListeners, renderer: parts.renderer, gpu: parts['gpu-process'], app: parts.app }))
}
/** Things a person does all day. */
const keys = ['Control+Shift+KeyP', 'Control+Shift+KeyK', 'Control+Shift+KeyI', 'Control+Shift+KeyH', 'Control+Comma', 'Control+Shift+KeyJ']
const began = Date.now()
let rounds = 0
for (let minute = 1; minute <= minutes; minute++) {
  while (Date.now() - began < minute * 60_000) {
    for (const key of keys) {
      await page.keyboard.press(key)
      await sleep(250)
      await page.keyboard.press('Escape')
      await sleep(150)
    }
    // A pane that comes and goes, and one that starts again.
    const panes = () => page.locator('.workspace:not(.hidden) .pane').count()
    const had = await panes()
    await page.keyboard.press('Control+Shift+KeyS')
    await until('a pane', async () => (await panes()) === had + 1)
    await sleep(1200)
    await page.keyboard.press('Control+Shift+KeyW')
    await until('it to go', async () => (await panes()) === had)
    await page.keyboard.press('Control+Shift+KeyR')
    await page.keyboard.press('Control+Shift+ArrowRight')
    await sleep(1500)
    rounds++
  }
  if (minute === 1 || minute % 2 === 0) await measure(minute)
}
// Left alone for a while, though the agents go on.
await sleep(45_000)
await measure('calm')
console.log(JSON.stringify({ rounds, errors }))
await app.close()
rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
