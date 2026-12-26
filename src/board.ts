import { api } from './api'
import { cardTitle, currentCard, nextCard, promptFor } from './cards'
import { missing } from './jobplan'
import { takesModel } from './review'
import { roleNote } from './roles'
import { actions, agentFor, notify, paneOf, useStore } from './store'
import { brief, dropMail, heldBy } from './team'
import { TerminalSession } from './terminals'
import type { Card } from './types'

export const COMMIT_PROMPT = 'Commit all of your work on this branch with a clear message.'
export const resolvePrompt = (target: string) =>
  `Merge ${target} into your current branch with git and resolve the conflicts so that the changes from both sides are kept. ` +
  'Check that the result works, then commit the merge. If the two sides truly contradict each other, ask me which to keep.'

interface Obstacle {
  text: string
  /** The agent will be free later. */
  busy?: boolean
}

/** Why a pane can't be sent a prompt now. */
function obstacle(paneId: string): Obstacle | null {
  const s = useStore.getState()
  const pane = paneOf(s, paneId)
  if (!pane || !agentFor(s, pane).command) return { text: 'That is a terminal. Pick a pane with an agent.' }
  const session = TerminalSession.forPane(paneId)
  if (!session) return { text: 'That agent is still starting. Try again in a moment.' }
  if (!session.hasAgent) return { text: 'That agent has quit. Restart its pane first.' }
  // Sending presses Enter, which would answer the question instead.
  if (s.activity[paneId] === 'needs-input') return { text: 'That agent is asking you something. Answer it first.', busy: true }
  // It may be showing a menu about the limit, where Enter would choose something.
  if (s.activity[paneId] === 'blocked') return { text: 'That agent was stopped by a usage limit or a server problem. Look at its terminal first.' }
  if (s.activity[paneId] === 'working' || s.status[paneId] === 'working') return { text: 'That agent is still working. Wait until it has finished.', busy: true }
  return null
}

function send(paneId: string, text: string): boolean {
  const problem = obstacle(paneId)
  if (problem) notify(problem.text)
  else TerminalSession.forPane(paneId)!.submit(text)
  return !problem
}

/** Send a follow-up to an agent and show it, unless that would disturb. */
export function ask(paneId: string, prompt: string, message: string, quiet = false): boolean {
  if (!send(paneId, prompt)) return false
  actions.followCard(paneId, 'working')
  if (quiet) return true
  actions.reveal(paneId)
  notify(message)
  return true
}

/** Send something to a card's agent without disturbing anyone, starting the agent again when
 *  it isn't running. Returns why that isn't possible, or null. */
export function tell(card: Card, text: string, restart = false): string | null {
  const s = useStore.getState()
  if (!card.pane) return 'It has no agent.'
  const pane = paneOf(s, card.pane.id)
  const session = pane && TerminalSession.forPane(pane.id)
  // A task that never arrived goes along with what it is told now.
  if (card.unsent) text = `${card.unsent}\n\n${text}`
  // A pane of an open tab gets its terminal a moment after it appears.
  const opening = pane && !session && s.workspaces.some((w) => w.panes[pane.id] && s.started[w.id])
  if (opening || session?.isStarting) return 'Its agent is still starting. Try again in a moment.'
  if (session?.hasAgent && !restart) {
    if (s.activity[pane!.id] === 'needs-input') return 'Its agent is asking the user something that only they can answer.'
    const problem = obstacle(pane!.id)
    if (problem) return problem.text
    if (session.isDrafting) return 'Someone is typing in its terminal. Try again in a moment.'
    // At its start an agent may ask about the folder, and Enter would answer that. Those that
    // can begin with a task are started again instead.
    if (card.unsent && takesModel(agentFor(s, pane!).command)) actions.restartWith(pane!.id, text)
    else session.submit(text)
  } else {
    // Only Claude panes resume their conversation. Others need to hear about the task again.
    const prompt = card.pane.sessionId || card.lead || card.unsent ? text : `You worked on this task in this folder before:\n${promptFor(card)}\n\nNow do this:\n${text}`
    if (pane) actions.restartWith(pane.id, prompt)
    else actions.reopenWith(card, prompt, true)
  }
  if (!card.lead) actions.patchCard(card.id, { stage: 'working', unsent: undefined })
  return null
}

/** Pass on what the user wrote elsewhere to an open agent. Returns why that isn't possible, or null. */
export function remark(paneId: string, text: string): string | null {
  const problem = obstacle(paneId)
  if (problem) return problem.text
  const session = TerminalSession.forPane(paneId)!
  if (session.isDrafting) return 'Something is typed in its terminal but not sent yet, so this would end up in the middle of it.'
  session.submit(text)
  actions.followCard(paneId, 'working')
  return null
}

