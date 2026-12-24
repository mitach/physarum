import { cardTitle, duration, projectKey, shortCount, workedFor } from './cards.ts'
import { projectOf, since, startOf, sum, type Used } from './spending.ts'
import type { Card } from './types'

/** See work.rs. */
export interface Commit { hash: string; at: number; subject: string; branch: string | null; lines: [added: number, removed: number] | null }
export interface Repo { root: string; dirs: string[]; branch: string | null; commits: Commit[] }

/** Something in a project that waits for the user. */
export interface Open { id: string; title: string; detail?: string; project: string }
export interface Finished { id: string; title: string; at: number; said?: string; worked: number }

export interface ProjectReport {
  key: string
  name: string
  /** What is checked out in the project folder. */
  branch: string | null
  finished: Finished[]
  open: Open[]
  /** Titles of tasks that agents are on right now. */
  running: string[]
  commits: Commit[]
  /** Claude's tokens. */
  tokens: number
}

export interface Report {
  from: number
  to: number
  /** The ones with the most to tell come first. */
  projects: ProjectReport[]
  /** Projects where Claude was used and nothing else is known. */
  others: { name: string; tokens: number }[]
}

export const HOUR = 3600_000
const folder = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path

export interface Sources { cards: Card[]; open: Open[]; used: Used[]; repos: Repo[] }

export function buildReport({ cards, open, used, repos }: Sources, from: number, to: number): Report {
  const roots = new Map(repos.flatMap((r) => r.dirs.map((d) => [projectKey(d), r] as const)))
  const found = new Map<string, ProjectReport>()
  /** The project a folder belongs to. All folders of a repository are one project. */
  const at = (cwd: string): ProjectReport => {
    const dir = projectOf(cwd)
    const repo = roots.get(projectKey(cwd)) ?? roots.get(projectKey(dir))
    const path = repo?.root ?? dir
    const key = projectKey(path)
    let project = found.get(key)
    if (!project) found.set(key, (project = { key, name: folder(path) || 'Unknown', branch: repo?.branch ?? null, finished: [], open: [], running: [], commits: [], tokens: 0 }))
    return project
  }

  for (const repo of repos) {
    const commits = repo.commits.filter((c) => c.at >= from && c.at <= to).toSorted((a, b) => b.at - a.at)
    if (commits.length) at(repo.dirs[0]).commits = commits
  }
  for (const card of cards) {
    // The parts of a job are summed up by the job itself.
    if (card.stage === 'working' && !card.lead) at(card.cwd).running.push(cardTitle(card))
    if (card.stage !== 'done' || card.lost || (card.job && !card.lead)) continue
    const when = card.since ?? card.history?.at(-1)?.at ?? card.created
    if (when >= from && when <= to) at(card.cwd).finished.push({ id: card.id, title: cardTitle(card), at: when, said: card.said?.trim() || undefined, worked: workedFor(card, to) })
  }
  for (const matter of open) if (matter.project) at(matter.project).open.push(matter)
  for (const u of since(used, from)) if (startOf(u) <= to) at(u.cwd).tokens += sum([u])

  const all = [...found.values()]
  for (const p of all) p.finished.sort((a, b) => b.at - a.at)
  const told = (p: ProjectReport) => p.finished.length + p.open.length + p.running.length + p.commits.length > 0
  const weight = (p: ProjectReport) => p.open.length * 1000 + p.finished.length * 10 + p.commits.length
  return {
    from,
    to,
    projects: all.filter(told).sort((a, b) => weight(b) - weight(a) || b.tokens - a.tokens),
    others: all.filter((p) => !told(p) && p.tokens).sort((a, b) => b.tokens - a.tokens).map(({ name, tokens }) => ({ name, tokens }))
  }
}

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** A project in one sentence, such as "2 tasks finished, 5 commits, 1 thing waits for you". */
export function headline(p: ProjectReport): string {
  return [
    p.finished.length && `${count(p.finished.length, 'task')} finished`,
    p.commits.length && count(p.commits.length, 'commit'),
    p.running.length && `${count(p.running.length, 'agent')} at work`,
    p.open.length && (p.open.length === 1 ? '1 thing waits for you' : `${p.open.length} things wait for you`)
  ].filter(Boolean).join(', ')
}

export function totals(r: Report) {
  const add = (of: (p: ProjectReport) => number) => r.projects.reduce((n, p) => n + of(p), 0)
  return {
    finished: add((p) => p.finished.length),
    commits: add((p) => p.commits.length),
    open: add((p) => p.open.length),
    tokens: add((p) => p.tokens) + r.others.reduce((n, o) => n + o.tokens, 0)
  }
}

