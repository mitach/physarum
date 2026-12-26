import { useEffect, useState } from 'react'
import { api } from '../api'
import { uniqueProjects } from '../cards'
import { bothLead } from '../joining'
import { actions, folderName, notify, useStore } from '../store'
import type { OtherWindow } from '../types'
import { Confirm } from './Confirm'
import { Icon } from './Icon'
import { Modal } from './Modal'

const nameOf = (w: OtherWindow) => (w.usual ? 'The usual window' : folderName(w.dir))

/** Bring the tabs, tasks and leads of another Physarum window into this one. */
export function JoinDialog() {
  const [windows, setWindows] = useState<OtherWindow[]>()
  const [busy, setBusy] = useState(false)
  const jobs = useStore((s) => s.jobs)
  const look = () => void api.otherWindows().then(setWindows, (e) => { notify(String(e)); setWindows([]) })
  useEffect(look, [])

  async function choose(): Promise<void> {
    const dir = await api.pickFolder()
    if (!dir) return
    try {
      const found = await api.windowIn(dir)
      setWindows((list) => [...(list ?? []).filter((w) => w.dir !== found.dir), found])
    } catch (e) {
      notify(String(e))
    }
  }
  async function bring(w: OtherWindow): Promise<void> {
    setBusy(true)
    const problem = await actions.joinWindow(w.dir, nameOf(w)).catch(String)
    setBusy(false)
    if (problem) notify(problem)
    look()
  }

  return (
    <Modal title="Bring in another window" className="medium">
      <h1>Bring in another window</h1>
      <p>Its tabs, tasks and leads move into this one, so that you have one inbox, one phone and one limit on agents. Leads come paused, and go on once you press Continue. The other window's data is set aside in its folder, not deleted.</p>
      {!windows && <p>Looking for other windows...</p>}
      {windows?.length === 0 && <p className="empty">No other window was found.</p>}
      {windows?.map((w) => {
        const { workspaces, cards = [], job } = w.state
        const leads = (w.state.jobs ?? (job ? [job] : [])).length
        const projects = uniqueProjects([...workspaces.map((x) => x.cwd), ...cards.map((c) => c.cwd)])
        const both = bothLead({ jobs }, w.state)
        const tasks = cards.filter((c) => !c.lead).length
        const what = [`${workspaces.length} ${workspaces.length === 1 ? 'tab' : 'tabs'}`, `${tasks} ${tasks === 1 ? 'task' : 'tasks'}`, leads && `${leads} ${leads === 1 ? 'lead' : 'leads'}`].filter(Boolean).join(', ')
        return (
          <div className="row joinable" key={w.dir} title={w.dir}>
            <span className="grow">
              <strong>{nameOf(w)}</strong>
              <small>{what}{projects.length > 0 && `: ${projects.slice(0, 4).map(folderName).join(', ')}${projects.length > 4 ? ` and ${projects.length - 4} more` : ''}`}</small>
              {both.length > 0 && <small className="error">Both windows have a lead for {both.map(folderName).join(', ')}. End one of the two jobs first.</small>}
            </span>
            {w.open ? <small>Open. Close it first.</small> : !both.length && !busy && <Confirm sure="Yes, bring it in" onConfirm={() => void bring(w)}>Bring in</Confirm>}
          </div>
        )
      })}
      <div className="buttons">
        <button onClick={() => void choose()}><Icon name="folder" />Choose its folder...</button>
        <span className="grow" />
        <button onClick={look}>Look again</button>
      </div>
    </Modal>
  )
}
