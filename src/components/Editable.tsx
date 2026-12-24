import { useState } from 'react'
import { useStore } from '../store'

/** Text that becomes an input on double-click, or when `renaming` names its id. */
export function Editable({ id, value, label, onSave }: { id: string; value: string; label: string; onSave: (v: string) => void }) {
  const [clicked, setClicked] = useState(false)
  const asked = useStore((s) => s.renaming === id)
  if (!clicked && !asked) {
    return (
      <span className="editable" title={`${value} (double-click to rename)`} onDoubleClick={() => setClicked(true)}>
        {value}
      </span>
    )
  }
  const stop = () => {
    setClicked(false)
    if (asked) useStore.setState({ renaming: null })
  }
  return (
    <input
      className="editable-input"
      aria-label={label}
      defaultValue={value}
      autoFocus
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        onSave(e.target.value)
        stop()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') stop()
      }}
    />
  )
}
