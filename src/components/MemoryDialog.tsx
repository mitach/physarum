import { useEffect, useState } from 'react'
import { api } from '../api'
import { byProject, gigabytes, isShort } from '../memory'
import { folderName, useStore } from '../store'
import { Modal } from './Modal'

/** What each project takes of this PC's memory, and when to stop starting agents. */
export function MemoryDialog() {
  const state = useStore()
  const { memory, keepFree } = state
  const [panes, setPanes] = useState<Record<string, number>>()
  useEffect(() => {
    let current = true
    const look = () => void api.memory(true).then((m) => current && setPanes(m?.panes ?? {}), () => {})
    look()
    const timer = setInterval(look, 3000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [])
  const list = byProject(state, panes ?? {})
  const most = Math.max(1, ...list.map((u) => u.bytes))
  const tiles: [string, string][] = memory ? [['Free', gigabytes(memory.free)], ['This PC has', gigabytes(memory.total)], ['Used by your panes', gigabytes(list.reduce((n, u) => n + u.bytes, 0))]] : []
  return (
    <Modal title="Memory" className="medium usage">
      <h1>Memory</h1>
      <p>What the panes of each project use, together with the programs they started. Programs you opened yourself aren't in here.</p>
      <dl className="tiles">{tiles.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <section>
        <h2>By project</h2>
        {!list.length && <small>{panes ? 'No panes are running.' : 'Looking...'}</small>}
        <ul className="bars">
          {list.map((u) => (
            <li key={u.project} title={u.project}>
              <span>{folderName(u.project)}, {u.panes} {u.panes === 1 ? 'pane' : 'panes'}</span>
              <div><i style={{ width: `${(u.bytes / most) * 100}%` }} /><b>{gigabytes(u.bytes)}</b></div>
            </li>
          ))}
        </ul>
      </section>
      <label className="setting notes-top">
        <span>Start no more agents with less free than<small>For leads and overnight work. One agent can always work, and those at work go on.{isShort(state) && ' Memory is short right now.'}</small></span>
        <select value={keepFree} onChange={(e) => useStore.setState({ keepFree: +e.target.value })}>
          <option value={0}>Never wait</option>
          {[0.5, 1, 1.5, 2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n} GB</option>)}
        </select>
      </label>
    </Modal>
  )
}
