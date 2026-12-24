import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
let app, page, errors
before(async () => {
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(5000)
})
after(async () => {
  await app?.close()
  box.clean()
})
const menu = (name) => page.getByRole('menu', { name })
const pick = (name) => page.getByRole('menuitem', { name, exact: true })

test('the start screen grows a mold and opens a tab', async () => {
  await page.locator('.mold canvas').waitFor()
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
  await until('one pane', async () => (await panes(page).count()) === 1)
  assert.equal(await page.locator('.mold').count(), 0)
})

test('the main menu runs commands, by mouse and keyboard', async () => {
  await page.getByLabel('Main menu').click()
  await menu('Main menu').waitFor()
  await page.getByLabel('Main menu').first().click()
  await until('a second click to close it', async () => (await page.getByRole('menu').count()) === 0)
  await page.getByLabel('Main menu').click()
  await pick('Terminal to the right').click()
  await until('two panes', async () => (await panes(page).count()) === 2)
  await page.getByLabel('Main menu').click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.getByRole('dialog', { name: 'New tab' }).waitFor()
  await page.getByLabel('Close dialog').click()
  await page.getByLabel('Main menu').click()
  await page.keyboard.press('Escape')
  await until('Esc to close it', async () => (await page.getByRole('menu').count()) === 0)
})

test('a pane is renamed from its menu, and typing goes back to the terminal', async () => {
  const pane = panes(page).first()
  await pane.locator('header').click({ button: 'right' })
  await pick('Rename').click()
  await page.getByLabel('Pane name').fill('My agent')
  await page.keyboard.press('Enter')
  await pane.getByText('My agent').waitFor()
  await page.keyboard.type('hello there')
  await page.keyboard.press('Enter')
  await until('the agent to get it', () => box.agents().some((a) => a.log.includes('got:hello there')))
})

test('text in a terminal can be found', async () => {
  await page.keyboard.press('Control+Shift+KeyF')
  const find = page.getByLabel('Find in terminal')
  await find.fill('nothing like this')
  await page.getByText('No match').waitFor()
  await find.fill('hello there')
  await until('the match', async () => (await page.getByText('No match').count()) === 0)
  await page.keyboard.press('Escape')
  await until('it to close', async () => (await find.count()) === 0)
})

test('the palette finds panes and tasks', async () => {
  await page.keyboard.press('Control+Shift+KeyK')
  await page.getByLabel('Task', { exact: true }).last().fill('Polish the door handle')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await until('it to be saved', async () => (await page.getByRole('dialog').count()) === 0)
  await page.keyboard.press('Control+Shift+KeyP')
  await page.getByLabel('Search commands').fill('door')
  await page.keyboard.press('Enter')
  await until('the task to open', async () => (await page.getByLabel('Task', { exact: true }).last().inputValue()) === 'Polish the door handle')
  await page.keyboard.press('Escape')
})

test('a task can be changed from its menu', async () => {
  await page.keyboard.press('Control+Shift+KeyL')
  const card = page.locator('.card', { hasText: 'door handle' })
  await card.click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'High' }).click()
  await card.getByText('High priority').waitFor()
  await card.click({ button: 'right' })
  await pick('Done').click()
  await page.getByRole('region', { name: 'Done', exact: true }).getByText('door handle').waitFor()
})

test('a theme shows right away and is kept', async () => {
  await page.keyboard.press('Control+Comma')
  await page.getByRole('button', { name: /^Agar/ }).click()
  await page.getByRole('button', { name: 'Moss' }).click()
  const look = () => page.evaluate(() => ({ ...document.documentElement.dataset, background: getComputedStyle(document.body.parentElement).backgroundColor }))
  assert.deepEqual(await look(), { theme: 'agar', accent: 'moss', background: 'rgb(236, 233, 224)' })
  await page.getByRole('button', { name: 'Cancel' }).click()
  assert.deepEqual(errors, [])
  await app.close()
  ;({ app, page, errors } = await box.launch())
  assert.equal((await look()).theme, 'agar')
  assert.deepEqual(errors, [])
})
