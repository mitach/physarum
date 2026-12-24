import { memo, useMemo, useRef, type PointerEvent } from 'react'
import type { Workspace } from '../types'
import { measure, type Divider } from '../layout'
import { actions, useStore } from '../store'
import { PaneView } from './PaneView'

const pct = (n: number) => `${n * 100}%`

/**
 * Panes are a flat, keyed list positioned from the layout tree. Rearranging the
 * layout only moves boxes, so terminals never remount and keep their processes.
 */
export const WorkspaceView = memo(function WorkspaceView({ workspace, active }: { workspace: Workspace; active: boolean }) {
  const zoomed = useStore((s) => (active ? s.zoomed : null))
  const generation = useStore((s) => s.generation)
  const { panes, dividers } = useMemo(() => measure(workspace.tree), [workspace.tree])
  const ref = useRef<HTMLDivElement>(null)

  return (
    <div className={`workspace ${active ? '' : 'hidden'}`} ref={ref}>
      {Object.values(workspace.panes).map((pane) => {
        const isZoomed = zoomed === pane.id
        const r = isZoomed ? { x: 0, y: 0, w: 1, h: 1 } : panes.get(pane.id)
        if (!r) return null
        const gen = generation[pane.id] ?? 0
        return (
          <div
            key={`${pane.id}:${gen}`}
            className="slot"
            style={{
              left: pct(r.x),
              top: pct(r.y),
              width: pct(r.w),
              height: pct(r.h),
              visibility: zoomed && !isZoomed ? 'hidden' : undefined
            }}
          >
            <PaneView
              pane={pane}
              generation={gen}
              workspaceId={workspace.id}
              focused={workspace.focused === pane.id}
              visible={active && (!zoomed || isZoomed)}
              zoomed={isZoomed}
            />
          </div>
        )
      })}
      {!zoomed && dividers.map((d) => <DividerView key={`${d.path.join('.')}/${d.index}`} divider={d} workspaceId={workspace.id} host={ref} />)}
    </div>
  )
})

function DividerView({ divider: d, workspaceId, host }: { divider: Divider; workspaceId: string; host: React.RefObject<HTMLDivElement | null> }) {
  const last = useRef<number | null>(null)
  const at = (e: PointerEvent) => (d.dir === 'row' ? e.clientX : e.clientY)
  return (
    <div
      className={`divider ${d.dir}`}
      title="Drag to resize, double-click to tile evenly"
      style={{
        left: pct(d.rect.x),
        top: pct(d.rect.y),
        ...(d.dir === 'row' ? { height: pct(d.rect.h) } : { width: pct(d.rect.w) })
      }}
      onDoubleClick={actions.tile}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        last.current = at(e)
        useStore.setState({ dragging: true })
      }}
      onPointerMove={(e) => {
        if (last.current === null || !host.current) return
        const total = (d.dir === 'row' ? host.current.clientWidth : host.current.clientHeight) * d.span
        actions.resizeSplit(workspaceId, d.path, d.index, (at(e) - last.current) / total)
        last.current = at(e)
      }}
      onLostPointerCapture={() => {
        last.current = null
        useStore.setState({ dragging: false })
      }}
    />
  )
}
