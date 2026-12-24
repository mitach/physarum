import { useState } from 'react'
import { takesModel } from '../review'
import { DEFAULT_ROLES, MODELS } from '../roles'
import { useStore } from '../store'
import type { Role } from '../types'
import { Modal } from './Modal'

/** The roles agents can take on. */
export function TeamDialog() {
  const agents = useStore((s) => s.agents).filter((a) => a.command)
  const [roles, setRoles] = useState(() => useStore.getState().roles)
  const [open, setOpen] = useState<string | undefined>(roles[0]?.id)
  const role = roles.find((r) => r.id === open)
  const edit = (change: Partial<Role>) => setRoles(roles.map((r) => (r.id === open ? { ...r, ...change } : r)))
  const add = () => {
    const id = crypto.randomUUID()
    setRoles([...roles, { id, name: 'New role', color: '#8b9bb4', about: '', text: '', on: true }])
    setOpen(id)
  }
  const names = roles.map((r) => r.name.trim().toLowerCase())
  const problem = names.includes('') ? 'Every role needs a name.' : new Set(names).size < names.length ? 'Two roles have the same name.' : ''
  const lost = DEFAULT_ROLES.filter((d) => !roles.some((r) => r.id === d.id))
  return (
    <Modal title="Your team" className="wide team">
      <h1>Your team</h1>
      <p>A lead gives each task the role that fits. You can also pick one for any task on the board.</p>
      <div className="team-parts">
        <div className="team-list">
          {roles.map((r) => (
            <div key={r.id} className={`team-role ${r.id === open ? 'selected' : ''} ${r.on ? '' : 'off'}`} style={{ '--c': r.color } as React.CSSProperties}>
              <button aria-pressed={r.id === open} onClick={() => setOpen(r.id)}>
                <i>{r.name.trim().charAt(0).toUpperCase()}</i>
                <span><strong>{r.name}</strong><small>{r.about || 'No description yet'}</small></span>
              </button>
              <input type="checkbox" className="switch" aria-label={`Let a lead use ${r.name}`} title="Let a lead use this role" checked={r.on} onChange={() => setRoles(roles.map((x) => (x === r ? { ...x, on: !x.on } : x)))} />
            </div>
          ))}
          <div className="buttons start">
            <button onClick={add}>Add a role</button>
            {lost.length > 0 && <button onClick={() => setRoles([...roles, ...lost])}>Bring back the originals</button>}
          </div>
        </div>
        {role && (
          <div className="team-edit" key={role.id}>
            <div className="row">
              <input type="color" aria-label="Role color" value={role.color} onChange={(e) => edit({ color: e.target.value })} />
              <input className="grow" aria-label="Role name" maxLength={40} value={role.name} onChange={(e) => edit({ name: e.target.value })} />
              <button onClick={() => { setRoles(roles.filter((r) => r !== role)); setOpen(roles.find((r) => r !== role)?.id) }}>Remove</button>
            </div>
            <label><span>When a lead should use it</span><input value={role.about} maxLength={200} onChange={(e) => edit({ about: e.target.value })} /></label>
            <label><span>What its agent is told</span><textarea rows={9} maxLength={4000} value={role.text} onChange={(e) => edit({ text: e.target.value })} /></label>
            <div className="fields">
              <label><span>Agent</span>
                <select value={role.agentId ?? ''} onChange={(e) => edit({ agentId: e.target.value || undefined, model: undefined })}>
                  <option value="">The usual one</option>
                  {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label><span>Model</span>
                <input value={role.model ?? ''} list="role-models" spellCheck={false} disabled={!!role.agentId && !takesModel(agents.find((a) => a.id === role.agentId)?.command ?? '')} placeholder="Its default" onChange={(e) => edit({ model: e.target.value.trim() || undefined })} />
                <datalist id="role-models">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
              </label>
            </div>
          </div>
        )}
      </div>
      <div className="buttons">
        {problem && <span className="tip error grow">{problem}</span>}
        <button className="primary" disabled={!!problem} onClick={() => useStore.setState({ roles, dialog: null })}>Save</button>
      </div>
    </Modal>
  )
}
