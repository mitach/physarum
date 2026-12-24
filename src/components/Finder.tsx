import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { TerminalSession } from '../terminals'
import { Icon } from './Icon'

/** Searches one terminal, including what has scrolled away. */
export function Finder({ paneId }: { paneId: string }) {
  const [text, setText] = useState('')
  const [found, setFound] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    return () => void TerminalSession.forPane(paneId)?.find('')
  }, [paneId])
  const close = () => useStore.setState({ finding: null })
  const go = (back: boolean, value = text, typing = false) => setFound(TerminalSession.forPane(paneId)?.find(value, back, typing) || !value)
  return (
    <div className="finder" role="search">
      <input
        ref={input}
        value={text}
        aria-label="Find in terminal"
        placeholder="Find"
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value)
          go(false, e.target.value, true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go(!e.shiftKey)
          if (e.key === 'Escape') close()
        }}
      />
      {!found && <small role="status">No match</small>}
      <button className="icon" aria-label="Match above" title="Match above (Enter)" onClick={() => go(true)}><span style={{ rotate: '180deg', display: 'grid' }}><Icon name="down" /></span></button>
      <button className="icon" aria-label="Match below" title="Match below (Shift+Enter)" onClick={() => go(false)}><Icon name="down" /></button>
      <button className="icon" aria-label="Close search" title="Close (Esc)" onClick={close}><Icon name="close" /></button>
    </div>
  )
}
