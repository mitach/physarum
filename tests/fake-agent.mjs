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
// Its terminal is gone by the time anyone looks at why a test failed.
process.on('uncaughtException', (e) => {
  appendFileSync(log, `crashed:${e.stack}\n${e.stderr ?? ''}\n`)
  process.exit(1)
})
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

async function useTool(name, args) {
  const config = process.argv.find((a) => a.startsWith('--mcp-config='))?.slice(13)
  const url = config ? JSON.parse(readFileSync(config, 'utf8')).mcpServers.physarum.url : process.argv.find((a) => a.startsWith('mcp_servers.physarum.url=')).split('url=')[1]
  const reply = await fetch(url, {
    method: 'POST',
    headers: { 'X-Physarum-Token': process.env.PHYSARUM_TOKEN },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  })
  const text = (await reply.json()).result?.content[0].text ?? 'refused'
  appendFileSync(log, `${name}:${text}\n`)
  console.log(text.slice(0, 200))
}

// Reports its state like Claude, when told where to.
const settings = process.argv.find((a) => a.startsWith('--settings='))?.slice(11) ?? (process.argv.includes('--settings') && process.argv[process.argv.indexOf('--settings') + 1])
async function report(name, extra = {}) {
  if (!settings) return
  const [{ hooks: [{ url }] }] = JSON.parse(readFileSync(settings, 'utf8')).hooks[name]
  const headers = { 'X-Physarum-Token': process.env.PHYSARUM_TOKEN }
  const reply = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ hook_event_name: name, ...extra }) })
  return (await reply.text()) || null
}

/** Asks like Claude does: the terminal and the hook can both answer, and the first one counts. */
let open = null
async function askFor(tool_name, tool_input) {
  const inTerminal = new Promise((r) => (open = r))
  const answer = await Promise.race([inTerminal, report('PermissionRequest', { tool_name, tool_input }).then((a) => a ?? inTerminal)])
  open = null
  appendFileSync(log, `answer:${answer}\n`)
  if (!answer.includes('deny')) await report('PostToolUse', { tool_name, tool_input })
  await report('Stop', { last_assistant_message: 'Went on.' })
}

function handle(line) {
  if (open) return open(`terminal ${line}`)
  // Typing something long takes too long, so LONG stands for it.
  if (line.startsWith('ask ')) return void report('UserPromptSubmit').then(() => askFor(...JSON.parse(line.slice(4).replace('LONG', 'x'.repeat(3100)))))
  if (settings && line.trim()) {
    void report('UserPromptSubmit').then(() =>
      line.startsWith('limit') ? report('StopFailure', { error: 'rate_limit', last_assistant_message: 'Usage limit reached' })
      : line.startsWith('question') ? report('PermissionRequest')
      : new Promise((r) => setTimeout(r, line.startsWith('busy') ? 12_000 : 300)).then(() => report('Stop', { last_assistant_message: line.startsWith('check') ? 'Nothing to do.' : `I did: ${line}` })))
  }
  if (line.startsWith('The project\'s checks failed')) {
    rmSync('bad.txt')
    execFileSync('git', ['commit', '-qam', 'Fix the checks'])
  }
  const [verb, file] = line.split(' ')
  if (verb === 'write' || verb === 'commit') writeFileSync(file, 'agent work')
  if (verb === 'commit') {
    execFileSync('git', ['add', '-A'], { stdio: 'pipe' })
    execFileSync('git', ['commit', '-qm', `Add ${file}`], { stdio: 'pipe' })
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
  if (verb === 'addtask') void useTool('add_task', { title: line.slice(8), details: 'Found on the way' })
  // For a lead: "tool <name> <arguments as JSON>".
  if (verb === 'tool') void useTool(file, JSON.parse(line.slice(6 + file.length) || '{}'))
  if (line.startsWith('Commit all of your work')) {
    execFileSync('git', ['add', '-A'], { stdio: 'pipe' })
    execFileSync('git', ['commit', '-qm', 'Commit the rest'], { stdio: 'pipe' })
  }
  // Copies the way Claude does, right away or in a moment.
  if (verb === 'osc' || verb === 'osclater') setTimeout(() => {
    const text = line.slice(verb.length + 1)
    process.stdout.write(`\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`)
    appendFileSync(log, `copied:${text}\n`)
  }, verb === 'osc' ? 0 : 900)
  // The same letters in ever more colors, as highlighted code has over a long run.
  if (verb === 'colors') {
    let n = 0
    const timer = setInterval(() => {
      let out = '\x1b[?2026h'
      for (let row = 0; row < 30; row++) {
        for (let word = 0; word < 12; word++, n++) out += `\x1b[38;2;${60 + (n % 190)};${60 + ((n * 7) % 190)};${60 + ((n * 13) % 191)}mword${n % 97}`
        out += '\x1b[0m\r\n'
      }
      process.stdout.write(`${out}\x1b[?2026l`)
      if (n > 80_000) {
        clearInterval(timer)
        console.log('all colors shown')
        appendFileSync(log, 'all colors shown\n')
      }
    }, 50)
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
