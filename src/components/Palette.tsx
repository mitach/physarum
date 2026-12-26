import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cardTitle, STAGES } from '../cards'
import { allCommands, iconFor, keyLabels } from '../commands'
import { actions, paneName, useStore } from '../store'
import { Icon, type IconName } from './Icon'
import { Modal } from './Modal'

interface Entry {
  id: string
  group: string
  title: string
  icon: IconName
  keys?: string
  /** Shown after the title, and not searched. */
  about?: string
  run: () => void
}

/** The last few commands picked here, first when nothing is typed. */
const recent: string[] = []

function entries(): Entry[] {
  const s = useStore.getState()
  return [
    ...allCommands().filter((c) => c.id !== 'palette').map((c) => ({ ...c, icon: iconFor(c.id) })),
    ...s.workspaces.flatMap((w) =>
      Object.values(w.panes).map((p): Entry => ({ id: p.id, group: 'Open panes', title: p.title ?? paneName(s, p), about: w.name, icon: p.agentId === 'browser' ? 'globe' : 'terminal', run: () => actions.reveal(p.id) }))
    ),
    ...s.cards.map((c): Entry => ({ id: c.id, group: 'Your tasks', title: cardTitle(c), about: STAGES.find((x) => x.id === c.stage)?.name, icon: 'tasks', run: () => (c.lead ? actions.openJob(c.id) : actions.editCard(c.id)) }))
  ]
}

/** Mark the parts of a title that were typed. */
function Marked({ text, words }: { text: string; words: string[] }) {
  const parts: ReactNode[] = []
  const low = text.toLowerCase()
  let at = 0
  while (at < text.length) {
    const hit = words.map((w) => [low.indexOf(w, at), w.length]).filter(([i]) => i >= 0).toSorted((a, b) => a[0] - b[0] || b[1] - a[1])[0]
    if (!hit) break
    parts.push(text.slice(at, hit[0]), <mark key={hit[0]}>{text.slice(hit[0], hit[0] + hit[1])}</mark>)
    at = hit[0] + hit[1]
  }
  return <>{parts}{text.slice(at)}</>
}

export function Palette() {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const all = useMemo(entries, [])
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query])
  const found = useMemo(() => {
    if (!words.length) {
      const last = recent.flatMap((id) => all.filter((c) => c.id === id)).map((c) => ({ ...c, group: 'Recent' }))
      // Panes and tasks come up when you search for them.
      return [...last, ...all.filter((c) => !recent.includes(c.id) && c.group !== 'Your tasks' && c.group !== 'Open panes')]
    }
    return all.filter((c) => words.every((w) => c.title.toLowerCase().includes(w)))
  }, [all, words])

  useEffect(() => {
    list.current?.querySelector('.selected')?.scrollIntoView({ block: index ? 'nearest' : 'end' })
  }, [index])

  const run = (c?: Entry) => {
    if (!c) return
    useStore.setState({ dialog: null })
    recent.splice(0, recent.length, ...[c.id, ...recent.filter((id) => id !== c.id)].slice(0, 4))
    c.run()
  }
  return (
    <Modal title="Command palette" className="palette">
      <div className="search-box">
        <Icon name="search" />
        <input
          value={query}
          data-autofocus
          aria-label="Search commands"
          placeholder="Search commands, panes and tasks"
          spellCheck={false}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // Otherwise the key also lands in what opens.
              e.preventDefault()
              return run(found[index])
            }
            const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key]
            if (!step || !found.length) return
            e.preventDefault()
            setIndex(Math.abs(step) > 1 ? Math.max(0, Math.min(found.length - 1, index + step)) : (index + step + found.length) % found.length)
          }}
        />
      </div>
      <ul ref={list}>
        {found.map((c, i) => [
          c.group !== found[i - 1]?.group && <li key={`head ${c.group}`} className="head">{c.group}</li>,
          <li key={c.id} className={i === index ? 'selected' : ''} onMouseMove={() => setIndex(i)} onClick={() => run(c)}>
            <Icon name={c.icon} />
            <span className="grow"><Marked text={c.title} words={words} /></span>
            {c.about && <small>{c.about}</small>}
            {c.keys && <span>{keyLabels(c.keys).map((k) => <kbd key={k}>{k}</kbd>)}</span>}
          </li>
        ])}
      </ul>
      {!found.length && <p className="tip">Nothing matches "{query}".</p>}
      <footer><span><kbd>↑</kbd><kbd>↓</kbd> to choose</span><span><kbd>Enter</kbd> to run</span><span><kbd>Esc</kbd> to close</span></footer>
    </Modal>
  )
}
