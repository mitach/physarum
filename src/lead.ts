import { alert } from './alerts'
import { api } from './api'
import { COMMIT_PROMPT, resolvePrompt, startCard, tell } from './board'
import { byPriority, cardTitle, duration, projectKey, workedFor } from './cards'
import { checkTasks, clashing, missing, readChange, readTasks, taskText, tasksOf, withLessons, type PlanChange } from './jobplan'
import { checksFor, isSettled, plain, takesModel } from './review'
import { MODELS } from './roles'
import { actions, agentFor, folderName, notify, paneOf, useStore } from './store'
import { isShort, mustWait, startedAgent } from './memory'
import { inShort, isMuch, read, size, tidy } from './notes'
import { addNote, deliver, heldBy, teamTool } from './team'
import { TerminalSession } from './terminals'
import { LEAD_NOTE, troubles } from './trouble'
import type { Ask, Card, Job, JobLimits, PlannedTask } from './types'

const get = useStore.getState
const TICK_MS = 1000
/** How often time and tokens are counted. */
const COUNT_MS = 20_000
const REST_MS = 30 * 60_000
const MAX_PATCH = 60_000

const short = (text: string, max = 1200) => (text.length > max ? `${text.slice(0, max)}...` : text)

/** Who the lead can give tasks to. */
const team = () => ({ roles: get().roles.filter((r) => r.on), agents: get().agents.filter((a) => takesModel(a.command)) })
const isClaude = (agentId: string) => /claude/i.test(get().agents.find((a) => a.id === agentId)?.command ?? '')

/** While the user is away, nobody is there to approve anything. */
const levelOf = (j: Job) => (j.away ? 'alone' : j.level)

const LEVELS = {
  steps: 'The user approves the plan, starts each task and approves each merge.',
  key: 'The user approves the plan and changes to it. You decide the rest.',
  alone: 'The user approves the plan. After that you decide, and only ask when you really cannot go on.'
}

/** What the user asked for on top. */
function extras(j: Job): string {
  const lessons = get().lessons[projectKey(j.cwd)]
  return [
    j.debate && 'When you propose the plan, a second agent questions it first. You hear what it says, improve the plan where it is right, and propose it again.',
    j.compete && 'For a task that is hard or decides a lot, set compete to true. Two agents then do it apart from each other, as T1 and T1b. Review both when both are finished, and accept the better one. The other is thrown away. This costs twice the tokens, so use it once or twice at most.',
    j.tryIt && 'Before you finish, have a last task start the result and use it the way the user would, with the usual cases and a few odd ones. It fixes what is small and reports the rest. Then say in finish_job, as tried, what was tried and what happened.',
    'In finish_job, add as learned what would have saved you time in this project: how to run or test it, where things are, traps. A few short lines, only about the project itself and only what holds beyond this job. Nothing about Physarum, its tools or how this job went.',
    lessons && `Earlier leads learned this about the project. It may be out of date:\n${lessons}`
  ].filter(Boolean).join('\n\n')
}

function teamText(j: Job): string {
  const { roles, agents } = team()
  const name = agents.find((a) => a.id === j.worker)?.name
  return [
    roles.length && `Roles you can give a task. Its agent gets instructions for that role:\n${roles.map((r) => `- ${r.name}: ${r.about}`).join('\n')}\nUse a role where it helps. Most jobs need two or three of them, not all.`,
    `Agents: ${agents.map((a) => a.name).join(', ')}. Leave agent out for ${name ?? 'the usual one'}.${agents.some((a) => isClaude(a.id)) ? ` Claude's models are haiku for simple and mechanical tasks, sonnet for most, and opus for hard ones. Leave model out when unsure.` : ''}`
  ].filter(Boolean).join('\n\n')
}

const intro = (j: Job, goal: string) => `You lead a job in Physarum, an app that runs several coding agents side by side. You plan, review and decide. Other agents write the code, so don't change files yourself.

Your tools, from the physarum server:
- get_job()
- propose_plan(summary, tasks: [{id, title, details, after, role, agent, model, files, compete}]), where after lists the ids of tasks that must be accepted first, or is []
- change_plan(reason, add, change, drop), with the same kind of tasks, and drop a list of ids
- review_task(id)
- accept_task(id, note)
- message_task(id, text)
- look_at_task(id), to see what an agent is doing while it works, and stop_task(id)
- ask_user(question)
- finish_job(summary, learned, tried)
- add_note(text) and read_notes(ids), shared with all agents of the job
- tidy_notes(merge: [{notes, text}], drop), to keep those notes few and short

How it works:
1. Read the project. If the goal is unclear in a way that matters, use ask_user first.
2. Call propose_plan with as few tasks as make sense. Each agent works alone in its own copy of the project and sees only its own task. List the files and folders each task will change in files: tasks that share some never run at the same time.
3. Then stop and wait. Don't poll. Messages that begin with [Physarum] tell you what happened, and tasks start by themselves.
4. When a task has finished, call review_task. Keep it brief: does it do what the task says, and is anything clearly wrong? Don't ask for matters of taste. Then accept_task, or message_task with what to fix.
5. When an agent stopped with a question, answer it with message_task. Use ask_user for what only the user can decide.
6. When you hear that a task isn't getting anywhere, look_at_task. Then leave it, or stop_task and message_task with a better way, or change_plan.
7. If something unexpected turns up, use change_plan.
8. When the goal is met, call finish_job. The user merges the result.

${j.done ? `Work only counts as done when this is true. Check every point before you accept a task or finish the job, as far as it applies:\n${j.done}\n\n` : ''}${teamText(j)}

${extras(j)}

Your folder is the job's own branch, where accepted tasks are combined. ${LEVELS[levelOf(j)]} Up to ${j.atOnce} agents work at once.${checksFor(j.cwd) ? ` These checks run on finished work: ${checksFor(j.cwd)}` : ''}

The goal:
${goal}`

