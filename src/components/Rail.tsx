import { hint } from '../commands'
import { actions, useStore, type Dialog } from '../store'
import { Icon, type IconName } from './Icon'

/** The parts of the app, always one click away. */
export function Rail() {
  const board = useStore((s) => s.board && !s.fullBoard)
  const full = useStore((s) => s.fullBoard)
  const broadcast = useStore((s) => s.broadcast)
  const dialog = useStore((s) => s.dialog)
  const todo = useStore((s) => s.cards.filter((c) => c.stage === 'review' || c.stage === 'waiting').length)
  const asks = useStore((s) => s.job?.asks.length ?? 0)
  const button = (name: string, icon: IconName, id: string, on: boolean, run: () => void, badge = 0, className = '') => (
    <button className={`${on ? 'on' : ''} ${className}`} aria-label={`${name}${hint(id)}`} aria-pressed={on} onClick={run}>
      <Icon name={icon} size={18} />
      {badge > 0 && <span className="badge">{badge}</span>}
    </button>
  )
  const opens = (name: string, icon: IconName, id: NonNullable<Dialog>, badge = 0, className = '') => button(name, icon, id, dialog === id, () => actions.open(id), badge, className)
  return (
    <nav className="rail" aria-label="Main">
      {button('Task board', 'tasks', 'board', board, actions.toggleBoard, todo)}
      {button('All projects', 'grid', 'full-board', full, () => actions.showFullBoard(!full))}
      <hr />
      {opens('Lead agent', 'lead', 'job', asks)}
      {opens('Work overnight', 'night', 'night')}
      {opens('Plan with AI', 'spark', 'plan')}
      <hr />
      {opens('Worktrees', 'branch', 'worktrees')}
      {button('Broadcast', 'broadcast', 'broadcast', broadcast, actions.toggleBroadcast)}
      {opens('Keyboard shortcuts', 'keyboard', 'shortcuts', 0, 'last')}
      {opens('Settings', 'settings', 'settings')}
    </nav>
  )
}
