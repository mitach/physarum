import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { duration, shortCount, uniqueProjects } from '../cards'
import { matters } from '../inbox'
import { branchTitle, buildReport, byBranch, clock, count, headline, HOUR, moment, place, reportName, ticks, toHtml, toMarkdown, totals, type Commit, type ProjectReport, type Report, type Repo } from '../report'
import { projectOf, type Used } from '../spending'
import { actions, knownProjects, notify, useStore } from '../store'
import { Icon } from './Icon'
import { Modal } from './Modal'

const SPANS = [{ days: 1, name: '24 hours' }, { days: 3, name: '3 days' }, { days: 7, name: '7 days' }]
const LONGEST = 7 * 24 * HOUR
/** Commits shown before "Show all". */
const FEW = 5

/** What got done in every project, from the board, git and Claude's logs. */
export function ReportDialog() {
  const [now] = useState(Date.now)
  const [days, setDays] = useState(1)
  const [found, setFound] = useState<{ used: Used[]; repos: Repo[] }>()
  const state = useStore()
  useEffect(() => {
    let current = true
    const from = now - LONGEST
    const load = async () => {
      const used = await api.usageHistory(8, new Date(from).toISOString()).catch(() => [])
      const dirs = uniqueProjects([...knownProjects(), ...used.map((u) => projectOf(u.cwd))].filter(Boolean))
      // Counting lines takes the longest by far, so they are filled in later.
      for (const countLines of [false, true]) {
        const repos = await api.workSince(dirs, from, countLines)
        if (!current) return
        setFound({ used, repos })
      }
    }
    load().catch((e) => { notify(String(e)); if (current) setFound((f) => f ?? { used: [], repos: [] }) })
    return () => void (current = false)
  }, [now])

  const { cards } = state
  const open = matters(state).map((m) => ({ id: m.id, title: m.title, detail: m.ask?.text ?? m.detail, project: m.project }))
  const waits = JSON.stringify(open)
  const report = useMemo(() => found && buildReport({ ...found, cards, open: JSON.parse(waits) }, now - days * 24 * HOUR, now), [found, cards, waits, now, days])
  if (!report) return <Modal title="Report" className="medium"><h1>What got done</h1><p>Looking through your projects...</p></Modal>

  const t = totals(report)
  const tiles: [string, string][] = [['Tasks finished', `${t.finished}`], ['Commits', t.commits.toLocaleString()], ['Waiting for you', `${t.open}`], ['Claude tokens', shortCount(t.tokens)]]
  return (
    <Modal title="Report" className="medium report">
      <h1>What got done</h1>
      <p>In all your projects, also outside Physarum. It counts your own commits, and tasks that are still on the board.</p>
      <div className="segments" role="group" aria-label="Time span">
        {SPANS.map((s) => <button key={s.days} aria-pressed={days === s.days} onClick={() => setDays(s.days)}>{s.name}</button>)}
      </div>
      <dl className="tiles four">{tiles.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {!report.projects.length && <p className="empty">Nothing in this time.</p>}
      {report.projects.map((p) => <Project key={p.key} project={p} report={report} />)}
      {report.others.length > 0 && <p className="others">Claude was also used in {report.others.map((o) => `${o.name} (${shortCount(o.tokens)} tokens)`).join(', ')}.</p>}
      <div className="buttons">
        <button onClick={() => { api.writeClipboard(toMarkdown(report)); notify('Copied the report as text.') }}><Icon name="copy" />Copy as text</button>
        <button className="primary" onClick={() => api.openReport(reportName(report), toHtml(report)).then((path) => notify(`Saved as ${path}`), (e) => notify(String(e)))}><Icon name="file" />Open as a page</button>
      </div>
    </Modal>
  )
}

function Project({ project: p, report }: { project: ProjectReport; report: Report }) {
  return (
    <section className="project-report" aria-label={p.name}>
      <h2>{p.name}</h2>
      <p>{headline(p)}{p.tokens > 0 && `, ${shortCount(p.tokens)} tokens`}</p>
      {p.commits.length > 0 && (
        <div className="commit-line" aria-hidden="true">
          {ticks(report.from, report.to).map((k) => <span key={k.at} style={{ left: place(k.at, report) }}>{k.text}</span>)}
          {p.commits.map((c) => <i key={c.hash} className={c.branch ? 'aside' : ''} style={{ left: place(c.at, report) }} title={`${clock(c.at)}  ${c.subject}`} />)}
        </div>
      )}
      {p.open.length > 0 && (
        <>
          <h3>Waits for you</h3>
          <ul className="open">
            {p.open.map((o) => <li key={o.id}><strong>{o.title}</strong>{o.detail && <p>{o.detail}</p>}</li>)}
          </ul>
          <button onClick={() => actions.open('inbox')}><Icon name="bell" />Answer in the inbox</button>
        </>
      )}
      {p.finished.length > 0 && (
        <>
          <h3>Finished</h3>
          <ul className="done">
            {p.finished.map((f) => (
              <li key={f.id}>
                <button className="link" onClick={() => actions.editCard(f.id)}>{f.title}</button>
                <small>{moment(f.at, report.to)}{f.worked >= 60_000 && `, worked ${duration(f.worked)}`}</small>
                {f.said && <p>{f.said}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
      {p.running.length > 0 && <><h3>At work now</h3><ul>{p.running.map((title, i) => <li key={i}>{title}</li>)}</ul></>}
      {byBranch(p).map(({ branch, commits }) => <Commits key={branch ?? ''} title={branchTitle(p, branch)} commits={commits} now={report.to} />)}
    </section>
  )
}

function Commits({ title, commits, now }: { title: string; commits: Commit[]; now: number }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <h3>{title} <small>{count(commits.length, 'commit')}</small></h3>
      <table>
        <tbody>
          {(all ? commits : commits.slice(0, FEW)).map((c) => (
            <tr key={c.hash}>
              <td>{moment(c.at, now)}</td>
              <td>{c.subject}</td>
              <td>{c.lines && <><span className="check-passed">+{c.lines[0].toLocaleString()}</span> <span className="check-failed">−{c.lines[1].toLocaleString()}</span></>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {commits.length > FEW && <button aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${commits.length}`}</button>}
    </>
  )
}
