import type { Card } from './types'

export interface Spot {
  id: string
  /** 1 for tasks that can start right away, more for those behind others. */
  col: number
  /** 0 is the middle, and one step is the height of a task. */
  row: number
}

/** Arrange tasks so that work flows from left to right, close to what it comes from. */
export function arrange(tasks: Pick<Card, 'task' | 'needs'>[]): Spot[] {
  const byId = new Map(tasks.map((t) => [t.task!, t]))
  const cols = new Map<string, number>()
  const depth = (id: string, open: string[] = []): number => {
    const known = cols.get(id)
    if (known) return known
    const needs = (byId.get(id)!.needs ?? []).filter((n) => byId.has(n) && !open.includes(n))
    const col = 1 + Math.max(0, ...needs.map((n) => depth(n, [...open, id])))
    cols.set(id, col)
    return col
  }
  const all = tasks.map((t) => ({ id: t.task!, col: depth(t.task!), row: 0 }))
  const rows = new Map<string, number>()
  for (let col = 1; col <= Math.max(0, ...all.map((s) => s.col)); col++) {
    const wish = (id: string) => {
      const from = (byId.get(id)!.needs ?? []).flatMap((n) => rows.get(n) ?? [])
      return from.length ? from.reduce((a, b) => a + b, 0) / from.length : 0
    }
    const here = all.filter((s) => s.col === col).map((s) => ({ s, wish: wish(s.id) })).toSorted((a, b) => a.wish - b.wish)
    here.forEach(({ s }, i) => rows.set(s.id, (s.row = i - (here.length - 1) / 2)))
  }
  return all
}

/** A line that wavers a little, the same way each time, like a vein of the mold. */
export function vein(x1: number, y1: number, x2: number, y2: number, seed: string): string {
  let h = 7
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) | 0
  const bend = ((h % 100) / 100) * 9
  const third = (x2 - x1) / 2.4
  return `M${x1} ${y1}C${x1 + third} ${y1 + bend} ${x2 - third} ${y2 - bend} ${x2} ${y2}`
}
