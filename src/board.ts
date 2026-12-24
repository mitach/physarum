import { api } from './api'
import { cardTitle, currentCard, nextCard, promptFor } from './cards'
import { actions, agentFor, notify, paneOf, useStore } from './store'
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

function handOver(card: Card, paneId: string): boolean {
  if (!send(paneId, card.unsent ?? promptFor(card))) return false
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
  const isolate = (must || s.isolateCards || !!card.group) && (await api.gitProject(card.cwd)) !== null
  // Attempts in the same folder would overwrite each other.
  if (card.group && !isolate) return 'Comparing agents needs a git repository with a commit.'
  if (must && !isolate) return 'Its project needs a git repository with a commit.'
  return actions.openForCard(card, agent.id, isolate, options)
}

export function reopenCard(cardId: string): void {
  const card = useStore.getState().cards.find((c) => c.id === cardId)
  if (card?.pane) actions.openPane(card.cwd, card.pane)
}
