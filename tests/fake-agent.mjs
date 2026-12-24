// Stands in for an AI agent: records what it receives, and "works" when asked to.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

// The pipe exists exactly as long as this process. Process ids get reused, so
// they can't tell the tests whether an agent is still running.
const id = `physarum-fake-${randomUUID()}`
const log = join(process.env.FAKE_AGENT_LOGS, `${id}.log`)
createServer().listen(`\\\\.\\pipe\\${id}`, () => appendFileSync(log, `started\ncwd:${process.cwd()}\nargs:${process.argv.slice(2).join(' ')}\n`)).unref()
console.log(`fake agent ${process.pid}`)
// Reviews answer a prompt from their input and stop.
const reviewing = process.argv[2] === 'exec'
if (reviewing) {
  let prompt = ''
  process.stdin.on('data', (d) => (prompt += d)).on('end', () => {
    appendFileSync(log, `review:${process.argv.slice(2).join(' ')}\n${prompt}`)
    console.error('thinking')
    console.log(prompt.includes('JSON array') ? 'Here [you] go:\n```json\n[{"title":"First","details":"Do [a]"},{"title":"Second"},{"title":"Third"}]\n```\nDone.' : 'made.txt:1 says too little.')
    process.exit()
  })
} else createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(log, `got:${line}\n`)
  handle(line)
})

// Reports its state like Claude, when told where to.
const settings = process.argv.find((a) => a.startsWith('--settings='))?.slice(11) ?? (process.argv.includes('--settings') && process.argv[process.argv.indexOf('--settings') + 1])
async function report(name, extra = {}) {
  if (!settings) return
  const [{ hooks: [{ url }] }] = JSON.parse(readFileSync(settings, 'utf8')).hooks[name]
  const headers = { 'X-Physarum-Token': process.env.PHYSARUM_TOKEN, 'X-Physarum-Pane': process.env.PHYSARUM_PANE }
  await fetch(url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, ...extra }) })
}

function handle(line) {
  if (settings && line.trim()) {
    void report('UserPromptSubmit').then(() =>
      line.startsWith('limit') ? report('StopFailure', { error: 'rate_limit', last_assistant_message: 'Usage limit reached' })
      : line.startsWith('question') ? report('PermissionRequest')
      : new Promise((r) => setTimeout(r, 300)).then(() => report('Stop', { last_assistant_message: `I did: ${line}` })))
  }
  if (line.startsWith('The project\'s checks failed')) {
    rmSync('bad.txt')
    execFileSync('git', ['commit', '-qam', 'Fix the checks'])
  }
  const [verb, file] = line.split(' ')
  if (verb === 'write' || verb === 'commit') writeFileSync(file, 'agent work')
  if (verb === 'commit') {
    execFileSync('git', ['add', '-A'])
    execFileSync('git', ['commit', '-qm', `Add ${file}`])
    console.log('committed')
  }
  const target = line.match(/^Merge (\S+) into your current branch/)?.[1]
  if (target) {
    try {
      execFileSync('git', ['merge', target], { stdio: 'pipe' })
    } catch {
      const files = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], { encoding: 'utf8' }).trim().split('\n')
      for (const f of files) writeFileSync(f, ['HEAD', 'MERGE_HEAD'].map((side) => execFileSync('git', ['show', `${side}:${f}`], { encoding: 'utf8' })).join('\n'))
      execFileSync('git', ['commit', '-qam', 'Resolve conflicts'])
    }
  }
  if (verb === 'addtask') {
    const url = process.argv.find((a) => a.startsWith('mcp_servers.physarum.url=')).split('url=')[1]
    fetch(url, {
      method: 'POST',
      headers: { 'X-Physarum-Token': process.env.PHYSARUM_TOKEN, 'X-Physarum-Pane': process.env.PHYSARUM_PANE },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_task', arguments: { title: line.slice(8), details: 'Found on the way' } } })
    }).then(async (r) => console.log(await r.text()))
  }
  if (line === 'quit') process.exit()
  if (line !== 'work') return
  let n = 0
  const t = setInterval(() => {
    console.log(`step ${++n}`)
    if (n >= 25) clearInterval(t)
  }, 200)
}

// Claude and Codex take their first task as an argument.
const task = process.argv.indexOf('--')
if (task > 0) {
  appendFileSync(log, `task:${JSON.stringify(process.argv[task + 1])}\n`)
  handle(process.argv[task + 1].split('\n')[0])
}
