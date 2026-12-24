import { useEffect, useRef, type ReactNode } from 'react'
import { useStore } from '../store'
import { Icon } from './Icon'

const closeDialog = () => useStore.setState({ dialog: null, confirmClose: null })

export function Modal({ title, className = '', onClose: close = closeDialog, children }: { title: string; className?: string; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    // showModal focuses the first control, and React's autoFocus runs too early to help.
    // Without anything to type in, the dialog itself has the focus rather than its close button.
    ;(ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current)?.focus()
  }, [])
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-label={title}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => e.target === ref.current && close()}
    >
      <div className="modal-body">
        {children}
        <button type="button" className="icon modal-close" aria-label="Close dialog" title="Close (Esc)" onClick={close}><Icon name="close" /></button>
      </div>
    </dialog>
  )
}
