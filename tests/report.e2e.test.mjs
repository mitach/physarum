import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { sandbox, until } from './harness.mjs'
import { gitProject } from './job.mjs'

const box = sandbox()
let app, page, errors
const HOUR = 3600_000
before(async () => {
  const git = gitProject(box)
  const tree = `${box.project}.worktrees\\claude-1`
  git('worktree', 'add', '-qb', 'physarum/claude-1', tree)
  writeFileSync(join(tree, 'new.txt'), 'one\ntwo\n')
  execFileSync('git', ['-C', tree, 'add', '-A'])
  execFileSync('git', ['-C', tree, 'commit', '-qm', 'Add a <new> file'])
  // Used outside of Physarum, so only Claude's logs know of it.
  const elsewhere = join(box.data, '..', 'elsewhere')
  mkdirSync(elsewhere)
  for (const args of [['init', '-qb', 'main'], ['config', 'user.name', 'Test'], ['config', 'user.email', 'test@example.com'], ['config', 'commit.gpgsign', 'false'], ['commit', '-q', '--allow-empty', '-m', 'Made elsewhere']]) execFileSync('git', ['-C', elsewhere, ...args])
  const claude = join(box.data, '..', 'claude')
  mkdirSync(join(claude, 'projects/x'), { recursive: true })
  writeFileSync(join(claude, 'projects/x/s.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() - 60_000).toISOString(), cwd: elsewhere, message: { id: '1', model: 'claude-opus-5-6', usage: { input_tokens: 41000, output_tokens: 1000 } } }))

  const card = (id, text, stage, ago, more) => ({ id, text, cwd: box.project, stage, created: 0, since: Date.now() - ago * HOUR, ...more })
  writeFileSync(join(box.data, 'state.json'), JSON.stringify({
    ...box.state(), recentDirs: [box.project],
    cards: [card('a', 'Fix the login', 'done', 2, { said: 'It works again.', worked: 240_000 }), card('b', 'Older work', 'done', 50), card('c', 'Look at this', 'review', 1)]
  }))
  ;({ app, page, errors } = await box.launch({ CLAUDE_CONFIG_DIR: claude }))
  page.setDefaultTimeout(8000)
})
after(async () => {
  await app?.close()
  box.clean()
})
const dialog = () => page.getByRole('dialog', { name: 'Report' })

test('shows what got done in every project', async () => {
  await page.getByRole('navigation', { name: 'Main' }).getByLabel('Report').click()
  const demo = dialog().getByRole('region', { name: 'demo project' })
  await demo.getByText('1 task finished, 2 commits, 1 thing waits for you').waitFor()
  await demo.getByText('It works again.').waitFor()
  await demo.getByText('On main').waitFor()
  await demo.getByText('Only on physarum/claude-1').waitFor()
  await demo.getByRole('row', { name: /Add a <new> file.*\+2/ }).waitFor()
  await dialog().getByRole('region', { name: 'elsewhere' }).getByText('1 commit, 42k tokens').waitFor()
})

test('a longer time shows more', async () => {
  assert.equal(await dialog().getByText('Older work').count(), 0)
  await dialog().getByRole('button', { name: '3 days' }).click()
  await dialog().getByText('Older work').waitFor()
})

test('opens as a page and copies as text', async () => {
  await dialog().getByRole('button', { name: 'Open as a page' }).click()
  const folder = join(box.data, 'reports')
  const name = await until('the page', () => { try { return readdirSync(folder)[0] } catch { return null } })
  const html = await until('its text', () => readFileSync(join(folder, name), 'utf8'))
  for (const text of ['Fix the login', 'Add a &#60;new&#62; file', 'Made elsewhere']) assert.ok(html.includes(text), text)
  await page.getByText(`Saved as ${join(folder, name)}`).waitFor()
})

test('leads to the inbox and to a task', async () => {
  await dialog().getByRole('button', { name: 'Fix the login' }).click()
  await page.getByRole('dialog', { name: /task/i }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('navigation', { name: 'Main' }).getByLabel('Report').click()
  await dialog().getByRole('button', { name: 'Answer in the inbox' }).click()
  await page.getByRole('dialog', { name: 'Inbox' }).getByText('Look at this').waitFor()
  assert.deepEqual(errors, [])
})
