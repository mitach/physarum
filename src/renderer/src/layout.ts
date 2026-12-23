import type { Dir, Tree } from '../../shared/types'

export interface Rect { x: number; y: number; w: number; h: number }
export type Edge = 'left' | 'right' | 'top' | 'bottom'
export interface Divider {
  path: number[]
  index: number
  dir: Dir
  rect: Rect
  /** Extent of the whole split along its axis, as a fraction of the tab. */
  span: number
}

const MIN_SIZE = 0.08
const even = (n: number) => Array<number>(n).fill(1 / n)
const leaf = (id: string): Tree => ({ type: 'leaf', id })

function split(dir: Dir, children: Tree[], sizes = even(children.length)): Tree {
  return children.length === 1 ? children[0] : { type: 'split', dir, children, sizes }
}

export function ids(tree: Tree | null): string[] {
  if (!tree) return []
  return tree.type === 'leaf' ? [tree.id] : tree.children.flatMap(ids)
}

/** Evenly tiled layout, wider than tall. Earlier rows take any remainder. */
export function grid(paneIds: string[]): Tree | null {
  const n = paneIds.length
  if (!n) return null
  const rows = Math.max(1, Math.floor(Math.sqrt(n)))
  const out: Tree[] = []
  let at = 0
  for (let r = 0; r < rows; r++) {
    const count = Math.ceil((n - at) / (rows - r))
    out.push(split('row', paneIds.slice(at, at + count).map(leaf)))
    at += count
  }
  return split('col', out)
}

export function insert(tree: Tree | null, target: string | null, newId: string, edge: Edge): Tree {
  if (!tree) return leaf(newId)
  const dir: Dir = edge === 'left' || edge === 'right' ? 'row' : 'col'
  const before = edge === 'left' || edge === 'top'
  if (tree.type === 'leaf') {
    if (tree.id !== target) return tree
    return split(dir, before ? [leaf(newId), tree] : [tree, leaf(newId)])
  }
  const i = tree.children.findIndex((c) => c.type === 'leaf' && c.id === target)
  if (i >= 0 && tree.dir === dir) {
    // Same axis: share the target's space instead of nesting another split.
    const children = [...tree.children]
    const sizes = [...tree.sizes]
    children.splice(before ? i : i + 1, 0, leaf(newId))
    sizes.splice(i, 1, sizes[i] / 2, sizes[i] / 2)
    return { ...tree, children, sizes }
  }
  return { ...tree, children: tree.children.map((c) => insert(c, target, newId, edge)) }
}

export function remove(tree: Tree | null, id: string): Tree | null {
  if (!tree) return null
  if (tree.type === 'leaf') return tree.id === id ? null : tree
  const children: Tree[] = []
  const sizes: number[] = []
  tree.children.forEach((c, i) => {
    const next = remove(c, id)
    if (!next) return
    children.push(next)
    sizes.push(tree.sizes[i])
  })
  if (!children.length) return null
  const total = sizes.reduce((a, b) => a + b, 0)
  return split(tree.dir, children, sizes.map((s) => s / total))
}

export function swap(tree: Tree, a: string, b: string): Tree {
  if (tree.type === 'leaf') return tree.id === a ? leaf(b) : tree.id === b ? leaf(a) : tree
  return { ...tree, children: tree.children.map((c) => swap(c, a, b)) }
}

export function move(tree: Tree, id: string, target: string, edge: Edge): Tree {
  return id === target ? tree : insert(remove(tree, id), target, id, edge)
}

/** Shift the divider after child `index` by `delta`, a fraction of that split. */
export function resize(tree: Tree, path: number[], index: number, delta: number): Tree {
  if (tree.type === 'leaf') return tree
  if (path.length) {
    const [head, ...rest] = path
    return { ...tree, children: tree.children.map((c, i) => (i === head ? resize(c, rest, index, delta) : c)) }
  }
  const sizes = [...tree.sizes]
  const pair = sizes[index] + sizes[index + 1]
  const min = Math.min(MIN_SIZE, pair / 2)
  sizes[index] = Math.min(pair - min, Math.max(min, sizes[index] + delta))
  sizes[index + 1] = pair - sizes[index]
  return { ...tree, sizes }
}

export function measure(tree: Tree | null): { panes: Map<string, Rect>; dividers: Divider[] } {
  const panes = new Map<string, Rect>()
  const dividers: Divider[] = []
  const walk = (t: Tree, r: Rect, path: number[]) => {
    if (t.type === 'leaf') return void panes.set(t.id, r)
    let at = 0
    t.children.forEach((c, i) => {
      const size = t.sizes[i]
      walk(
        c,
        t.dir === 'row'
          ? { x: r.x + at * r.w, y: r.y, w: size * r.w, h: r.h }
          : { x: r.x, y: r.y + at * r.h, w: r.w, h: size * r.h },
        [...path, i]
      )
      at += size
      if (i === t.children.length - 1) return
      dividers.push({
        path,
        index: i,
        dir: t.dir,
        rect: t.dir === 'row' ? { x: r.x + at * r.w, y: r.y, w: 0, h: r.h } : { x: r.x, y: r.y + at * r.h, w: r.w, h: 0 },
        span: t.dir === 'row' ? r.w : r.h
      })
    })
  }
  if (tree) walk(tree, { x: 0, y: 0, w: 1, h: 1 }, [])
  return { panes, dividers }
}

/** The closest pane in a direction, preferring ones that line up with `from`. */
export function neighbor(tree: Tree | null, from: string, edge: Edge): string | null {
  const { panes } = measure(tree)
  const a = panes.get(from)
  if (!a) return null
  const eps = 1e-6
  let best: string | null = null
  let bestScore = Infinity
  for (const [id, b] of panes) {
    if (id === from) continue
    const gap =
      edge === 'left' ? a.x - (b.x + b.w) : edge === 'right' ? b.x - (a.x + a.w) : edge === 'top' ? a.y - (b.y + b.h) : b.y - (a.y + a.h)
    if (gap < -eps) continue
    const horizontal = edge === 'left' || edge === 'right'
    const overlap = horizontal
      ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      : Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
    if (overlap <= eps) continue
    const score = gap * 10 - overlap
    if (score < bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}
