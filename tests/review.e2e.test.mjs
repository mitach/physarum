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
  await page.getByLabel('Start with').selectOption({ label: 'Codex' })
})
after(async () => {
  await app?.close()
  box.clean()
})

const card = (title) => page.locator('.card', { has: page.locator('.card-title', { hasText: title }) })
const review = () => page.getByRole('dialog', { name: 'Review' })
const logged = (text) => () => box.agents().some((a) => a.log.includes(text))

test('checks run when an agent finishes', async () => {
  await page.getByRole('button', { name: 'Set up checks...' }).click()
  await page.getByLabel('Check command').fill('if exist fixed.txt (echo "all" good) else (echo no fixed.txt && exit 1)')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+KeyK')
  await page.getByLabel('Task', { exact: true }).last().fill('commit made.txt')
  await page.keyboard.press('Control+Enter')
  await card('made.txt').getByText('Checks failed').waitFor()
  await card('made.txt').getByRole('button', { name: 'Merge anyway' }).waitFor()
})

test('the review shows the changes and what a second agent thinks', async () => {
  await card('made.txt').getByRole('button', { name: 'Review' }).click()
  await review().locator('.file-name', { hasText: 'made.txt' }).waitFor()
  await review().locator('.line.add', { hasText: 'agent work' }).waitFor()
  await review().getByText('no fixed.txt').last().waitFor()

  await review().getByRole('button', { name: 'Ask for a review' }).click()
  await review().getByText('made.txt:1 says too little.').waitFor()
  assert.equal(await review().getByText('thinking').count(), 0)
  const asked = box.agents().find((a) => a.log.includes('review:')).log
  assert.ok(asked.includes('review:exec --sandbox read-only --ephemeral -'))
  assert.ok(asked.includes('The task was:\ncommit made.txt') && asked.includes('+agent work'))
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
})

test('a comment sends it back, and passing work merges', async () => {
  await review().locator('.line.add', { hasText: 'agent work' }).click()
  const box_ = review().getByLabel('Comment for the agent')
  await until('the line to be mentioned', async () => (await box_.inputValue()) === 'made.txt:1: ')
  await box_.fill('commit fixed.txt')
  await review().getByRole('button', { name: 'Send back to agent' }).click()
  await until('the comment', logged('got:commit fixed.txt'))
  await review().waitFor({ state: 'hidden' })
  await card('made.txt').getByText('Checks passed').waitFor()

  await card('made.txt').getByLabel('Open task').click()
  const history = page.locator('.history')
  for (const text of ['Checks failed', 'Reviewed by Codex', 'Sent back', 'commit fixed.txt', 'Checks passed']) await history.getByText(text, { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')

  await card('made.txt').getByRole('button', { name: 'Review' }).click()
  await review().getByRole('button', { name: 'Merge', exact: true }).click()
  await review().waitFor({ state: 'hidden' })
  await page.getByRole('region', { name: 'Done', exact: true }).locator('.card', { hasText: 'made.txt' }).waitFor()
  assert.ok(existsSync(join(box.project, 'fixed.txt')))
})

test('sending back opens a closed agent again', async () => {
  await page.keyboard.press('Control+Shift+KeyK')
  await page.getByLabel('Task', { exact: true }).last().fill('commit other.txt')
  await page.keyboard.press('Control+Enter')
  await card('other.txt').getByRole('button', { name: 'Review' }).click()
  await page.keyboard.press('Escape')
  await panes(page).filter({ hasText: 'codex-2' }).getByLabel('Close pane').click()
  await page.getByText('Kept codex-2').waitFor()
  await card('other.txt').getByRole('button', { name: 'Review' }).click()
  await review().getByLabel('Comment for the agent').fill('add more')
  await review().getByRole('button', { name: 'Send back to agent' }).click()
  await until('it to hear about the task again', logged(JSON.stringify('You worked on this task in this folder before:\ncommit other.txt\n\nNow do this:\nadd more').slice(1, -1)))
  await panes(page).filter({ hasText: 'codex-2' }).waitFor()
  assert.deepEqual(errors, [])
})
