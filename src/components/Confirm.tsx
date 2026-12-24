import { useState, type ReactNode } from 'react'

/** A button that asks for a second click before doing something that is easy to regret. */
export function Confirm({ sure, onConfirm, children }: { sure: string; onConfirm: () => void; children: ReactNode }) {
  const [asking, setAsking] = useState(false)
  return (
    <button className={asking ? 'danger' : ''} data-asking={asking || undefined} onBlur={() => setAsking(false)} onClick={() => (asking ? onConfirm() : setAsking(true))}>
      {asking ? sure : children}
    </button>
  )
}
