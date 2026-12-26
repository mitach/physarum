import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { gitProject } from './job.mjs'

const box = sandbox()
const other = join(dirname(box.project), 'other project')
let app, page, errors
async function launch() {
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(12000)
}
before(async () => {
  mkdirSync(other)
  gitProject(box)
  gitProject({ project: other })
  const state = box.state()
  state.agents[0].command = box.claude
  state.recentDirs = [box.project, other]
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  await launch()
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await app?.close()
  box.clean()
})

const dialog = () => page.getByRole('dialog')
const leads = () => dialog().getByRole('navigation', { name: 'Leads' })
const lead = (goal) => box.agents().filter((a) => a.log.includes(goal) && a.log.includes('You lead a job')).at(-1)
/** Starting a lead closes the dialog, to show its terminal. */
const reopen = async () => { await shut(); await page.keyboard.press('Control+Shift+KeyH'); await leads().waitFor() }
const shut = async () => { while (await dialog().count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(150) } }
/** Have the lead of a tab use a tool, and return what it was told. */
async function tool(tab, goal, name, args = {}) {
  await shut()
  await page.getByRole('tab', { name: tab, exact: true }).click()
  await page.locator('.workspace:not(.hidden) .pane', { hasText: 'Lead' }).locator('.term').click()
  const count = () => lead(goal).log.split(`\n${name}:`).length
  const was = count()
  await page.keyboard.type(`tool ${name} ${JSON.stringify(args)}`)
  await page.keyboard.press('Enter')
  await until(`${name} to answer`, () => count() > was)
  return lead(goal).log.split(`\n${name}:`).at(-1).split('\ngot:')[0]
}
const plan = (file) => ({ summary: `Make ${file}.`, tasks: [{ id: 'T1', title: `commit ${file}`, details: '', after: [] }] })
const saved = () => box.state().jobs

test('each project can have a lead at the same time, but only one', async () => {
  await page.keyboard.press('Control+Shift+KeyH')
  await dialog().getByLabel('Goal').fill('First goal')
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await until('the first lead', () => lead('First goal'))
  await until('its job to be saved', () => saved()?.length === 1)
  await reopen()
  await leads().getByRole('button', { name: /demo project/ }).waitFor()
  await leads().getByRole('button', { name: 'New lead' }).click()
  await dialog().getByRole('heading', { name: 'Give a lead a job' }).waitFor()
  // The first project is taken, so the other one is all that is left.
  assert.equal(await dialog().getByLabel('Project', { exact: true }).count(), 0)
  await dialog().getByLabel('Goal').fill('Second goal')
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await until('the second lead', () => lead('Second goal'))
  await until('both to be saved', () => saved()?.length === 2)
  assert.deepEqual(saved().map((j) => j.cwd), [box.project, other])
  await reopen()
  await until('both in the list', async () => (await leads().getByRole('button').count()) === 3)
  await leads().getByRole('button', { name: 'New lead' }).click()
  await dialog().getByRole('heading', { name: 'Every open project has a lead' }).waitFor()
})

test('answers and tasks reach the right lead', async () => {
  assert.match(await tool('Job', 'First goal', 'propose_plan', plan('one.txt')), /The user sees the plan/)
  assert.match(await tool('other project job', 'Second goal', 'propose_plan', plan('two.txt')), /The user sees the plan/)
  await page.getByRole('button', { name: 'other project needs you' }).click()
  await dialog().getByText('Make two.txt.').waitFor()
  assert.equal(await dialog().getByText('Make one.txt.').count(), 0)
  await dialog().getByRole('button', { name: 'Approve 1 task' }).click()
  await until('the second lead to hear', () => lead('Second goal').log.includes('approved the plan'))
  assert.ok(!lead('First goal').log.includes('approved the plan'))
  await until('its task to start', () => box.agents().some((a) => a.log.includes('task:"commit two.txt')))
  assert.ok(!box.agents().some((a) => a.log.includes('task:"commit one.txt')))
  assert.match(box.agents().find((a) => a.log.includes('task:"commit two.txt')).log, /Second goal/)

  // The inbox has the other one.
  await shut()
  await page.keyboard.press('Control+Shift+KeyI')
  await dialog().getByText('Make one.txt.').waitFor()
  await dialog().getByRole('button', { name: 'Approve 1 task' }).click()
  await until('the first lead to hear', () => lead('First goal').log.includes('approved the plan'))
  await until('both to stop', () => ['First', 'Second'].every((n) => lead(`${n} goal`).log.includes('has stopped')))
})

