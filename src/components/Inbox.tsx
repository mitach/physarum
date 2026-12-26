import { useState } from 'react'
import { matters, type Matter } from '../inbox'
import { fixChecks } from '../review'
import { actions, folderName, useStore } from '../store'
import { TerminalSession } from '../terminals'
import { Icon } from './Icon'
import { Request } from './JobDialog'
import { Modal } from './Modal'

const close = () => useStore.setState({ dialog: null })

/** Everything that waits for you, in one list. */
export function Inbox() {
  const state = useStore()
  const list = matters(state)
  return (
    <Modal title="Inbox" className="medium inbox">
      <h1>{list.length ? `${list.length} ${list.length === 1 ? 'thing waits' : 'things wait'} for you` : 'Nothing waits for you'}</h1>
      {!list.length && <p>Questions from agents, finished work and problems from all your projects show up here.</p>}
      {list.map((m, i) => [
        m.group !== list[i - 1]?.group && <h2 key={m.group}>{m.group}</h2>,
        <Row key={m.id} matter={m} />
      ])}
    </Modal>
  )
}

function Row({ matter: m }: { matter: Matter }) {
  const [peek, setPeek] = useState<string>()
  const session = m.pane ? TerminalSession.forPane(m.pane) : undefined
  return (
    <article className="matter">
      <Icon name={m.icon} />
      <div className="grow">
        <strong>{m.title}</strong>
        {m.project && <small>{folderName(m.project)}</small>}
        {m.detail && <p>{m.detail}</p>}
        {m.ask && <Request ask={m.ask} />}
        {peek !== undefined && <pre>{peek || 'Its terminal is empty.'}</pre>}
      </div>
      {!m.ask && (
        <div className="matter-actions">
          {session && <button aria-expanded={peek !== undefined} onClick={() => setPeek(peek === undefined ? session.tail(14) : undefined)}>{peek === undefined ? 'Peek' : 'Hide'}</button>}
          {m.card?.check?.state === 'failed' && m.pane && <button onClick={() => fixChecks(m.card!, true)}>Ask to fix</button>}
          {m.open === 'review' && <button className="primary" onClick={() => actions.reviewCard(m.card!.id)}>Review</button>}
          {m.open === 'job' && <button className="primary" onClick={() => actions.openJob(m.job!)}>Open</button>}
          {m.open === 'night' && <button className="primary" onClick={() => actions.open('night')}>Open</button>}
          {!m.open && (m.pane ? <button className="primary" onClick={() => { close(); actions.reveal(m.pane!) }}>Go to it</button> : m.card && <button onClick={() => actions.editCard(m.card!.id)}>Open task</button>)}
        </div>
      )}
    </article>
  )
}
