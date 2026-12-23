import { randomBytes, timingSafeEqual } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { AgentEvent } from '../shared/types'

const EVENTS: Record<string, AgentEvent['type']> = {
  UserPromptSubmit: 'working',
  PostToolUse: 'working',
  PermissionRequest: 'needs-input',
  Notification: 'needs-input',
  Stop: 'done',
  StopFailure: 'done',
  Interrupt: 'idle'
}
const MATCHERS: Record<string, string> = {
  Notification: 'permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input'
}
const MAX_BODY = 8 * 1024 * 1024

export interface AgentHooks {
  settingsPath: string
  env(paneId: string): Record<string, string>
}

/**
 * Claude reports its own state through HTTP hooks. Watching its output isn't
 * enough: its idle screen can animate, and a permission prompt looks like silence.
 * Replies are always empty, so these hooks never influence what Claude does.
 */
export function startAgentHooks(dir: string, onEvent: (paneId: string, event: AgentEvent) => void): Promise<AgentHooks> {
  const token = randomBytes(24).toString('hex')
  const expected = Buffer.from(token)

  const server = createServer((req, res) => {
    const given = Buffer.from(String(req.headers['x-orchestrator-token'] ?? ''))
    const paneId = req.headers['x-orchestrator-pane']
    if (req.method !== 'POST' || given.length !== expected.length || !timingSafeEqual(given, expected) || typeof paneId !== 'string') {
      res.writeHead(403).end()
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size <= MAX_BODY) chunks.push(c)
    })
    req.on('end', () => {
      res.writeHead(200).end()
      // An oversized body can only be a tool result.
      if (size > MAX_BODY) return onEvent(paneId, { type: 'working' })
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const type = EVENTS[body.hook_event_name]
        if (type) onEvent(paneId, { type, sessionId: typeof body.session_id === 'string' ? body.session_id : undefined })
      } catch {
        // Not a hook payload.
      }
    })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const hook = {
        type: 'http',
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
        timeout: 3,
        headers: { 'X-Orchestrator-Token': '$ORCHESTRATOR_TOKEN', 'X-Orchestrator-Pane': '$ORCHESTRATOR_PANE' },
        allowedEnvVars: ['ORCHESTRATOR_TOKEN', 'ORCHESTRATOR_PANE']
      }
      const hooks = Object.fromEntries(
        Object.keys(EVENTS).map((name) => [name, [{ ...(MATCHERS[name] ? { matcher: MATCHERS[name] } : {}), hooks: [hook] }]])
      )
      const settingsPath = join(dir, 'claude-hooks.json')
      writeFileSync(settingsPath, JSON.stringify({ hooks }, null, 2))
      resolve({ settingsPath, env: (paneId) => ({ ORCHESTRATOR_TOKEN: token, ORCHESTRATOR_PANE: paneId }) })
    })
  })
}
