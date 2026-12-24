import type { Tokens } from './types'

/** What one model used in one project in ten minutes. See usage.rs. */
export interface Used { time: string; cwd: string; model: string; tokens: Tokens }
export interface Share { name: string; title: string; total: number }
export interface Day { date: Date; total: number; input: number; output: number; cached: number }

const total = (t: Tokens) => t.input + t.output
/** When a row's ten minutes began. */
export const startOf = (u: Used) => Date.parse(`${u.time}0:00.000Z`)

/** The project a folder belongs to: an agent's worktree counts for the project it was made from. */
export const projectOf = (cwd: string) => cwd.replace(/\.worktrees[\\/].*$/, '')

/** `claude-opus-5-6` or `claude-haiku-5-5-20260101` the way people say it. */
export function modelName(id: string): string {
  const [, family, version] = /^claude-([a-z]+)-(\d+(?:-\d{1,2})*)(?:-\d{8})?(?:\[.*\])?$/.exec(id) ?? []
  return family ? `${family[0].toUpperCase()}${family.slice(1)} ${version.replaceAll('-', '.')}` : id || 'Unknown'
}

export const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0)
/** Midnight some days earlier. Not a multiple of 24 hours when the clocks change. */
export function daysBefore(at: number, days: number): number {
  const d = new Date(midnight(at))
  return d.setDate(d.getDate() - days)
}

/** Tokens per day, with the days on which nothing happened. */
export function byDay(used: Used[], days: number, now: number): Day[] {
  const list: Day[] = Array.from({ length: days }, (_, i) => ({ date: new Date(daysBefore(now, days - 1 - i)), total: 0, input: 0, output: 0, cached: 0 }))
  const at = new Map(list.map((d) => [d.date.getTime(), d]))
  for (const u of used) {
    const day = at.get(midnight(startOf(u)))
    if (!day) continue
    day.total += total(u.tokens)
    for (const key of ['input', 'output', 'cached'] as const) day[key] += u.tokens[key]
  }
  return list
}

export const since = (used: Used[], from: number) => used.filter((u) => startOf(u) + 600_000 > from)
export const sum = (used: Used[]) => used.reduce((n, u) => n + total(u.tokens), 0)

/** The largest shares first, and the small rest together. */
export function shares(used: Used[], key: (u: Used) => string, name: (key: string) => string, most = 6): Share[] {
  const sums = new Map<string, Share>()
  for (const u of used) {
    // Windows doesn't tell upper and lower case apart in folders.
    const id = key(u).toLowerCase()
    const share = sums.get(id) ?? { name: name(key(u)), title: key(u), total: 0 }
    share.total += total(u.tokens)
    sums.set(id, share)
  }
  const list = [...sums.values()].filter((s) => s.total).sort((a, b) => b.total - a.total)
  if (list.length <= most) return list
  const rest = list.slice(most - 1)
  return [...list.slice(0, most - 1), { name: `${rest.length} others`, title: rest.map((r) => r.name).join(', '), total: rest.reduce((n, r) => n + r.total, 0) }]
}

/** A round number at or above the largest value, for the top of the axis. */
export function roundUp(value: number): number {
  if (value <= 0) return 1000
  const size = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 4, 5, 6, 8, 10].map((n) => n * size).find((n) => n >= value)!
}
