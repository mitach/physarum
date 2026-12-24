import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { sandbox, until } from './harness.mjs'
import { gitProject } from './job.mjs'

const box = sandbox()
let app, page, errors
const chore = (id, text, more) => ({ id, cwd: box.project, text, every: 'day', time: '03:00', next: Date.now() - 1000, on: true, start: true, mayCommit: true, ...more })
before(async () => {
  gitProject(box)
  const state = box.state()
  Object.assign(state, {
    board: true, recentDirs: [box.project], activeId: 'w',
    workspaces: [{ id: 'w', name: 'demo', cwd: box.project, panes: { s: { id: 's', agentId: 'shell', cwd: box.project } }, tree: { type: 'leaf', id: 's' }, focused: 's' }],
    chores: [chore('a', 'commit new.txt', { mayEdit: true }), chore('b', 'check everything'), chore('c', 'only remind me', { start: false }), chore('d', 'not today', { on: false }), chore('e', 'later', { next: Date.now() + 3600_000 })]
  })
  state.agents[0].command = box.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
})
after(async () => {
  await app?.close()
  box.clean()
})
const column = (name) => page.getByRole('region', { name, exact: true })
const open = async () => {
  await page.getByLabel('Main menu').click()
  await page.getByRole('menuitem', { name: 'Chores' }).click()
}

test('chores that came due run once, each its own way', async () => {
  await column('Review').getByText('commit new.txt').waitFor({ timeout: 40000 })
  await column('To do').getByText('only remind me').waitFor({ timeout: 20000 })
  assert.equal(await page.locator('.card', { hasText: /not today|later/ }).count(), 0)
  assert.match(box.agents().find((a) => a.log.includes('commit new.txt')).log, /This is a regular chore/)
  assert.match(box.agents().find((a) => a.log.includes('commit new.txt')).log, /Edit\(/)
  assert.doesNotMatch(box.agents().find((a) => a.log.includes('check everything')).log, /Edit\(/, 'only where it was allowed')
})

test('one that found nothing to do puts itself away', async () => {
  await column('Done').getByText('check everything').waitFor({ timeout: 40000 })
  await until('only the other worktree to be left', () => existsSync(`${box.project}.worktrees/claude-1`) !== existsSync(`${box.project}.worktrees/claude-2`))
})

test('a chore can be made, changed, run and deleted', async () => {
  await open()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.locator('.chore').count(), 5)
  await dialog.getByRole('button', { name: /^Repair the tests/ }).click()
  await dialog.getByLabel('How often').selectOption('month')
  await dialog.getByRole('button', { name: 'Save' }).click()
  const made = dialog.locator('.chore', { hasText: 'Get all tests to pass' })
  await made.getByText(/on the 1st of the month at 09:00/).waitFor()
  await made.getByRole('button', { name: 'Run now' }).click()
  await column('To do').getByText('Get all tests to pass').waitFor()
  await made.getByLabel(/^Edit/).click()
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await until('it to go', async () => (await dialog.locator('.chore').count()) === 5)
  assert.deepEqual(errors, [])
})
