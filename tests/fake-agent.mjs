// Stands in for an AI agent: records what it receives, and "works" when asked to.
import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

// The pipe exists exactly as long as this process. Process ids get reused, so
// they can't tell the tests whether an agent is still running.
const id = `physarum-fake-${randomUUID()}`
const log = join(process.env.FAKE_AGENT_LOGS, `${id}.log`)
createServer().listen(`\\\\.\\pipe\\${id}`, () => appendFileSync(log, `started\ncwd:${process.cwd()}\n`)).unref()
console.log(`fake agent ${process.pid}`)
createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(log, `got:${line}\n`)
  const [verb, file] = line.split(' ')
  if (verb === 'write' || verb === 'commit') writeFileSync(file, 'agent work')
  if (verb === 'commit') {
    execFileSync('git', ['add', '-A'])
    execFileSync('git', ['commit', '-qm', `Add ${file}`])
    console.log('committed')
  }
  if (line === 'quit') process.exit()
  if (line !== 'work') return
  let n = 0
  const t = setInterval(() => {
    console.log(`step ${++n}`)
    if (n >= 25) clearInterval(t)
  }, 200)
})
