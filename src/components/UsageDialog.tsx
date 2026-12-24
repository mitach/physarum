import { useEffect, useState, type CSSProperties } from 'react'
import { api } from '../api'
import { shortCount } from '../cards'
import { byDay, daysBefore, midnight, modelName, projectOf, roundUp, shares, since, sum, type Day, type Share, type Used } from '../spending'
import { folderName, notify } from '../store'
import { Modal } from './Modal'

const SPANS = [7, 30]
const longDate = (d: Date) => d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
const shortDate = (d: Date) => d.toLocaleDateString([], { day: 'numeric', month: 'short' })

/** What Claude used on this PC, read from the logs it keeps. */
export function UsageDialog() {
  const [used, setUsed] = useState<Used[]>()
  const [days, setDays] = useState(7)
  const [now] = useState(Date.now)
  useEffect(() => {
    let current = true
    api.usageHistory(31, new Date(daysBefore(now, 30)).toISOString()).then((u) => current && setUsed(u), (e) => { notify(String(e)); if (current) setUsed([]) })
    return () => void (current = false)
  }, [now])
  if (!used) return <Modal title="Usage" className="medium"><h1>Usage</h1><p>Reading Claude's logs...</p></Modal>
  const shown = since(used, daysBefore(now, days - 1))
  const list = byDay(used, days, now)
  const tiles: [string, number][] = [['Last 5 hours', sum(since(used, now - 5 * 3600_000))], ['Today', sum(since(used, midnight(now)))], [`Last ${days} days`, sum(shown)]]
  return (
    <Modal title="Usage" className="medium usage">
      <h1>Usage</h1>
      <p>Tokens Claude used on this PC, in Physarum and elsewhere. Those read again from the cache are left out, as they cost far less. Other agents keep no count.</p>
      {!sum(used) ? <p className="empty">Nothing in the last 30 days.</p> : <>
        <div className="segments" role="group" aria-label="Time span">
          {SPANS.map((n) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n} days</button>)}
        </div>
        <dl className="tiles">{tiles.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{shortCount(value)}</dd></div>)}</dl>
        <h2>Tokens per day</h2>
        <Columns days={list} />
        <div className="usage-shares">
          <Bars title="By project" list={shares(shown, (u) => projectOf(u.cwd), folderName)} />
          <Bars title="By model" list={shares(shown, (u) => u.model, modelName)} />
        </div>
        <details>
          <summary>Show as a table</summary>
          <table>
            <thead><tr><th>Day</th><th>New input</th><th>Output</th><th>Total</th><th>From the cache</th></tr></thead>
            <tbody>
              {list.toReversed().map((d) => (
                <tr key={d.date.getTime()}><th>{shortDate(d.date)}</th>{[d.input, d.output, d.total, d.cached].map((n, i) => <td key={i}>{n.toLocaleString()}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </details>
      </>}
    </Modal>
  )
}

function Columns({ days }: { days: Day[] }) {
  const [at, setAt] = useState<number>()
  const top = roundUp(Math.max(...days.map((d) => d.total)))
  const day = at === undefined ? undefined : days[at]
  /** Enough dates to find your way, the last one always among them. */
  const step = Math.ceil(days.length / 7)
  return (
    <div className="columns" onPointerLeave={() => setAt(undefined)}>
      <div className="axis" aria-hidden="true">{[top, top / 2, 0].map((n) => <span key={n}>{shortCount(n)}</span>)}</div>
      <div className="plot">
        {days.map((d, i) => (
          <button
            key={d.date.getTime()} type="button" tabIndex={i === (at ?? days.length - 1) ? 0 : -1}
            aria-label={`${longDate(d.date)}: ${d.total.toLocaleString()} tokens`}
            onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(undefined)}
            onKeyDown={(e) => {
              const next = e.key === 'ArrowLeft' ? e.currentTarget.previousElementSibling : e.key === 'ArrowRight' ? e.currentTarget.nextElementSibling : null
              if (next instanceof HTMLButtonElement) next.focus()
            }}
          >
            <i style={{ height: `${(d.total / top) * 100}%` }} />
            {(days.length - 1 - i) % step === 0 && <time>{shortDate(d.date)}</time>}
          </button>
        ))}
        {day && (
          <div className="chart-tip" role="presentation" style={{ '--x': (at! + 0.5) / days.length } as CSSProperties}>
            <strong>{day.total.toLocaleString()}</strong> tokens
            <small>{longDate(day.date)}</small>
            <small>{shortCount(day.input)} new input, {shortCount(day.output)} output</small>
          </div>
        )}
      </div>
    </div>
  )
}

function Bars({ title, list }: { title: string; list: Share[] }) {
  const all = list.reduce((n, s) => n + s.total, 0)
  return (
    <section>
      <h2>{title}</h2>
      {!list.length && <small>Nothing in this time.</small>}
      <ul className="bars">
        {list.map((s) => (
          <li key={s.title} title={`${s.title}\n${s.total.toLocaleString()} tokens, ${Math.round((s.total / all) * 100)}%`}>
            <span>{s.name}</span>
            <div><i style={{ width: `${(s.total / list.reduce((m, x) => Math.max(m, x.total), 0)) * 100}%` }} /><b>{shortCount(s.total)}</b></div>
          </li>
        ))}
      </ul>
    </section>
  )
}
