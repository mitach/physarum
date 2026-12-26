import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'

// The clipboard itself is on the Rust side.
registerHooks({ resolve: (name, context, next) => (name === './api' ? { url: 'data:text/javascript,export const api = {}', shortCircuit: true } : next(name, context)) })
const { copiedBy } = await import('../src/copying.ts')

const osc = (text: string) => `c;${Buffer.from(text).toString('base64')}`

test('a program can copy text, also with other letters', () => {
  assert.equal(copiedBy(osc('npm test')), 'npm test')
  assert.equal(copiedBy(osc('Здравей 👍\nline two')), 'Здравей 👍\nline two')
  assert.equal(copiedBy(`;${Buffer.from('x').toString('base64')}`), 'x')
})

test('it can neither read nor empty the clipboard', () => {
  for (const data of ['c;?', 'c;', '', 'c', 'c;%%%', osc('x'.repeat(1_000_000))]) assert.equal(copiedBy(data), null)
})
