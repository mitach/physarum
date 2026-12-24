import assert from 'node:assert/strict'
import { test } from 'node:test'
import { highlight } from '../src/highlight.ts'

const kinds = (line: string, path = 'a.ts') => highlight(line, path).filter(([k]) => k).map(([k, t]) => `${k}:${t}`)

test('no text is ever lost or added', () => {
  for (const line of ['', '  const a = "b" // c', 'x = \'it\\\'s\' # note', '`open', '/* a */ b(1.5e3)', '"unclosed', 'été.forEach(x => x)', '<!-- hi --> <b>']) {
    for (const path of ['a.ts', 'a.py', 'a.md']) assert.equal(highlight(line, path).map((t) => t[1]).join(''), line)
  }
})
test('code is split by what it is', () => {
  assert.deepEqual(kinds('const n = add(12, "a // b") // sum'), ['word:const', 'call:add', 'number:12', 'text:"a // b"', 'note:// sum'])
  assert.deepEqual(kinds('return this.x'), ['word:return', 'word:this'])
})
test('# begins a comment only where it does', () => {
  assert.deepEqual(kinds('x = 1 # one', 'a.py'), ['number:1', 'note: # one'])
  assert.deepEqual(kinds('x = "a # b"', 'a.py'), ['text:"a # b"'])
  assert.deepEqual(kinds('this.# x', 'a.ts'), ['word:this'])
})
test('plain and huge lines are left alone', () => {
  assert.deepEqual(kinds('if this then "that"', 'notes.md'), [])
  assert.deepEqual(kinds(`const a = "${'x'.repeat(600)}"`), [])
})
