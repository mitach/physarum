import { api } from './api'
import { uniqueProjects } from './cards'
import { matters } from './inbox'
import { buildReport, HOUR, type Report } from './report'
import { projectOf } from './spending'
import { knownProjects, useStore } from './store'

/** What got done in the last hours, without counting lines, which takes long. */
export async function recentReport(hours: number): Promise<Report> {
  const now = Date.now()
  const from = now - hours * HOUR
  const used = await api.usageHistory(Math.ceil(hours / 24) + 1, new Date(from).toISOString()).catch(() => [])
  const dirs = uniqueProjects([...knownProjects(), ...used.map((u) => projectOf(u.cwd))].filter(Boolean))
  const repos = await api.workSince(dirs, from, false)
  const s = useStore.getState()
  const open = matters(s).map((m) => ({ id: m.id, title: m.title, detail: m.ask?.text ?? m.detail, project: m.project }))
  return buildReport({ cards: s.cards, open, used, repos }, from, now)
}
