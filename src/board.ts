import { api } from './api'
import { currentCard, promptFor } from './cards'
import { actions, agentFor, notify, paneOf, useStore } from './store'
import { TerminalSession } from './terminals'

export const COMMIT_PROMPT = 'Commit all of your work on this branch with a clear message.'
export const resolvePrompt = (target: string) =>
  `Merge ${target} into your current branch with git and resolve the conflicts so that the changes from both sides are kept. ` +
  'Check that the result works, then commit the merge. If the two sides truly contradict each other, ask me which to keep.'

/** Why a pane can't be sent a prompt now. */
function obstacle(paneId: string): string | null {
  const s = useStore.getState()
  const pane = paneOf(s, paneId)
  if (!pane || !agentFor(s, pane).command) return 'That is a terminal. Pick a pane with an agent.'
  const session = TerminalSession.forPane(paneId)
  if (!session) return 'That agent is still starting. Try again in a moment.'
  if (!session.hasAgent) return 'That agent has quit. Restart its pane first.'
  // Sending presses Enter, which would answer the question instead.
  if (s.activity[paneId] === 'needs-input') return 'That agent is asking you something. Answer it first.'
  if (s.activity[paneId] === 'working' || s.status[paneId] === 'working') return 'That agent is still working. Wait until it has finished.'
  return null
}

function send(paneId: string, text: string): boolean {
  const problem = obstacle(paneId)
  if (problem) notify(problem)
  else TerminalSession.forPane(paneId)!.submit(text)
  return !problem
}

/** Send a follow-up to an agent and show it. */
export function ask(paneId: string, prompt: string, message: string): boolean {
  if (!send(paneId, prompt)) return false
  actions.followCard(paneId, 'working')
  actions.reveal(paneId)
  notify(message)
  return true
}

/** Hand a card to an agent that is already running. */
export function giveCard(cardId: string, paneId: string): void {
  const s = useStore.getState()
  const card = s.cards.find((c) => c.id === cardId)
  if (!card) return
  if (card.pane && paneOf(s, card.pane.id) && !(card.unsent && card.pane.id === paneId)) {
    return notify('This task already has an agent. Move it to To do first to give it to another one.')
  }
  const current = currentCard(s.cards, paneId)
  if (current && current !== card && (current.stage === 'working' || current.stage === 'waiting')) {
    return notify('That agent is still on another task.')
  }
  if (!send(paneId, card.unsent ?? promptFor(card))) return
  actions.patchCard(cardId, { stage: 'working', pane: paneOf(s, paneId), started: Date.now(), unsent: undefined })
  actions.reveal(paneId)
}

/** Open a new agent for a card, in its own worktree when that is turned on. */
export async function startCard(cardId: string): Promise<void> {
  const s = useStore.getState()
  const card = s.cards.find((c) => c.id === cardId)
  if (!card || s.busy) return
  const agents = s.agents.filter((a) => a.command)
  const agent = agents.find((a) => a.id === (card.agentId ?? s.cardAgent)) ?? agents.find((a) => a.id === s.cardAgent) ?? agents[0]
  if (!agent) return notify('Add an agent in Settings first.')
  const isolate = s.isolateCards && (await api.gitProject(card.cwd)) !== null
  await actions.openForCard(card, agent.id, isolate)
}

export function reopenCard(cardId: string): void {
  const card = useStore.getState().cards.find((c) => c.id === cardId)
  if (card?.pane) actions.openPane(card.cwd, card.pane)
}
