import { closeWhenDone, stayOpen, unfinished } from '../closing'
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

/** Asked when the whole app is closed while something is going on. */
export function ConfirmQuit() {
  const list = unfinished(useStore())
  return (
    <Modal title="Close Physarum" className="small quit" onClose={stayOpen}>
      <h1>{list.length ? 'Close while agents work?' : 'Close Physarum?'}</h1>
      {list.length ? (
        <ul>{list.slice(0, 6).map((u) => <li key={u.id}><strong>{u.what}</strong> {u.doing}</li>)}{list.length > 6 && <li>and {list.length - 6} more</li>}</ul>
      ) : <p>Everything has finished in the meantime.</p>}
      {list.length > 0 && <p>Closing now stops them in the middle. Claude continues its conversations next time, but you have to tell it to go on.</p>}
      <div className="buttons">
        <button onClick={stayOpen}>Keep open</button>
        <button className={list.length ? 'danger' : 'primary'} onClick={() => void actions.quit()}>{list.length ? 'Close now' : 'Close'}</button>
        {list.length > 0 && <button className="primary" data-autofocus onClick={closeWhenDone}>Close when they finish</button>}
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
