import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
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
})
after(async () => {
  await app?.close()
  box.clean()
})

const copies = join(`${box.project}.worktrees`)
const pane = (branch) => panes(page).filter({ has: page.locator('.branch', { hasText: branch }) })
const row = (branch) => page.locator(`.worktree[data-branch="physarum/${branch}"]`)
const say = async (target, text) => {
  await target.locator('.term').click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
const closePane = (target) => target.getByLabel('Close pane').click()

test('each agent starts in its own copy of the project', async () => {
  await openTab(page, box.project, () => page.getByLabel('Give each agent its own git worktree').check())
  await until('two agents', () => box.agents().length === 2)
  const folders = box.agents().map((a) => basename(a.log.match(/cwd:(.*)/)[1])).sort()
  assert.deepEqual(folders, ['claude-1', 'claude-2'])
})

test('work is listed and merges into the project', async () => {
  await say(pane('claude-1'), 'commit one.txt')
  await say(pane('claude-2'), 'write two.txt')
  await until('both files', () => existsSync(join(copies, 'claude-1/one.txt')) && existsSync(join(copies, 'claude-2/two.txt')))
  await until('the commit', () => git('log', '--oneline', 'physarum/claude-1').split('\n').length === 2)
  assert.ok(!existsSync(join(box.project, 'one.txt')))

  await page.keyboard.press('Control+Shift+KeyM')
  await row('claude-1').getByText('1 new commit').waitFor()
  await row('claude-2').getByText('1 file not committed').waitFor()
  assert.ok(await row('claude-2').getByRole('button', { name: 'Merge' }).isDisabled())
  await row('claude-1').getByRole('button', { name: 'Merge' }).click()
  await row('claude-1').getByText('Nothing new').waitFor()
  assert.ok(existsSync(join(box.project, 'one.txt')))
  await page.keyboard.press('Escape')
})

test('the agent can be asked to resolve a conflict, then it merges', async () => {
  await say(pane('claude-1'), 'commit clash.txt')
  await until('the commit', () => git('ls-tree', '--name-only', 'physarum/claude-1').includes('clash.txt'))
  writeFileSync(join(box.project, 'clash.txt'), 'my work')
  git('add', '-A')
  git('commit', '-qm', 'Mine')

  await page.keyboard.press('Control+Shift+KeyM')
  await row('claude-1').getByRole('button', { name: 'Merge' }).click()
  await row('claude-1').getByText('It conflicts with main in clash.txt').waitFor()
  assert.equal(readFileSync(join(box.project, 'clash.txt'), 'utf8'), 'my work')
  await row('claude-1').getByRole('button', { name: 'Ask to resolve' }).click()
  await until('the resolution', () => git('log', '--format=%s', '-1', 'physarum/claude-1') === 'Resolve conflicts')

  await page.keyboard.press('Control+Shift+KeyM')
  await row('claude-1').getByRole('button', { name: 'Merge' }).click()
  await row('claude-1').getByText('Nothing new').waitFor()
  assert.deepEqual(readFileSync(join(box.project, 'clash.txt'), 'utf8').split(/\r?\n/), ['agent work', 'my work'])
  await page.keyboard.press('Escape')
})

test('a terminal joins the focused worktree, which lasts until both are closed', async () => {
  await pane('claude-1').locator('.term').click()
  await page.keyboard.press('Control+Shift+KeyS')
  await until('a terminal', async () => (await pane('claude-1').count()) === 2)
  await closePane(pane('claude-1').first())
  await until('one pane left there', async () => (await pane('claude-1').count()) === 1)
  await page.waitForTimeout(1000)
  assert.ok(existsSync(join(copies, 'claude-1')))
  await closePane(pane('claude-1'))
  await until('the merged worktree to go', () => !existsSync(join(copies, 'claude-1')))
  await until('its branch to go', () => git('branch', '--list', 'physarum/claude-1') === '')
})

test('unfinished work survives closing, and can be reopened or discarded', async () => {
  await page.keyboard.press('Control+Shift+KeyD')
  await until('another agent', async () => (await panes(page).count()) === 2)
  await closePane(pane('claude-2'))
  await page.getByText('Kept claude-2').waitFor()
  assert.ok(existsSync(join(copies, 'claude-2/two.txt')))

  const started = box.agents().length
  await page.keyboard.press('Control+Shift+KeyM')
  await row('claude-2').getByRole('button', { name: 'Open' }).click()
  await until('it to reopen', () => box.agents().length === started + 1)
  await closePane(pane('claude-2'))
  await page.waitForTimeout(500)

  await page.keyboard.press('Control+Shift+KeyM')
  await row('claude-2').getByRole('button', { name: 'Discard...' }).click()
  assert.ok(existsSync(join(copies, 'claude-2/two.txt')), 'the first click only asks')
  await row('claude-2').getByRole('button', { name: 'Discard this work' }).click()
  await until('it to be discarded', () => !existsSync(join(copies, 'claude-2')))
  assert.equal(git('status', '--porcelain'), '')
  assert.deepEqual(errors, [])
})
