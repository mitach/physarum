import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePlan } from '../src/parsePlan.ts'

test('tasks are found in an answer with other text around them', () => {
  assert.deepEqual(parsePlan('[{"title":" A ","details":"b\\nc"}]'), ['A\nb\nc'])
  assert.deepEqual(parsePlan('I read [src] first.\n```json\n[{"title":"A [x]"},{"title":""},{"nope":1},{"title":"B","details":3}]\n```\nSee [1].'), ['A [x]', 'B'])
  for (const nothing of ['', 'no list', '[1, 2]', '[{"title":', '{}']) assert.deepEqual(parsePlan(nothing), [], nothing)
})