/** Commits by where they are: first those on the checked out branch, then each other branch. */
export function byBranch(p: ProjectReport): { branch: string | null; commits: Commit[] }[] {
  const groups = Map.groupBy(p.commits, (c) => c.branch)
  return [...groups].map(([branch, commits]) => ({ branch, commits })).sort((a, b) => Number(!!a.branch) - Number(!!b.branch))
}
export const branchTitle = (p: ProjectReport, branch: string | null) =>
  branch ? `Only on ${branch}` : p.branch ? `On ${p.branch}` : 'Checked out'

/** Where to put labels on a line from one time to another: every six hours, or every midnight. */
export function ticks(from: number, to: number): { at: number; text: string }[] {
  const days = to - from > 36 * HOUR
  const d = new Date(from)
  d.setHours(days ? 24 : Math.ceil((d.getHours() + 1) / 6) * 6, 0, 0, 0)
  const list = []
  while (d.getTime() < to) {
    list.push({ at: d.getTime(), text: days ? d.toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : clock(d.getTime()) })
    if (days) d.setDate(d.getDate() + 1)
    else d.setHours(d.getHours() + 6)
  }
  return list
}
export const place = (at: number, r: Report) => `${(((at - r.from) / (r.to - r.from)) * 100).toFixed(2)}%`

export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** The day too, unless it is the last one. */
export const moment = (at: number, now: number) =>
  new Date(at).toDateString() === new Date(now).toDateString() ? clock(at) : `${new Date(at).toLocaleDateString([], { weekday: 'short' })} ${clock(at)}`
