import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { alive, openTab, panes, sandbox, until } from './harness.mjs'
import { gitProject } from './job.mjs'

const box = sandbox()
let app, page, errors
before(async () => {
  gitProject(box)
  const card = (id, text, stage) => ({ id, text, cwd: box.project, stage, created: 0 })
  const state = box.state()
  state.agents[0].command = box.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify({ ...state, board: true, cards: [card('a', 'First', 'done'), card('b', 'Second', 'done'), card('c', 'Write it', 'todo'), card('d', 'Take next', 'todo')] }))
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
})
after(async () => {
  await app?.close()
  box.clean()
})
const undo = () => page.keyboard.press('Control+Shift+KeyZ')
const running = () => box.agents().filter((a) => alive(a.id)).length
const card = (title) => page.locator('.card', { hasText: title })
const column = (name) => page.getByRole('region', { name, exact: true })
const tree = (n) => `${box.project}.worktrees\\claude-${n}`
const boxes = async () => Promise.all((await panes(page).all()).map(async (p) => { const b = await p.boundingBox(); return [b.x, b.y, b.width, b.height].map(Math.round).join() })).then((l) => l.sort())

test('a closed pane returns to its place, at once', async () => {
  await openTab(page, box.project)
  await until('two agents', () => running() === 2)
  await page.keyboard.press('Control+Shift+KeyO')
  await until('three panes', async () => (await panes(page).count()) === 3)
  const was = await boxes()
  await panes(page).first().getByLabel('Close pane').click()
  await until('it to close', async () => (await panes(page).count()) === 2)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await until('it to return', async () => (await panes(page).count()) === 3)
  assert.deepEqual(await boxes(), was)
  await until('a fresh agent, without the old one', () => running() === 2 && box.agents().length === 3)
  await page.waitForTimeout(500)
  await page.keyboard.type('hello')
  await page.keyboard.press('Enter')
  await until('typing to reach it', () => box.agents().at(-1).log.includes('got:hello'))
})

test('deleted tasks come back in order', async () => {
  await column('Done').getByRole('button', { name: 'Clear...' }).click()
  await column('Done').getByRole('button', { name: 'Delete these 2' }).click()
  await until('them to go', async () => (await card('First').count()) === 0)
  await undo()
  await card('Second').waitFor()
  assert.deepEqual(await column('Done').locator('.card-title').allTextContents(), ['First', 'Second'])
})

test('an agent whose worktree was removed gets a new one, and its tasks', async () => {
  await card('Write it').getByRole('button', { name: 'Start' }).click()
  await column('Review').getByText('Write it').waitFor({ timeout: 20000 })
  assert.ok(existsSync(tree(1)))
  const before = box.agents().length
  await panes(page).filter({ has: page.locator('.branch') }).getByLabel('Close pane').click()
  await until('the worktree to go', () => !existsSync(tree(1)))
  await undo()
  await until('a new agent in its worktree', () => existsSync(tree(1)) && box.agents().length === before + 1)
  assert.match(box.agents().at(-1).log, /cwd:.*claude-1/)
  assert.doesNotMatch(box.agents().at(-1).log, /task:/, 'the task is not sent again')
  await column('Review').getByText('Write it').waitFor()
})

test('a closed tab returns with everything in it', async () => {
  const was = await boxes()
  const count = running()
  await page.keyboard.press('Control+Shift+KeyQ')
  await page.getByRole('button', { name: 'Close tab' }).click()
  await until('it to close', async () => (await page.getByRole('tab').count()) === 0)
  await undo()
  await until('all panes', async () => (await panes(page).count()) === was.length)
  assert.deepEqual(await boxes(), was)
  await until('its agents', () => running() === count)
  await undo()
  await undo()
  await page.getByText('There is nothing to undo.').waitFor()
})

test('in a text field the keys belong to the text', async () => {
  await panes(page).first().getByLabel('Close pane').click()
  const count = await panes(page).count()
  await page.keyboard.press('Control+Shift+KeyF')
  await page.locator('.workspace:not(.hidden) .pane input').first().focus()
  await undo()
  await page.waitForTimeout(400)
  assert.equal(await panes(page).count(), count)
  await page.keyboard.press('Escape')
  await page.getByLabel('Main menu').click()
  await page.getByRole('menuitem', { name: /^Bring back/ }).click()
  await until('it to return', async () => (await panes(page).count()) === count + 1)
  assert.deepEqual(errors, [])
})
