import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const HAS_SESSION_FLAG = /\s(-r|-c|--resume|--continue|--session-id)(\s|=|$)/

const isClaude = (command: string) => /^claude(\.exe|\.cmd)?(\s|$)/i.test(command)

function hasTranscript(sessionId: string): boolean {
  const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')
  try {
    return readdirSync(root).some((dir) => existsSync(join(root, dir, `${sessionId}.jsonl`)))
  } catch {
    return false
  }
}

/**
 * Pin a Claude pane to its own conversation: the first launch creates it under a
 * known id, later launches resume it. Claude only writes a transcript once a
 * prompt is sent, so an unused session is created again rather than resumed.
 */
export function withClaudeSession(command: string, sessionId?: string): string {
  if (!sessionId || !UUID.test(sessionId)) return command
  if (!isClaude(command) || HAS_SESSION_FLAG.test(command)) return command
  return `${command} ${hasTranscript(sessionId) ? '--resume' : '--session-id'} ${sessionId}`
}

/** Load our hooks on top of the user's own settings, or null when that isn't possible. */
export function withClaudeHooks(command: string, settingsPath: string): string | null {
  if (!isClaude(command) || /\s--settings(\s|=)/.test(command)) return null
  const quote = process.platform === 'win32' ? "''" : `'\\''`
  return `${command} --settings '${settingsPath.replaceAll("'", quote)}'`
}
