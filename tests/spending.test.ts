import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byDay, modelName, projectOf, roundUp, shares, since, sum, type Used } from '../src/spending.ts'

const now = new Date(2026, 5, 10, 15).getTime()
const row = (at: Date, input: number, more = {}): Used => ({ time: at.toISOString().slice(0, 15), cwd: 'C:\\a', model: 'claude-opus-5-6', tokens: { input, output: 1, cached: 9 }, ...more })

test('days are local ones, with empty days between', () => {
  const days = byDay([row(new Date(2026, 5, 10, 0, 5), 10), row(new Date(2026, 5, 9, 23, 55), 20), row(new Date(2026, 5, 1), 99)], 3, now)
  assert.deepEqual(days.map((d) => [d.date.getDate(), d.total, d.cached]), [[8, 0, 0], [9, 21, 9], [10, 11, 9]])
})

test('only what falls in the time counts', () => {
  assert.equal(sum(since([row(new Date(2026, 5, 10, 14), 10), row(new Date(2026, 5, 10, 9), 10)], now - 5 * 3600_000)), 11)
})

test('a worktree counts for its project, and small shares are put together', () => {
  assert.equal(projectOf('D:\\code\\shop.worktrees\\claude-2\\src'), 'D:\\code\\shop')
  const at = new Date(now)
  const list = shares([row(at, 5), row(at, 5, { cwd: 'c:\\A' }), ...['b', 'c', 'd'].map((cwd, i) => row(at, i, { cwd }))], (u) => u.cwd, (c) => c, 3)
  assert.deepEqual(list.map((s) => [s.name, s.total]), [['C:\\a', 12], ['d', 3], ['2 others', 3]])
})

test('models and axis tops read well', () => {
  assert.deepEqual(['claude-opus-5-6', 'claude-haiku-5-5-20260101', 'claude-fable-5', 'other', ''].map(modelName), ['Opus 5.6', 'Haiku 5.5', 'Fable 5', 'other', 'Unknown'])
  assert.deepEqual([0, 7, 1000, 1001, 330_000].map(roundUp), [1000, 8, 1000, 2000, 400_000])
})
