import { useEffect, useMemo, useRef, useState } from 'react'
import { allCommands, keyLabels, type Command } from '../commands'
import { useStore } from '../store'
import { Modal } from './Modal'

export function Palette() {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const commands = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return allCommands().filter((c) => c.id !== 'palette' && words.every((w) => c.title.toLowerCase().includes(w)))
  }, [query])

  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const run = (c?: Command) => {
    if (!c) return
    useStore.setState({ dialog: null })
    c.run()
  }
  return (
    <Modal title="Command palette" className="palette">
      <input
        value={query}
        data-autofocus
        aria-label="Search commands"
        placeholder="Type a command"
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') return run(commands[index])
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
          if (!step || !commands.length) return
          e.preventDefault()
          setIndex((index + step + commands.length) % commands.length)
        }}
      />
      <ul ref={list}>
        {commands.map((c, i) => (
          <li key={c.id} className={i === index ? 'selected' : ''} onMouseMove={() => setIndex(i)} onClick={() => run(c)}>
            <span className="grow">{c.title}</span>
            {c.keys && keyLabels(c.keys).map((k) => <kbd key={k}>{k}</kbd>)}
          </li>
        ))}
      </ul>
      {!commands.length && <p className="tip">No matching commands.</p>}
    </Modal>
  )
}
