import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextDue, saysNothing } from '../src/chores.ts'

const at = (...parts: [number, number, number, number, number]) => new Date(...parts).getTime()

test('chores follow the calendar', () => {
  const thursday = at(2026, 0, 1, 9, 0)
  assert.equal(nextDue('day', '09:00', thursday), at(2026, 0, 2, 9, 0), 'the same minute is over')
  assert.equal(nextDue('day', '09:01', thursday), at(2026, 0, 1, 9, 1))
  assert.equal(nextDue('workday', '08:00', at(2026, 0, 2, 9, 0)), at(2026, 0, 5, 8, 0))
  assert.equal(nextDue('week', '08:00', thursday), at(2026, 0, 5, 8, 0))
  assert.equal(nextDue('month', '08:00', thursday), at(2026, 1, 1, 8, 0))
})

test('a time that a day skips comes back the day after', () => {
  let due = at(2026, 2, 26, 2, 30)
  // Over the change to summer time, wherever this runs.
  for (let i = 0; i < 5; i++) due = nextDue('day', '02:30', due)
  assert.deepEqual([new Date(due).getDate(), new Date(due).getHours(), new Date(due).getMinutes()], [31, 2, 30])
})

test('only an answer that begins so means there was nothing to do', () => {
  assert.deepEqual(['Nothing to do.', '**Nothing to do** here', 'I found a bug, nothing to do about it', '', undefined].map(saysNothing), [true, true, false, false, false])
})
