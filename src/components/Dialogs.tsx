import { COMMANDS, keyLabels } from '../commands'
import { actions, useStore } from '../store'
import { Modal } from './Modal'

const close = () => useStore.setState({ dialog: null, confirmClose: null })

export function ConfirmClose({ id }: { id: string }) {
  const w = useStore((s) => s.workspaces.find((x) => x.id === id))
  if (!w) return null
  const n = Object.keys(w.panes).length
  return (
    <Modal title="Close tab" className="small">
      <h1>Close {w.name}?</h1>
      <p>This stops {n === 1 ? 'its terminal' : `all ${n} of its terminals`}. Undo brings the tab back, and Claude continues its conversations.{Object.values(w.panes).some((p) => p.worktree) && ' Worktrees that still have work in them are kept.'}</p>
      <div className="buttons">
        <button onClick={close}>Keep open</button>
        <button className="primary" data-autofocus onClick={() => actions.closeWorkspace(id)}>Close tab</button>
      </div>
    </Modal>
  )
}

export function Shortcuts() {
  const groups = [...new Set(COMMANDS.map((c) => c.group))]
  return (
    <Modal title="Keyboard shortcuts" className="wide">
      <h1>Keyboard shortcuts</h1>
      <div className="shortcut-groups">
        {groups.map((g) => (
          <section key={g}>
            <h2>{g}</h2>
            {COMMANDS.filter((c) => c.group === g && c.keys).map((c) => (
              <div className="row" key={c.id}>
                <span className="grow">{c.title}</span>
                {keyLabels(c.keys!).map((k) => <kbd key={k}>{k}</kbd>)}
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  )
}
