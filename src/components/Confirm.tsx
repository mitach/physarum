import { useState, type ReactNode } from 'react'

/** A button that asks for a second click before doing something you can't undo. */
export function Confirm({ sure, onConfirm, children }: { sure: string; onConfirm: () => void; children: ReactNode }) {
  const [asking, setAsking] = useState(false)
  return (
    <button className={asking ? 'danger' : ''} onBlur={() => setAsking(false)} onClick={() => (asking ? onConfirm() : setAsking(true))}>
      {asking ? sure : children}
    </button>
  )
}
