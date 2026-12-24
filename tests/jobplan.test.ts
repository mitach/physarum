import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkTasks, clashing, missing, readChange, readTasks, withLessons } from '../src/jobplan.ts'
import type { Card } from '../src/types.ts'

const t = (id: string, ...after: string[]) => ({ id, title: id, details: '', after })
const card = (task: string, more: Partial<Card> = {}): Card => ({ id: task, task, job: 'j', text: `Do ${task}\nWell`, cwd: 'C:\\p', stage: 'todo', created: 1, ...more })
const problem = (run: () => unknown) => {
  try {
    run()
  } catch (e) {
    return String(e)
  }
  return ''
}

test('a plan that can never finish is explained', () => {
  checkTasks([t('T1'), t('T2', 'T1'), t('T3', 'T1', 'T2')])
  assert.match(problem(() => checkTasks([])), /no tasks/)
  assert.match(problem(() => checkTasks([t('T1'), t('T1')])), /same id/)
  assert.match(problem(() => checkTasks([t('T1', 'T9')])), /T9, which doesn't exist/)
  assert.match(problem(() => checkTasks([t('T1', 'T2'), t('T2', 'T1')])), /wait for itself/)
  assert.match(problem(() => checkTasks(Array.from({ length: 31 }, (_, i) => t(`T${i}`)))), /at most 30/)
})

test('tasks from an agent are read with care', () => {
  assert.deepEqual(readTasks([{ id: ' T1 ', title: 'A\n b', after: ['T2', '', 3] }]), [{ id: 'T1', title: 'A b', details: '', after: ['T2'] }])
  assert.deepEqual(readTasks('nonsense'), [])
  assert.match(problem(() => readTasks([{ id: 'has space', title: 'x' }])), /not a usable id/)
  assert.match(problem(() => readTasks([null])), /not a usable id/)
  assert.match(problem(() => readTasks([{ id: 'T1' }])), /needs a title/)
  assert.match(problem(() => readTasks([{ id: 'T1', title: 'x' }])), /Say which tasks T1 comes after/)
})

test('changes only touch tasks that have not started', () => {
  const cards = [card('T1', { stage: 'done' }), card('T2', { needs: ['T1'] }), card('T3', { needs: ['T2'], stage: 'todo' })]
  assert.deepEqual(readChange({ change: [{ id: 'T2', title: 'New' }] }, cards).change, [{ id: 'T2', title: 'New', details: 'Well', after: ['T1'] }])
  assert.deepEqual(readChange({ drop: ['T2'], add: [{ id: 'T4', title: 'x', after: ['T3'] }] }, cards).drop, ['T2'])
  assert.match(problem(() => readChange({ drop: ['T1'] }, cards)), /already started/)
  assert.match(problem(() => readChange({ change: [{ id: 'T9' }] }, cards)), /no task T9/)
  assert.match(problem(() => readChange({ change: [{ id: 'T2', after: ['T3'] }] }, cards)), /wait for itself/)
  assert.match(problem(() => readChange({}, cards)), /changes nothing/)
})

test('a task waits until those before it are done, not for ones that are gone', () => {
  const cards = [card('T1', { stage: 'review' }), card('T2', { stage: 'done' }), card('T3', { needs: ['T1', 'T2', 'gone'] })]
  assert.deepEqual(missing(cards, cards[2]), ['T1'])
})

test('a plan can name roles, agents, models and files', () => {
  const team = { roles: [{ id: 'r1', name: 'Tester' }], agents: [{ id: 'codex', name: 'Codex' }] }
  assert.deepEqual(readTasks([{ id: 'T1', title: 'A', after: [], role: 'tester', agent: 'CODEX', model: 'x"y', files: ['a.ts', 3] }], team), [{ id: 'T1', title: 'A', details: '', after: [], role: 'r1', agent: 'codex', files: ['a.ts'] }])
  assert.match(problem(() => readTasks([{ id: 'T1', title: 'A', after: [], role: 'Wizard' }], team)), /no role "Wizard". Choose from: Tester/)
  const [t2] = readChange({ change: [{ id: 'T2', model: 'opus' }] }, [card('T2', { role: 'r1', touches: ['a'] })], team).change
  assert.deepEqual([t2.role, t2.model, t2.files], ['r1', 'opus', ['a']])
})

test('tasks that change the same files take turns', () => {
  const holds = (a: string[], b: string[], stage: Card['stage'] = 'working') => clashing([card('T1', { touches: a, stage })], card('T2', { touches: b })).length === 1
  assert.ok(holds(['src/a.ts'], ['./SRC\\a.ts']) && holds(['src/'], ['src/a.ts']) && holds(['src/a/b.ts'], ['src/a/*.ts']) && holds(['**/*'], ['x']))
  assert.ok(holds(['a'], ['a'], 'review'), 'finished work is not merged yet')
  assert.ok(!holds(['src/a.ts'], ['src/a.tsx']) && !holds(['a'], ['a'], 'done') && !holds(['a'], ['a'], 'todo') && !holds([], ['a']))
})

test('lessons add up without repeating, and the oldest go first', () => {
  assert.equal(withLessons('- a', ' * b\n- a\n\nc '), '- a\n- b\n- c')
  const full = withLessons('- first', Array.from({ length: 200 }, (_, i) => `lesson ${i} ${'x'.repeat(40)}`).join('\n'))
  assert.ok(full.length <= 6000 && !full.includes('first') && full.includes('lesson 199'))
})

test('two attempts at one task run side by side', () => {
  const pair = [card('T1', { rival: 'T1b', touches: ['a'], stage: 'working' }), card('T1b', { rival: 'T1', touches: ['a'] }), card('T2', { touches: ['a'] })]
  assert.deepEqual(clashing(pair, pair[1]), [])
  assert.deepEqual(clashing(pair, pair[2]), ['T1'])
})
