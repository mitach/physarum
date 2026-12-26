import { api } from './api'
import { useStore } from './store'
import type { AlertKind, Ask } from './types'

export interface Alert {
  kind: AlertKind
  title: string
  body: string
  /** The pane that a click shows, `night` for the summary, or `job:` and its id. */
  open: string
  /** What the lead of a job asks. */
  ask?: Ask
  /** Whether it still matters, for when it is told later. */
  still?: () => boolean
}

/** Where alerts go besides this PC. */
let toPhone: ((alert: Alert) => void) | null = null
export const connectPhone = (send: (alert: Alert) => void) => void (toPhone = send)

/** Tell only the phone, such as about a pane that is in view, since nobody may be looking at it. */
export function alertPhone(alert: Alert): void {
  if (useStore.getState().alerts[alert.kind].phone) toPhone?.(alert)
}

/** Every alert goes through here, so each place gets the kinds chosen for it. */
export function alert(alert: Alert, phone = true): void {
  const { alerts, night, jobs } = useStore.getState()
  const wanted = alerts[alert.kind]
  // Whoever is asleep next to the PC only needs to hear that it is over.
  const quiet = (night && !night.ended) || (jobs.some((j) => j.away) && alert.kind !== 'night')
  if (wanted.pc && !quiet && !document.hasFocus()) api.notify(alert.title, alert.body, alert.open)
  if (phone) alertPhone(alert)
}
