import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { findLocal, readAddress } from '../address'
import { api } from '../api'
import { COMMANDS } from '../commands'
import { actions, notify, useStore } from '../store'
import { TerminalSession } from '../terminals'
import type { Pane, PageEvent } from '../types'
import { Icon } from './Icon'

const pages = new Map<string, (event: PageEvent) => void>()
api.onPageEvent((id, event) => pages.get(id)?.(event))

/** Opening two at once would make WebView2 wait for itself. */
let queue: Promise<unknown> = Promise.resolve()

/** Two panes can show the same page, and a restarted pane needs a new one. */
let count = 0

/** A web page beside the agents. The page itself is a window of its own that lies over this one. */
export function BrowserView({ pane, visible, focused }: { pane: Pane; visible: boolean; focused: boolean }) {
  const [address, setAddress] = useState(pane.url ?? '')
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const page = useRef<string | null>(null)
  const last = useRef('')
  const covered = useStore((s) => s.dialog !== null || s.confirmClose !== null || s.closing === 'asked' || s.menu !== null || s.fullBoard || s.dragging)
  const notice = useStore((s) => s.busy ?? s.notice)
  const shown = visible && !covered && open

  const place = () => {
    const box = host.current?.getBoundingClientRect()
    if (!page.current || !box) return
    const { x, y, width } = box
    let { height } = box
    // Messages have to stay readable.
    const message = document.querySelector('.notice')?.getBoundingClientRect()
    if (message && message.left < x + width && message.right > x && message.top < y + height && message.bottom > y) height = Math.max(0, message.top - 8 - y)
    const now = JSON.stringify([x, y, width, height, shown])
    if (now === last.current) return
    last.current = now
    api.placePage(page.current, { x, y, width, height }, shown && width > 20 && height > 20)
  }
  const current = useRef(place)
  // Moving panes around changes where this is, without anything else to go by.
  useLayoutEffect(() => {
    current.current = place
    place()
  })
  useEffect(() => {
    // Shown a moment later than it is announced.
    const timer = setTimeout(() => current.current(), 50)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const watcher = new ResizeObserver(() => current.current())
    watcher.observe(host.current!)
    return () => watcher.disconnect()
  }, [])

  const go = (url: string) => {
    setError('')
    setAddress(url)
    actions.patchPane(pane.id, { url })
    if (page.current && open) return api.goTo(page.current, url)
    if (page.current) return
    const id = `${pane.id}:${++count}`
    page.current = id
    pages.set(id, (e) => {
      if (e.title !== null) setTitle(e.title)
      if (e.loading !== null) setLoading(e.loading)
      if (e.popup) api.goTo(id, e.popup)
      if (e.url && /^https?:/.test(e.url)) {
        if (document.activeElement !== field.current) setAddress(e.url)
        actions.patchPane(pane.id, { url: e.url })
      }
      if (e.key) actions.focus(pane.id)
      if (e.key && e.key !== 'clicked') {
        api.focusApp()
        COMMANDS.find((c) => c.id === e.key)?.run()
      }
    })
    queue = queue.then(async () => {
      if (page.current !== id) return
      const { x, y, width, height } = host.current!.getBoundingClientRect()
      try {
        await api.openPage(id, url, { x, y, width, height })
        if (page.current === id) setOpen(true)
        else api.closePage(id)
      } catch (e) {
        pages.delete(id)
        if (page.current !== id) return
        page.current = null
        setError(String(e))
      }
    })
  }

  useEffect(() => {
    if (pane.url) go(pane.url)
    return () => {
      const id = page.current
      page.current = null
      if (!id) return
      pages.delete(id)
      api.closePage(id)
    }
  }, [])
  useEffect(() => {
    if (focused && visible && !page.current) field.current?.focus()
  }, [focused, visible])

  const act = (to: string) => page.current && api.goTo(page.current, to)
  return (
    <div className="browser">
      <form
        className="browser-bar"
        onSubmit={(e) => {
          e.preventDefault()
          const url = readAddress(address)
          if (url) {
            field.current?.blur()
            go(url)
          } else notify('That is not a web address. A port such as 3000 is enough for this PC.')
        }}
      >
        <button type="button" className="icon" aria-label="Back" title="Back" disabled={!open} onClick={() => act('back')}><Icon name="back" size={14} /></button>
        <button type="button" className="icon" aria-label="Forward" title="Forward" disabled={!open} onClick={() => act('forward')}><Icon name="arrow" size={14} /></button>
        <button type="button" className="icon" aria-label="Reload page" title="Reload" disabled={!open} onClick={() => act('reload')}>{loading ? <span className="spinner" /> : <Icon name="restart" size={14} />}</button>
        <input ref={field} value={address} aria-label="Address" title={title} spellCheck={false} placeholder="Address, or a port such as 3000" onChange={(e) => setAddress(e.target.value)} onFocus={(e) => e.target.select()} />
        <button type="button" className={`icon ${narrow ? 'on' : ''}`} aria-label="Phone width" aria-pressed={narrow} title="As wide as a phone" onClick={() => setNarrow(!narrow)}><Icon name="phone" size={14} /></button>
        <button type="button" className="icon" aria-label="Open in your browser" title="Open in your usual browser" disabled={!pane.url} onClick={() => pane.url && api.openExternal(pane.url)}><Icon name="outside" size={14} /></button>
      </form>
      <div className={`browser-page ${narrow ? 'narrow' : ''}`} data-shown={shown} ref={host}>
        {open ? <p className="browser-away"><Icon name="globe" />{title || pane.url}</p> : pane.url && !error ? <p className="browser-away"><span className="spinner" />Opening...</p> : <Start paneId={pane.id} error={error} go={go} />}
      </div>
    </div>
  )
}

/** Before a page was chosen: what runs in this tab's terminals. */
function Start({ paneId, error, go }: { paneId: string; error: string; go: (url: string) => void }) {
  const look = () => {
    const w = useStore.getState().workspaces.find((x) => x.panes[paneId])
    return [...new Set(Object.keys(w?.panes ?? {}).flatMap((id) => findLocal(TerminalSession.forPane(id)?.tail(400) ?? '')))].slice(0, 5)
  }
  const [found, setFound] = useState(look)
  useEffect(() => {
    const timer = setInterval(() => setFound(look()), 1500)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="browser-start">
      <Icon name="globe" size={26} />
      {error && <p className="error" role="alert">{error}</p>}
      {found.length > 0 ? (
        <>
          <p>Running in this tab:</p>
          {found.map((url) => <button key={url} type="button" onClick={() => go(url)}>{url}</button>)}
        </>
      ) : <p>See your web app beside the agent that builds it. Type an address above, or start its server in a terminal of this tab and it shows up here.</p>}
    </div>
  )
}
