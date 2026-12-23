import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { alive, openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
let current
after(async () => {
  await current?.close()
  box.clean()
})

test('closing stops every process, reopening restores tabs and starts them lazily', async () => {
  let { app, page } = await box.launch()
  current = app
  await openTab(page, box.project)
  await until('two agents', () => box.agents().length === 2)
  await page.keyboard.press('Control+Shift+Digit3')
  await until('five agents', () => box.agents().length === 5)
  await page.keyboard.press('Control+Equal')
  await app.close()
  await until('all processes to stop', () => box.agents().every((a) => !alive(a.pid)))
  assert.equal(box.state().workspaces.length, 2)
  assert.equal(box.state().fontSize, 14)

  ;({ app, page } = await box.launch())
  current = app
  await until('restored tabs', async () => (await page.getByRole('tab').count()) === 2)
  assert.equal(await panes(page).count(), 3)
  await until('the active tab to start', () => box.agents().length === 8)
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(box.agents().length, 8, 'the background tab waits until opened')
  await page.keyboard.press('Control+Digit1')
  await until('the other tab to start', () => box.agents().length === 10)
})

test('presets, palette and closing a tab', async () => {
  const page = current.windows()[0]
  await page.keyboard.press('Control+Shift+KeyT')
  await page.getByPlaceholder('Uses the folder name').fill('My crew')
  await page.getByRole('button', { name: 'Save preset' }).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+KeyP')
  await page.getByLabel('Search commands').fill('preset crew')
  await page.keyboard.press('Enter')
  await page.getByRole('tab', { name: 'My crew' }).waitFor()
  await until('preset agents', () => box.agents().length === 12)
  await page.keyboard.press('Control+Shift+KeyQ')
  await page.keyboard.press('Enter')
  await until('tab to close', async () => (await page.getByRole('tab').count()) === 2)
  await until('its processes to stop', () => box.agents().filter((a) => alive(a.pid)).length === 5)
})
