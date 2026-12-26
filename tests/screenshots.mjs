// Takes the pictures for the README: node tests/screenshots.mjs <folder>
import { nextDue } from '../src/chores.ts'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { chat, webApp } from './demo-pages.mjs'
import { start } from './harness.mjs'

const out = resolve(process.argv[2] ?? 'assets/screenshots')
const theme = process.argv[3]
mkdirSync(out, { recursive: true })
const dir = mkdtempSync(join(tmpdir(), 'physarum-demo-'))
const project = join(dir, 'acme-web')
mkdirSync(join(project, 'src'), { recursive: true })
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' })
git(project, 'init', '-qb', 'main')
for (const [k, v] of [['user.name', 'Demo'], ['user.email', 'demo@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(project, 'config', k, v)
writeFileSync(join(project, 'src/dates.ts'), `export function toDay(d: Date): string {\n  return d.toISOString().slice(0, 10)\n}\n\nexport const isToday = (d: Date) => toDay(d) === toDay(new Date())\n`)
git(project, 'add', '-A')
git(project, 'commit', '-qm', 'Start')
const tree = join(`${project}.worktrees`, 'claude-2')
git(project, 'worktree', 'add', '-qb', 'physarum/claude-2', tree)
writeFileSync(join(tree, 'src/dates.ts'), `const pad = (n: number) => String(n).padStart(2, '0')\n\n/** The day where the user is, not in UTC. */\nexport function toDay(d: Date): string {\n  return \`\${d.getFullYear()}-\${pad(d.getMonth() + 1)}-\${pad(d.getDate())}\`\n}\n\nexport const isToday = (d: Date) => toDay(d) === toDay(new Date())\n`)
writeFileSync(join(tree, 'src/dates.test.ts'), `import { toDay } from './dates'\n\ntest('uses the local day', () => {\n  expect(toDay(new Date(2026, 0, 1))).toBe('2026-01-01')\n})\n`)
git(tree, 'add', '-A')
git(tree, 'commit', '-qm', 'Use the local day in the date picker')

// Named so that the app treats them as Claude and Codex.
const bin = join(dir, 'bin')
mkdirSync(bin)
copyFileSync(resolve(import.meta.dirname, 'demo-agent.mjs'), join(bin, 'agent.mjs'))
for (const name of ['claude', 'codex']) writeFileSync(join(bin, `${name}.cmd`), '@ECHO off\r\nSET "_prog=node"\r\n"%_prog%"  "%dp0%\\agent.mjs" %*\r\n')
const run = (name, scene) => `"${join(bin, `${name}.cmd`)}" --scene=${scene}`
const now = Date.now()
const min = 60_000
const agents = [
  { id: 'claude', name: 'Claude', command: run('claude', 0), color: '#e08a63' },
  { id: 'codex', name: 'Codex', command: run('codex', 2), color: '#63b3a4' },
  { id: 'shell', name: 'Shell', command: '', color: '#8b9bb4' },
  { id: 'fix', name: 'Claude', command: run('claude', 1), color: '#e08a63' },
  { id: 'dev', name: 'Dev server', command: `node "${join(bin, 'agent.mjs')}" --scene=3`, color: '#8b9bb4' }
]
const pane = (id, agentId, more = {}) => ({ id, agentId, cwd: project, ...more })
const panes = { p1: pane('p1', 'claude', { title: 'API limits' }), p2: pane('p2', 'fix', { title: 'Date bug', cwd: tree, worktree: { path: tree, branch: 'physarum/claude-2' } }), p3: pane('p3', 'codex', { title: 'Migration' }), p4: pane('p4', 'dev') }
const leaf = (id) => ({ type: 'leaf', id })
const split = (dir, children, sizes) => ({ type: 'split', dir, children, sizes })
const card = (id, text, stage, more = {}) => ({ id, text, cwd: project, stage, created: now, ...more })
const cards = [
  card('c1', 'Add team workspaces', 'todo', { priority: 'high', labels: ['feature', 'billing'] }),
  card('c2', 'Speed up the search page', 'todo', { labels: ['performance'] }),
  card('c3', 'Dark mode for emails', 'todo', { priority: 'low', labels: ['design'], agentId: 'codex' }),
  card('c4', 'Add rate limiting to the public API', 'working', { pane: panes.p1, labels: ['api'], started: now - 12 * min, since: now - 12 * min, tokens: { input: 48200, output: 9100, cached: 310000 } }),
  card('c5', 'Write the migration for team workspaces', 'waiting', { pane: panes.p3, labels: ['database'], started: now - 6 * min, worked: 5 * min }),
  card('c6', 'The date picker is off by one day in Sydney', 'review', { pane: panes.p2, priority: 'high', labels: ['bug'], started: now - 30 * min, worked: 9 * min, check: { state: 'passed', output: '24 passed' }, said: 'Fixed, with tests for Sydney, London and Honolulu.', tokens: { input: 21400, output: 5200, cached: 98000 } }),
  card('c7', 'Upgrade to Node 24', 'done', { worked: 14 * min, labels: ['chore'] }),
  card('c8', 'Cache avatars for a day', 'done', { worked: 4 * min, labels: ['performance'] })
]
const step = (task, text, stage, needs = [], more = {}) => card(`j${task}`, `${text}\nDetails`, stage, { job: 'job', task, role: { T1: 'architect', T3: 'designer', T5: 'tester' }[task] ?? 'builder', needs, worked: 7 * min, ...more })
const jobCards = [
  card('job', 'Let teams share a workspace', 'working', { lead: true, pane: pane('lead', 'claude'), started: now - 40 * min }),
  step('T1', 'Add workspaces to the database', 'done', [], { tokens: { input: 31000, output: 6000, cached: 0 } }),
  step('T2', 'API for creating and joining workspaces', 'done', ['T1']),
  step('T3', 'Workspace switcher in the header', 'review', ['T2']),
  step('T4', 'Invite people by email', 'todo', ['T2']),
  step('T5', 'Test the whole flow in a browser', 'todo', ['T3', 'T4'])
]
const job = {
  id: 'job', cwd: project, dir: project, branch: 'physarum/job-1', worker: 'claude', state: 'paused', before: 'working', why: 'you', done: 'It has tests.', held: [], news: [], told: {},
  notes: [{ by: 'T1', text: 'Every table has a workspace_id now. Use the helper inWorkspace() for queries.' }], mail: [],
  level: 'key', atOnce: 3, mayCommit: true, mayEdit: true, time: 38 * min, tokens: 214000,
  asks: [{ id: 'a1', kind: 'question', text: 'Should someone who leaves a workspace keep access to files they created there?' }],
  log: [[40, 'Started'], [38, 'Proposed a plan with 5 tasks'], [36, 'You approved a plan with 5 tasks'], [24, 'Accepted T1: Clean migration, and it can be undone'], [11, 'Accepted T2: Permissions are checked on every route'], [2, 'Asked you: Should someone who leaves...']].map(([ago, text]) => ({ at: now - ago * min, text, by: /^You/.test(text) ? 'you' : /^Accepted/.test(text) ? 'lead' : undefined }))
}
const planned = [
  ['T1', 'Add workspaces to the database', 'architect', [], 'opus'], ['T2', 'API for creating and joining workspaces', 'builder', ['T1']],
  ['T3', 'Workspace switcher in the header', 'designer', ['T2']], ['T4', 'Invite people by email', 'builder', ['T2']], ['T5', 'Test the whole flow in a browser', 'tester', ['T3', 'T4'], 'haiku']
].map(([id, title, role, after, model]) => ({ id, title, role, after, model, details: '', files: [] }))
const data = join(dir, 'data')
// Invented logs, so that a picture never shows what someone really used.
const claude = join(dir, 'claude')
mkdirSync(join(claude, 'projects/demo'), { recursive: true })
writeFileSync(join(claude, 'projects/demo/log.jsonl'), Array.from({ length: 30 }, (_, day) =>
  [['acme-web', 'claude-opus-5-6', 9], ['docs', 'claude-haiku-5-5', 2], ['mobile-app', 'claude-sonnet-5-6', 5]].map(([name, model, size], i) => {
    const weekend = [0, 6].includes(new Date(now - day * 1440 * min).getDay())
    const tokens = Math.round(size * (weekend ? 6000 : 30000) * (1 + Math.sin(day * 1.7 + i * 2) * 0.6))
    return JSON.stringify({ type: 'assistant', timestamp: new Date(now - day * 1440 * min - i * min).toISOString(), cwd: join(dir, name), message: { id: `${day}-${i}`, model, usage: { input_tokens: tokens, output_tokens: Math.round(tokens / 5), cache_read_input_tokens: tokens * 11 } } })
  })
).flat().join('\n'))
// Work of the last day, for the report.
const commits = (cwd, list) => {
  for (const [ago, subject, lines] of list) {
    const date = new Date(now - ago * 60 * min).toISOString()
    writeFileSync(join(cwd, `${subject.replace(/\W+/g, '-')}.ts`), 'line\n'.repeat(lines))
    git(cwd, 'add', '-A')
    execFileSync('git', ['-C', cwd, 'commit', '-qm', subject], { env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } })
  }
}
const repo = (name) => {
  const cwd = join(dir, name)
  mkdirSync(cwd)
  git(cwd, 'init', '-qb', 'main')
  for (const [k, v] of [['user.name', 'Demo'], ['user.email', 'demo@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(cwd, 'config', k, v)
  return cwd
}
const mobile = repo('mobile-app')
const docs = repo('docs')
const reported = () => {
  commits(project, [[13, 'Cache avatars for a day', 18], [10.5, 'Upgrade to Node 24', 64]])
  commits(mobile, [[21, 'Remember the last open tab', 42], [15, 'Swipe to archive', 118], [14.2, 'Test swiping on small screens', 57], [6, 'Fix the crash without a network', 23]])
  commits(docs, [[4, 'Explain team workspaces', 96]])
}
const seed = (more) => {
  rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  mkdirSync(data)
  const layout = split('row', [split('col', [leaf('p1'), leaf('p3')], [0.55, 0.45]), split('col', [leaf('p2'), leaf('p4')], [0.55, 0.45])], [0.5, 0.5])
  writeFileSync(join(data, 'state.json'), JSON.stringify({
    version: 1, agents, presets: [], recentDirs: [project], fontSize: 13, board: true, cards, ...(theme ? { theme } : {}),
    checks: { [project.toLowerCase()]: 'npm test' },
    workspaces: [{ id: 'w1', name: 'acme-web', cwd: project, panes, tree: layout, focused: 'p1' }, { id: 'w2', name: 'docs', cwd: project, panes: { q1: pane('q1', 'claude') }, tree: leaf('q1'), focused: 'q1' }], activeId: 'w1', ...more
  }))
}
const server = createServer((_, r) => r.setHeader('content-type', 'text/html; charset=utf-8').end(webApp))
await new Promise((done) => server.once('error', () => server.listen(0, '127.0.0.1')).once('listening', done).listen(4173, '127.0.0.1'))
const site = `http://localhost:${server.address().port}/`
const shots = {
  welcome: [{ workspaces: [], activeId: null, cards: [] }, async () => {}],
  main: [{}, async () => {}],
  board: [{}, (page) => page.keyboard.press('Control+Shift+KeyJ')],
  review: [{}, async (page) => { await page.getByRole('button', { name: 'Review', exact: true }).first().click(); await page.locator('.diff').getByText('dates.ts').first().waitFor() }],
  palette: [{}, (page) => page.keyboard.press('Control+Shift+KeyP')],
  settings: [{}, (page) => page.keyboard.press('Control+Comma')],
  lead: [{}, (page) => page.keyboard.press('Control+Shift+KeyH')],
  task: [{}, (page) => page.keyboard.press('Control+Shift+KeyK')],
  launcher: [{}, (page) => page.keyboard.press('Control+Shift+KeyT')],
  shortcuts: [{}, (page) => page.keyboard.press('Control+Shift+Slash')],
  worktrees: [{}, (page) => page.keyboard.press('Control+Shift+KeyM')],
  night: [{}, (page) => page.keyboard.press('Control+Shift+KeyU')],
  menu: [{}, (page) => page.getByLabel('Main menu').click()],
  'pane-menu': [{}, (page) => page.locator('.pane > header').first().click({ button: 'right' })],
  team: [{}, async (page) => {
    await page.keyboard.press('Control+Shift+KeyH')
    await page.getByText('Limits, model and team').click()
  await page.getByRole('button', { name: 'Edit the team' }).click()
  }],
  plan: [{ cards: [...cards, jobCards[0]], job: { ...job, state: 'planning', asks: [{ id: 'p', kind: 'plan', text: 'First the database and the API, then the screens. Invites can be built next to the switcher. A tester goes through it all at the end.', tasks: planned }] } }, (page) => page.keyboard.press('Control+Shift+KeyH')],
  inbox: [{ cards: [...cards, ...jobCards], job }, (page) => page.keyboard.press('Control+Shift+KeyI')],
  report: [{ cards: [
    card('r1', 'Swipe to archive', 'done', { cwd: mobile, since: now - 14 * 60 * min, worked: 31 * min, said: 'Swiping a message to the left archives it, with an undo for five seconds. Tested on small and large screens.' }),
    card('r2', 'The app crashes without a network', 'done', { cwd: mobile, since: now - 6 * 60 * min, worked: 12 * min, said: 'The start screen no longer waits for the server.' }),
    ...cards.map((c) => (c.id === 'c8' ? { ...c, since: now - 13 * 60 * min, said: 'Avatars load from the cache for a day, and at once after a change.' } : c.id === 'c7' ? { ...c, since: now - 10.5 * 60 * min } : c))
  ] }, async (page) => {
    reported()
    await page.getByRole('navigation', { name: 'Main' }).getByLabel('Report').click()
    await page.locator('.project-report').first().waitFor()
  }],
  chores: [{ chores: [['Update the packages', 'week', true, 3], ['Look for bugs in recent changes', 'workday', true, 1], ['Check the documentation against the code', 'month', false, 8]].map(([text, every, start, days], i) => ({ id: `k${i}`, cwd: project, text, every, time: '08:00', start, mayCommit: true, on: i < 2, next: nextDue(every, '08:00', now), last: days < 7 ? nextDue(every, '08:00', now - 8 * 1440 * min) : undefined })) }, async (page) => {
    await page.getByLabel('Main menu').click()
    await page.getByRole('menuitem', { name: 'Chores' }).click()
  }],
  usage: [{}, async (page) => {
    await page.keyboard.press('Control+Shift+KeyP')
    await page.getByLabel('Search commands').fill('usage')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '30 days' }).click()
    await page.locator('.plot > button').nth(21).hover()
  }],
  browser: [{ workspaces: [{ id: 'w1', name: 'acme-web', cwd: project, panes: { p1: panes.p1, b1: pane('b1', 'browser', { url: site }) }, tree: split('row', [leaf('p1'), leaf('b1')], [0.5, 0.5]), focused: 'p1' }], board: false }, async () => {}, true],
  job: [{ cards: [...cards, ...jobCards], job }, (page) => page.keyboard.press('Control+Shift+KeyH')]
}
// Several leads, one for each project.
const lone = (id, cwd, goal, state, tasks, more = {}) => ({
  cards: [card(id, goal, 'working', { cwd, job: id, lead: true, pane: { ...pane(`${id}-lead`, 'claude'), cwd }, started: now - 60 * min }), ...tasks.map(([title, stage, role], i) => card(`${id}-${i}`, title, stage, { cwd, job: id, task: `T${i + 1}`, role, needs: i ? [`T${i}`] : [] }))],
  job: { ...job, id, cwd, dir: cwd, state, before: undefined, why: undefined, asks: [], notes: [], log: [{ at: now, text: 'Started' }], time: 21 * min, tokens: 90000, ...more }
})
const second = lone('job2', mobile, 'Offline mode for the whole app', 'paused', [['Keep messages on the phone', 'done', 'architect'], ['Send what was written offline', 'done', 'builder'], ['Show what is not sent yet', 'todo', 'designer']], { before: 'working', why: 'you' })
const third = lone('job3', docs, 'Rewrite the guide for new users', 'ready', [['New outline', 'done', 'architect'], ['Write the first steps', 'done', 'writer']])
const several = { cards: [...cards, ...jobCards, ...second.cards, ...third.cards], jobs: [job, second.job, third.job], leadsAtOnce: 4 }
shots.leads = [several, (page) => page.keyboard.press('Control+Shift+KeyH')]
shots['leads-main'] = [several, async () => {}]
shots['leads-new'] = [several, async (page) => { await page.keyboard.press('Control+Shift+KeyH'); await page.getByRole('button', { name: 'New lead' }).click() }]
shots['leads-inbox'] = [several, (page) => page.keyboard.press('Control+Shift+KeyI')]
const only = process.argv[4]?.split(',')
let app
try {
  let seeded
  for (const [name, [state, act, whole]] of Object.entries(shots)) {
    if (only && !only.includes(name)) continue
    const key = JSON.stringify(state)
    if (key !== seeded || !app) {
      await app?.app.close()
      seed(state)
      app = await start(data, { CLAUDE_CONFIG_DIR: claude })
      seeded = key
      await app.page.waitForTimeout(name === 'welcome' ? 2500 : 5500)
    }
    const { page } = app
    page.setDefaultTimeout(6000)
    // A size such as 900x600 as the fifth argument.
    const [width, height] = (process.argv[5] ?? '').split('x').map(Number)
    if (height) await page.setViewportSize({ width, height })
    await act(page)
    await page.waitForTimeout(450)
    if (whole) execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'window.ps1'), '-ProcId', app.pid, '-Out', join(out, `${name}.png`)])
    else await page.screenshot({ path: join(out, `${name}.png`) })
    for (let i = 0; i < 3 && (await page.locator('dialog, .board.full, .menu').count()); i++) await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
  }
  if (!only || only.includes('phone')) {
    const edge = await chromium.launch({ channel: 'msedge' })
    const page = await edge.newPage({ viewport: { width: 1500, height: 920 } })
    await page.setContent(chat)
    await page.screenshot({ path: join(out, 'phone.png') })
    await edge.close()
  }
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await app?.app.close().catch(() => {})
  server.closeAllConnections()
  server.close()
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  } catch (e) {
    console.error(e.message)
  }
}
