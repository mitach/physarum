import { useState } from 'react'
import { useStore } from '../store'
import { Modal } from './Modal'

export function TemplatesDialog() {
  const [templates, setTemplates] = useState(() => useStore.getState().templates)
  const edit = (id: string, change: { name?: string; text?: string }) => setTemplates(templates.map((t) => (t.id === id ? { ...t, ...change } : t)))
  const valid = templates.every((t) => t.name.trim() && t.text.trim())
  return (
    <Modal title="Task templates" className="medium">
      <h1>Task templates</h1>
      <p>Text to start new tasks from. Whatever you type yourself is added after it.</p>
      {templates.map((t) => (
        <div className="template" key={t.id}>
          <div className="row">
            <input aria-label="Template name" value={t.name} placeholder="Name" onChange={(e) => edit(t.id, { name: e.target.value })} />
            <button className="icon" aria-label={`Remove ${t.name}`} onClick={() => setTemplates(templates.filter((x) => x !== t))}>×</button>
          </div>
          <textarea aria-label={`${t.name} text`} rows={3} value={t.text} onChange={(e) => edit(t.id, { text: e.target.value })} />
        </div>
      ))}
      <button onClick={() => setTemplates([...templates, { id: crypto.randomUUID(), name: '', text: '' }])}>Add template</button>
      <div className="buttons">
        <button className="primary" disabled={!valid} onClick={() => useStore.setState({ templates, dialog: null })}>Save</button>
      </div>
    </Modal>
  )
}
