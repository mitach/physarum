// Plays back a short agent session, for screenshots. It does no work and uses no tokens.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const c = (n) => (t) => `\x1b[${n}m${t}\x1b[0m`
const [dim, bold, green, red, yellow, blue, cyan] = [2, 1, 32, 31, 33, 34, 36].map(c)
const bullet = green('●')
const SCENES = [
  [
    `${bold('>')} Add rate limiting to the public API`, '',
    `${bullet} I'll look at how requests reach the handlers first.`, '',
    `${bullet} ${bold('Read')}(src/server/router.ts)`, dim('  ⎿  148 lines'),
    `${bullet} ${bold('Search')}("middleware")`, dim('  ⎿  6 matches in 4 files'), '',
    `${bullet} ${bold('Update')}(src/server/limits.ts)`,
    `  ${dim('12')} ${green('+ export const limiter = tokenBucket({ rate: 60, per: "1m" })')}`,
    `  ${dim('13')} ${green('+ router.use(limiter.middleware())')}`,
    `  ${dim('14')} ${red('- router.use(noop)')}`, '',
    `${bullet} ${bold('Run')}(npm test -- limits)`, dim('  ⎿  ') + green('18 passed') + dim(' in 1.2 s'), '',
    `${yellow('✻')} ${yellow('Writing the 429 response…')} ${dim('(42s · esc to interrupt)')}`
  ],
  [
    `${bold('>')} The date picker is off by one day in Sydney`, '',
    `${bullet} That smells like a UTC conversion. Checking.`, '',
    `${bullet} ${bold('Read')}(src/ui/DatePicker.tsx)`, dim('  ⎿  212 lines'),
    `${bullet} Found it: ${cyan('toISOString()')} shifts local midnight to the`, '  day before for anyone east of Greenwich.', '',
    `${bullet} ${bold('Update')}(src/ui/DatePicker.tsx)`,
    `  ${dim('88')} ${red('- return d.toISOString().slice(0, 10)')}`,
    `  ${dim('88')} ${green('+ return formatLocalDate(d)')}`, '',
    `${bullet} Fixed, with tests for Sydney, London and Honolulu.`, dim('  1 commit on this branch')
  ],
  [
    `${bold('>')} Write the migration for team workspaces`, '',
    `${bullet} ${bold('Read')}(db/schema.sql)`, dim('  ⎿  391 lines'), '',
    `${bullet} Two tables need a ${cyan('workspace_id')}. I can backfill`, '  them in batches so the site stays up.', '',
    `${blue('│')} ${bold('Run this command?')}`, `${blue('│')}`, `${blue('│')} npm run db:migrate -- --dry-run`, `${blue('│')}`, `${blue('│')} ${bold('❯ 1. Yes')}`, `${blue('│')}   2. Yes, and don't ask again`, `${blue('│')}   3. No`
  ],
  [
    `${dim('~/acme-web')} ${green('git')} log --oneline -5`,
    `${yellow('9f2c1ab')} Cache avatars for a day`, `${yellow('41d07e3')} Move emails to the queue`, `${yellow('c08b5f9')} Drop the old billing page`, `${yellow('7be21d4')} Faster search on mobile`, `${yellow('02aa9c6')} Upgrade to Node 24`, '',
    `${dim('~/acme-web')} npm run dev`, '', `  ${green('➜')}  Local:   ${cyan('http://localhost:5173/')}`, `  ${green('➜')}  ready in ${bold('214 ms')}`, ''
  ]
]
const scene = SCENES[Number(process.argv.find((a) => a.startsWith('--scene='))?.slice(8) ?? 0) % SCENES.length]
process.stdout.write(scene.join('\n'))
// Reports its state the way Claude does.
const settings = process.argv.find((a) => a.startsWith('--settings='))?.slice(11) ?? (process.argv.includes('--settings') && process.argv[process.argv.indexOf('--settings') + 1])
if (settings && scene === SCENES[0]) {
  const [{ hooks: [{ url }] }] = JSON.parse(readFileSync(settings, 'utf8')).hooks.UserPromptSubmit
  void fetch(url, { method: 'POST', headers: { 'X-Physarum-Token': process.env.PHYSARUM_TOKEN }, body: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }) })
}
// The first one keeps working, so that it shows as working.
if (scene === SCENES[0]) {
  let n = 42
  setInterval(() => process.stdout.write(`\r${yellow('✻')} ${yellow('Writing the 429 response…')} ${dim(`(${++n}s · esc to interrupt)`)}`), 1000)
}
createInterface({ input: process.stdin }).on('line', () => {})
