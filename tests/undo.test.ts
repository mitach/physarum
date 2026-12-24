import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Card, Pane } from '../src/types.ts'
import { putBack, rejoin } from '../src/undo.ts'

const card = (id: string, more: Partial<Card> = {}): Card => ({ id, text: id, cwd: 'C:\\a', stage: 'todo', created: 0, ...more })
const pane = (id: string, cwd = 'C:\\a'): Pane => ({ id, agentId: 'claude', cwd })
const names = (cards: Card[]) => cards.map((c) => c.id).join('')

test('deleted cards come back where they were', () => {
  const before = [...'abcde'].map((id) => card(id))
  assert.equal(names(putBack([card('b'), card('d')], before, ['a', 'c', 'e'])), 'abcde')
  assert.equal(names(putBack([card('d'), card('x'), card('b')], before, ['a', 'c', 'e'])), 'adexbc', 'others were moved or added')
  assert.equal(names(putBack([], before, ['c'])), 'c')
  assert.equal(names(putBack(before, before, ['c'])), 'abcde', 'never twice')
})

test('cards find their agents again', () => {
  const before = [card('a', { stage: 'working', pane: pane('p') }), card('b', { after: 'p' }), card('c', { stage: 'review', pane: pane('p') }), card('d', { stage: 'working', pane: pane('q') })]
  const back = pane('p', 'C:\\new')
  const now = [card('a'), card('b'), card('c', { stage: 'review' }), card('d', { stage: 'waiting', pane: pane('q') })]
  const [a, b, c, d] = rejoin(now, before, [back])
  assert.deepEqual([a.stage, a.pane?.cwd], ['waiting', 'C:\\new'], 'nothing runs yet')
  assert.equal(b.after, 'p')
  assert.deepEqual([c.stage, c.pane?.cwd], ['review', 'C:\\new'])
  assert.equal(d, now[3])
})

test('cards that moved on are left alone', () => {
  const before = [card('a', { stage: 'working', pane: pane('p') }), card('b', { after: 'p' }), card('c', { stage: 'working', pane: pane('p') })]
  const now = [card('a', { stage: 'working', pane: pane('other') }), card('b', { stage: 'working', pane: pane('other') }), card('c', { stage: 'done' })]
  assert.deepEqual(rejoin(now, before, [pane('p')]), now)
})
