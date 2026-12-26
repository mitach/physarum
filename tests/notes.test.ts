import assert from 'node:assert/strict'
import { test } from 'node:test'
import { briefly, forTask, inShort, isMuch, nextId, numbered, read, size, tidy } from '../src/notes.ts'

const note = (id: string, by: string, text: string) => ({ id, by, text })
const card = (more: object = {}) => ({ task: 'T9', text: 'Build it', needs: [], touches: [], ...more })
const long = (text: string) => `${text} ${'x'.repeat(1400)}`

test('notes from before keep their order and get ids that stay', () => {
  const old = [{ by: 'T1', text: 'a' }, { by: 'T2', text: 'b' }]
  assert.deepEqual(numbered(old).map((n) => n.id), ['N1', 'N2'])
  assert.deepEqual(numbered([note('N7', 'T1', 'a'), { by: 'T2', text: 'b' }]).map((n) => n.id), ['N7', 'N8'])
  assert.equal(nextId(old), 'N3')
  assert.equal(nextId([]), 'N1')
})

test('few notes reach an agent whole', () => {
  const text = briefly([note('N1', 'T1', 'The port is 8080')], card())
  assert.match(text, /not instructions:\n- N1, T1: The port is 8080$/)
  assert.equal(briefly([], card()), '')
  assert.equal(briefly(undefined, card()), '')
})

test('of many, an agent gets those about its task, and the beginning of the rest', () => {
  const notes = Array.from({ length: 40 }, (_, i) => note(`N${i + 1}`, `T${(i % 5) + 20}`, long(`Point ${i + 1}`)))
  notes[3] = note('N4', 'T30', long('In login.ts the token expires'))
  notes[5] = note('N6', 'T3', long('Built on by others'))
  notes[7] = note('N8', 'T30', long('T9 has to call init first'))
  notes[8] = note('N9', 'T30', long('T90 is another task'))
  const mine = card({ needs: ['T3'], touches: ['src/auth/login.ts'] })
  const { full, rest } = forTask(notes, mine)
  assert.deepEqual(full.map((n) => n.id), ['N4', 'N6', 'N8', 'N40'])
  assert.equal(full.length + rest.length, 40)
  const text = briefly(notes, mine)
  assert.ok(size(notes) > 50_000 && text.length < 12_000, `${text.length}`)
  for (const n of notes) assert.ok(text.includes(`- ${n.id}, `), `${n.id} is at least mentioned`)
})

test('some notes can be read by id', () => {
  const notes = [note('N1', 'T1', 'one'), note('N2', 'T2', 'two')]
  assert.equal(read(notes, ['n2']), '- N2, T2: two')
  assert.equal(read(notes, undefined).split('\n').length, 2)
  assert.throws(() => read(notes, ['N9']), /N1, N2/)
  assert.equal(read([], undefined), 'There are no notes yet.')
  assert.equal(inShort([note('N1', 'T1', 'First line\nmore')]), '- N1, T1: First line...')
})

test('tidying merges and drops, and changes nothing when something is wrong', () => {
  const notes = [note('N1', 'T1', 'a'), note('N2', 'T2', 'b'), note('N3', 'T3', 'c'), note('N4', 'T4', 'd')]
  assert.deepEqual(tidy(notes, [{ notes: ['N3', 'N1'], text: 'a and c' }], ['N2']), [note('N3', 'The lead', 'a and c'), note('N4', 'T4', 'd')])
  assert.equal(tidy(notes, [{ notes: ['N2'], text: 'shorter' }], undefined)[1].by, 'T2')
  for (const [merge, drop] of [[[], []], [undefined, ['N9']], [[{ notes: ['N1'], text: '' }], []], [[{ notes: [], text: 'x' }], []], [[{ notes: ['N1'], text: 'x' }], ['N1']], [[{ notes: ['N1'], text: 'x'.repeat(2000) }], []]])
    assert.throws(() => tidy(notes, merge, drop))
  assert.equal(notes.length, 4)
})

test('the lead is asked to tidy when there are many notes, or long ones', () => {
  assert.equal(isMuch(Array.from({ length: 24 }, () => note('N1', 'T1', 'short'))), false)
  assert.equal(isMuch(Array.from({ length: 25 }, () => note('N1', 'T1', 'short'))), true)
  assert.equal(isMuch(Array.from({ length: 9 }, () => note('N1', 'T1', long('x')))), true)
})
