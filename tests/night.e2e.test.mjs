import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
const git = (...args) => execFileSync('git', ['-C', box.project, ...args], { encoding: 'utf8' }).trim()
let app, page, errors
async function launch() {
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(12000)
}
before(async () => {
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  writeFileSync(join(box.project, 'readme.txt'), 'hello')
  git('add', '-A')
  git('commit', '-qm', 'Start')
  const state = box.state()
  state.agents[0].command = box.claude
  state.board = true
  state.checks = { [box.project.toLowerCase()]: 'if exist bad.txt (exit 1)' }
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  await launch()
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await app?.close()
  box.clean()
})

const dialog = () => page.getByRole('dialog')
const group = (name) => dialog().getByRole('region', { name, exact: true })
const open = async () => {
  await page.keyboard.press('Control+Shift+KeyU')
  await dialog().waitFor()
}
/** Tasks can be chosen once the app knows that their project has git. */
async function leaveOut(task) {
  await dialog().locator('label:has(input:enabled)', { hasText: task }).waitFor()
  await dialog().getByLabel(task).uncheck()
}
const started = (text) => box.agents().filter((a) => a.log.includes(`task:"${text}`)).length
async function add(...tasks) {
  for (const task of tasks) {
    await page.keyboard.press('Control+Shift+KeyK')
    await dialog().getByLabel('Task', { exact: true }).fill(task)
    await dialog().getByRole('button', { name: 'Add', exact: true }).click()
    await dialog().waitFor({ state: 'hidden' })
  }
}

test('a night works through its tasks, waits out limits and leaves questions to you', async () => {
  await add('commit one.txt', 'commit bad.txt', 'question about it', 'limit reached', 'commit skipped.txt')
  await open()
  await leaveOut('commit skipped.txt')
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-setup.png` })
  await dialog().getByRole('button', { name: 'Start 4 tasks' }).click()
  // Nobody is looking, and nothing may depend on that.
  await page.getByLabel('Minimize window').click()

  await until('all four to start', () => ['commit one.txt', 'commit bad.txt', 'question', 'limit'].every((t) => started(t) === 1))
  const task = box.agents().find((a) => a.log.includes('task:"commit one.txt')).log
  assert.match(task, /Nobody is at the computer/)
  assert.match(task, /--allowedTools=Bash\(git commit \*\)/)
  assert.ok(!box.agents().some((a) => !a.log.includes('task:') && a.log.includes('git commit *')), 'others still have to ask')
  await open()
  await group('Waiting to continue').getByText('Usage limit reached').waitFor()
  await group('Needs you').getByText('question about it').waitFor()
  await group('Ready to review').getByText('commit bad.txt').waitFor()
  await group('Ready to review').getByText('I did: commit one.txt').waitFor()
  assert.ok(box.agents().some((a) => a.log.includes("got:The project's checks failed")))
  assert.equal(await page.getByRole('button', { name: 'Night run' }).count(), 1, 'a blocked agent keeps the night going')
  // The two that committed their work were closed, with their work kept.
  await until('finished agents to close', async () => (await panes(page).count()) === 3)
  assert.ok(existsSync(join(`${box.project}.worktrees`, 'claude-1', 'one.txt')))

  assert.equal(started('Continue with the task'), 0)
  await dialog().getByRole('button', { name: 'Try now' }).click()
  await until('the blocked one to continue', () => started('Continue with the task') === 1)
  await dialog().getByRole('heading', { name: 'How the night went' }).waitFor()
  await dialog().getByText('All tasks were dealt with').waitFor()
  await dialog().getByText('1 needs you, 3 ready to review').waitFor()
  await dialog().getByText('Finished without changing any files').waitFor()
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-summary.png` })
  assert.equal(started('commit skipped.txt'), 0)
  assert.equal(existsSync(join(box.project, 'one.txt')), false, 'nothing is merged')
})

test('work from the night can be merged after its agent was closed', async () => {
  await group('Ready to review').locator('article', { hasText: 'commit one.txt' }).getByRole('button', { name: 'Review' }).click()
  await dialog().getByRole('button', { name: 'Merge', exact: true }).click()
  await until('the merge', () => existsSync(join(box.project, 'one.txt')))
  await until('its worktree to go', () => !existsSync(join(`${box.project}.worktrees`, 'claude-1')))
  assert.equal(readFileSync(join(box.project, 'one.txt'), 'utf8'), 'agent work')
})

test('ending a night starts nothing more, and closing the app ends it', async () => {
  await open()
  await dialog().getByRole('button', { name: 'Plan another night' }).click()
  await dialog().getByRole('button', { name: 'Start 1 task' }).waitFor()
  await page.keyboard.press('Escape')
  await add('question first', 'commit second.txt')
  await open()
  await leaveOut('commit skipped.txt')
  await dialog().getByLabel('Agents at the same time').selectOption('1')
  await leaveOut('commit second.txt')
  await dialog().getByRole('button', { name: 'Start 1 task' }).click()
  await page.getByRole('button', { name: 'Night summary' }).click()
  await group('Needs you').getByText('question first').waitFor()
  await dialog().getByRole('button', { name: 'Plan another night' }).click()

  await page.keyboard.press('Escape')
  await add('limit again')
  await open()
  for (const t of ['commit skipped.txt', 'commit second.txt']) await leaveOut(t)
  await dialog().getByRole('button', { name: 'Start 1 task' }).click()
  await page.getByRole('button', { name: 'Night run' }).click()
  await group('Waiting to continue').getByText('limit again').waitFor()
  await app.close()
  await launch()
  await page.getByRole('button', { name: 'Night summary' }).click()
  await dialog().getByText('Physarum was closed').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1500)
  assert.equal(await page.getByRole('button', { name: /^Night/ }).count(), 0)
  assert.equal(started('commit second.txt'), 0)
  assert.deepEqual(errors, [])
})

test('alert choices are kept', async () => {
  await page.keyboard.press('Control+Comma')
  await dialog().getByLabel('Checks failed: phone').check()
  await dialog().getByLabel('An agent has finished: this PC').uncheck()
  await dialog().getByRole('button', { name: 'Save' }).click()
  await until('them to be saved', () => box.state().alerts?.checks.phone === true && box.state().alerts.finished.pc === false)
})

test('beside the terminals, a task that asks comes first and leads to its agent', async () => {
  const names = () => page.locator('.board .card-stage').evaluateAll((all) => all.map((s) => s.getAttribute('aria-label')))
  // The tests before leave such tasks behind.
  const old = page.locator('.board [aria-label="Needs you"] .card')
  for (let left = await old.count(); left; left--) {
    await old.first().click({ button: 'right', position: { x: 60, y: 60 } })
    await page.getByRole('menuitem', { name: 'Done', exact: true }).click()
    await until('one less', async () => (await old.count()) < left)
  }
  await until('the usual order', async () => (await names())[0] === 'To do')
  await add('question on the board')
  const card = page.locator('.board .card', { hasText: 'question on the board' })
  await card.getByRole('button', { name: 'Start' }).click()
  await card.getByText('Asks you something').waitFor()
  assert.deepEqual((await names()).slice(0, 3), ['Needs you', 'To do', 'Working'])
  const asking = panes(page).last()
  await panes(page).first().locator('header').click()
  await card.getByRole('button', { name: 'Answer' }).click()
  await until('its terminal to have the keyboard', () => asking.evaluate((e) => e.classList.contains('focused')))
  assert.deepEqual(errors, [])
})
