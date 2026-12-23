import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentCard, follow, forgetWorktree, listItems, moveCard, retire, sameProject, stamp, workedFor } from '../src/cards.ts'
import type { Card, Pane } from '../src/types.ts'

const pane: Pane = { id: 'p', agentId: 'claude', cwd: 'C:\\x.worktrees\\claude-1', worktree: { path: 'C:\\x.worktrees\\claude-1', branch: 'physarum/claude-1' } }
const card = (id: string, more: Partial<Card> = {}): Card => ({ id, text: id, cwd: 'C:\\x', stage: 'todo', created: 1, ...more })
const stages = (cards: Card[]) => cards.map((c) => c.stage)

test('a card follows its agent', () => {
  let cards = [card('a', { pane, started: 1, stage: 'working' })]
  for (const [event, stage] of [['needs-input', 'waiting'], ['working', 'working'], ['done', 'review'], ['idle', 'review'], ['working', 'working'], ['idle', 'waiting']] as const) {
    cards = follow(cards, 'p', event)
    assert.deepEqual(stages(cards), [stage], event)
  }
  assert.equal(follow(cards, 'other', 'done'), cards)
  const done = [card('a', { pane, started: 1, stage: 'done' })]
  assert.equal(follow(done, 'p', 'working'), done, 'finished cards stay finished')
  const unsent = [card('a', { pane, started: 1, stage: 'waiting', unsent: 'a' })]
  assert.equal(follow(unsent, 'p', 'done'), unsent)
})

test('only the last card given to a pane follows it', () => {
  const cards = [card('new', { pane, started: 2, stage: 'working' }), card('old', { pane, started: 1, stage: 'review' })]
  assert.equal(currentCard(cards, 'p')?.id, 'new')
  assert.deepEqual(stages(follow(cards, 'p', 'needs-input')), ['waiting', 'review'])
})

test('closing an agent keeps it on the card until its worktree is gone', () => {
  const resumed = { ...pane, sessionId: 'later' }
  const closed = retire([card('a', { pane, stage: 'working' }), card('b', { pane, stage: 'review' })], [resumed])
  assert.deepEqual(stages(closed), ['waiting', 'review'])
  assert.equal(closed[0].pane?.sessionId, 'later')
  const gone = forgetWorktree(closed, pane.worktree!.path)
  assert.deepEqual(stages(gone), ['todo', 'review'])
  assert.ok(gone.every((c) => !c.pane))
})

test('cards move between columns and above each other', () => {
  const cards = [card('a'), card('b'), card('c', { stage: 'review', pane })]
  assert.deepEqual(moveCard(cards, 'b', 'todo', 'a').map((c) => c.id), ['b', 'a', 'c'])
  assert.deepEqual(moveCard(cards, 'a', 'done').at(-1)?.stage, 'done')
  assert.equal(moveCard(cards, 'c', 'todo').at(-1)?.pane, undefined, 'back to the start without its agent')
  assert.equal(moveCard(cards, 'a', 'todo', 'a'), cards)
})

test('lists become items and projects match despite spelling', () => {
  assert.deepEqual(listItems('- one\n\n* two\n3. three\n- [ ] four\n[x] five\n2 apples'), ['one', 'two', 'three', 'four', 'five', '2 apples'])
  assert.ok(sameProject('C:\\Work\\App\\', 'c:/work/app'))
  assert.ok(!sameProject('C:\\Work\\App', 'C:\\Work\\App2'))
})

test('history and time worked follow the columns', () => {
  let cards = [card('a', { pane, started: 1, stage: 'working', since: 1000 })]
  const step = (event: Parameters<typeof follow>[2], now: number) => (cards = stamp(cards, follow(cards, 'p', event), now))
  step('needs-input', 4000)
  step('working', 9000)
  assert.equal(workedFor(cards[0], 10_000), 4000, 'waiting does not count')
  step('done', 11_000)
  assert.equal(workedFor(cards[0], 99_000), 5000)
  assert.deepEqual(cards[0].history, [{ at: 4000, stage: 'waiting' }, { at: 9000, stage: 'working' }, { at: 11_000, stage: 'review' }])
  assert.equal(stamp(cards, cards, 1), cards)
})
