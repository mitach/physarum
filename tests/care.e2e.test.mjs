import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { gitProject, leader } from './job.mjs'

const box = sandbox()
let app, page, errors
const { dialog, open, agent, tool, told, lead } = leader(box, () => page)
before(async () => {
  gitProject(box)
  const state = box.state()
  state.agents[0].command = box.claude
  state.board = true
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await app?.close()
  box.clean()
})
const copy = (name) => join(`${box.project}.worktrees`, name)
const task = (id, title, more) => ({ id, title, details: '', after: [], ...more })

test('a second agent questions the plan before you see it', async () => {
  await open()
  await dialog().getByLabel('Goal').fill('Build it with care')
  for (const name of ['Question the plan', 'Let agents compete', 'Try the result']) await dialog().getByLabel(name).check()
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await told('Build it with care')
  const plan = { summary: 'Carefully.', tasks: [task('T1', 'commit one.txt', { compete: true, files: ['one.txt'] }), task('T2', 'commit two.txt', { after: ['T1'] })] }
  assert.match(await tool('propose_plan', plan), /second agent looks at the plan first/)
  await told('says too little')
  assert.match(agent('review:exec')[0].log, /The goal:\nBuild it with care[^]*T1 commit one/)
  assert.match(await tool('propose_plan', plan), /The user sees the plan/)
  await open()
  await dialog().getByText('two attempts').waitFor()
  await dialog().getByText('What the second agent said').click()
  await dialog().getByText('says too little').waitFor()
  await dialog().getByRole('button', { name: 'Approve 2 tasks' }).click()
})

test('two agents compete, and only the better work is kept', async () => {
  await until('both to start', () => agent('task:"commit one.txt').length === 2)
  await told('T1 "commit one.txt" has stopped. It is one of two attempts, with T1b')
  await told('T1b "commit one.txt" has stopped')
  assert.equal(agent('task:"commit two.txt').length, 0)
  assert.match(await tool('accept_task', { id: 'T1b', note: 'Clearer' }), /Merged into the job's branch\. 1 task is left/)
  assert.ok(existsSync(join(copy('job-1'), 'one.txt')))
  await until('the other copy to go', () => !existsSync(copy('claude-1')))
  await until('T2 to start', () => agent('task:"commit two.txt').length === 1)
})

test('the lead decides alone while you are away', async () => {
  await open()
  await dialog().getByLabel(/^Going away/).fill('07:00')
  await dialog().getByRole('button', { name: 'Go on without me' }).click()
  await dialog().getByText(/You are away until/).first().waitFor()
  await told('The user is away until')
  assert.match(await tool('change_plan', { reason: 'One more', add: [task('T3', 'commit three.txt')] }), /The plan is changed/)
  await until('T3 to start', () => agent('task:"commit three.txt').length === 1)
  await open()
  await dialog().getByRole('button', { name: "I'm back" }).click()
  await told('The user is back')
  assert.match(await tool('change_plan', { reason: 'And more', add: [task('T4', 'x')] }), /has to approve/)
})

test('the result is tried, and the next lead knows what this one learned', async () => {
  for (const id of ['T2', 'T3']) {
    await told(`${id} "commit`)
    await until(`${id} to stop`, () => lead().includes(`${id} "commit ${id === 'T2' ? 'two' : 'three'}.txt" has stopped`))
    assert.match(await tool('accept_task', { id, note: '' }), /Merged into/)
  }
  assert.match(await tool('finish_job', { summary: 'Done.' }), /wants the result tried/)
  assert.match(await tool('finish_job', { summary: 'Done.', tried: 'Opened it twice.', learned: '- Run it with npm start' }), /The user reviews/)
  await open()
  await dialog().getByText('How it was tried: Opened it twice.').waitFor()
  await dialog().getByRole('button', { name: 'End job...' }).click()
  await dialog().getByRole('button', { name: 'End it and keep what was made' }).click()
  await open()
  await dialog().getByText('What earlier leads learned about this project').click()
  assert.equal(await dialog().getByLabel('What earlier leads learned').inputValue(), '- Run it with npm start')
  assert.deepEqual(errors, [])
})
