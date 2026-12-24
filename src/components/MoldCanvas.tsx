import { useEffect, useRef } from 'react'

/** The mold growing behind the start screen, worked out off the main thread. */
export function MoldCanvas() {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A canvas can be handed over only once, so each start gets its own.
    const canvas = document.createElement('canvas')
    canvas.width = 880
    canvas.height = 520
    host.current!.append(canvas)
    const color = getComputedStyle(host.current!).color.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [242, 193, 78]
    const worker = new Worker(new URL('../mold.worker.ts', import.meta.url), { type: 'module' })
    const drawn = canvas.transferControlToOffscreen()
    worker.postMessage({ canvas: drawn, color, still: matchMedia('(prefers-reduced-motion: reduce)').matches }, [drawn])
    return () => {
      worker.terminate()
      canvas.remove()
    }
  }, [])
  return <div className="mold" ref={host} aria-hidden="true" />
}
