import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buttonsFor, choiceOf, commandIn, describe, plain, quietHours, whenToTell } from '../src/phonetext.ts'
import type { Question } from '../src/types.ts'

const q = (tool: string, input: Record<string, unknown>): Question => ({ id: 1, tool, input })
const labels = (question: Question) => buttonsFor(question, 'k').flat().map(([label]) => label)

test('hidden characters are spelled out', () => {
  assert.equal(plain('a\u200bb\u202ec\u001b[2J\ttab\nline \u{e0041} ж 日本 👍'), 'a\\u{200b}b\\u{202e}c\\u{1b}[2J\ttab\nline \\u{e0041} ж 日本 👍')
  assert.equal(plain('one\rtwo'), 'one\\u{d}two')
})

test('everything a question would do is shown', () => {
  assert.equal(describe(q('Bash', { command: 'ls', description: 'harmless' })).text, 'Run this command:\n\nls')
  assert.match(describe(q('Bash', { command: 'ls', dangerouslyDisableSandbox: true })).text, /dangerouslyDisableSandbox/)
  assert.match(describe(q('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y', replace_all: true })).text, /a\.ts, everywhere.*x[^]*to:[^]*y/s)
  assert.match(describe(q('mcp__db__drop', { table: 'users' })).text, /mcp__db__drop[^]*users/)
})

test('what cannot be shown whole cannot be allowed', () => {
  assert.deepEqual(labels(q('Bash', { command: 'ls' })), ['Allow once', 'Deny', 'Allow, then auto mode', 'Show screen'])
  assert.deepEqual(labels(q('ExitPlanMode', { plan: 'a' })), ['Allow once', 'Deny', 'Show screen'])
  assert.deepEqual(labels(q('Write', { file_path: 'a', content: 'x'.repeat(4000) })), ['Deny', 'Show screen'])
  assert.deepEqual(labels(q('AskUserQuestion', { questions: [{ question: 'a', options: [{ label: 'b' }] }, { question: 'c', options: [] }] })), ['Show screen'])
  for (const [, data] of buttonsFor(q('Bash', { command: 'x' }), '0123456789abc').flat()) assert.ok(data.length <= 64)
})

test('only a single plain choice gets buttons', () => {
  const ask = (more: object) => q('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }, { label: 'B' }], ...more }] })
  assert.deepEqual(choiceOf(ask({})), { question: 'Which?', options: ['A', 'B'] })
  assert.equal(choiceOf(ask({ multiSelect: true })), null)
  assert.equal(choiceOf(ask({ options: 'x' })), null)
  assert.equal(choiceOf(q('Bash', { questions: [] })), null)
})

test('the phone is left alone while someone is at the PC', () => {
  const at = 1_000_000
  const when = (kind: string, after: number, idle: number, away = true) => whenToTell(kind, at, at + after * 1000, idle, away)
  assert.equal(when('finished', 0, 0, false), 'now')
  assert.equal(when('waiting', 10, 10), 'later')
  assert.equal(when('waiting', 600, 119), 'later')
  assert.equal(when('waiting', 600, 120), 'now')
  assert.equal(when('finished', 125, 125), 'now')
  assert.equal(when('finished', 30, 10), 'later')
  assert.equal(when('finished', 300, 120), 'never', 'someone was here well after it finished')
})

test('commands are understood with what follows them', () => {
  assert.deepEqual(commandIn('/new Fix the login\nIt fails'), ['new', 'Fix the login\nIt fails'])
  assert.deepEqual(commandIn('/New@my_bot  Fix'), ['new', 'Fix'])
  assert.deepEqual(commandIn('/inbox'), ['inbox', ''])
  assert.equal(commandIn('hello /new'), null)
  assert.equal(commandIn('/usr/bin'), null)
})

test('quiet takes hours, or off', () => {
  assert.deepEqual(['', '2', '1,5', '3h', '8 hours', 'off', '0'].map(quietHours), [1, 2, 1.5, 3, 8, 0, 0])
  assert.deepEqual(['25', 'tomorrow', '-1'].map(quietHours), [null, null, null])
})
