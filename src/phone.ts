import { connectPhone, type Alert } from './alerts'
import { api } from './api'
import { remark } from './board'
import { cardTitle, currentCard } from './cards'
import { matters } from './inbox'
import { decide, tellLead } from './lead'
import { answerWith, AUTO, buttonsFor, canGoAuto, choiceOf, describe, HELP, plain, whenToTell } from './phonetext'
import { actions, agentFor, paneName, paneOf, useStore } from './store'
import { TerminalSession } from './terminals'
import type { Ask, Buttons, Question, Said } from './types'

const get = useStore.getState
const CHECK_MS = 10_000
const MAX_REMEMBERED = 300

/** What a message on the phone is about, for when it is answered. */
interface Topic {
  /** Stands for the message in its buttons. Random, so that buttons from before a restart do nothing. */
  key: string
  text: string
  message?: number
  pane?: string
  question?: Question
  ask?: Ask
  /** The user's answer is on its way, or the question is over. */
  over?: boolean
}
const topics: Topic[] = []

interface Waiting {
  kind: Alert['kind']
  at: number
  still: () => boolean
  send: () => void
}
/** What to tell once nobody is at the PC. */
let waiting: Waiting[] = []

const answers = () => get().phone.answers
/** Only the summary makes a sound then. */
const atNight = () => {
  const { night, jobs } = get()
  return (!!night && !night.ended) || jobs.some((j) => j.away)
}
/** Whether a lead still waits for this answer. */
const asked = (ask: Ask) => get().jobs.some((j) => j.asks.some((a) => a.id === ask.id))
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}...` : text)

/** Telegram takes about one message a second, and they should arrive in order. */
let line: Promise<unknown> = Promise.resolve()
function send(topic: Omit<Topic, 'key'>, buttons: (key: string) => Buttons = () => [], silent = false): void {
  const entry: Topic = { ...topic, key: crypto.randomUUID().slice(0, 13) }
  topics.push(entry)
  if (topics.length > MAX_REMEMBERED) topics.shift()
  line = line
    .then(async () => {
      entry.message = await api.sendToPhone(entry.text, answers() ? buttons(entry.key) : [], silent)
      // Answered while this was on its way.
      if (entry.over) await close(entry, 'Answered on the PC.')
      await new Promise((r) => setTimeout(r, 1000))
    })
    .catch((e) => console.warn('Could not reach the phone', e))
}
const say = (text: string) => send({ text })

/** Take a message's buttons away and add how it ended. */
async function close(topic: Topic, how: string): Promise<void> {
  topic.over = true
  if (topic.message) await api.sendToPhone(`${topic.text}\n\n${how}`, [], true, topic.message).catch(() => {})
}

function later(entry: Waiting): void {
  waiting.push(entry)
  void look()
}

let looking = false
/** Tell what is still waiting to be told, if this is a good moment. */
async function look(): Promise<void> {
  if (looking || !waiting.length) return
  looking = true
  try {
    const idle = await api.idleSeconds()
    const list = waiting
    waiting = []
    for (const w of list) {
      if (!get().phoneLink?.bot || !w.still()) continue
      const when = whenToTell(w.kind, w.at, Date.now(), idle, get().phone.away)
      if (when === 'now') w.send()
      else if (when === 'later') waiting.push(w)
    }
  } finally {
    looking = false
  }
}

function told(alert: Alert): void {
  if (!get().phoneLink?.bot) return
  const { ask } = alert
  const pane = paneOf(get(), alert.open) ? alert.open : undefined
  later({
    kind: alert.kind,
    at: Date.now(),
    still: alert.still ?? (() => true),
    send() {
      const lines = [plain(alert.title), plain(ask && answers() ? short(ask.text, 1500) : alert.body)]
      if (ask?.tasks && answers()) lines.push(short(ask.tasks.map((t) => `${t.id}. ${plain(t.title)}`).join('\n'), 1500))
      if (answers()) {
        if (ask) lines.push(ask.kind === 'question' ? 'Reply to this message to answer.' : 'Reply to this message to tell the lead something first.')
        else if (pane && alert.kind === 'finished') lines.push('Reply to this message to tell it what to do next.')
      }
      send({ text: lines.filter(Boolean).join('\n\n'), pane, ask }, (key) => (ask && ask.kind !== 'question' ? [[['Approve', `${key}:yes`], ['Decline', `${key}:no`]]] : pane ? [[['Show screen', `${key}:screen`]]] : []), alert.kind !== 'night' && atNight())
    }
  })
}

const nameOf = (paneId: string): string => {
  const s = get()
  const pane = paneOf(s, paneId)
  const home = s.workspaces.find((w) => w.panes[paneId])
  return pane && home ? `${pane.title ?? paneName(s, pane)} in ${home.name}` : 'An agent'
}

const closed = new Set<number>()
/** Claude asks for permission, or something with a list of answers. */
export function askPhone(pane: string, question: Question): void {
  if (!get().phoneLink?.bot || !answers() || !get().alerts.waiting.phone) return
  later({
    kind: 'waiting',
    at: Date.now(),
    still: () => !closed.has(question.id),
    send() {
      const { text, whole } = describe(question)
      const choice = choiceOf(question)
      const end = !whole ? 'This is too long to show here, so it can only be allowed on the PC.' : choice ? 'Choose an answer, or reply to this message with your own.' : ''
      send({ text: [`${plain(nameOf(pane))} asks:`, text, end].filter(Boolean).join('\n\n'), pane, question }, (key) => buttonsFor(question, key), atNight())
    }
  })
}

/** Keep a trace on the task, since nobody saw it happen. */
function trace(pane: string | undefined, note: string, detail?: string): void {
  const card = pane && currentCard(get().cards, pane)
  if (card) actions.noteOnCard(card.id, note, detail)
}

async function answer(topic: Topic, decision: object, how: string, note: string): Promise<void> {
  if (topic.over) return say('That was answered already.')
  topic.over = true
  if (!(await api.answerQuestion(topic.question!.id, decision))) return close(topic, 'Answered on the PC.')
  trace(topic.pane, note, describe(topic.question!).text)
  await close(topic, how)
}

async function pressed(topic: Topic, act: string): Promise<void> {
  const { question, ask, pane } = topic
  if (act === 'screen' || act === 'talk') {
    const text = pane && TerminalSession.forPane(pane)?.tail(act === 'talk' ? 12 : 30).trim()
    if (!pane || !paneOf(get(), pane)) return say('Its pane is closed.')
    const lines = [`${plain(nameOf(pane))}:`, plain(text ? text.slice(-3000) : 'Its terminal is empty.')]
    if (act === 'talk') lines.push('Reply to this message to write to it.')
    return send({ text: lines.join('\n\n'), pane }, undefined, true)
  }
  if (question) {
    const { whole } = describe(question)
    if (act === 'deny') return answer(topic, { behavior: 'deny', message: 'The user denied this from their phone. Ask what they want instead, or find another way.' }, 'You denied it.', 'Denied from the phone')
    if (act === 'allow' && whole && !choiceOf(question)) return answer(topic, { behavior: 'allow' }, 'You allowed it once.', 'Allowed from the phone')
    if (act === 'auto' && whole && canGoAuto(question)) return answer(topic, AUTO, 'You allowed it, and switched it to auto mode.', 'Allowed and switched to auto mode from the phone')
    const option = act.startsWith('pick') ? choiceOf(question)?.options[Number(act.slice(4))] : undefined
    if (option !== undefined) return answer(topic, answerWith(question, option), `You chose: ${option}`, 'Answered from the phone')
  }
  if (ask && ask.kind !== 'question' && (act === 'yes' || act === 'no')) {
    if (topic.over || !asked(ask)) return close(topic, 'This was decided already.')
    topic.over = true
    await close(topic, act === 'yes' ? 'You approved it.' : 'You declined it.')
    await decide(ask, act === 'yes')
  }
}

function wrote(topic: Topic, text: string): Promise<void> | void {
  const { question, ask, pane } = topic
  if (question && !topic.over) {
    if (choiceOf(question)) return answer(topic, answerWith(question, text), `You answered: ${short(text, 300)}`, 'Answered from the phone')
    return say('It wants a yes or a no first. Use the buttons under its question.')
  }
  if (ask) {
    if (!get().jobs.some((j) => j.id === ask.job)) return say('That job is over.')
    if (ask.kind === 'question' && asked(ask)) {
      void decide(ask, true, text)
      return close(topic, `You answered: ${short(text, 300)}`)
    }
    tellLead(ask.job, text)
    return say('Told the lead.')
  }
  if (!pane || !paneOf(get(), pane)) return say(pane ? 'Its pane is closed.' : 'That message is not from an agent. Send /status to write to one.')
  const problem = remark(pane, text)
  if (problem) return say(`Not sent. ${problem}`)
  trace(pane, 'Written from the phone', text)
  say(`Sent to ${plain(nameOf(pane))}.`)
}

/** What every agent is doing, with a button for each to write to it. */
function status(): void {
  const s = get()
  const panes = s.workspaces.flatMap((w) => (s.started[w.id] ? Object.values(w.panes) : [])).filter((p) => agentFor(s, p).command).slice(0, 20)
  const doing = (id: string) =>
    s.activity[id] === 'needs-input' ? 'asks for something' : s.activity[id] === 'blocked' ? 'stopped by a limit' : s.status[id] === 'working' || s.activity[id] === 'working' ? 'working' : s.status[id] === 'exited' ? 'ended' : 'idle'
  const lines = panes.map((p) => {
    const card = currentCard(s.cards, p.id)
    return `${plain(nameOf(p.id))}: ${doing(p.id)}${card && card.stage !== 'done' ? ` (${short(plain(cardTitle(card)), 80)})` : ''}`
  })
  const open = matters(s).length
  const text = [lines.join('\n') || 'No agents are open.', open ? `${open} ${open === 1 ? 'thing waits' : 'things wait'} for you in the inbox.` : 'Nothing waits for you.', panes.length ? 'Pick one to write to it.' : ''].filter(Boolean).join('\n\n')
  const keys = panes.map((p) => {
    const topic: Topic = { key: crypto.randomUUID().slice(0, 13), text: '', pane: p.id }
    topics.push(topic)
    return [[short(plain(nameOf(p.id)), 50), `${topic.key}:talk`]] as Buttons[number]
  })
  send({ text }, () => keys, true)
}

function heard({ text, button, about }: Said): Promise<void> | void {
  if (!answers()) return
  if (button) {
    const [key, act] = button.split(':')
    const topic = topics.find((t) => t.key === key)
    return topic ? pressed(topic, act ?? '') : say('That message is from before Physarum was last started. Send /status to see how things are now.')
  }
  if (!text) return
  if (/^\/?status$/i.test(text)) return status()
  if (/^\/?(help|start)$/i.test(text)) return say(HELP)
  if (text.startsWith('/')) return say(`There is no such command.\n\n${HELP}`)
  const topic = about === null ? undefined : topics.find((t) => t.message === about)
  if (topic) return wrote(topic, text)
  say(about === null ? 'Reply to a message from an agent, so that it is clear who you mean. Or send /status and pick one. /help lists everything.' : 'That message is from before Physarum was last started. Send /status to pick an agent.')
}

/** Turn answering from the phone on or off, together with everything that needs it. */
export function allowAnswers(on: boolean): void {
  useStore.setState((s) => ({ phone: { ...s.phone, answers: on } }))
  api.hearPhone(on)
}

export async function forgetPhone(): Promise<void> {
  allowAnswers(false)
  waiting = []
  await api.unlinkPhone()
  useStore.setState({ phoneLink: null })
}

/** A message to see that it works. */
export const testPhone = () => api.sendToPhone('This is what a message from Physarum looks like.')

export function watchPhone(): void {
  connectPhone(told)
  api.onPhoneLinked((phoneLink) => {
    useStore.setState({ phoneLink })
    api.hearPhone(answers())
  })
  api.onPhoneSaid((said) => void Promise.resolve(heard(said)).catch((e) => say(`That didn't work. ${e}`)))
  api.onQuestionAnswered((id) => {
    closed.add(id)
    const topic = topics.find((t) => t.question?.id === id)
    if (!topic || topic.over) return
    topic.over = true
    void close(topic, topic.pane && paneOf(get(), topic.pane) ? 'Answered on the PC.' : 'Its pane was closed.')
  })
  void api.phoneStatus().then((phoneLink) => {
    useStore.setState({ phoneLink })
    if (phoneLink.bot && answers()) api.hearPhone(true)
  })
  setInterval(() => void look(), CHECK_MS)
}
