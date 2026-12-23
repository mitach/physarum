import { useState } from 'react'

/** Text that becomes an input on double-click. */
export function Editable({ value, label, onSave }: { value: string; label: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false)
  if (!editing) {
    return (
      <span className="editable" title={`${value} (double-click to rename)`} onDoubleClick={() => setEditing(true)}>
        {value}
      </span>
    )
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
        setEditing(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setEditing(false)
      }}
    />
  )
}
