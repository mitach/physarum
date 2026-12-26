import type { MouseEvent } from 'react'
import { api } from '../api'
import { startCard } from '../board'
import { STAGES } from '../cards'
import { actions, paneOf, useStore } from '../store'
import type { Card } from '../types'
import { isLed } from './CardParts'
import { openMenu, type MenuItem } from './Menu'

const PRIORITIES = [['High', 'high'], ['Normal', undefined], ['Low', 'low']] as const

/** A right click on a task. */
export function openCardMenu(e: MouseEvent, card: Card): void {
  const s = useStore.getState()
  const led = isLed(s, card)
  const copy: MenuItem = { label: 'Copy text', icon: 'copy', run: () => api.writeClipboard(card.text) }
  if (card.lead) {
    return openMenu(e, { label: 'Job', groups: [{ items: [{ label: 'Open job', icon: 'lead', run: () => actions.openJob(card.id) }, copy] }] })
  }
  const items: MenuItem[] = [{ label: 'Open task', icon: 'edit', run: () => actions.editCard(card.id) }]
  if (card.stage === 'todo' && !led) items.unshift({ label: 'Start', icon: 'play', disabled: s.busy !== null, run: () => void startCard(card.id) })
  if (card.stage === 'review') items.unshift({ label: 'Review changes', icon: 'eye', run: () => actions.reviewCard(card.id) })
  if (card.pane && paneOf(s, card.pane.id)) items.push({ label: 'Go to its terminal', icon: 'terminal', run: () => actions.reveal(card.pane!.id) })
  items.push(copy)
  openMenu(e, {
    label: 'Task',
    groups: [
      { items },
      { title: 'Priority', items: PRIORITIES.map(([label, priority]) => ({ label, checked: card.priority === priority, run: () => actions.patchCard(card.id, { priority }) })) },
      // The lead decides where its tasks go.
      ...(led ? [] : [{ title: 'Move to', items: STAGES.filter((x) => x.id !== card.stage && x.id !== 'working').map((x) => ({ label: x.name, run: () => actions.moveCard(card.id, x.id) })) }])
    ]
  })
}
