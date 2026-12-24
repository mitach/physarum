import { Component, type ReactNode } from 'react'
import { api } from '../api'

/** Shown in place of an empty window when something in the interface breaks. */
export class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="crash" role="alert">
        <h1>Physarum ran into a problem</h1>
        <p>Your tasks and worktrees are safe. Load the window again to go on: terminals start fresh, and Claude panes pick up their conversations.</p>
        <pre>{error.stack ?? error.message}</pre>
        <div className="buttons">
          <button className="primary" autoFocus onClick={() => location.reload()}>Load again</button>
          <button onClick={() => void api.writeClipboard(error.stack ?? error.message)}>Copy details</button>
          <button onClick={() => api.close()}>Close</button>
        </div>
      </main>
    )
  }
}
