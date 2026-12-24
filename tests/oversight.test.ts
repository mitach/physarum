import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrange, vein } from '../src/jobmap.ts'
import { FAILED_NOTE, LEAD_NOTE, PASSED_NOTE, troubles } from '../src/trouble.ts'
import type { Card } from '../src/types.ts'

const t = (task: string, ...needs: string[]) => ({ task, needs })
const MIN = 60_000
const card = (more: Partial<Card>): Card => ({ id: 'a', text: 'x', cwd: 'C:\\p', stage: 'working', created: 0, since: 1000, ...more })
const keys = (c: Card, now = 2000) => troubles(c, now).map((x) => x.key)
const notes = (...list: string[]) => list.map((note, at) => ({ at, note }))

test('the map puts tasks behind what they need', () => {
  const spots = arrange([t('T3', 'T1', 'T2'), t('T1'), t('T2'), t('T4', 'T3', 'gone')])
  assert.deepEqual(Object.fromEntries(spots.map((s) => [s.id, s.col])), { T1: 1, T2: 1, T3: 2, T4: 3 })
  assert.deepEqual(spots.filter((s) => s.col === 1).map((s) => s.row).toSorted(), [-0.5, 0.5])
  assert.equal(new Set(spots.map((s) => `${s.col}/${s.row}`)).size, 4)
  assert.deepEqual(arrange([]), [])
  assert.equal(arrange([t('A', 'B'), t('B', 'A')]).length, 2, 'a loop does not hang it')
  assert.equal(vein(0, 0, 10, 10, 'x'), vein(0, 0, 10, 10, 'x'))
})

test('a task that gets nowhere is noticed, and each sign only once', () => {
  assert.deepEqual(keys(card({})), [])
  assert.deepEqual(keys(card({}), 1000 + 26 * MIN), ['slow1@1000'])
  assert.deepEqual(keys(card({}), 1000 + 49 * MIN), ['slow1@1000'])
  assert.deepEqual(keys(card({}), 1000 + 51 * MIN), ['slow2@1000'])
  assert.deepEqual(keys(card({ stage: 'review' }), 1000 + 99 * MIN), [])
  assert.deepEqual(keys(card({ history: notes(FAILED_NOTE, FAILED_NOTE, PASSED_NOTE, FAILED_NOTE) })), [])
  assert.deepEqual(keys(card({ history: notes(PASSED_NOTE, FAILED_NOTE, FAILED_NOTE, FAILED_NOTE) })), ['fails3'])
  assert.deepEqual(keys(card({ history: notes(LEAD_NOTE, LEAD_NOTE, LEAD_NOTE, LEAD_NOTE, LEAD_NOTE) })), ['talks4'])
})
