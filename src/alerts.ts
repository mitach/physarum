import { api } from './api'
import { useStore } from './store'
import type { AlertKind } from './types'

export interface Alert {
  kind: AlertKind
  title: string
  body: string
  /** The pane that a click shows, or `night` for the summary. */
  open: string
}

/** Somewhere alerts can go besides this PC. */
interface Channel {
  send: (alert: Alert) => Promise<void>
}

/** A phone can't be reached yet. Whatever connects one only has to set this. */
let phone: Channel | null = null
export const connectPhone = (channel: Channel | null) => void (phone = channel)

/** Every alert goes through here, so each place gets the kinds chosen for it. */
export function alert(alert: Alert): void {
  const { alerts, night, job } = useStore.getState()
  const wanted = alerts[alert.kind]
  // Whoever is asleep next to the PC only needs to hear that it is over.
  const quiet = (night && !night.ended) || (job?.away && alert.kind !== 'night')
  if (wanted.pc && !quiet && !document.hasFocus()) api.notify(alert.title, alert.body, alert.open)
  if (wanted.phone) phone?.send(alert).catch((e) => console.warn('Phone alert failed', e))
}
