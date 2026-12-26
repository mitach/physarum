import type { Buttons, Question } from './types'

/** More than this doesn't fit into a message with something around it. */
const MAX = 3000

/** Characters that don't show, or that change the order of others, could hide what a command does. */
export const plain = (text: string): string =>
  text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`)

export interface Choice {
  question: string
  options: string[]
}

/** The single question with a list of answers that Claude asks, if it is one that buttons can answer. */
export function choiceOf({ tool, input }: Question): Choice | null {
  if (tool !== 'AskUserQuestion' || !Array.isArray(input.questions) || input.questions.length !== 1) return null
  const [q] = input.questions as { question?: unknown; multiSelect?: unknown; options?: unknown }[]
  if (typeof q?.question !== 'string' || q.multiSelect === true || !Array.isArray(q.options)) return null
  const options = q.options.map((o: { label?: unknown }) => o?.label)
  return options.length > 0 && options.length <= 8 && options.every((o) => typeof o === 'string') ? { question: q.question, options: options as string[] } : null
}

/** What a question is about, in full. `whole` is false when something had to be left out, so that nobody allows what they can't see. */
export function describe(q: Question): { text: string; whole: boolean } {
  const { tool, input } = q
  const choice = choiceOf(q)
  const say = (text: string, whole = true) => (text.length > MAX ? { text: `${text.slice(0, MAX)}...`, whole: false } : { text, whole })
  const file = typeof input.file_path === 'string' ? plain(input.file_path) : null
  if (choice) return say(plain(choice.question))
  if (tool === 'AskUserQuestion') return say('It asks several things at once.', false)
  if ((tool === 'Bash' || tool === 'PowerShell') && typeof input.command === 'string') {
    // Anything besides the command itself is said as well, such as that it runs outside the sandbox.
    const { command: _, description: __, ...more } = input
    return say(`Run this command:\n\n${plain(input.command)}${Object.keys(more).length ? `\n\n${plain(JSON.stringify(more))}` : ''}`)
  }
  if (tool === 'ExitPlanMode' && typeof input.plan === 'string') return say(`Carry out this plan:\n\n${plain(input.plan)}`)
  if (tool === 'WebFetch' && typeof input.url === 'string') return say(`Read this web page:\n\n${plain(input.url)}`)
  if (file && tool === 'Edit') return say(`Change ${file}${input.replace_all ? ', everywhere it appears' : ''}:\n\n${plain(String(input.old_string ?? ''))}\n\nto:\n\n${plain(String(input.new_string ?? ''))}`)
  if (file && tool === 'Write') return say(`Write ${file}:\n\n${plain(String(input.content ?? ''))}`)
  return say(`Use ${plain(tool)}:\n\n${plain(JSON.stringify(input, null, 1))}`)
}

/** Buttons under a question. Telegram only takes short data, so `key` stands for the message. */
export function buttonsFor(q: Question, key: string): Buttons {
  const choice = choiceOf(q)
  const { whole } = describe(q)
  const more: Buttons[number] = [['Show screen', `${key}:screen`]]
  if (choice && whole) return [...choice.options.map((o, i): Buttons[number] => [[plain(o).slice(0, 60), `${key}:pick${i}`]]), more]
  if (q.tool === 'AskUserQuestion') return [more]
  if (!whole) return [[['Deny', `${key}:deny`]], more]
  const once: Buttons[number] = [['Allow once', `${key}:allow`], ['Deny', `${key}:deny`]]
  return canGoAuto(q) ? [once, [['Allow, then auto mode', `${key}:auto`]], more] : [once, more]
}

/** Whether to offer auto mode with it. A plan has choices of its own for that in the terminal. */
export const canGoAuto = (q: Question): boolean => q.tool !== 'ExitPlanMode' && q.tool !== 'AskUserQuestion'

/** Allows it, and lets Claude decide by itself what is safe for the rest of its session. */
export const AUTO = { behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] }

export const HELP = `/status  See what every agent is doing, and pick one to write to it
/inbox  What waits for you, with buttons to answer
/tasks  How far every project is
/new Fix the login  Put a task on the board. Nothing starts until you say so
/screen  See the end of an agent's terminal
/stop  Interrupt an agent, or pause and continue a lead
/report  What got done in the last 24 hours
/quiet 2  No sounds for 2 hours. /quiet off ends that
/help  This list

Under a question:
Allow once  Only this one
Allow, then auto mode  This one, and from then on Claude decides by itself what is safe, until its session ends
Deny  Claude looks for another way
Show screen  The last lines of its terminal

Reply to a message from an agent to write to it. Reply to a question that has a list of answers to give your own.`

/** How Claude is told what someone chose or wrote. */
export const answerWith = (q: Question, answer: string): object => ({
  behavior: 'allow',
  updatedInput: { ...q.input, answers: { [choiceOf(q)!.question]: answer } }
})

/** How long to be quiet for, in hours. 0 to end it, null when that makes no sense. */
export function quietHours(text: string): number | null {
  const said = text.trim().toLowerCase().replace(/\s*h(ours?)?$/, '').replace(',', '.')
  if (!said) return 1
  if (/^(off|stop|0)$/.test(said)) return 0
  return /^\d+(\.\d+)?$/.test(said) && +said <= 24 ? +said : null
}

/** A command such as "/new@my_bot Fix the login", in its two parts. */
export function commandIn(text: string): [name: string, rest: string] | null {
  const [, name, rest] = /^\/([a-z]+)(?:@\w+)?(?:\s+([^]*))?$/i.exec(text.trim()) ?? []
  return name ? [name.toLowerCase(), rest?.trim() ?? ''] : null
}

/** Whether to tell the phone now, later or not at all. */
export function whenToTell(kind: string, at: number, now: number, idleSeconds: number, awayOnly: boolean): 'now' | 'later' | 'never' {
  if (!awayOnly) return 'now'
  // Something that only informs was seen by whoever was still here a minute later.
  if (kind !== 'waiting' && now - idleSeconds * 1000 > at + 60_000) return 'never'
  return idleSeconds >= 120 ? 'now' : 'later'
}
