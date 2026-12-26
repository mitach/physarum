import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const empty = 'data:text/javascript,export const api = {}; export const useStore = {}'
registerHooks({ resolve: (name, context, next) => (name === './api' || name === './store' ? { url: empty, shortCircuit: true } : next(/^\.\/\w+$/.test(name) ? `${name}.ts` : name, context)) })
const { byProject, gigabytes, isShort, mustWait, startedAgent } = await import('../src/memory.ts')

const GB = 1024 ** 3
const state = (free: number, keepFree = 1) => ({ memory: { free: free * GB, total: 16 * GB }, keepFree })

test('agents wait while memory is short, except for the only one', () => {
  assert.equal(isShort(state(0.8)), true)
  assert.equal(isShort(state(1.2)), false)
  assert.equal(mustWait(state(0.8), 2), true)
  assert.equal(mustWait(state(0.8), 0), false)
  assert.equal(mustWait(state(0.8, 0), 2), false)
  assert.equal(mustWait({ memory: null, keepFree: 1 }, 2), false)
})

test('with little to spare, the next one waits until the last has taken its share', () => {
  startedAgent()
  const now = Date.now()
  assert.equal(mustWait(state(2), 1, now + 5000), true)
  assert.equal(mustWait(state(2), 1, now + 16_000), false)
  assert.equal(mustWait(state(9), 1, now + 5000), false)
})

test('panes count for their project, also in worktrees', () => {
  const pane = (id: string, cwd: string) => ({ id, cwd, agentId: 'claude' })
  const workspaces = [{ panes: { a: pane('a', 'C:\\game'), b: pane('b', 'C:\\game.worktrees\\t1') } }, { panes: { c: pane('c', 'C:\\ww') } }] as never
  assert.deepEqual(byProject({ workspaces }, { 'a:0': GB, 'b:2': GB, 'c:0': 3 * GB, 'gone:0': 1 }), [{ project: 'C:\\ww', bytes: 3 * GB, panes: 1 }, { project: 'C:\\game', bytes: 2 * GB, panes: 2 }])
  assert.equal(gigabytes(2.34 * GB), '2.3 GB')
  assert.equal(gigabytes(300 * 1024 ** 2), '300 MB')
})
