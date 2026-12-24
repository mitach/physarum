import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'

const box = sandbox()
const git = (...args) => execFileSync('git', ['-C', box.project, ...args], { encoding: 'utf8' }).trim()
let app, page, errors
async function launch() {
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(12000)
}
before(async () => {
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  writeFileSync(join(box.project, 'readme.txt'), 'hello')
  git('add', '-A')
  git('commit', '-qm', 'Start')
  const state = box.state()
  state.agents[0].command = box.claude
  state.board = true
  state.checks = { [box.project.toLowerCase()]: 'if exist bad.txt (exit 1)' }
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  await launch()
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await app?.close()
  box.clean()
})

const dialog = () => page.getByRole('dialog')
const shot = async (name) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}-${name}.png` })
const open = async () => {
  if (!(await dialog().count())) await page.keyboard.press('Control+Shift+KeyH')
  await dialog().waitFor()
}
const shut = async () => {
  if (await dialog().count()) await page.keyboard.press('Escape')
}
const agent = (text) => box.agents().filter((a) => a.log.includes(text))
const copy = (name) => join(`${box.project}.worktrees`, name)
/** Everything any lead process has logged. */
const lead = () => box.agents().filter((a) => /You lead a job|\[Physarum\] The job was paused/.test(a.log)).map((a) => a.log).join('')
const type = async (text) => {
  await shut()
  await page.locator('.pane', { hasText: 'Lead' }).locator('.term').click()
  await page.keyboard.type(text)
}
/** Have the lead use a tool, and return what it was told. */
async function tool(name, args = {}) {
  const count = () => lead().split(`\n${name}:`).length
  const was = count()
  await type(`tool ${name} ${JSON.stringify(args)}`)
  await page.keyboard.press('Enter')
  await until(`${name} to answer`, () => count() > was)
  return lead().split(`\n${name}:`).at(-1).split('\ngot:')[0]
}
async function told(text) {
  await until(`the lead to hear "${text}"`, () => lead().includes(text))
  // Its first line can be there before the rest and Enter.
  await page.waitForTimeout(600)
}

test('the lead proposes a plan, and nothing starts before you approve it', async () => {
  await open()
  await dialog().getByLabel('Goal').fill('Build the thing')
  await shot('setup')
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await told('Build the thing')
  await told('--disallowedTools=Edit,Write,NotebookEdit')
  await page.getByRole('button', { name: 'Job running' }).waitFor()

  assert.match(await tool('propose_plan', { summary: 's', tasks: [{ id: 'T1', title: 'a', details: '', after: ['T1'] }] }), /wait for itself/)
  const task = (id, title, ...after) => ({ id, title, details: `Details of ${id}`, after })
  assert.match(await tool('propose_plan', { summary: 'First one, then two.', tasks: [task('T1', 'commit one.txt'), task('T2', 'commit two.txt', 'T1'), task('T3', 'commit three.txt', 'T1')] }), /The user sees the plan/)
  await page.getByRole('button', { name: 'Lead needs you' }).click()
  await dialog().getByText('First one, then two.').waitFor()
  await dialog().getByLabel('Include T3').uncheck()
  await shot('plan')
  await page.waitForTimeout(1500)
  assert.equal(agent('task:"commit one.txt').length, 0)
  await dialog().getByRole('button', { name: 'Approve 2 tasks' }).click()
  await until('T1 to start', () => agent('task:"commit one.txt').length === 1)
  assert.match(agent('task:"commit one.txt')[0].log, /part of a bigger job.*Build the thing/)
  await told('approved the plan with changes')
})

test('accepted work is combined, and the next task builds on it', async () => {
  await told('[Physarum] T1 "commit one.txt" has stopped. Checks passed. Its agent says: I did: commit one.txt')
  assert.match(await tool('review_task', { id: 'T1' }), /\+agent work/)
  assert.equal(agent('task:"commit two.txt').length, 0)
  assert.match(await tool('review_task', { id: 'T2' }), /isn't finished: waits for T1/)
  assert.match(await tool('accept_task', { id: 'T1', note: 'Added one' }), /Merged into the job's branch. 1 task is left/)
  await until('T2 to start', () => agent('task:"commit two.txt')[0]?.log.includes('cwd:'))
  const folder = agent('task:"commit two.txt')[0].log.match(/cwd:(.*)/)?.[1].trim() ?? ''
  assert.ok(existsSync(join(folder, 'one.txt')), 'T2 begins with what T1 made')
  assert.ok(existsSync(join(copy('job-1'), 'one.txt')))
  assert.equal(existsSync(join(box.project, 'one.txt')), false, 'your branch is untouched')

  await told('T2 "commit two.txt" has stopped')
  assert.match(await tool('message_task', { id: 'T2', text: 'write extra.txt' }), /Sent/)
  await until('the message to arrive', () => agent('got:write extra.txt').some((a) => !a.log.includes('You lead')))
  await until('T2 to stop again', () => lead().split('T2 "commit two.txt" has stopped').length > 2)
  await page.waitForTimeout(600)
  assert.match(await tool('accept_task', { id: 'T2', note: '' }), /asked its agent to commit/)
  await until('it to commit', () => lead().split('T2 "commit two.txt" has stopped').length > 3)
  await page.waitForTimeout(600)
  assert.match(await tool('accept_task', { id: 'T2', note: '' }), /That was the last task/)
  assert.ok(existsSync(join(copy('job-1'), 'extra.txt')))
})

test('news waits while you are typing, and questions come to you', async () => {
  await type('half a thought')
  await open()
  await dialog().getByLabel('Message to the lead').fill('Mind the colors')
  await dialog().getByRole('button', { name: 'Send' }).click()
  await dialog().getByText('1 message waits').waitFor()
  await page.waitForTimeout(2000)
  assert.ok(!lead().includes('Mind the colors'))
  await type(' is done')
  await page.keyboard.press('Enter')
  await told('got:[Physarum] The user says: Mind the colors')
  assert.match(lead(), /got:half a thought is done\n/)

  await tool('ask_user', { question: 'Blue or green?' })
  await open()
  await dialog().getByLabel('Your answer').fill('Green')
  await dialog().getByRole('button', { name: 'Answer' }).click()
  await told('answered your question "Blue or green?": Green')
})

test('a paused job survives a restart and goes on', async () => {
  assert.match(await tool('change_plan', { reason: 'Forgot one', add: [{ id: 'T4', title: 'commit four.txt', details: '', after: [] }] }), /has to approve/)
  await open()
  await dialog().getByRole('button', { name: 'Pause everything' }).click()
  await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
  await shot('paused')
  assert.match(await tool('accept_task', { id: 'T4' }), /paused the job/)
  await app.close()
  await launch()
  await page.getByRole('button', { name: 'Job paused' }).click()
  await page.waitForTimeout(1500)
  assert.equal(agent('task:"commit four.txt').length, 0)
  await dialog().getByRole('button', { name: 'Continue' }).click()
  await until('T4 to start', () => agent('task:"commit four.txt').length === 1)
  await shut()
  await page.getByRole('region', { name: 'Working', exact: true }).getByText('Build the thing').waitFor()
  await told('T4 "commit four.txt" has stopped')
  assert.match(await tool('finish_job', { summary: 's' }), /aren't accepted yet: T4/)
  assert.match(await tool('accept_task', { id: 'T4', note: '' }), /last task/)
})

test('you merge the finished job', async () => {
  assert.match(await tool('finish_job'), /summary is missing/)
  await tool('finish_job', { summary: 'Everything is there.' })
  await page.getByRole('button', { name: 'Job ready' }).click()
  await dialog().getByText('Everything is there.').waitFor()
  await dialog().getByText('Checks passed', { exact: true }).waitFor()
  await shot('ready')
  await dialog().getByRole('button', { name: 'Review and merge' }).click()
  await dialog().getByText('four.txt').first().waitFor()
  await dialog().getByRole('button', { name: 'Merge', exact: true }).click()
  await until('the merge', () => ['one', 'two', 'extra', 'four'].every((f) => existsSync(join(box.project, `${f}.txt`))))
  assert.equal(existsSync(join(box.project, 'three.txt')), false)
  await until('the job to end', async () => (await page.getByRole('button', { name: /^(Job|Lead needs)/ }).count()) === 0)
  assert.match(await tool('get_job'), /This job is over/)
  assert.deepEqual(errors, [])
})
