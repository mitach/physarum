import { connectPhone, type Alert } from './alerts'
import { api } from './api'
import { remark, startCard } from './board'
import { cardTitle, currentCard, sameProject, uniqueProjects } from './cards'
import { matters } from './inbox'
import { tasksOf } from './jobplan'
import { decide, pauseJob, resumeJob, tellLead } from './lead'
import { answerWith, AUTO, buttonsFor, canGoAuto, choiceOf, commandIn, describe, HELP, plain, quietHours, whenToTell } from './phonetext'
import { headline } from './report'
import { recentReport } from './reporting'
import { actions, agentFor, folderName, knownProjects, paneName, paneOf, useStore } from './store'
import { TerminalSession } from './terminals'
import type { Ask, Buttons, Question, Said } from './types'

const get = useStore.getState
const CHECK_MS = 10_000
const MAX_REMEMBERED = 600

/** What a message on the phone is about, for when it is answered. */
interface Topic {
  /** Stands for the message in its buttons. Random, so that buttons from before a restart do nothing. */
  key: string
  text: string
  message?: number
  pane?: string
  question?: Question
  ask?: Ask
  job?: string
  /** A task to add, or one that was added. */
  task?: string
  card?: string
  projects?: string[]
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
/** Until when the user wants no sounds. */
let quietUntil = 0
/** Only the summary makes a sound then. */
const atNight = () => {
  if (Date.now() < quietUntil) return true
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
      send({ text: lines.filter(Boolean).join('\n\n'), pane, ask }, (key) => (ask && ask.kind !== 'question' ? [[['Approve', `${key}:yes`], ['Decline', `${key}:no`]]] : pane ? [[['Show screen', `${key}:screen`]]] : []), Date.now() < quietUntil || (alert.kind !== 'night' && atNight()))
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
  const { question, ask, pane, job, task, card, projects } = topic
  if (act === 'stop' && pane) {
    const session = TerminalSession.forPane(pane)
    if (!session?.hasAgent || !paneOf(get(), pane)) return say('That agent is not running any more.')
    session.interrupt()
    trace(pane, 'Stopped from the phone')
    return send({ text: `Interrupted ${plain(nameOf(pane))}. Reply to this message to tell it how to go on.`, pane })
  }
  if (job && (act === 'pause' || act === 'go')) {
    const now = get().jobs.find((j) => j.id === job)
    if (!now) return say('That job is over.')
    if (act === 'pause' ? now.state === 'paused' || now.state === 'ready' : now.state !== 'paused') return say(`Nothing to do. ${jobLine(job)}`)
    if (act === 'pause') pauseJob(job, 'you')
    else if ((now.why === 'time' && now.minutes) || (now.why === 'tokens' && now.maxTokens)) return say('It reached a limit that you set. Raise the limit on the PC first.')
    else resumeJob(job)
    return offerJob(job)
  }
  if (task && act.startsWith('put')) {
    const cwd = projects?.[Number(act.slice(3))]
    if (!cwd || topic.over) return say(topic.over ? 'That task was added already.' : 'That project is gone.')
    topic.over = true
    return addTask(cwd, task, topic)
  }
  if (card && act === 'start') {
    const found = get().cards.find((c) => c.id === card)
    if (!found || found.stage !== 'todo') return say(found ? 'That task has started already.' : 'That task is gone.')
    if (get().busy) return say('Physarum is busy right now. Press it again in a moment.')
    const problem = await startCard(card, { quiet: true })
    return close(topic, problem ? `Not started. ${problem}` : 'An agent has started on it.')
  }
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

const agentsNow = () => {
  const s = get()
  return s.workspaces.flatMap((w) => (s.started[w.id] ? Object.values(w.panes) : [])).filter((p) => agentFor(s, p).command)
}
/** Buttons that each stand for something else. */
function pick(text: string, list: { label: string; act: string; about: Omit<Topic, 'key' | 'text'> }[]): void {
  const keys = list.slice(0, 20).map(({ label, act, about }): Buttons[number] => {
    const topic: Topic = { key: crypto.randomUUID().slice(0, 13), text: '', ...about }
    topics.push(topic)
    return [[short(plain(label), 50), `${topic.key}:${act}`]]
  })
  send({ text }, () => keys, true)
}

const jobLine = (id: string): string => {
  const s = get()
  const job = s.jobs.find((j) => j.id === id)
  if (!job) return ''
  const tasks = tasksOf(s.cards, job).filter((c) => !c.lost)
  const state = { planning: 'planning', working: 'working', paused: 'paused', ready: 'ready for your review' }[job.state]
  return `The lead in ${plain(folderName(job.cwd))} is ${state}${tasks.length ? `, with ${tasks.filter((c) => c.stage === 'done').length} of ${tasks.length} tasks accepted` : ''}.`
}
const offerJob = (id: string): void => {
  const paused = get().jobs.find((j) => j.id === id)?.state === 'paused'
  send({ text: jobLine(id), job: id }, (key) => [[paused ? ['Continue', `${key}:go`] : ['Pause', `${key}:pause`]]], true)
}

/** Everything in the inbox. What can be answered comes as a message of its own. */
function inbox(): void {
  const list = matters(get())
  if (!list.length) return say('Nothing waits for you.')
  const line = (m: (typeof list)[number]) => `${m.project ? `${plain(folderName(m.project))}: ` : ''}${short(plain(m.title), 100)}${m.detail ? `\n${short(plain(m.detail), 200)}` : ''}`
  const asks = list.filter((m) => m.ask).slice(0, 5)
  const rest = list.filter((m) => !asks.includes(m))
  for (const { ask, ...m } of asks) {
    const lines = [line(m), short(plain(ask!.text), 1500)]
    if (ask!.tasks) lines.push(short(ask!.tasks.map((t) => `${t.id}. ${plain(t.title)}`).join('\n'), 1500))
    lines.push(ask!.kind === 'question' ? 'Reply to this message to answer.' : 'Reply to this message to tell the lead something first.')
    send({ text: lines.join('\n\n'), ask }, (key) => (ask!.kind === 'question' ? [] : [[['Approve', `${key}:yes`], ['Decline', `${key}:no`]]]), true)
  }
  if (!rest.length) return
  const seen = rest.slice(0, 12)
  const more = rest.length > seen.length ? `\n\nAnd ${rest.length - seen.length} more.` : ''
  pick(`${seen.map(line).join('\n\n')}${more}`, seen.flatMap((m) => (m.pane ? [{ label: `Screen: ${m.title}`, act: 'screen', about: { pane: m.pane } }] : [])))
}

/** How far every project is. */
function progress(): void {
  const s = get()
  const names = { working: 'at work', waiting: 'stopped', review: 'in review', todo: 'to do' } as const
  const parts = uniqueProjects(s.cards.map((c) => c.cwd)).flatMap((cwd) => {
    const here = s.cards.filter((c) => sameProject(c.cwd, cwd) && !c.lead && !c.lost)
    const job = s.jobs.find((j) => sameProject(j.cwd, cwd))
    const counts = (Object.keys(names) as (keyof typeof names)[]).flatMap((stage) => {
      const n = here.filter((c) => c.stage === stage).length
      return n ? [`${n} ${names[stage]}`] : []
    })
    if (!counts.length && !job) return []
    const now = here.filter((c) => c.stage === 'working').slice(0, 5).map((c) => `- ${short(plain(cardTitle(c)), 80)}`)
    return [[plain(folderName(cwd)), counts.join(', '), job ? jobLine(job.id) : '', ...now].filter(Boolean).join('\n')]
  })
  say(short(parts.join('\n\n') || 'There are no open tasks.', 3500))
}

async function addTask(cwd: string, text: string, from?: Topic): Promise<void> {
  const [id] = actions.addCards(cwd, [text])
  const said = `Added to ${plain(folderName(cwd))}: ${short(plain(text.split('\n')[0]), 200)}`
  if (from) await close(from, `Added to ${plain(folderName(cwd))}.`)
  send({ text: said, card: id }, (key) => [[['Start it now', `${key}:start`]]], true)
}
function newTask(text: string): Promise<void> | void {
  if (!text) return say('Write the task after the command, such as: /new Fix the login')
  const s = get()
  const open = uniqueProjects(s.workspaces.map((w) => w.cwd))
  const projects = (open.length ? open : knownProjects()).slice(0, 20)
  if (!projects.length) return say('No project is open in Physarum.')
  if (projects.length === 1) return addTask(projects[0], text)
  send({ text: `Which project is this for?\n\n${short(plain(text), 1000)}`, task: text, projects }, (key) => projects.map((p, i) => [[short(plain(folderName(p)), 50), `${key}:put${i}`]]), true)
}

function stopSomething(): void {
  const s = get()
  const busy = agentsNow().filter((p) => (s.status[p.id] === 'working' || s.activity[p.id] === 'working') && !p.lead)
  const list = [
    ...s.jobs.filter((j) => j.state !== 'ready').map((j) => ({ label: `${j.state === 'paused' ? 'Continue' : 'Pause'} the lead in ${folderName(j.cwd)}`, act: j.state === 'paused' ? 'go' : 'pause', about: { job: j.id } })),
    ...busy.map((p) => ({ label: `Stop ${nameOf(p.id)}`, act: 'stop', about: { pane: p.id } }))
  ]
  if (!list.length) return say('No agent is at work.')
  pick('What should stop? A paused lead stops its agents too.', list)
}

function quiet(text: string): void {
  const hours = quietHours(text)
  if (hours === null) return say('Say for how many hours, up to 24, such as /quiet 2. Or /quiet off.')
  quietUntil = hours ? Date.now() + hours * 3600_000 : 0
  say(hours ? `No sounds until ${new Date(quietUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Messages still arrive. /quiet off ends it.` : 'Messages make a sound again.')
}

async function report(): Promise<void> {
  const { projects } = await recentReport(24)
  if (!projects.length) return say('Nothing happened in the last 24 hours.')
  const parts = projects.slice(0, 12).map((p) => {
    const done = p.finished.slice(0, 6).map((f) => `- ${short(plain(f.title), 90)}`)
    return [`${plain(p.name)}: ${headline(p)}`, ...done, p.finished.length > 6 ? `- and ${p.finished.length - 6} more` : ''].filter(Boolean).join('\n')
  })
  say(short(`The last 24 hours\n\n${parts.join('\n\n')}`, 3500))
}

const COMMANDS: Record<string, (rest: string) => Promise<void> | void> = {
  status, inbox, tasks: progress, new: newTask, stop: stopSomething, report, quiet,
  screen() {
    const list = agentsNow().map((p) => ({ label: nameOf(p.id), act: 'screen', about: { pane: p.id } }))
    if (!list.length) return say('No agents are open.')
    pick('Whose terminal?', list)
  },
  help: () => say(HELP),
  start: () => say(HELP)
}

function heard({ text, button, about }: Said): Promise<void> | void {
  if (!answers()) return
  if (button) {
    const [key, act] = button.split(':')
    const topic = topics.find((t) => t.key === key)
    return topic ? pressed(topic, act ?? '') : say('That message is from before Physarum was last started. Send /status to see how things are now.')
  }
  if (!text) return
  // The first commands also work without the slash.
  const command = commandIn(/^(status|help|start)$/i.test(text.trim()) ? `/${text}` : text)
  if (command && Object.hasOwn(COMMANDS, command[0])) return COMMANDS[command[0]](command[1])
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
