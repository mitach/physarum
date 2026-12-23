import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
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
  await openTab(page, box.project)
  await page.keyboard.press('Control+Shift+KeyL')
})
after(async () => {
  await app?.close()
  box.clean()
})

const column = (name) => page.getByRole('region', { name, exact: true })
const card = (title) => page.locator('.card', { has: page.locator('.card-title', { hasText: title }) })
const inColumn = (name, title) => column(name).locator('.card', { has: page.locator('.card-title', { hasText: title }) }).waitFor({ timeout: 15000 })
const add = async (text, key = 'Enter') => {
  await page.keyboard.press('Control+Shift+KeyK')
  await page.getByLabel('Task', { exact: true }).last().fill(text)
  await page.keyboard.press(key)
}

test('tasks are written with the keyboard, one at a time or as a list', async () => {
  await add('commit made.txt\nSecond "line" & 100%')
  await inColumn('To do', 'commit made.txt')
  await page.keyboard.press('Control+Shift+KeyK')
  await page.getByLabel('Task', { exact: true }).last().fill('- work\n- write later.txt')
  await page.getByLabel('Make a separate task of each line (2)').check()
  await page.getByRole('button', { name: 'Add', exact: true }).last().click()
  await inColumn('To do', 'write later.txt')
  assert.equal(await column('To do').locator('.card').count(), 3)
})

test('a started task gets its own agent, reaches review and merges', async () => {
  await page.getByLabel('Start with').selectOption({ label: 'Codex' })
  await card('made.txt').getByRole('button', { name: 'Start' }).click()
  await until('the agent to get the whole task', () => box.agents().some((a) => a.log.includes(`task:${JSON.stringify('commit made.txt\nSecond "line" & 100%')}`)))
  await inColumn('Review', 'made.txt')
  await card('made.txt').getByText('Codex, codex-1').waitFor()
  await card('made.txt').getByText('1 new commit').waitFor()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await card('made.txt').getByRole('button', { name: 'Merge' }).click()
  await inColumn('Done', 'made.txt')
  assert.ok(existsSync(join(box.project, 'made.txt')))
})

test('a card dropped on a running agent is sent to it and followed', async () => {
  const claude = panes(page).filter({ hasNot: page.locator('.branch') }).filter({ hasText: 'Claude' }).first()
  await card('work').dragTo(claude.locator('.term'))
  await inColumn('Working', 'work')
  await until('the agent to get it', () => box.agents().some((a) => a.log.includes('got:work')))

  await card('later.txt').dragTo(claude.locator('.term'))
  await card('later.txt').getByText('Next for Claude').waitFor()
  await inColumn('To do', 'later.txt')
  await card('later.txt').getByRole('button', { name: 'Leave queue' }).click()
  await inColumn('Review', 'work')
  await page.waitForTimeout(1500)
  await inColumn('To do', 'later.txt')

  await panes(page).filter({ hasText: 'codex-1' }).locator('.term').click()
  await card('work').locator('.card-title').click()
  await until('its terminal to be focused', () => claude.evaluate((e) => e.classList.contains('focused')))
  await card('work').getByRole('button', { name: 'Done' }).click()
  await inColumn('Done', 'work')
})

test('an agent that takes no task opens first, then is sent it', async () => {
  await page.getByLabel('Start with').selectOption({ label: 'Claude' })
  await card('later.txt').getByRole('button', { name: 'Start' }).click()
  await inColumn('Needs you', 'later.txt')
  await page.waitForTimeout(3500)
  assert.ok(!box.agents().some((a) => a.log.includes('later.txt')))
  await card('later.txt').getByRole('button', { name: 'Send task' }).click()
  await inColumn('Review', 'later.txt')
  await card('later.txt').getByText('1 file not committed').waitFor()
  await card('later.txt').getByRole('button', { name: 'Ask to commit' }).click()
  await until('the request', () => box.agents().some((a) => a.log.includes('got:Commit all of your work')))
})

test('a closed agent can be reopened from its card, also after a restart', async () => {
  await inColumn('Review', 'later.txt')
  await panes(page).filter({ hasText: 'claude-1' }).getByLabel('Close pane').click()
  await page.getByText('Kept claude-1').waitFor()
  await card('later.txt').getByText('Claude, claude-1, closed').waitFor()
  assert.deepEqual(errors, [])
  await app.close()
  ;({ app, page, errors } = await box.launch())
  await card('later.txt').getByRole('button', { name: 'Reopen' }).click()
  await panes(page).filter({ hasText: 'claude-1' }).waitFor()
  await inColumn('Review', 'later.txt')
  await inColumn('Done', 'made.txt')
  assert.deepEqual(errors, [])
})