export interface JobSetup extends JobLimits {
  cwd: string
  goal: string
  /** Agents for the lead and for the tasks. */
  agentId: string
  model?: string
  worker: string
  done?: string
}

/** Open a lead in a branch of its own and give it the goal. Returns what went wrong, if anything. */
export async function startJob({ cwd, goal, agentId, model, ...limits }: JobSetup): Promise<string | undefined> {
  if (get().jobs.some((j) => projectKey(j.cwd) === projectKey(cwd))) return 'This project already has a lead. End or finish its job first.'
  if ((await api.gitProject(cwd).catch(() => null)) === null) return 'A job needs a git repository with a commit.'
  const [id] = actions.addCards(cwd, [goal], { lead: true })
  actions.patchCard(id, { job: id })
  const fresh: Job = { ...limits, id, cwd, dir: '', branch: '', state: 'planning', asks: [], news: [], told: {}, held: [], log: [{ at: Date.now(), text: 'Started' }], time: 0, tokens: 0 }
  useStore.setState((s) => ({ doneMeans: { ...s.doneMeans, [projectKey(cwd)]: limits.done ?? '' } }))
  const problem = await actions.openLead(fresh, agentId, model, intro(fresh, goal))
  if (problem) actions.deleteCards([id])
  return problem
}

export const WHY: Record<NonNullable<Job['why']>, string> = {
  you: 'You paused it.',
  time: 'It reached its time limit.',
  tokens: 'It reached its token limit.',
  lead: 'The lead has quit or its pane was closed.',
  closed: 'Physarum was closed.'
}

/** The decisions in a job, as text to keep. */
export const decisions = (j: Job): string =>
  j.log.filter((l) => l.by).map((l) => `- ${new Date(l.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: ${l.by === 'lead' ? `The lead: ${l.text}` : l.text}`).join('\n')

const isBusy = (c: Card) => c.stage === 'working' || c.check?.state === 'running'

