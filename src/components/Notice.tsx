import { useEffect, useRef } from 'react'
import { hint } from '../commands'
import { actions } from '../store'
import { Icon } from './Icon'

/** A short message. Being a popover keeps it above open dialogs. */
export function Notice({ text, busy, undo }: { text: string; busy: boolean; undo: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The last one shown is on top, so show it again for every message.
    ref.current?.hidePopover()
    ref.current?.showPopover()
  }, [text])
  return (
    <div className="toasts" popover="manual" ref={ref}>
      <div className="notice" role="status" key={text}>{busy ? <span className="spinner" /> : <Icon name="info" />}<span>{text}</span>{undo && !busy && <button title={`Undo${hint('undo')}`} onClick={() => void actions.undo()}>Undo</button>}</div>
    </div>
  )
}
