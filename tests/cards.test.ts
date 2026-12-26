import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attempt, byPriority, currentCard, follow, forgetWorktree, listItems, matches, moveCard, nextCard, parseLabels, promptFor, uniqueProjects, retire, sameProject, stamp, workedFor } from '../src/cards.ts'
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
  assert.deepEqual(stages(follow([{ ...unsent[0], stage: 'working' }], 'p', 'done')), ['review'], 'once it works, it can finish')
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

test('cards are found, ordered and described by their details', () => {
  const bug = card('Fix login', { labels: ['bug', 'web-ui'], model: 'opus' })
  for (const [query, found] of [['', true], ['LOGIN fix', true], ['#bug', true], ['#web opus', true], ['#login', false], ['codex', true], ['nope', false]] as const) {
    assert.equal(matches(bug, query, 'Codex'), found, query)
  }
  assert.deepEqual(byPriority([card('low', { priority: 'low' }), card('a'), card('high', { priority: 'high' }), card('b')]).map((c) => c.id), ['high', 'a', 'b', 'low'])
  assert.deepEqual(parseLabels(' Bug, #web ui,,bug '), ['bug', 'web-ui'])
  assert.equal(promptFor(card('a')), 'a')
  assert.equal(promptFor(card('a', { files: ['C:\\f\\x.png'] })), 'a\n\nAttached files:\n- C:\\f\\x.png')
  assert.deepEqual(uniqueProjects(['C:\\a', 'C:\\b', 'c:\\A\\']), ['C:\\a', 'C:\\b'])
})

test('queues follow priority and end with their agent', () => {
  const cards = [card('a', { after: 'p' }), card('b', { after: 'p', priority: 'high' }), card('c', { after: 'q' }), card('d', { after: 'p', stage: 'done', priority: 'high' })]
  assert.equal(nextCard(cards, 'p')?.id, 'b')
  assert.equal(nextCard(cards, 'none'), undefined)
  assert.equal(moveCard(cards, 'a', 'done').at(-1)?.after, undefined)
  assert.equal(moveCard(cards, 'a', 'todo').at(-1)?.after, 'p')
  assert.deepEqual(retire(cards, [pane]).map((c) => c.after), [undefined, undefined, 'q', undefined])
})

test('attempts are numbered in the order they were made', () => {
  const cards = [card('b', { group: 'g', created: 2 }), card('a', { group: 'g' }), card('c')]
  assert.deepEqual(cards.map((c) => attempt(cards, c)), ['attempt 2 of 2', 'attempt 1 of 2', undefined])
})