/** Everything about leading one job. Each has its own, so that several can go on side by side. */
function leadOf(id: string) {
  const job = () => get().jobs.find((j) => j.id === id)
  const change = (next: Partial<Job>) => useStore.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...next } : j)) }))
  const jobCard = () => get().cards.find((c) => c.id === id)
  const tasks = () => tasksOf(get().cards, job()!)
  const note = (text: string, by?: 'you' | 'lead') => actions.noteOnJob(id, text, by)
  /** Queue something for the lead to read once it is free. */
  const news = (text: string) => change({ news: [...job()!.news, text] })
  /** Says whose it is, when there is more than one. */
  const of = () => (get().jobs.length > 1 ? ` in ${folderName(job()!.cwd)}` : '')

  /** Stop starting things and interrupt everyone, including the lead. */
  function pauseJob(reason: Job['why']): void {
    const j = job()
    if (!j || j.state === 'paused' || j.state === 'ready') return
    const s = get()
    const held = tasks().filter((c) => c.stage === 'working').map((c) => c.id)
    const lead = jobCard()?.pane?.id
    for (const pane of [...held.map((id) => s.cards.find((c) => c.id === id)?.pane?.id), lead]) {
      if (pane && (s.activity[pane] === 'working' || s.status[pane] === 'working')) TerminalSession.forPane(pane)?.interrupt()
    }
    change({ state: 'paused', before: j.state, why: reason, held })
    // One that was only just started hasn't begun yet, and has to be caught when it does.
    const early = held.filter((id) => !get().activity[s.cards.find((c) => c.id === id)?.pane?.id ?? ''])
    const until = Date.now() + 20_000
    const timer = setInterval(() => {
      if (!early.length || Date.now() > until || job()?.id !== j.id || job()?.state !== 'paused') return clearInterval(timer)
      for (const id of [...early]) {
        const pane = get().cards.find((c) => c.id === id)?.pane?.id
        if (!pane || get().activity[pane] !== 'working') continue
        TerminalSession.forPane(pane)?.interrupt()
        early.splice(early.indexOf(id), 1)
      }
    }, 300)
    note(reason === 'you' ? 'Paused' : `Paused: ${WHY[reason!]}`)
    if (reason !== 'you' && reason !== 'closed') alert({ kind: 'waiting', title: `The job${of()} is paused`, body: WHY[reason!], open: `job:${id}` })
  }

  /** Go on after a pause, with other limits if some are given. */
  function resumeJob(limits: Partial<JobLimits> = {}): void {
    const j = job()
    if (j?.state !== 'paused') return
    // Only Claude knows what it was doing before the app was closed.
    const anew = (card?: Card) => j.why === 'closed' && !!card?.pane && !card.pane.sessionId
    change({ ...limits, state: j.before ?? 'working', before: undefined, why: undefined, held: [] })
    note('Continued')
    actions.patchCard(j.id, { stage: 'working' })
    for (const id of j.held) {
      const card = get().cards.find((c) => c.id === id)
      if (card?.stage === 'waiting' && !(card.pane && get().activity[card.pane.id] === 'needs-input')) tell(card, 'Continue with your task where you left off.', anew(card))
    }
    const text = 'The job was paused and continues now. Call get_job if you are unsure where things stand, and go on.'
    const card = jobCard()
    if (!card?.pane || (!anew(card) && TerminalSession.forPane(card.pane.id)?.hasAgent)) return news(text)
    // Claude knows its conversation when it starts again. Others begin anew.
    if (tell(card, card.pane.sessionId ? `[Physarum] ${text}` : `${intro(job()!, card.text)}\n\nThis job is already under way. ${text}`, anew(card))) news(text)
  }

  /** Finish or give up. What was made stays on the board, and only tasks that never started go. */
  function endJob(): void {
    const j = job()
    if (!j) return
    if (j.state !== 'paused') pauseJob('you')
    if (questioning) api.stopJob(questioning)
    if (j.away) goAway()
    const open = tasks()
    actions.deleteCards(open.filter((c) => c.stage === 'todo').map((c) => c.id))
    // From here on these are tasks like any other, compared with the project itself.
    for (const c of open) actions.patchCard(c.id, { base: undefined })
    const card = jobCard()
    if (card) actions.noteOnCard(card.id, 'What was decided', decisions(j))
    if (card) actions.patchCard(card.id, { lead: undefined, stage: card.stage === 'done' ? 'done' : 'review' })
    useStore.setState((s) => ({ jobs: s.jobs.filter((x) => x.id !== id) }))
  }

  const ask = (a: Omit<Ask, 'id' | 'job'>) => {
    const asked: Ask = { ...a, id: crypto.randomUUID(), job: id }
    change({ asks: [...job()!.asks, asked] })
    alert({ kind: 'waiting', title: `The lead${of()} needs you`, body: short(a.text, 150), open: `job:${id}`, ask: asked, still: () => !!job()?.asks.some((x) => x.id === asked.id) })
  }
  const answered = (a: Ask) => change({ asks: job()!.asks.filter((x) => x.id !== a.id) })

  /** Who does a task: as planned, else as its role says, else the job's usual agent. */
  function assigned(t: PlannedTask, j: Job): Partial<Card> {
    const role = get().roles.find((r) => r.id === t.role)
    const agentId = t.agent ?? role?.agentId ?? j.worker
    const model = t.model ?? role?.model
    // Claude's model names mean nothing to the others.
    return { role: role?.id, agentId, model: model && MODELS.includes(model) && !isClaude(agentId) ? undefined : model, touches: t.files }
  }

  function addTasks(list: PlannedTask[]): void {
    const j = job()!
    for (const t of list) {
      const second = `${t.id}b`
      const twice = !!t.compete && !!j.compete && ![...tasks().map((c) => c.task), ...list.map((x) => x.id)].includes(second)
      const card = { job: j.id, needs: t.after, base: j.dir, ...assigned(t, j) }
      actions.addCards(j.cwd, [taskText(t)], { ...card, task: t.id, rival: twice ? second : undefined })
      if (!twice) continue
      // Another kind of agent makes for a better contest.
      const other = team().agents.find((a) => a.id !== card.agentId)
      actions.addCards(j.cwd, [taskText(t)], { ...card, task: second, rival: t.id, ...(other && { agentId: other.id, model: undefined }) })
    }
  }

  function applyChange({ add, change: changed, drop }: PlanChange): void {
    // Without the task itself, its second attempt goes too. The other way round, the task stays.
    const gone = tasks().filter((c) => (drop.includes(c.task!) || (c.task === `${c.rival}b` && drop.includes(c.rival!))) && c.stage === 'todo')
    actions.deleteCards(gone.map((c) => c.id))
    for (const c of tasks()) if (c.rival && !tasks().some((x) => x.task === c.rival)) actions.patchCard(c.id, { rival: undefined })
    for (const t of changed) {
      for (const card of tasks().filter((c) => (c.task === t.id || c.rival === t.id) && c.stage === 'todo')) actions.patchCard(card.id, { text: taskText(t), needs: t.after, ...assigned(t, job()!) })
    }
    addTasks(add)
    for (const c of tasks()) if (c.needs?.some((id) => drop.includes(id))) actions.patchCard(c.id, { needs: c.needs.filter((id) => !drop.includes(id)) })
  }

  /** The user's answer to something the lead asked for. `tasks` is the plan as they left it. */
  async function decide(a: Ask, yes: boolean, comment = '', edited?: PlannedTask[]): Promise<void> {
    if (!job()?.asks.some((x) => x.id === a.id)) return
    const said = comment.trim() && ` They say: ${comment.trim()}`
    if (a.kind === 'question') {
      answered(a)
      note(`You answered "${short(a.text, 200)}": ${short(comment.trim(), 200)}`, 'you')
      return news(`The user answered your question "${short(a.text, 200)}": ${comment.trim()}`)
    }
    if (!yes) {
      answered(a)
      note(`You declined: ${short(a.text, 200)}`, 'you')
      return news(`The user declined ${a.kind === 'plan' ? 'the plan' : a.kind === 'change' ? 'the change to the plan' : `merging ${a.task}`}.${said || ' Ask them what they would like instead.'}`)
    }
    if (a.kind === 'plan') {
      const kept = edited ?? a.tasks!
      const ids = new Set(kept.map((t) => t.id))
      answered(a)
      addTasks(kept.map((t) => ({ ...t, after: t.after.filter((id) => ids.has(id)) })))
      // Approved during a pause, the work begins when that is over.
      change(job()!.state === 'paused' ? { before: 'working' } : { state: 'working' })
      note(`You approved a plan with ${kept.length} ${kept.length === 1 ? 'task' : 'tasks'}`, 'you')
      const same = JSON.stringify(kept) === JSON.stringify(a.tasks)
      return news(`The user approved the plan${same ? '' : ' with changes, which get_job shows'}. Tasks are starting.${said}`)
    }
    if (a.kind === 'change') {
      answered(a)
      try {
        // Tasks may have started since the lead asked.
        applyChange(readChange(a.change as unknown as Record<string, unknown>, tasks(), team()))
        note(`You approved a change: ${short(a.text, 200)}`, 'you')
        news(`The user approved your change to the plan.${said}`)
      } catch (e) {
        news(`The user approved your change to the plan, but it no longer fits. ${e}`)
      }
      return
    }
    answered(a)
    const result = await accept(a.task!, a.text).catch((e) => `That didn't work. ${e}`)
    if (job()) news(`The user approved merging ${a.task}. ${result}${said}`)
  }

  /** Something the user wants the lead to know. */
  function tellLead(text: string): void {
    actions.tellLead(id, text)
    note(`You said: ${short(text, 200)}`)
  }

  const find = (id: unknown): Card => {
    const card = tasks().find((c) => c.task === id)
    if (!card) throw `There is no task ${id}. Tasks are: ${tasks().map((c) => c.task).join(', ') || 'none yet'}.`
    return card
  }

  const stateOf = (card: Card): string => {
    const waits = missing(get().cards, card)
    if (card.lost) return `thrown away, because ${card.rival} was kept`
    if (card.stage === 'todo') return waits.length ? `waits for ${waits.join(', ')}` : heldBy(get().cards, card) || (levelOf(job()!) === 'steps' ? 'waits for the user to start it' : isShort(get()) ? 'waits until this PC has more memory free' : 'starts when an agent is free')
    if (card.stage === 'waiting') return card.pane && get().activity[card.pane.id] === 'needs-input' ? 'asks the user for permission' : 'stopped before it was done'
    return { working: 'being worked on', review: 'finished, waits for your review', done: 'accepted' }[card.stage]
  }

  function describe(): string {
    const j = job()!
    const list = tasks().map((c) => `- ${c.task} "${cardTitle(c)}": ${stateOf(c)}${c.needs?.length ? ` (after ${c.needs.join(', ')})` : ''}`)
    return [
      `Goal:\n${jobCard()?.text}`,
      `State: ${j.state}. ${LEVELS[levelOf(j)]}`,
      list.length ? `Tasks:\n${list.join('\n')}` : 'There are no tasks yet. Use propose_plan.',
      j.notes?.length ? `Notes, shortened. read_notes shows them in full:\n${inShort(j.notes)}` : '',
      ...j.asks.map((a) => `Waiting for the user: ${a.kind}: ${short(a.text, 300)}`)
    ].filter(Boolean).join('\n\n')
  }

  /** Combine a finished task into the job's branch. Returns what the lead should know. */
  async function accept(id: string, why: string): Promise<string> {
    const card = find(id)
    const j = job()!
    const own = card.pane?.worktree
    if (card.stage !== 'review' || !isSettled(card.id) || card.check?.state === 'running') throw `${id} can't be accepted now: ${card.stage === 'review' ? 'its checks are still running' : stateOf(card)}.`
    const found = own && (await api.listWorktrees(j.dir)).find((w) => w.branch === own.branch)
    if (found?.changed) {
      const problem = tell(card, COMMIT_PROMPT)
      return `Its work isn't committed yet. ${problem ?? 'I asked its agent to commit. You hear when it has.'}`
    }
    if (found?.ahead) {
      const conflict = await api.mergeWorktree(j.dir, own!.branch)
      if (conflict) {
        const problem = tell(card, resolvePrompt(conflict.target))
        note(`${id} conflicts in ${conflict.files.join(', ')}`)
        return `Nothing was merged, because it conflicts with accepted work in ${conflict.files.join(', ')}. ${problem ?? 'I asked its agent to resolve that. You hear when it has. Then accept it again.'}`
      }
    }
    actions.noteOnCard(card.id, 'Accepted by the lead', why)
    actions.moveCard(card.id, 'done')
    note(`Accepted ${id}: ${short(why || cardTitle(card), 200)}`, 'lead')
    if (own) void discard(card, own.branch, own.path, j.dir)
    const rival = card.rival && tasks().find((c) => c.task === card.rival && c.stage !== 'done')
    if (rival) {
      actions.noteOnCard(rival.id, `${id} was kept instead`)
      actions.patchCard(rival.id, { lost: true })
      actions.moveCard(rival.id, 'done')
      if (rival.pane?.worktree) void discard(rival, rival.pane.worktree.branch, rival.pane.worktree.path, j.dir, true)
    }
    // Reports about them that weren't read yet are out of date now.
    const settled = [card, rival].flatMap((c) => (c ? [`${c.task} "`] : []))
    change({ news: job()!.news.filter((n) => !settled.some((s) => n.startsWith(s))) })
    const left = tasks().filter((c) => c.stage !== 'done')
    if (found?.ahead) void checkCombined(id, j)
    return [
      found?.ahead ? 'Merged into the job\'s branch.' : 'It changed no files, so there was nothing to merge.',
      rival && `The other attempt, ${rival.task}, is closed and thrown away. There is nothing left to do about it.`,
      left.length ? `${left.length} ${left.length === 1 ? 'task is' : 'tasks are'} left.` : 'That was the last task. Call finish_job if the goal is met, or change_plan if something is missing.',
      left.some((c) => c.stage === 'todo') && 'Tasks that waited for this one start by themselves.'
    ].filter(Boolean).join(' ')
  }

  /** Close an accepted task's agent and remove its copy of the project. */
  async function discard(card: Card, branch: string, path: string, dir: string, force = false): Promise<void> {
    if (card.pane && paneOf(get(), card.pane.id)) actions.closePane(card.pane.id, false)
    const left = await api.removeWorktree(dir, branch, force).catch(() => true)
    if (!left) actions.forgetWorktree(path)
  }

  let combinedRun = ''
  /** Parts that work alone can still fail together. */
  async function checkCombined(id: string, j: Job): Promise<void> {
    const command = checksFor(j.cwd)
    if (!command) return
    const run = (combinedRun = crypto.randomUUID())
    change({ combined: 'running' })
    const { ok, output } = await api.runCheck(run, j.dir, command).catch((e) => ({ ok: false, output: String(e) }))
    // Something else may have been accepted since, which gets checks of its own.
    if (job()?.id !== j.id || combinedRun !== run) return
    change({ combined: ok ? 'passed' : 'failed' })
    note(`Checks ${ok ? 'passed' : 'failed'} on the job's branch after ${id}`)
    if (!ok) news(`After merging ${id}, the checks fail on the job's branch. Add a task to fix it unless a coming task does. End of the output:\n${plain(output).slice(-2500)}`)
  }

  let questioning = ''
  /** Have a second agent look for what is wrong with a plan. */
  async function question(j: Job, summary: string, plan: PlannedTask[]): Promise<void> {
    if (questioning) return
    const run = (questioning = crypto.randomUUID())
    // A different agent sees different things.
    const lead = jobCard()?.pane?.agentId
    const agent = team().agents.find((a) => a.id !== lead) ?? team().agents[0]
    note(`${agent.name} questions the plan`)
    const prompt = [
      'Another agent has planned the job below. Find what is wrong with the plan before anyone starts. Read the project where you need to.',
      'Look for: parts of the goal that no task covers, wrong assumptions about the project, tasks in the wrong order or that change the same files, a simpler way, and risks nobody mentions.',
      'List only what matters, most important first, each with what to do instead. At most 8 points. If the plan is good, say so in one sentence.',
      j.compete ? 'Two agents do a task marked "two attempts", and the better result is kept. The user has allowed that, and it needs no other tasks.' : '',
      `\nThe goal:\n${jobCard()?.text ?? ''}`,
      `\nThe plan: ${summary}\n${plan.map((t) => `- ${t.id} ${t.title}${t.after.length ? ` (after ${t.after.join(', ')})` : ''}${t.compete && j.compete ? ' (two attempts)' : ''}: ${short(t.details, 800)}`).join('\n')}`
    ].filter(Boolean).join('\n')
    const { ok, output } = await api.runReview(run, j.dir, agent.command, prompt).catch((e) => ({ ok: false, output: String(e) }))
    if (questioning === run) questioning = ''
    if (job()?.id !== j.id) return
    const said = ok ? plain(output).trim().slice(-6000) : ''
    change({ critique: said })
    news(said ? `A second agent looked at your plan and says:\n${said}\n\nImprove the plan where it is right, and call propose_plan again.` : 'The second opinion on your plan didn\'t work out. Call propose_plan again as it is.')
  }

  /** Leave the lead alone until a time, or come back. */
  function goAway(until?: number): void {
    const j = job()
    if (!j || j.away === until) return
    change({ away: until })
    if (get().night?.ended !== undefined || !get().night) void api.keepAwake(get().jobs.some((x) => x.away)).catch((e) => notify(String(e)))
    const time = until && new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    note(until ? `You are away until ${time}` : 'You are back', 'you')
    if (j.state === 'ready') return
    news(until
      ? `The user is away until ${time}. Decide alone, also about changes to the plan. When a question comes up, make a sensible choice and mention it in your summary. Only leave alone what can't be undone.`
      : `The user is back. ${LEVELS[j.level]}`)
  }

  /** What each of the lead's tools does. Throws a string when the lead did something wrong. */
  const TOOLS: Record<string, (args: Record<string, unknown>) => Promise<string> | string> = {
    get_job: describe,

    propose_plan({ summary, tasks: list }) {
      if (tasks().length) throw 'The plan was already approved. Use change_plan.'
      const plan = readTasks(list, team())
      checkTasks(plan)
      if (job()!.debate && job()!.critique === undefined) {
        void question(job()!, String(summary ?? ''), plan)
        return 'A second agent looks at the plan first. Stop here. You get a message with what it says.'
      }
      // A better plan replaces one that is still waiting.
      change({ asks: job()!.asks.filter((a) => a.kind !== 'plan') })
      note(`Proposed a plan with ${plan.length} tasks`)
      ask({ kind: 'plan', text: String(summary ?? ''), tasks: plan })
      return 'The user sees the plan now. Stop here. You get a message when they have decided.'
    },

    change_plan({ reason, ...rest }) {
      if (!tasks().length) throw 'There is no approved plan yet. Use propose_plan.'
      const wanted = readChange(rest, tasks(), team())
      const why = String(reason ?? '')
      if (levelOf(job()!) === 'alone') {
        applyChange(wanted)
        note(`Changed the plan: ${short(why, 200)}`, 'lead')
        return 'The plan is changed.'
      }
      ask({ kind: 'change', text: why, change: wanted })
      return 'The user has to approve this. You get a message when they have decided. Go on with other work meanwhile.'
    },

    async review_task({ id }) {
      const card = find(id)
      if (card.stage === 'done') throw card.lost ? `${id} was thrown away, because ${card.rival} was kept.` : `${id} was already accepted.`
      if (card.stage !== 'review') throw `${id} isn't finished: ${stateOf(card)}.`
      const own = card.pane?.worktree
      const { patch, truncated } = own ? await api.listChanges(job()!.dir, own.branch) : { patch: '', truncated: false }
      const cut = truncated || patch.length > MAX_PATCH
      return [
        `Task ${id}: ${card.text}`,
        card.said && `Its agent says:\n${card.said}`,
        card.check ? `Checks: ${card.check.state}${card.check.state === 'failed' ? `\n${card.check.output.slice(-2500)}` : ''}` : 'No checks ran.',
        job()!.done && `Before you accept it, check each point that applies:\n${job()!.done}`,
        patch ? `Changes${cut ? `, cut off because they are long. Read the rest in ${own?.path}` : ''}:\n${patch.slice(0, MAX_PATCH)}` : 'It changed no files.'
      ].filter(Boolean).join('\n\n')
    },

    async accept_task({ id, note: why }) {
      const text = String(why ?? '')
      if (levelOf(job()!) !== 'steps') return accept(String(id), text)
      const card = find(id)
      if (card.stage !== 'review') throw `${id} isn't finished: ${stateOf(card)}.`
      if (!job()!.asks.some((a) => a.kind === 'accept' && a.task === id)) ask({ kind: 'accept', text: text || cardTitle(card), task: card.task })
      return 'The user has to approve this. You get a message when they have decided.'
    },

    message_task({ id, text }) {
      const card = find(id)
      if (card.stage === 'todo' || card.stage === 'done') throw `${id} has no agent now: ${stateOf(card)}.`
      if (!String(text ?? '').trim()) throw 'The message is empty.'
      const problem = tell(card, String(text))
      if (problem) throw problem
      actions.noteOnCard(card.id, LEAD_NOTE, String(text))
      note(`To ${id}: ${short(String(text), 200)}`)
      return 'Sent. You hear when its agent stops again.'
    },

    async look_at_task({ id }) {
      const card = find(id)
      const pane = card.pane && paneOf(get(), card.pane.id)
      if (!pane) throw `${id} has no agent now: ${stateOf(card)}.`
      const own = card.pane!.worktree
      const { patch } = own ? await api.listChanges(job()!.dir, own.branch).catch(() => ({ patch: '' })) : { patch: '' }
      return [
        `${id}: ${stateOf(card)}, ${duration(workedFor(card, Date.now()))} of work so far.`,
        `The end of its terminal:\n${TerminalSession.forPane(pane.id)?.tail(50) || '(empty)'}`,
        patch ? `Its changes so far:\n${short(patch, 20_000)}` : 'It has changed no files yet.'
      ].join('\n\n')
    },

    stop_task({ id }) {
      const card = find(id)
      if (card.stage !== 'working') throw `${id} isn't working: ${stateOf(card)}.`
      TerminalSession.forPane(card.pane!.id)?.interrupt()
      actions.followCard(card.pane!.id, 'idle')
      // The lead knows, so it needs no news of this.
      const now = get().cards.find((c) => c.id === card.id)
      change({ told: { ...job()!.told, [card.id]: now?.since ?? 0 } })
      note(`Stopped ${id}`, 'lead')
      return 'It has stopped. Use message_task to tell it how to go on, or change_plan.'
    },

    ask_user({ question }) {
      if (!String(question ?? '').trim()) throw 'The question is empty.'
      ask({ kind: 'question', text: String(question) })
      note(`Asked you: ${short(String(question), 200)}`)
      return job()!.away ? 'The user is away and sees your question later. Go on with what you can, and make a sensible choice where you need one.' : 'The user sees your question. You get the answer as a message.'
    },

    add_note: ({ text }) => addNote(job()!, 'The lead', text),
    read_notes: ({ ids }) => read(job()!.notes, ids),

    tidy_notes({ merge, drop }) {
      const before = job()!.notes
      const notes = tidy(before, merge, drop)
      change({ notes, tidied: size(notes) })
      note(`Tidied the notes, from ${before!.length} to ${notes.length}`, 'lead')
      return `There are ${notes.length} notes now, with ${size(notes)} characters.`
    },

    finish_job({ summary, despite, learned, tried }) {
      if (!String(summary ?? '').trim()) throw 'The summary is missing. Say what was done, how to try it, and anything left open.'
      const open = tasks().filter((c) => c.stage !== 'done')
      if (!tasks().length) throw 'Nothing was done yet. Use propose_plan.'
      if (open.length) throw `These tasks aren't accepted yet: ${open.map((c) => `${c.task} (${stateOf(c)})`).join(', ')}. Accept or drop them first.`
      const { combined } = job()!
      if (combined === 'running') throw 'The checks are still running on the job\'s branch. Try again in a minute.'
      if (combined === 'failed' && !String(despite ?? '').trim()) throw 'The checks fail on the job\'s branch. Add a task that fixes the cause. Only if they failed before this job too, finish with "despite" saying so.'
      if (combined === 'failed') note(`Finished although the checks fail: ${short(String(despite), 300)}`, 'lead')
      if (job()!.tryIt && !String(tried ?? '').trim()) throw 'The user wants the result tried before the job is finished. Have a task do that, then say in "tried" what was tried and what happened.'
      if (String(learned ?? '').trim()) {
        const key = projectKey(job()!.cwd)
        useStore.setState((s) => ({ lessons: { ...s.lessons, [key]: withLessons(s.lessons[key] ?? '', String(learned)) } }))
        note(`Learned about the project: ${short(String(learned), 400)}`)
      }
      change({ state: 'ready' })
      note('Handed the result to you')
      actions.patchCard(id, { said: tried ? `${summary}\n\nHow it was tried: ${tried}` : String(summary) })
      actions.moveCard(id, 'review')
      alert({ kind: job()!.away ? 'night' : 'finished', title: `The job${of()} is ready to review`, body: cardTitle(jobCard()!), open: `job:${id}` })
      return 'The user reviews the job now. They may come back with comments.'
    }
  }

  /** Run a tool for the lead, or for an agent on one of its tasks. */
  async function useTool(paneId: string, tool: string, args: Record<string, unknown>): Promise<string> {
    const j = job()!
    const worker = tasks().find((c) => c.pane?.id === paneId)
    if (worker) return teamTool(j, worker, tool, args ?? {})
    if (j.state === 'paused' && tool !== 'get_job') throw 'The user paused the job. Stop here until you hear that it continues.'
    return TOOLS[tool](args ?? {})
  }

  /** Tell the lead about tasks that have stopped since it last heard of them. */
  function report(j: Job): void {
    const told = { ...j.told }
    const found: string[] = []
    for (const card of tasks()) {
      if ((card.stage !== 'review' && card.stage !== 'waiting') || told[card.id] === (card.since ?? 0)) continue
      const name = `${card.task} "${cardTitle(card)}"`
      if (card.stage === 'review') {
        if (!isSettled(card.id) || card.check?.state === 'running') continue
        const twin = card.rival ? ` It is one of two attempts, with ${card.rival}. Accept the better one once both have finished.` : ''
        found.push(`${name} has stopped.${twin}${card.check ? ` Checks ${card.check.state}.` : ''}${card.said ? ` Its agent says: ${short(card.said)}` : ''}\nCall review_task, then accept_task or message_task.`)
      } else {
        const activity = card.pane && get().activity[card.pane.id]
        // Only the user can deal with these, and they have been told.
        if (activity === 'needs-input' || activity === 'blocked') continue
        if (card.unsent) {
          const pane = card.pane && paneOf(get(), card.pane.id)
          // An agent we can't start with a task gets it from the user.
          if (pane && TerminalSession.forPane(pane.id)?.hasAgent && !takesModel(agentFor(get(), pane).command)) continue
          found.push(`${name} has not begun, because its agent could not be started with the task. Use message_task to start it again. The whole task is sent along, so don't repeat it. If that fails twice, use ask_user.`)
        } else found.push(`${name} stopped before it was done${card.said ? `: ${short(card.said, 400)}` : '.'} Use message_task to have it go on.`)
      }
      told[card.id] = card.since ?? 0
    }
    if (found.length) change({ told, news: [...j.news, ...found] })
  }

  /** Every agent that starts pays for the notes, so they are kept short. */
  function watchNotes(j: Job): void {
    // Not again until there is a good deal more of them.
    if (!isMuch(j.notes) || (j.tidied !== undefined && size(j.notes) < j.tidied + 5000)) return
    change({ tidied: size(j.notes) })
    news(`The shared notes have grown to ${j.notes!.length}, with ${size(j.notes)} characters. When you have a moment, read them with read_notes and shorten them with tidy_notes: merge what belongs together into one short note, and drop what is out of date or only concerned tasks that are accepted. Keep every decision, name and trap that a coming task needs.`)
  }

  /** Point the lead to tasks that aren't getting anywhere. */
  function lookForTrouble(j: Job): void {
    for (const card of tasks()) {
      if (card.stage === 'done' || card.stage === 'todo') continue
      const known = j.warned?.[card.id] ?? []
      const fresh = troubles(card, Date.now()).filter((t) => !known.includes(t.key))
      if (!fresh.length) continue
      change({ warned: { ...job()!.warned, [card.id]: [...known, ...fresh.map((t) => t.key)] } })
      const what = fresh.map((t) => t.text).join(' and ')
      note(`${card.task} ${what}`)
      news(`${card.task} "${cardTitle(card)}" ${what}. Call look_at_task and decide how to go on.`)
    }
  }

  let counted = Date.now()
  async function count(): Promise<void> {
    const since = Math.min(Date.now() - counted, COUNT_MS * 2)
    counted = Date.now()
    const all = [jobCard(), ...tasks()].filter((c) => c !== undefined)
    // Finished tasks keep the number they ended with.
    const used = await Promise.all(all.map(async (c) => {
      const session = c.pane && (paneOf(get(), c.pane.id) ?? c.pane).sessionId
      const tokens = (session && c.tokensFrom && (await api.tokensUsed(session, c.tokensFrom).catch(() => null))) || c.tokens
      return tokens ? tokens.input + tokens.output : 0
    }))
    const j = job()
    if (!j || j.state === 'paused') return
    change({ time: j.time + (j.state === 'ready' ? 0 : since), tokens: used.reduce((a, b) => a + b, 0) })
    if (j.minutes && job()!.time >= j.minutes * 60_000) pauseJob('time')
    else if (j.maxTokens && job()!.tokens >= j.maxTokens) pauseJob('tokens')
  }

  async function step(j: Job): Promise<void> {
    const card = jobCard()
    // Merged or deleted, so there is nothing left to lead.
    if (!card || card.stage === 'done') return endJob()
    if (j.away && Date.now() >= j.away) goAway()
    if (j.state === 'paused') return
    if (!card.pane || !paneOf(get(), card.pane.id)) return pauseJob('lead')
    if (Date.now() - counted >= COUNT_MS) await count()
    if (job()?.state !== j.state) return

    deliver(job()!)
    report(job()!)
    lookForTrouble(job()!)
    watchNotes(job()!)
    for (const c of [card, ...tasks()]) {
      // Restarting is the only safe way on: its terminal may be showing a menu about the limit.
      const pane = c.pane?.id
      if (pane && get().activity[pane] === 'blocked') {
        const rest = job()!.rest?.[pane]
        if (!rest) change({ rest: { ...job()!.rest, [pane]: Date.now() + REST_MS } })
        else if (rest <= Date.now()) {
          change({ rest: { ...job()!.rest, [pane]: 0 } })
          tell(c, 'Continue where you left off.', true)
        }
      }
    }

    const waiting = job()!.news
    if (waiting.length) {
      const session = TerminalSession.forPane(card.pane.id)
      if (session && !session.hasAgent) {
        // An agent that starts again knows its conversation, or can ask for the state of the job.
        if (!session.isStarting) return pauseJob('lead')
      } else if (session && !session.isDrafting && tell(card, `[Physarum] ${waiting.join('\n\n[Physarum] ')}`) === null) {
        change({ news: job()!.news.slice(waiting.length) })
      }
    }

    if (j.state !== 'working' || levelOf(j) === 'steps' || get().busy) return
    if (tasks().filter(isBusy).length >= j.atOnce) return
    const { jobs, cards, leadsAtOnce } = get()
    const atWork = cards.filter((c) => !c.lead && isBusy(c) && jobs.some((x) => x.id === c.job)).length
    if ((leadsAtOnce && atWork >= leadsAtOnce) || mustWait(get(), atWork)) return
    const next = byPriority(tasks().filter((c) => c.stage === 'todo' && !missing(get().cards, c).length && !clashing(get().cards, c).length))[0]
    if (!next) return
    startedAgent()
    const problem = await startCard(next.id, { quiet: true })
    if (problem && job()) {
      pauseJob('you')
      notify(`The job${of()} is paused. ${problem}`)
    }
  }

  return { pauseJob, resumeJob, endJob, decide, tellLead, goAway, useTool, step }
}

