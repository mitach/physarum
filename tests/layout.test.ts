import assert from 'node:assert/strict'
import { test } from 'node:test'
import { grid, ids, insert, measure, move, neighbor, remove, resize, swap } from '../src/renderer/src/layout.ts'

const names = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`)
const area = (t: ReturnType<typeof grid>) => [...measure(t).panes.values()].reduce((s, r) => s + r.w * r.h, 0)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

test('grid keeps every pane in order and fills the tab for 1-16 panes', () => {
  for (let n = 1; n <= 16; n++) {
    const t = grid(names(n))
    assert.deepEqual(ids(t), names(n))
    near(area(t), 1)
  }
  assert.equal(grid([]), null)
})

test('grid shapes: 4 is 2x2, 8 is 4x2', () => {
  near(measure(grid(names(4))).panes.get('p0')!.w, 0.5)
  const p = measure(grid(names(8))).panes.get('p0')!
  near(p.w, 0.25)
  near(p.h, 0.5)
})

test('insert shares space on the same axis and nests across it', () => {
  const t = grid(['a', 'b'])!
  const right = insert(t, 'a', 'c', 'right')
  assert.deepEqual(ids(right), ['a', 'c', 'b'])
  near(measure(right).panes.get('b')!.w, 0.5)
  const above = measure(insert(t, 'a', 'c', 'top')).panes
  near(above.get('c')!.y, 0)
  near(above.get('a')!.y, 0.5)
  assert.deepEqual(ids(insert(null, null, 'a', 'right')), ['a'])
})

test('remove collapses splits and hands the space back', () => {
  let t = grid(names(4))
  for (const id of ['p1', 'p2', 'p0']) {
    t = remove(t, id)
    near(area(t), 1)
  }
  assert.deepEqual(t, { type: 'leaf', id: 'p3' })
  assert.equal(remove(t, 'p3'), null)
})

test('swap and move never lose or duplicate a pane', () => {
  const t = grid(names(6))!
  assert.deepEqual(ids(swap(t, 'p0', 'p5')), ['p5', 'p1', 'p2', 'p3', 'p4', 'p0'])
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    const moved = move(t, 'p0', 'p5', edge)
    assert.deepEqual(ids(moved).sort(), names(6))
    near(area(moved), 1)
  }
  assert.equal(move(t, 'p0', 'p0', 'left'), t)
})

test('resize moves one divider and clamps', () => {
  const t = grid(names(4))!
  const p = measure(resize(t, [1], 0, 0.2)).panes
  near(p.get('p2')!.w, 0.7)
  near(p.get('p0')!.w, 0.5)
  assert.ok(measure(resize(t, [], 0, -5)).panes.get('p0')!.h > 0.05)
})

test('neighbor follows the visible arrangement', () => {
  const t = grid(names(4))
  assert.equal(neighbor(t, 'p0', 'right'), 'p1')
  assert.equal(neighbor(t, 'p0', 'bottom'), 'p2')
  assert.equal(neighbor(t, 'p3', 'top'), 'p1')
  assert.equal(neighbor(t, 'p0', 'left'), null)
})
