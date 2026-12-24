import type { Card } from './types'

const SLOW_MINUTES = 25
const MIN = 60_000

/** Notes that end up in a card's history and are counted here. */
export const FAILED_NOTE = 'Checks failed'
export const PASSED_NOTE = 'Checks passed'
export const LEAD_NOTE = 'Message from the lead'

export interface Trouble {
  /** The same trouble is only reported once. */
  key: string
  text: string
}

/** Signs that a task isn't getting anywhere. */
export function troubles(card: Card, now: number): Trouble[] {
  const found: Trouble[] = []
  if (card.stage === 'working' && card.since) {
    const times = Math.floor((now - card.since) / (SLOW_MINUTES * MIN))
    if (times) found.push({ key: `slow${times}@${card.since}`, text: `has been working for ${times * SLOW_MINUTES} minutes without stopping` })
  }
  const notes = (card.history ?? []).flatMap((h) => h.note ?? [])
  const fails = notes.filter((n) => n === FAILED_NOTE || n === PASSED_NOTE)
  const inRow = fails.length - 1 - fails.lastIndexOf(PASSED_NOTE)
  if (inRow >= 3) found.push({ key: `fails${inRow}`, text: `has failed its checks ${inRow} times in a row` })
  const talks = notes.filter((n) => n === LEAD_NOTE).length
  if (talks >= 4) found.push({ key: `talks${talks - (talks % 2)}`, text: `has been sent back to work ${talks} times` })
  return found
}
