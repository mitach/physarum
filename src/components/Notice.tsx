import { useEffect, useRef } from 'react'

/** A short message. Being a popover keeps it above open dialogs. */
export function Notice({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The last one shown is on top, so show it again for every message.
    ref.current?.hidePopover()
    ref.current?.showPopover()
  }, [text])
  return <div className="notice" role="status" popover="manual" ref={ref}>{text}</div>
}
