import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { startAgentHooks } from '../src/main/hooks.ts'

const dir = mkdtempSync(join(tmpdir(), 'orchestrator-hooks-'))
after(() => {
  rmSync(dir, { recursive: true })
  setImmediate(() => process.exit()) // The listener lives as long as the app.
})

test('hook posts become pane events, and strangers are refused', async () => {
  const seen: unknown[] = []
  const hooks = await startAgentHooks(dir, (id, e) => seen.push([id, e]))
  const hook = JSON.parse(readFileSync(hooks.settingsPath, 'utf8')).hooks.Stop[0].hooks[0]
  const env = hooks.env('pane-1')
  const post = (token: string, event: string) =>
    fetch(hook.url, {
      method: 'POST',
      headers: { 'X-Orchestrator-Token': token, 'X-Orchestrator-Pane': env.ORCHESTRATOR_PANE },
      body: JSON.stringify({ hook_event_name: event, session_id: 's' })
    })

  assert.equal((await post('wrong', 'Stop')).status, 403)
  const ok = await post(env.ORCHESTRATOR_TOKEN, 'PermissionRequest')
  assert.equal(ok.status, 200)
  assert.equal(await ok.text(), '', 'an empty reply leaves the decision to the user')
  await post(env.ORCHESTRATOR_TOKEN, 'Stop')
  assert.deepEqual(seen, [
    ['pane-1', { type: 'needs-input', sessionId: 's' }],
    ['pane-1', { type: 'done', sessionId: 's' }]
  ])
  assert.ok(!readFileSync(hooks.settingsPath, 'utf8').includes(env.ORCHESTRATOR_TOKEN), 'token stays out of the file')
})