test('both have a T1, and each accepts its own', async () => {
  assert.match(await tool('other project job', 'Second goal', 'accept_task', { id: 'T1', note: 'Fine' }), /Merged into the job's branch/)
  assert.ok(existsSync(join(`${other}.worktrees`, 'job-1', 'two.txt')))
  assert.ok(!existsSync(join(`${box.project}.worktrees`, 'job-1', 'one.txt')))
  assert.match(await tool('Job', 'First goal', 'get_job'), /T1 "commit one.txt": finished, waits for your review/)
  assert.match(await tool('Job', 'First goal', 'add_note', { text: 'Only for the first' }), /Saved/)
  assert.doesNotMatch(await tool('other project job', 'Second goal', 'read_notes'), /Only for the first/)
})

test('all leads share a limit on agents', async () => {
  await page.getByRole('button', { name: 'demo project running' }).click()
  await dialog().getByLabel(/all leads together/).selectOption('1')
  await shut()
  for (const [tab, goal] of [['Job', 'First goal'], ['other project job', 'Second goal']]) {
    await tool(tab, goal, 'change_plan', { reason: 'More', add: [{ id: 'T2', title: 'work', details: goal, after: [] }], change: [], drop: [] })
  }
  for (const name of [/demo project/, /other project/]) {
    await page.keyboard.press('Control+Shift+KeyH')
    await leads().getByRole('button', { name }).click()
    await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
    await shut()
  }
  await until('both to have run', () => box.agents().filter((a) => a.log.includes('task:"work')).length === 2, 20000).catch((e) => { throw new Error(`${e.message} ${JSON.stringify([box.state().leadsAtOnce, saved().map((j) => [j.cwd.slice(-14), j.state, j.asks.map((a) => a.kind), j.log.slice(-4).map((l) => l.text)]), box.state().cards.map((c) => [c.cwd.slice(-14), c.task, c.stage, c.check?.state])])}`) })
  // These agents are quick, so go by what their cards remember.
  const both = () => box.state().cards.filter((c) => c.task === 'T2')
  await until('both to be done', () => both().length === 2 && both().every((c) => c.stage === 'review'))
  const [a, b] = both().map((c) => c.history.filter((h) => h.stage).map((h) => h.at)).sort((x, y) => x[0] - y[0])
  assert.ok(a[1] <= b[0], `the second began at ${b[0]}, before the first was done at ${a[1]}`)
})

test('pausing and ending one leaves the other alone, also after a restart', async () => {
  await page.getByRole('button', { name: /^demo project/ }).click()
  await dialog().getByRole('button', { name: 'Pause everything' }).click()
  await until('one to pause', () => saved().map((j) => j.state).join() === 'paused,working')
  await shut()
  await app.close()
  await launch()
  await page.getByRole('button', { name: 'other project paused' }).click()
  await dialog().getByRole('button', { name: 'Continue' }).click()
  await until('only that to go on', () => saved().map((j) => j.state).join() === 'paused,working')
  await leads().getByRole('button', { name: /demo project/ }).click()
  await dialog().getByRole('button', { name: 'End job...' }).click()
  await dialog().getByRole('button', { name: 'End it and keep what was made' }).click()
  await until('one to be left', () => saved().length === 1)
  assert.equal(saved()[0].cwd, other)
  await page.getByRole('button', { name: 'Job running' }).waitFor()
})

test('a job from version 0.12 is taken over', async () => {
  await shut()
  await app.close()
  const { jobs, leadsAtOnce: _, ...state } = box.state()
  const [{ asks: __, ...job }] = jobs
  const ask = { id: 'old', kind: 'question', text: 'Which color?' }
  writeFileSync(join(box.data, 'state.json'), JSON.stringify({ ...state, job: { ...job, asks: [ask] } }))
  await launch()
  await page.getByRole('button', { name: 'Lead needs you' }).click()
  await dialog().getByLabel('Your answer').fill('Green')
  await dialog().getByRole('button', { name: 'Answer', exact: true }).click()
  await until('the answer to be kept', () => saved()?.[0].news.some((n) => n.includes('Green')))
  assert.equal(box.state().job, undefined)
  assert.deepEqual(errors, [])
})