export const spanText = (r: Report) => {
  const text = (at: number) => new Date(at).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  return `${text(r.from)} – ${text(r.to)}`
}
/** Such as 2026-01-31-0705, for a file name. */
export const reportName = (r: Report) => {
  const d = new Date(r.to)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`
}

/** For a message or a note. */
export function toMarkdown(r: Report): string {
  const line = (text: string) => text.replace(/\s+/g, ' ').trim()
  const parts = [`# Report`, spanText(r)]
  for (const p of r.projects) {
    parts.push(`## ${p.name}`, `${headline(p)}.`)
    const list = (title: string, items: string[]) => items.length && parts.push(`**${title}**\n\n${items.map((i) => `- ${line(i)}`).join('\n')}`)
    list('Waits for you', p.open.map((o) => (o.detail ? `${o.title}: ${o.detail}` : o.title)))
    list('Finished', p.finished.map((f) => (f.said ? `${f.title}: ${f.said.split('\n')[0]}` : f.title)))
    list('At work now', p.running)
    for (const { branch, commits } of byBranch(p)) list(branchTitle(p, branch), commits.map((c) => `${c.subject} (${c.hash})`))
  }
  if (!r.projects.length) parts.push('Nothing happened in this time.')
  return `${parts.join('\n\n')}\n`
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** A page that needs nothing else, and runs nothing. */
export function toHtml(r: Report): string {
  const t = totals(r)
  const tile = (name: string, value: string, mark = '') => `<div class="${mark}"><dt>${name}</dt><dd>${value}</dd></div>`
  const project = (p: ProjectReport) => `
<section>
  <header><h2>${escape(p.name)}</h2><p>${headline(p)}</p></header>
  ${p.commits.length ? `<div class="line" aria-hidden="true">${ticks(r.from, r.to).map((k) => `<span style="left:${place(k.at, r)}">${escape(k.text)}</span>`).join('')}${p.commits.map((c) => `<i class="${c.branch ? 'aside' : ''}" style="left:${place(c.at, r)}" title="${escape(`${moment(c.at, r.to)}  ${c.subject}`)}"></i>`).join('')}</div>` : ''}
  ${p.open.length ? `<h3>Waits for you</h3><ul class="open">${p.open.map((o) => `<li><strong>${escape(o.title)}</strong>${o.detail ? `<p>${escape(o.detail)}</p>` : ''}</li>`).join('')}</ul>` : ''}
  ${p.finished.length ? `<h3>Finished</h3><ul class="done">${p.finished.map((f) => `<li><strong>${escape(f.title)}</strong> <small>${moment(f.at, r.to)}${f.worked >= 60_000 ? `, worked ${duration(f.worked)}` : ''}</small>${f.said ? `<p>${escape(f.said)}</p>` : ''}</li>`).join('')}</ul>` : ''}
  ${p.running.length ? `<h3>At work now</h3><ul>${p.running.map((title) => `<li>${escape(title)}</li>`).join('')}</ul>` : ''}
  ${byBranch(p).map(({ branch, commits }) => `<details${commits.length <= 12 ? ' open' : ''}><summary>${escape(branchTitle(p, branch))} <small>${count(commits.length, 'commit')}</small></summary><table>${commits.map((c) => `<tr><td>${moment(c.at, r.to)}</td><td>${escape(c.subject)}</td><td>${c.lines ? `<b>+${c.lines[0].toLocaleString()}</b> <s>−${c.lines[1].toLocaleString()}</s>` : ''}</td><td><code>${escape(c.hash)}</code></td></tr>`).join('')}</table></details>`).join('')}
  ${p.tokens ? `<footer>Claude used ${shortCount(p.tokens)} tokens here.</footer>` : ''}
</section>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Report, ${escape(new Date(r.to).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }))}</title>
<style>${PAGE_STYLE}</style></head><body><main>
<h1>What got done</h1><p class="span">${escape(spanText(r))}</p>
<dl>${tile('Tasks finished', `${t.finished}`)}${tile('Commits', t.commits.toLocaleString())}${tile('Waiting for you', `${t.open}`, t.open ? 'waiting' : '')}${tile('Claude tokens', shortCount(t.tokens))}</dl>
${r.projects.map(project).join('') || '<p>Nothing happened in this time.</p>'}
${r.others.length ? `<p class="others">Claude was also used in ${escape(r.others.map((o) => `${o.name} (${shortCount(o.tokens)} tokens)`).join(', '))}.</p>` : ''}
<p class="others">Made by Physarum from its task board, git and Claude's logs on this PC.</p>
</main></body></html>`
}

const PAGE_STYLE = `
:root{color-scheme:light dark;--bg:light-dark(#ece9e0,#0c0f0d);--panel:light-dark(#fdfcf8,#141816);--line:light-dark(#dcd8cb,#2a312d);--text:light-dark(#23271f,#e2e7e4);--dim:light-dark(#5c6458,#9ba7a1);--signal:light-dark(#875b00,#f2c14e);--ok:light-dark(#2d7129,#8ccf8e);--bad:light-dark(#ab2f23,#f3958a)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif}
main{max-width:860px;margin:auto;padding:56px 24px 72px}
h1,h2,dd{font-family:'Segoe UI Variable Display','Segoe UI',system-ui,sans-serif}
h1{margin:0;font-size:38px;line-height:1.15;letter-spacing:-.02em}
.span,small,.others,footer{color:var(--dim)}.span{margin:8px 0 28px}
dl{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:0 0 30px}
dl div,section{background:var(--panel);border:1px solid var(--line);border-radius:14px}
dl div{padding:14px 18px}dt{color:var(--dim);font-size:13px}dd{margin:0;font-size:30px;font-weight:600;line-height:1.3}.waiting dd{color:var(--signal)}
section{margin-top:16px;padding:24px 28px}
h2{margin:0;font-size:23px;line-height:1.25}header p{margin:2px 0 0;color:var(--dim)}
h3,summary{margin:22px 0 6px;font-size:14px;font-weight:600}summary{cursor:pointer}
ul{margin:0;padding:0;list-style:none}li{padding:9px 0 9px 16px;border-left:3px solid var(--line);margin-bottom:6px}
.open li{border-color:var(--signal)}.done li{border-color:var(--ok)}li p{margin:3px 0 0;color:var(--dim);white-space:pre-line;overflow-wrap:anywhere}
.line{position:relative;height:44px;margin-top:18px;background:linear-gradient(var(--line),var(--line)) 0 10px/100% 1px no-repeat}
.line i{position:absolute;top:5px;width:11px;height:11px;margin-left:-5.5px;border-radius:50%;background:var(--signal);box-shadow:0 0 0 2px var(--panel)}
.line .aside{background:var(--panel);border:2px solid var(--signal)}
.line span{position:absolute;top:22px;translate:-50%;color:var(--dim);font-size:12px;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 14px 6px 0;border-top:1px solid var(--line);vertical-align:top}
td:nth-child(2){width:100%;overflow-wrap:anywhere}td:not(:nth-child(2)){color:var(--dim);white-space:nowrap;font-variant-numeric:tabular-nums}td:nth-child(3){text-align:right}td:last-child{padding-right:0}
b{color:var(--ok);font-weight:500}s{color:var(--bad);text-decoration:none}code{font:12.5px 'Cascadia Code',Consolas,monospace}
footer{margin-top:18px;font-size:13px}.others{margin:22px 4px 0;font-size:13px}
@media(max-width:620px){main{padding:32px 14px}dl{grid-template-columns:1fr 1fr}section{padding:18px}td:last-child{display:none}}
@media print{body{background:none}section{break-inside:avoid}}
`
