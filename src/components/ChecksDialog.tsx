import { useState } from 'react'
import { projectKey } from '../cards'
import { activeWorkspace, folderName, useStore } from '../store'
import { Modal } from './Modal'

/** Choose the command that checks a project's finished tasks. */
export function ChecksDialog() {
  const cwd = activeWorkspace(useStore())?.cwd ?? ''
  const key = projectKey(cwd)
  const [command, setCommand] = useState(() => useStore.getState().checks[key] ?? '')
  return (
    <Modal title="Checks" className="medium">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          useStore.setState((s) => ({ dialog: null, checks: { ...s.checks, [key]: command.trim() } }))
        }}
      >
        <h1>Checks for {folderName(cwd)}</h1>
        <p>This command runs in the agent's folder each time an agent finishes a task here. The task then shows whether it passed. Leave it empty for no checks.</p>
        <input className="mono" data-autofocus aria-label="Check command" value={command} spellCheck={false} placeholder="npm ci && npm test" onChange={(e) => setCommand(e.target.value)} />
        <p className="tip section">Worktrees don't include files git ignores, such as node_modules. If your checks need them, install them in the same command, as in the example.</p>
        <div className="buttons"><button className="primary">Save</button></div>
      </form>
    </Modal>
  )
}
