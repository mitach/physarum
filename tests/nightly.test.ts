import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextTime, ofNight, outcome } from '../src/nightly.ts'
import type { Card, Night } from '../src/types.ts'

const card = (id: string, more: Partial<Card> = {}): Card => ({ id, text: id, cwd: 'C:\\p', stage: 'todo', created: 1, ...more })
const night = (more: Partial<Night> = {}): Night => ({ started: 100, until: 900, cards: ['a'], atOnce: 1, mayCommit: false, failed: [], finished: [], fixed: [], resting: {}, ...more })

test('a stop time is the next time the clock shows it', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime()
  assert.equal(nextTime('07:00', at(24, 23)), at(25, 7))
  assert.equal(nextTime('07:30', at(24, 2)), at(24, 7, 30))
  assert.equal(nextTime('07:00', at(24, 7)), at(25, 7))
  assert.equal(nextTime('00:00', at(31, 23, 59)), at(32, 0))
})

test('a night has its chosen tasks and those started during it', () => {
  const cards = [card('a'), card('b', { started: 150 }), card('c', { started: 50 }), card('d', { started: 500 }), card('e')]
  assert.deepEqual(ofNight(cards, night({ ended: 300 })).map((c) => c.id), ['a', 'b'])
  assert.deepEqual(ofNight(cards, night()).map((c) => c.id), ['a', 'b', 'd'])
})

test('outcomes tell what is left to do', () => {
  const pane = { id: 'p', agentId: 'claude', cwd: 'C:\\p' }
  const check = (state: 'passed' | 'failed') => ({ run: 'r', state, output: '' })
  assert.equal(outcome(card('a'), night(), {}), 'todo')
  assert.equal(outcome(card('a'), night({ failed: ['a'] }), {}), 'you')
  assert.equal(outcome(card('a', { stage: 'waiting', pane }), night(), { p: 'blocked' }), 'blocked')
  assert.equal(outcome(card('a', { stage: 'waiting', pane }), night({ ended: 5 }), { p: 'blocked' }), 'you')
  assert.equal(outcome(card('a', { stage: 'waiting', pane }), night(), { p: 'needs-input' }), 'you')
  assert.equal(outcome(card('a', { stage: 'review', check: check('failed') }), night(), {}), 'you')
  assert.equal(outcome(card('a', { stage: 'review', check: check('passed') }), night(), {}), 'ready')
  assert.equal(outcome(card('a', { stage: 'done' }), night(), {}), 'done')
})
