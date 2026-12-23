import { useEffect, useRef, type ReactNode } from 'react'
import { useStore } from '../store'

const close = () => useStore.setState({ dialog: null, confirmClose: null })

export function Modal({ title, className = '', children }: { title: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    // showModal focuses the first control, and React's autoFocus runs too early to help.
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  }, [])
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => e.target === ref.current && close()}
    >
      <div className="modal-body">{children}</div>
    </dialog>
  )
}
