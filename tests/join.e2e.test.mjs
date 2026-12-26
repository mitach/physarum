import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { gitProject } from './job.mjs'

// One window that brings in others: `other` holds a lead's job, `second` is still open.
const box = sandbox()
const elsewhere = sandbox()
const root = join(dirname(box.data), 'windows')
const other = join(root, 'other')
const project = elsewhere.project
let app, page, errors, open
const id = '0b8f1c1e-4a52-4c1c-9d0b-0f6b3a1f2c3d'
const dialog = () => page.getByRole('dialog')
const row = (name) => dialog().locator('.joinable', { hasText: name })
const see = async () => { if (!(await dialog().count())) { await page.getByRole('button', { name: 'Main menu' }).click(); await page.getByRole('menuitem', { name: 'Bring in another window' }).click() } }

before(async () => {
  gitProject(elsewhere)
  // The first window makes real data: a tab, and a lead that is planning.
  const state = elsewhere.state()
  state.agents[0].command = elsewhere.claude
  writeFileSync(join(elsewhere.data, 'state.json'), JSON.stringify(state))
  const first = await elsewhere.launch()
  first.page.setDefaultTimeout(12000)
  await openTab(first.page, project, () => first.page.getByLabel('Fewer: Claude panes').click())
  await first.page.keyboard.press('Control+Shift+KeyH')
  await first.page.getByRole('dialog').getByLabel('Goal').fill('Joined goal')
  await first.page.getByRole('dialog').getByRole('button', { name: 'Start the lead' }).click()
  await until('the lead', () => elsewhere.agents().some((a) => a.log.includes('You lead a job')))
  await until('its job to be saved', () => elsewhere.state().jobs?.length === 1)
  await first.app.close()

  // Saved the way version 0.12 did, with a file on a task.
  const { jobs: [job], ...rest } = elsewhere.state()
  const files = join(other, 'attachments', id)
  mkdirSync(files, { recursive: true })
  writeFileSync(join(files, 'shot.png'), 'png')
  rest.cards.push({ id: 'with-file', text: 'Look at this', cwd: project, stage: 'todo', created: 1, files: [join(files, 'shot.png')] })
  writeFileSync(join(other, 'state.json'), JSON.stringify({ ...rest, job }))

  const mine = box.state()
  mine.agents[0].command = elsewhere.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(mine))
  // It uses its web view's folder, as the real one does.
  const second = join(root, 'second')
  mkdirSync(second)
  writeFileSync(join(second, 'state.json'), readFileSync(join(box.data, 'state.json')))
  const { start } = await import('./harness.mjs')
  ;[open, { app, page, errors }] = await Promise.all([start(second), box.launch({ PHYSARUM_WINDOWS: root })])
  page.setDefaultTimeout(8000)
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await Promise.all([app?.close(), open?.app.close()])
  box.clean()
  elsewhere.clean()
})

test('other windows are found, and an open one is left alone', async () => {
  await see()
  await row('other').waitFor()
  assert.match(await row('other').innerText(), /2 tabs, 1 tasks?, 1 lead: demo project/)
  await row('second').getByText('Open. Close it first.').waitFor()
  assert.equal(await row('second').getByRole('button').count(), 0)
})

test('its tabs, tasks and lead come along, and its data is set aside', async () => {
  const before = readFileSync(join(other, 'state.json'), 'utf8')
  await row('other').getByRole('button', { name: 'Bring in' }).click()
  await row('other').getByRole('button', { name: 'Yes, bring it in' }).click()
  await until('it to be set aside', () => !existsSync(join(other, 'state.json')))
  const aside = readdirSync(other).filter((f) => f.startsWith('state.joined-'))
  assert.equal(aside.length, 1)
  assert.equal(readFileSync(join(other, aside[0]), 'utf8'), before)
  const { workspaces, cards, jobs, agents } = box.state()
  assert.equal(workspaces.length, 3)
  assert.deepEqual(jobs.map((j) => [j.cwd, j.state, j.before, j.why]), [[project, 'paused', 'planning', 'closed']])
  // Its Codex is another program than the one here, so both are kept.
  assert.deepEqual(agents.map((a) => a.name), ['Claude', 'Codex', 'Shell', 'Codex (other)'])
  const file = cards.find((c) => c.id === 'with-file').files[0]
  assert.equal(file, join(box.data, 'attachments', id, 'shot.png'))
  assert.equal(readFileSync(file, 'utf8'), 'png')
  await until('it to be gone from the list', async () => (await row('other').count()) === 0)
})

test('its lead goes on here, with the conversation it had', async () => {
  await page.keyboard.press('Escape')
  const count = elsewhere.agents().length
  await page.keyboard.press('Control+Shift+KeyI')
  await dialog().getByText('Joined goal').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+KeyH')
  await dialog().getByRole('button', { name: /demo project/ }).first().click().catch(() => {})
  await dialog().getByRole('button', { name: 'Continue' }).click()
  await until('the lead to go on', () => box.agents().some((a) => a.log.includes('The job was paused and continues now')), 20000)
  assert.equal(elsewhere.agents().length, count)
  const session = box.state().cards.find((c) => c.lead).pane.sessionId
  await until('the same conversation', () => box.agents().some((a) => a.log.includes(session)))
  assert.deepEqual(errors, [])
})
