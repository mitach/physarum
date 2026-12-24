import type { Agent, Card, Job, PlannedTask, Role } from './types'

export const MAX_TASKS = 30
const MAX_DETAILS = 12_000

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** Who a plan can give tasks to. */
export interface Team {
  roles: Pick<Role, 'id' | 'name'>[]
  agents: Pick<Agent, 'id' | 'name'>[]
}

function pick(what: string, value: unknown, from: { id: string; name: string }[]): string | undefined {
  const wanted = text(value).toLowerCase()
  if (!wanted) return undefined
  const found = from.find((x) => x.id.toLowerCase() === wanted || x.name.toLowerCase() === wanted)
  if (!found) throw `There is no ${what} "${text(value)}". ${from.length ? `Choose from: ${from.map((x) => x.name).join(', ')}.` : 'Leave it out.'}`
  return found.id
}

/** Tasks as an agent wrote them. Throws what is wrong, for the agent to read. */
export function readTasks(value: unknown, team: Team = { roles: [], agents: [] }): PlannedTask[] {
  return list(value).map((t) => {
    const from = (t ?? {}) as Record<string, unknown>
    const task: PlannedTask = { id: text(from.id), title: text(from.title).replace(/\s*\n\s*/g, ' '), details: text(from.details), after: list(from.after).map(text).filter(Boolean) }
    const role = pick('role', from.role, team.roles)
    const agent = pick('agent', from.agent, team.agents)
    const model = text(from.model)
    const files = list(from.files).map(text).filter(Boolean)
    if (role) task.role = role
    if (agent) task.agent = agent
    if (/^[\w.:[\]-]{1,60}$/.test(model)) task.model = model
    if (files.length) task.files = files.slice(0, 40)
    if (from.compete === true) task.compete = true
    if (!/^[\w-]{1,20}$/.test(task.id)) throw `"${task.id}" is not a usable id. Use something short such as T1.`
    if (!task.title) throw `${task.id} needs a title.`
    // Forgetting this would start a task before what it builds on is there.
    if (!Array.isArray(from.after)) throw `Say which tasks ${task.id} comes after, as "after": ["T1"], or [] when it can start right away.`
    if (task.details.length > MAX_DETAILS) throw `The details of ${task.id} are too long. Keep them under ${MAX_DETAILS} characters.`
    return task
  })
}

/** Throws when tasks can't all be done: ids that repeat or don't exist, or tasks waiting for each other. */
export function checkTasks(tasks: Pick<PlannedTask, 'id' | 'after'>[]): void {
  if (!tasks.length) throw 'There are no tasks.'
  if (tasks.length > MAX_TASKS) throw `That is ${tasks.length} tasks. Use at most ${MAX_TASKS}.`
  const byId = new Map(tasks.map((t) => [t.id, t]))
  if (byId.size < tasks.length) throw 'Two tasks have the same id.'
  const state = new Map<string, 'open' | 'done'>()
  const visit = (id: string, from: string) => {
    const task = byId.get(id)
    if (!task) throw `${from} comes after ${id}, which doesn't exist.`
    if (state.get(id) === 'open') throw `${id} would wait for itself.`
    if (state.has(id)) return
    state.set(id, 'open')
    for (const next of task.after) visit(next, id)
    state.set(id, 'done')
  }
  for (const t of tasks) visit(t.id, t.id)
}

/** What agents are told besides their task. */
export const workerNote = (goal: string) =>
  `\n\nThis is one part of a bigger job, which other agents work on too: ${goal.length > 600 ? `${goal.slice(0, 600)}...` : goal}\nDo only your part. If something that matters is unclear, stop and ask; the lead of the job answers. ` +
  'Commit your work on this branch when you are done. You are already in the right folder, so use plain git commands without cd or -C.'

export const tasksOf = (cards: Card[], job: Job): Card[] => cards.filter((c) => c.job === job.id && !c.lead)

export const planned = (card: Card): PlannedTask => {
  const [title, ...rest] = card.text.split('\n')
  return {
    id: card.task!, title, details: rest.join('\n'), after: card.needs ?? [],
    ...(card.role && { role: card.role }), ...(card.agentId && { agent: card.agentId }), ...(card.model && { model: card.model }), ...(card.touches && { files: card.touches })
  }
}
export const taskText = (t: PlannedTask) => `${t.title}\n${t.details}`.trim()

/** Tasks that must be accepted before this one can start. */
export const missing = (cards: Card[], card: Card): string[] =>
  (card.needs ?? []).filter((id) => cards.some((c) => c.job === card.job && c.task === id && c.stage !== 'done'))

/** A file or folder in a form that can be compared. Everything from a wildcard on counts as a folder. */
const place = (path: string) => path.replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/[^/]*[*?{[].*$/, '').replace(/\/+$/, '').toLowerCase()
const meet = (a: string, b: string) => !a || !b || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)

/** Tasks under way that change the same files. Starting now would end in a merge conflict. */
export function clashing(cards: Card[], card: Card): string[] {
  const mine = (card.touches ?? []).map(place)
  return cards
    .filter((c) => c.job === card.job && c.id !== card.id && !c.lead && c.task !== card.rival && c.stage !== 'todo' && c.stage !== 'done')
    .filter((c) => c.touches?.some((path) => mine.some((m) => meet(m, place(path)))))
    .map((c) => c.task!)
}

export interface PlanChange {
  add: PlannedTask[]
  change: PlannedTask[]
  drop: string[]
}

/** Work out a change against the tasks there are. Throws what is wrong with it. */
export function readChange(value: Record<string, unknown>, cards: Card[], team?: Team): PlanChange {
  const waiting = (id: string) => {
    const card = cards.find((c) => c.task === id)
    if (!card) throw `There is no task ${id}.`
    if (card.stage !== 'todo') throw `${id} has already started. Use message_task instead.`
    return card
  }
  const drop = list(value.drop).map(text)
  drop.forEach(waiting)
  const add = readTasks(value.add, team)
  const change = readTasks(
    list(value.change).map((t) => {
      const from = (t ?? {}) as Partial<PlannedTask>
      const now = planned(waiting(text(from.id)))
      return { ...now, ...Object.fromEntries(Object.entries(from).filter(([, v]) => v !== undefined && v !== null)) }
    }),
    team
  )
  if (!add.length && !change.length && !drop.length) throw 'That changes nothing.'
  const left = cards.filter((c) => !drop.includes(c.task!) && !change.some((t) => t.id === c.task)).map(planned)
  // Nothing should wait for a task that is gone.
  checkTasks([...left, ...change, ...add].map((t) => ({ id: t.id, after: t.after.filter((id) => !drop.includes(id)) })))
  return { add, change, drop }
}

const MAX_LESSONS = 6000
/** Add what a lead learned to what is known about a project, without repeating it. */
export function withLessons(known: string, learned: string): string {
  const lines = known.split('\n').filter(Boolean)
  for (const line of learned.split('\n').map((l) => l.trim().replace(/^[-*]\s*/, '')).filter(Boolean)) if (!lines.includes(`- ${line}`)) lines.push(`- ${line}`)
  while (lines.join('\n').length > MAX_LESSONS) lines.shift()
  return lines.join('\n')
}
