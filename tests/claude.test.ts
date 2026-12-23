import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { withClaudeSession } from '../src/main/claude.ts'

const id = '0b8f1c1e-4a52-4c1c-9d0b-0f6b3a1f2c3d'

test('claude panes create their session once, then resume it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestrator-claude-'))
  process.env.CLAUDE_CONFIG_DIR = dir
  try {
    assert.equal(withClaudeSession('claude --model opus', id), `claude --model opus --session-id ${id}`)
    mkdirSync(join(dir, 'projects', 'demo'), { recursive: true })
    writeFileSync(join(dir, 'projects', 'demo', `${id}.jsonl`), '')
    assert.equal(withClaudeSession('claude', id), `claude --resume ${id}`)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('other commands, explicit session flags and bad ids are left alone', () => {
  for (const c of ['codex', 'claude -c', 'claude --resume abc', 'claude-other', '']) assert.equal(withClaudeSession(c, id), c)
  assert.equal(withClaudeSession('claude', 'x; rm -rf'), 'claude')
})
