import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drafted } from '../src/drafting.ts'

const type = (...keys: string[]) => keys.reduce((count, key, i) => drafted(count, key, keys[i - 1] === '\x1b'), 0)

test('text counts until it is sent, cleared or erased', () => {
  assert.equal(type('h', 'i'), 2)
  assert.equal(type('h', 'i', '\r'), 0)
  assert.equal(type('h', 'i', '\x03'), 0)
  assert.equal(type('h', 'i', '\x7f', '\x7f', '\x7f'), 0)
  assert.ok(type('\x1b[200~pasted\r\ntext\x1b[201~') > 0)
  assert.equal(type('\n'), 1)
})

test('shortcuts and arrows are not text', () => {
  assert.equal(type('\x0f', '\x0c', '\x12', '\t', '\x1b[A', '\x1b[Z', '\x1bp'), 0)
})

test('only the second Esc in a row clears', () => {
  assert.equal(type('h', 'i', '\x1b'), 2)
  assert.equal(type('h', 'i', '\x1b', '\x1b'), 0)
  assert.equal(type('h', '\x1b', 'i', '\x1b'), 2)
})
