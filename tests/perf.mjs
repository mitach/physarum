// Measures the release build: node tests/perf.mjs [path to another physarum.exe]
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

if (process.argv[2]) process.env.PHYSARUM_EXE = process.argv[2]
const { start, until } = await import('./harness.mjs')
const dir = mkdtempSync(join(tmpdir(), 'physarum-perf-'))
const project = join(dir, 'project')
mkdirSync(project)
const flood = join(dir, 'flood.mjs')
writeFileSync(flood, `
process.stdin.once('data', () => {
  let n = 0
  const line = '\\x1b[32m+ added\\x1b[0m const value = compute(12345, "some text here") // and a comment\\r\\n'
  const more = () => { while (n < 60000) { n += 50; if (!process.stdout.write(line.repeat(50))) return process.stdout.once('drain', more) } console.log('FLOOD DONE') }
  more()
})
console.log('ready')
`)
const PANES = 8
const ids = Array.from({ length: PANES }, (_, i) => `p${i}`)
const tree = (list, dir = 'row') => (list.length === 1 ? { type: 'leaf', id: list[0] } : { type: 'split', dir, sizes: [0.5, 0.5], children: [tree(list.slice(0, list.length / 2), dir === 'row' ? 'col' : 'row'), tree(list.slice(list.length / 2), dir === 'row' ? 'col' : 'row')] })
const cards = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, text: `Task number ${i}`, cwd: project, stage: ['todo', 'review', 'done'][i % 3], labels: ['bug'], created: i }))
const state = {
  version: 1, presets: [], recentDirs: [], fontSize: 13, board: true, cards,
  agents: [{ id: 'claude', name: 'Claude', command: `node "${flood}"`, color: '#e08a63' }, { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' }],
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

const starts = []
let app, page, pid
for (let i = 0; i < 4; i++) {
  const data = join(dir, 'data')
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'state.json'), JSON.stringify(state))
  const began = Date.now()
  ;({ app, page, pid } = await start(data))
  const paint = await until('the first paint', () => page.evaluate(() => { const p = performance.getEntriesByName('first-contentful-paint')[0]; return p && performance.timeOrigin + p.startTime }))
  // The first start fills caches.
  if (i) starts.push(Math.round(paint - began))
  if (i < 3) await app.close()
}
await sleep(6000)
const calm = usage(pid)
await sleep(10_000)
const later = usage(pid)
await page.evaluate(() => {
  window.frames_ = []
  let last = performance.now()
  const tick = (t) => { window.frames_.push(t - last); last = t; requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
})
const before = Date.now()
await page.keyboard.press('Control+Shift+KeyB')
await page.locator('.broadcast textarea, .broadcast input[type=text], .broadcast input:not([type])').first().fill('go')
await page.keyboard.press('Enter')
await until('the output to end', () => page.evaluate(() => document.querySelectorAll('.pane').length && window.frames_.length > 30 && window.frames_.slice(-15).every((f) => f < 25)), 60_000).catch(() => {})
const flooded = Date.now() - before
const frames = (await page.evaluate(() => window.frames_)).slice(1).toSorted((a, b) => a - b)
// What is left once the garbage is gone.
const client = await page.context().newCDPSession(page)
await client.send('HeapProfiler.collectGarbage')
await sleep(3000)
const after = usage(pid)
const heapMB = Math.round((await client.send('Runtime.getHeapUsage')).usedSize / 1e6)
console.log(JSON.stringify({
  startMs: starts.toSorted((a, b) => a - b)[1], starts, memoryMB: later.memory, idleCpuPercent: +((later.cpu - calm.cpu) * 10).toFixed(2),
  floodMs: flooded, frame95Ms: Math.round(frames[Math.floor(frames.length * 0.95)]), worstFrameMs: Math.round(frames.at(-1)), memoryAfterFloodMB: after.memory, heapMB, calm: later.parts, flooded: after.parts
}))
await app.close()
rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
