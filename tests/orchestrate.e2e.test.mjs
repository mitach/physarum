import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
const git = (...args) => execFileSync('git', ['-C', box.project, ...args], { encoding: 'utf8' }).trim()
let app, page, errors
before(async () => {
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'commit.gpgsign', 'false')
  writeFileSync(join(box.project, 'readme.txt'), 'hello')
  git('add', '-A')
  git('commit', '-qm', 'Start')
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(12000)
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
  await page.keyboard.press('Control+Shift+KeyL')
  await page.getByLabel('Start with').selectOption({ label: 'Codex' })
})
after(async () => {
  await app?.close()
  box.clean()
})

const dialog = () => page.getByRole('dialog')
const card = (title) => page.locator('.card', { has: page.locator('.card-title', { hasText: title }) })
const inColumn = (name, title) => page.getByRole('region', { name, exact: true }).locator('.card', { has: page.locator('.card-title', { hasText: title }) }).first().waitFor({ timeout: 20000 })
const got = (text) => box.agents().filter((a) => a.log.includes(text)).length
async function write(text, details = async () => {}, button = 'Add') {
  await page.keyboard.press('Control+Shift+KeyK')
  await dialog().getByLabel('Task', { exact: true }).fill(text)
  await details()
  await dialog().getByRole('button', { name: button, exact: true }).click()
  await dialog().waitFor({ state: 'hidden' })
}

test('an agent takes the tasks queued for it, but not while its checks fail', async () => {
  await page.getByRole('button', { name: 'Set up checks...' }).click()
  await page.getByLabel('Check command').fill('if exist bad.txt (exit 1)')
  await page.keyboard.press('Enter')
  await write('work', undefined, 'Add and start')
  await inColumn('Working', 'work')
  const queue = async () => dialog().locator('label', { has: page.getByText('Start', { exact: true }) }).locator('select').selectOption({ label: 'After Codex, codex-1: work' })
  await write('write bad.txt', queue)
  await write('commit last.txt', queue)
  await card('last.txt').getByText('Next for Codex, codex-1').waitFor()
  await panes(page).filter({ hasText: 'codex-1' }).getByText('2 next').waitFor()

  await inColumn('Review', 'bad.txt')
  await card('bad.txt').getByText('Checks failed').waitFor()
  await card('last.txt').getByText('once its checks pass').waitFor()
  await page.waitForTimeout(1500)
  assert.equal(got('got:commit last.txt'), 0)
  await card('bad.txt').getByRole('button', { name: 'Done' }).click()
  await until('the last task to start', () => got('got:commit last.txt') === 1)
  await inColumn('Review', 'last.txt')
})

test('agents can put tasks on the board', async () => {
  await panes(page).filter({ hasText: 'codex-1' }).locator('.term').click()
  await page.keyboard.type('addtask Fix the footer')
  await page.keyboard.press('Enter')
  await inColumn('To do', 'Fix the footer')
  await card('Fix the footer').getByText('added by Codex').waitFor()
  await card('Fix the footer').getByLabel('Open task').click()
  assert.equal(await dialog().getByLabel('Task', { exact: true }).inputValue(), 'Fix the footer\nFound on the way')
  await page.keyboard.press('Escape')
})

test('several agents try one task, and only the chosen result is kept', async () => {
  await page.keyboard.press('Control+Shift+KeyK')
  await dialog().getByLabel('Task', { exact: true }).fill('commit idea.txt')
  await dialog().getByRole('button', { name: 'Compare several agents...' }).click()
  await dialog().getByLabel('Agent for attempt 1').selectOption({ label: 'Codex' })
  await dialog().getByLabel('Model for attempt 1').fill('small')
  await dialog().getByLabel('Agent for attempt 2').selectOption({ label: 'Codex' })
  await dialog().getByRole('button', { name: 'Add and start all 2' }).click()
  await until('both in review', async () => (await page.getByRole('region', { name: 'Review', exact: true }).locator('.card-title', { hasText: 'idea.txt' }).count()) === 2)
  const copies = `${box.project}.worktrees`
  assert.deepEqual(readdirSync(copies).sort(), ['codex-1', 'codex-2', 'codex-3'])

  await card('idea.txt').filter({ hasText: 'attempt 1 of 2' }).getByRole('button', { name: 'Review' }).click()
  await dialog().getByRole('button', { name: /attempt 2 of 2/ }).click()
  await dialog().getByText('codex-3, 1 new commit').waitFor()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await dialog().getByRole('button', { name: 'Keep this one...' }).click()
  await dialog().getByRole('button', { name: 'Merge this and delete the other attempts' }).click()
  await until('the other one to go', () => !existsSync(join(copies, 'codex-2')))
  await until('both done', async () => (await page.getByRole('region', { name: 'Done', exact: true }).locator('.card-title', { hasText: 'idea.txt' }).count()) === 2)
  assert.ok(existsSync(join(box.project, 'idea.txt')) && existsSync(join(copies, 'codex-3')))
  assert.ok(existsSync(join(copies, 'codex-1')), 'other work is left alone')
})

test('an agent plans tasks that can be changed before adding them', async () => {
  await page.keyboard.press('Control+Shift+KeyY')
  await dialog().getByLabel('Goal').fill('Something big')
  await dialog().getByRole('button', { name: 'Make a plan' }).click()
  await dialog().getByLabel('Task 1', { exact: true }).waitFor()
  assert.equal(await dialog().getByLabel('Task 1', { exact: true }).inputValue(), 'First\nDo [a]')
  assert.ok(box.agents().some((a) => a.log.includes('The goal:\nSomething big')))
  await dialog().getByLabel('Task 2', { exact: true }).fill('Changed')
  await dialog().getByLabel('Include task 3').uncheck()
  await dialog().getByRole('button', { name: 'Add 2 tasks' }).click()
  await inColumn('To do', 'First')
  await inColumn('To do', 'Changed')
  assert.equal(await card('Third').count(), 0)
  assert.deepEqual(errors, [])
})
