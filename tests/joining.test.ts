import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atRest, bothLead, join } from '../src/joining.ts'
import type { SavedState } from '../src/types.ts'

const agent = (id: string, command: string, name = id) => ({ id, name, command, color: '#fff' })
const base = { version: 1, agents: [agent('claude', 'claude')], presets: [], workspaces: [], cards: [], jobs: [], chores: [], roles: [], templates: [], checks: {}, doneMeans: {}, lessons: {}, recentDirs: [] } as unknown as SavedState
const job = (id: string, cwd: string, more = {}) => ({ id, cwd, dir: '', branch: '', worker: 'claude', state: 'working', asks: [], news: [], told: {}, held: [], log: [], level: 'key', atOnce: 1, mayCommit: true, mayEdit: false, time: 0, tokens: 0, ...more })
const card = (id: string, more = {}) => ({ id, text: id, cwd: 'C:\\a', stage: 'todo', created: 1, ...more })
const make = (more: object) => ({ ...base, ...more }) as SavedState

test('a job that was going on is paused, and knows whom to continue', () => {
  const { cards, jobs } = atRest({ cards: [card('t', { stage: 'working', job: 'j' }), card('j', { stage: 'working', job: 'j', lead: true })], job: job('j', 'C:\\a', { asks: [{ id: 'q', kind: 'question', text: '?' }], combined: 'running', away: 5 }) } as never, 'x')
  assert.deepEqual([jobs[0].state, jobs[0].before, jobs[0].why, jobs[0].held, jobs[0].combined, jobs[0].away, jobs[0].asks[0].job], ['paused', 'working', 'closed', ['t'], undefined, undefined, 'j'])
  assert.deepEqual(cards.map((c) => c.stage), ['waiting', 'waiting'])
})

test('two leads for one project cannot be joined', () => {
  const mine = { jobs: [job('a', 'C:\\Game\\')] } as never
  assert.deepEqual(bothLead(mine, { job: job('b', 'c:/game') } as never), ['c:/game'])
  assert.deepEqual(bothLead(mine, { jobs: [job('b', 'C:\\Game 2')] } as never), [])
  // The same job again, after a join that was cut short.
  assert.deepEqual(bothLead(mine, { jobs: [job('a', 'C:\\Game')] } as never), [])
})

test('everything comes along once, and what is here counts', () => {
  const mine = make({ cards: [card('1')], checks: { 'c:\\a': 'npm test' }, recentDirs: ['C:\\a'], templates: [{ id: 't', name: 'Bug', text: 'mine' }] })
  const theirs = make({
    workspaces: [{ id: 'w', name: 'w', cwd: 'C:\\b', tree: null, focused: null, panes: {} }], cards: [card('1', { text: 'other' }), card('2')], jobs: [job('j', 'C:\\b')],
    checks: { 'c:\\a': 'other', 'c:\\b': 'make' }, recentDirs: ['c:\\A', 'C:\\b'], templates: [{ id: 'u', name: 'Bug', text: 'theirs' }, { id: 'v', name: 'New', text: '' }]
  })
  const got = { ...mine, ...join(mine, theirs, 'ww', 'C:\\old', 'C:\\new') }
  assert.deepEqual(got.cards.map((c) => c.text), ['1', '2'])
  assert.deepEqual([got.workspaces.length, got.jobs.length, got.agents.length], [1, 1, 1])
  assert.deepEqual(got.checks, { 'c:\\a': 'npm test', 'c:\\b': 'make' })
  assert.deepEqual(got.recentDirs, ['C:\\a', 'C:\\b'])
  assert.deepEqual(got.templates.map((t) => t.text), ['mine', ''])
  const again = { ...got, ...join(got, theirs, 'ww', 'C:\\old', 'C:\\new') }
  assert.deepEqual(again, got)
})

test('an agent with other flags stays that agent, and files are found in their new place', () => {
  const pane = { id: 'p', agentId: 'claude', cwd: 'C:\\b', filesDir: 'C:\\old\\attachments\\x' }
  const theirs = make({
    agents: [agent('claude', 'claude --model opus', 'Claude')],
    workspaces: [{ id: 'w', name: 'w', cwd: 'C:\\b', tree: null, focused: null, panes: { p: pane } }],
    cards: [card('2', { agentId: 'claude', pane, files: ['C:\\old\\attachments\\x\\a.png', 'C:\\elsewhere\\b.png'] })], jobs: [job('j', 'C:\\b')]
  })
  const got = join(base, theirs, 'ww', 'C:\\old', 'C:\\new')
  assert.deepEqual(got.agents!.map((a) => [a.id, a.name, a.command]), [['claude', 'claude', 'claude'], ['claude-ww', 'Claude (ww)', 'claude --model opus']])
  assert.deepEqual([got.workspaces![0].panes.p.agentId, got.cards![0].agentId, got.cards![0].pane!.agentId, got.jobs![0].worker], Array(4).fill('claude-ww'))
  assert.equal(got.workspaces![0].panes.p.filesDir, 'C:\\new\\attachments\\x')
  assert.deepEqual(got.cards![0].files, ['C:\\new\\attachments\\x\\a.png', 'C:\\elsewhere\\b.png'])
})
