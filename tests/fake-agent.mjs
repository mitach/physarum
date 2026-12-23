// Stands in for an AI agent: records what it receives, and "works" when asked to.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const log = join(process.env.FAKE_AGENT_LOGS, `${process.pid}.log`)
appendFileSync(log, 'started\n')
console.log(`fake agent ${process.pid}`)
createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(log, `got:${line}\n`)
  if (line !== 'work') return
  let n = 0
  const t = setInterval(() => {
    console.log(`step ${++n}`)
    if (n >= 25) clearInterval(t)
  }, 200)
})
