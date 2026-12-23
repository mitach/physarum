import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
const second = join(box.project, 'second')
let app, page, errors
before(async () => {
  mkdirSync(second)
  ;({ app, page, errors } = await box.launch())
  await openTab(page, second)
  await page.keyboard.press('Control+Shift+KeyT')
  await openTab(page, box.project)
  await until('two tabs', async () => (await page.getByRole('tab').count()) === 2)
  await page.keyboard.press('Control+Shift+KeyL')
})
after(async () => {
  await app?.close()
  box.clean()
})

const dialog = () => page.getByRole('dialog')
const card = (title) => page.locator('.card', { has: page.locator('.card-title', { hasText: title }) })
const titles = () => page.locator('.card-title').allTextContents()
async function add(text, details = async () => {}) {
  await page.keyboard.press('Control+Shift+KeyK')
  await dialog().getByLabel('Task', { exact: true }).fill(text)
  await details()
  await dialog().getByRole('button', { name: 'Add', exact: true }).click()
  await dialog().waitFor({ state: 'hidden' })
}

test('priorities order tasks, and search finds text and labels', async () => {
  await add('Someday', () => dialog().getByLabel('Priority').selectOption('low'))
  await add('Normal thing', () => dialog().getByLabel('Labels').fill('Docs'))
  await add('Urgent thing', async () => {
    await dialog().getByLabel('Priority').selectOption('high')
    await dialog().getByLabel('Labels').fill('bug, docs')
  })
  assert.deepEqual(await titles(), ['Urgent thing', 'Normal thing', 'Someday'])
  await card('Urgent').getByRole('button', { name: 'bug' }).click()
  assert.deepEqual(await titles(), ['Urgent thing'])
  await page.getByLabel('Search tasks').fill('#docs normal')
  assert.deepEqual(await titles(), ['Normal thing'])
  await page.getByLabel('Search tasks').fill('')
})

test('a task starts with its own agent, model and files', async () => {
  await add('Look at this', async () => {
    await dialog().getByLabel('Agent').selectOption({ label: 'Codex' })
    await dialog().getByLabel('Model').fill('gpt-x')
    await dialog().locator('input[type=file]').setInputFiles([{ name: 'my shot.png', mimeType: 'image/png', buffer: Buffer.from('picture') }])
    await dialog().getByText('my-shot.png').waitFor()
    // The same way a screenshot is pasted.
    await dialog().getByLabel('Task', { exact: true }).evaluate((at) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File(['pasted'], 'image.png', { type: 'image/png' }))
      at.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await dialog().getByText('image.png').waitFor()
  })
  await card('Look').getByText('Codex gpt-x, 2 files').waitFor()
  await card('Look').getByRole('button', { name: 'Start' }).click()
  await until('the agent', () => box.agents().some((a) => a.log.includes('task:"Look at this')))
  const { log } = box.agents().find((a) => a.log.includes('task:'))
  assert.match(log, /args:--model gpt-x .*-- Look/)
  const paths = JSON.parse(log.match(/task:(.*)/)[1]).split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))
  assert.deepEqual(paths.map((p) => readFileSync(p, 'utf8')), ['picture', 'pasted'])
})

test('templates start a task and can be added', async () => {
  await page.keyboard.press('Control+Shift+KeyK')
  await dialog().getByLabel('Task', { exact: true }).fill('My steps\nDo it well')
  await dialog().getByRole('button', { name: 'Save as template' }).click()
  await dialog().getByLabel('Task', { exact: true }).fill('the login page')
  await dialog().getByLabel('Use a template').selectOption({ label: 'My steps' })
  assert.equal(await dialog().getByLabel('Task', { exact: true }).inputValue(), 'My steps\nDo it well\nthe login page')
  await page.keyboard.press('Escape')
})

test('the full board shows every project and keeps keys from hidden terminals', async () => {
  await page.keyboard.press('Control+Shift+KeyJ')
  const full = page.getByRole('region', { name: 'All tasks' })
  await full.waitFor()
  await add('Other project', () => dialog().getByLabel('Project').selectOption({ label: 'second' }))
  await card('Other project').getByText('second').waitFor()
  assert.equal((await titles()).length, 5)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })

  const count = await panes(page).count()
  await page.keyboard.type('leak')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+KeyW')
  await page.waitForTimeout(500)
  assert.equal(await panes(page).count(), count)
  assert.ok(!box.agents().some((a) => a.log.includes('leak')))

  await page.getByLabel('Show project').selectOption({ label: 'second' })
  assert.deepEqual(await titles(), ['Other project'])
  await card('Other project').getByRole('button', { name: 'Start' }).click()
  await page.getByRole('region', { name: 'Needs you', exact: true }).locator('.card').waitFor()
  await full.waitFor()
  await card('Other project').locator('.card-title').click()
  await full.waitFor({ state: 'hidden' })
  assert.match(await page.getByRole('tab', { selected: true }).textContent(), /second/)
  await page.keyboard.type('hello')
  await page.keyboard.press('Enter')
  await until('typing to reach the terminal again', () => box.agents().some((a) => a.log.includes('got:hello')))
})

test('attachments go once their task is deleted', async () => {
  const folder = join(box.data, 'attachments')
  await page.keyboard.press('Control+Digit2')
  assert.equal(readdirSync(folder).length, 1)
  await card('Look').getByLabel('Open task').click()
  await dialog().getByRole('button', { name: 'Delete...' }).click()
  await dialog().getByRole('button', { name: 'Delete this task' }).click()
  assert.deepEqual(errors, [])
  await app.close()
  ;({ app, page, errors } = await box.launch())
  await until('the files to go', () => !existsSync(folder) || readdirSync(folder).length === 0)
  assert.ok(await card('Urgent').isVisible())
  assert.deepEqual(errors, [])
})