function handOver(card: Card, paneId: string): boolean {
  if (!send(paneId, card.unsent ?? promptFor(card) + roleNote(useStore.getState().roles.find((r) => r.id === card.role)))) return false
  const now = Date.now()
  const pane = paneOf(useStore.getState(), paneId)
  actions.patchCard(card.id, { stage: 'working', pane, started: now, tokensFrom: now, unsent: undefined, after: undefined })
  return true
}

/** Hand a card to an open agent, or queue it there when the agent is busy. */
export function giveCard(cardId: string, paneId: string): void {
  const s = useStore.getState()
  const card = s.cards.find((c) => c.id === cardId)
  if (!card) return
  if (card.pane && paneOf(s, card.pane.id) && !(card.unsent && card.pane.id === paneId)) {
    return notify('This task already has an agent. Move it to To do first to give it to another one.')
  }
  if (card.job && !card.unsent && s.jobs.some((j) => j.id === card.job)) return notify('This task is part of a job, which starts its own agents.')
  const current = currentCard(s.cards, paneId)
  const onTask = current && current !== card && (current.stage === 'working' || current.stage === 'waiting')
  if (!card.unsent && (onTask || obstacle(paneId)?.busy)) {
    if (card.stage !== 'todo') actions.moveCard(cardId, 'todo')
    actions.patchCard(cardId, { after: paneId })
    return notify(`Queued. ${agentFor(s, paneOf(s, paneId)!).name} takes it after its current task.`)
  }
  if (handOver(card, paneId)) actions.reveal(paneId)
}

/** Give a pane's agent the next task in its queue, if it is free and its last one went well. */
export function advance(paneId: string): void {
  const s = useStore.getState()
  const next = nextCard(s.cards, paneId)
  if (!next || obstacle(paneId) || s.activity[paneId] === 'idle' || s.activity[paneId] === 'failed') return
  const current = currentCard(s.cards, paneId)
  if (current?.stage === 'working' || current?.stage === 'waiting') return
  if (current?.stage === 'review' && (current.check?.state === 'running' || current.check?.state === 'failed')) return
  if (handOver(next, paneId)) notify(`${agentFor(s, paneOf(s, paneId)!).name} started its next task: ${cardTitle(next)}`)
}

interface StartOptions {
  /** Require a worktree. */
  isolate?: boolean
  /** Added to what the agent is told. */
  note?: string
  /** Leave the keyboard where it is. */
  quiet?: boolean
  /** Let Claude commit without asking. */
  mayCommit?: boolean
  /** Let Claude edit files in its worktree without asking. */
  mayEdit?: boolean
}

/** Open a new agent for a card, in its own worktree when that is turned on. Returns what went wrong, if anything. */
export async function startCard(cardId: string, options: StartOptions = {}): Promise<string | undefined> {
  const problem = await tryStart(cardId, options)
  if (problem) notify(problem)
  return problem
}

async function tryStart(cardId: string, { isolate: must, ...options }: StartOptions): Promise<string | undefined> {
  const s = useStore.getState()
  const card = s.cards.find((c) => c.id === cardId)
  if (!card || s.busy) return undefined
  const agents = s.agents.filter((a) => a.command)
  const agent = agents.find((a) => a.id === (card.agentId ?? s.cardAgent)) ?? agents.find((a) => a.id === s.cardAgent) ?? agents[0]
  if (!agent) return 'Add an agent in Settings first.'
  const job = s.jobs.find((j) => j.id === card.job)
  if (job) {
    const waits = missing(s.cards, card)
    if (waits.length) return `It has to wait for ${waits.join(', ')}.`
    const held = heldBy(s.cards, card)
    if (held) return `${card.task} ${held}.`
    const problem = await actions.openForCard(card, agent.id, true, { ...options, note: brief(card, job), mayCommit: job.mayCommit, mayEdit: job.mayEdit, team: true })
    if (!problem) dropMail(job.id, card.task!)
    return problem
  }
  const isolate = (must || s.isolateCards || !!card.group) && (await api.gitProject(card.cwd)) !== null
  // Attempts in the same folder would overwrite each other.
  if (card.group && !isolate) return 'Comparing agents needs a git repository with a commit.'
  if (must && !isolate) return 'Its project needs a git repository with a commit.'
  return actions.openForCard(card, agent.id, isolate, { ...options, note: roleNote(s.roles.find((r) => r.id === card.role)) + (options.note ?? '') })
}

export function reopenCard(cardId: string): void {
  const card = useStore.getState().cards.find((c) => c.id === cardId)
  if (card?.pane) actions.openPane(card.cwd, card.pane)
}
