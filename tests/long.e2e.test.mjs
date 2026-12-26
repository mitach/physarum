// Tasks that are too long for a command line, and tasks that never reached their agent.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { gitProject, leader } from './job.mjs'

const box = sandbox()
let app, page, errors
const { dialog, shut, tool, told, lead, agent } = leader(box, () => page)
const card = (task) => box.state().cards.find((c) => c.task === task)
async function launch() {
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(12000)
}
/** Change what is saved while the app is closed, and go on with the job. */
async function between(change) {
  await shut()
  await app.close()
  const state = box.state()
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(change(state) ?? state))
  await launch()
  await page.keyboard.press('Control+Shift+KeyH')
  await dialog().getByRole('button', { name: 'Continue' }).click()
  await shut()
  await page.locator('.pane', { hasText: 'Lead' }).last().waitFor()
  await page.waitForTimeout(1500)
}

before(async () => {
  gitProject(box)
  const state = box.state()
  state.agents[0].command = box.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  await launch()
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
  await page.keyboard.press('Control+Shift+KeyH')
  await dialog().getByLabel('Goal').fill('A long job')
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await until('the lead', () => lead().includes('A long job'))
})
after(async () => {
  await app?.close()
  box.clean()
})

test('an agent gets a task of 45,000 characters, and the lead hears when it is done', async () => {
  // Notes are shortened, but what counts as done always goes along whole.
  const points = Array.from({ length: 40 }, (_, n) => `Point ${n} says "keep C:\\it". ${'Something to check. '.repeat(55)}`)
  await between((s) => void (s.jobs[0].done = points.join('\n')))
  await tool('propose_plan', { summary: 'Long.', tasks: [{ id: 'T1', title: 'commit one.txt', details: 'Do it well', after: [] }] })
  await page.keyboard.press('Control+Shift+KeyH')
  await dialog().getByRole('button', { name: 'Approve 1 task' }).click()
  await shut()
  await until('the agent to begin', () => agent('task:"commit one.txt').length === 1)
  const { log } = agent('task:"commit one.txt')[0]
  const passed = JSON.parse(log.match(/^task:(.*)$/m)[1])
  assert.match(passed, /Do it well/)
  const file = passed.match(/in the file (.*rest\.md)\./)[1]
  const all = passed + readFileSync(file, 'utf8')
  assert.ok(all.length > 45_000, `${all.length}`)
  for (const n of points.keys()) assert.ok(all.includes(`Point ${n} says "keep C:\\it".`), `point ${n}`)
  await until('it to be allowed to read that file', () => /--allowedTools=Read\(\/\/\w\/.*\/tasks\/[\w-]+\/\*\*\)/.test(agent('task:"commit one.txt')[0].log))
  await told('T1 "commit one.txt" has stopped')
  assert.equal(card('T1').stage, 'review')
  assert.equal(card('T1').unsent, undefined)
})

test('a task that never arrived goes along with the message of the lead', async () => {
  await between((s) => {
    const c = s.cards.find((x) => x.task === 'T1')
    Object.assign(c, { stage: 'waiting', unsent: 'commit two.txt\nThe whole task', since: Date.now() })
  })
  await told('T1 "commit one.txt" has not begun')
  assert.match(await tool('message_task', { id: 'T1', text: 'Please begin now' }), /Sent/)
  await until('the agent to get both', () => agent('task:"commit two.txt\\nThe whole task\\n\\nPlease begin now').length === 1)
  await until('it to be done', () => card('T1').stage === 'review' && !card('T1').unsent)
})

test('a task that was stuck in version 0.12 can finish', async () => {
  await between(({ jobs, leadsAtOnce: _, ...s }) => {
    const c = s.cards.find((x) => x.task === 'T1')
    Object.assign(c, { stage: 'working', unsent: 'The task', since: Date.now() })
    return { ...s, job: jobs[0] }
  })
  assert.equal(card('T1').unsent, undefined)
  await until('it to go on and be done', () => card('T1').stage === 'review')
  assert.ok(!box.agents().some((a) => a.log.includes('task:"The task')), 'its agent had heard about the task already')
  assert.deepEqual(errors, [])
})
