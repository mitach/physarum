import { api } from './api'
import { parsePlan } from './parsePlan'
import { notify, useStore } from './store'

export interface Plan {
  run: string
  cwd: string
  goal: string
  state: 'running' | 'ready' | 'failed'
  tasks: { text: string; on: boolean }[]
  error?: string
}

const PROMPT = `Split the goal below into tasks for coding agents. Read the project first, so the tasks fit how it is built.
- Each agent works alone in its own copy of the project and sees only its own task, so say everything it needs, including the files involved.
- Agents may work at the same time. Avoid tasks that change the same parts of the same files.
- Each task should be worth merging by itself. If one must come before another, list it first and say so in the later one.
- Use as few tasks as make sense, at most 12.
Reply with only a JSON array: [{"title": "one short line", "details": "what to do and how to tell it is done"}]

The goal:
`

export async function makePlan(cwd: string, goal: string, agentId: string): Promise<void> {
  const agent = useStore.getState().agents.find((a) => a.id === agentId)
  if (!agent) return
  cancelPlan()
  const run = crypto.randomUUID()
  const plan: Plan = { run, cwd, goal, state: 'running', tasks: [] }
  useStore.setState({ plan })
  const { ok, output } = await api.runReview(run, cwd, agent.command, PROMPT + goal).catch((e) => ({ ok: false, output: String(e) }))
  // It may have been cancelled or replaced.
  if (useStore.getState().plan?.run !== run) return
  const tasks = ok ? parsePlan(output) : []
  useStore.setState({
    plan: tasks.length
      ? { ...plan, state: 'ready', tasks: tasks.map((text) => ({ text, on: true })) }
      : { ...plan, state: 'failed', error: output.slice(-2000) || 'The agent gave no answer.' }
  })
  if (useStore.getState().dialog !== 'plan') notify(tasks.length ? 'Your plan is ready.' : 'The plan could not be made.')
}

export function cancelPlan(): void {
  const { plan } = useStore.getState()
  if (plan?.state === 'running') api.stopJob(plan.run)
  useStore.setState({ plan: null })
}