const leads = new Map<string, ReturnType<typeof leadOf>>()
function lead(id: string) {
  const found = leads.get(id) ?? leadOf(id)
  leads.set(id, found)
  return found
}
export const pauseJob = (id: string, reason: Job['why']): void => lead(id).pauseJob(reason)
export const resumeJob = (id: string, limits?: Partial<JobLimits>): void => lead(id).resumeJob(limits)
export const endJob = (id: string): void => lead(id).endJob()
export const goAway = (id: string, until?: number): void => lead(id).goAway(until)
export const tellLead = (id: string, text: string): void => lead(id).tellLead(text)
/** The user's answer to something a lead asked for. `tasks` is the plan as they left it. */
export const decide = (a: Ask, yes: boolean, comment?: string, edited?: PlannedTask[]): Promise<void> => lead(a.job).decide(a, yes, comment, edited)

/** Run a tool for an agent that leads a job or works on one. */
async function callTool(paneId: string, tool: string, args: Record<string, unknown>): Promise<string> {
  const { cards, jobs } = get()
  const card = cards.find((c) => c.pane?.id === paneId && jobs.some((j) => j.id === c.job))
  if (!card) throw 'This job is over. There is nothing left to do for it.'
  return lead(card.job!).useTool(paneId, tool, args)
}

/** Answer the leads' calls, and keep their jobs moving. */
export function watchJobs(): void {
  api.onAgentCall((id, pane, tool, args) => {
    callTool(pane.split(':')[0], tool, args).then(
      (text) => api.answerCall(id, true, text),
      (e) => api.answerCall(id, false, String(e))
    )
  })
  const stepping = new Set<string>()
  let turn = 0
  setInterval(() => {
    const { jobs } = get()
    for (const id of leads.keys()) if (!jobs.some((j) => j.id === id)) leads.delete(id)
    // Another one goes first each time, so that they all get their share of the agents.
    turn = (turn + 1) % Math.max(1, jobs.length)
    for (const j of [...jobs.slice(turn), ...jobs.slice(0, turn)]) {
      if (stepping.has(j.id)) continue
      stepping.add(j.id)
      void lead(j.id).step(j)
        .catch((e) => console.error('The job had a problem', e))
        .finally(() => stepping.delete(j.id))
    }
  }, TICK_MS)
}
