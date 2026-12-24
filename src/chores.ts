import type { Chore } from './types'

export const RHYTHMS: { id: Chore['every']; name: string }[] = [
  { id: 'day', name: 'Every day' },
  { id: 'workday', name: 'Monday to Friday' },
  { id: 'week', name: 'Every Monday' },
  { id: 'month', name: 'On the 1st of the month' }
]

/** The next time after a moment that a chore is due. Goes by the calendar, so it holds when the clocks change. */
export function nextDue(every: Chore['every'], time: string, after: number): number {
  const [hours, minutes] = time.split(':').map(Number)
  const at = new Date(after)
  at.setHours(hours, minutes, 0, 0)
  const fits = () =>
    at.getTime() > after &&
    (every === 'day' || (every === 'workday' && at.getDay() % 6 !== 0) || (every === 'week' && at.getDay() === 1) || (every === 'month' && at.getDate() === 1))
  while (!fits()) {
    at.setDate(at.getDate() + 1)
    // An hour that a day skipped would otherwise move the time for good.
    at.setHours(hours, minutes, 0, 0)
  }
  return at.getTime()
}

/** What an agent answers when a chore turned out to be unnecessary. */
export const NOTHING = 'Nothing to do'
export const saysNothing = (said: string | undefined) => !!said && /^\W*nothing to do\b/i.test(said)

export const IDEAS: { name: string; text: string }[] = [
  { name: 'Update packages', text: 'Update the packages\nUpdate this project\'s dependencies to their newest compatible versions. Leave major versions alone, but list the ones that are out. Run the tests and the build afterwards, and take back any update that breaks them.' },
  { name: 'Look for bugs', text: 'Look for bugs in recent changes\nRead what changed in the last days in git. Look for real bugs: wrong results, crashes, missing cases. Prove each with a failing test, then fix it. Leave style and taste alone.' },
  { name: 'Repair the tests', text: 'Get all tests to pass\nRun the whole test suite three times. Fix tests that fail, and those that only fail sometimes. Find out whether the test or the code is wrong before you change either. Never weaken or skip a test to make it pass.' },
  { name: 'Correct the docs', text: 'Check the documentation against the code\nCompare the README and other documentation with what the code does now. Correct what is wrong or out of date, and try out the commands it gives. Add nothing that isn\'t needed.' }
]
