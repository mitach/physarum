import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
let app, page, errors
before(async () => ({ app, page, errors } = await box.launch()))
after(async () => {
  await app?.close()
  box.clean()
})

const named = (name) => page.locator('.workspace:not(.hidden) .pane', { has: page.locator('header .editable', { hasText: new RegExp(`^${name}$`) }) })
/** Run a command in a pane that only its own shell understands, and read what it wrote. */
async function run(pane, file, command) {
  await pane.locator('.term').click()
  await page.waitForTimeout(2500)
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
  const path = join(box.project, file)
  return until(`${file} from ${command}`, () => existsSync(path) && readFileSync(path, 'utf8').trim())
}

test('one tab can mix PowerShell, Command Prompt and Git Bash', async () => {
  await openTab(page, box.project, async () => {
    for (let i = 0; i < 2; i++) await page.getByLabel('Fewer: Claude panes').click()
    for (const name of ['PowerShell', 'Command Prompt', 'Git Bash']) await page.getByLabel(`More: ${name} panes`, { exact: true }).click()
  })
  await until('three panes', async () => (await panes(page).count()) === 3)
  assert.match(await run(named('Command Prompt'), 'cmd.txt', 'echo %ComSpec%> cmd.txt'), /cmd\.exe$/i)
  assert.match(await run(named('Git Bash'), 'bash.txt', 'echo "$MSYSTEM $BASH_VERSION" > bash.txt'), /^MINGW64 \d/)
  assert.match(await run(named('PowerShell'), 'ps.txt', 'Set-Content ps.txt $PSVersionTable.PSVersion.Major'), /^\d$/)
})

test('the default terminal is used for new panes and after an agent quits', async () => {
  await page.keyboard.press('Control+Comma')
  await page.getByLabel('Default terminal').selectOption({ label: 'Git Bash' })
  await page.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Control+Shift+KeyS')
  await until('a second Git Bash', async () => (await named('Git Bash').count()) === 2)
  assert.equal(await named('Command Prompt').count(), 1, 'chosen terminals keep their shell')

  await page.keyboard.press('Control+Shift+KeyA')
  await until('an agent', () => box.agents().length === 1)
  await page.keyboard.type('quit')
  await page.keyboard.press('Enter')
  assert.match(await run(named('Claude'), 'after.txt', 'echo "$MSYSTEM" > after.txt'), /^MINGW64$/)
})

test('the palette adds a certain terminal, and choices are saved', async () => {
  await page.keyboard.press('Control+Shift+KeyP')
  await page.getByLabel('Search commands').fill('command prompt')
  await page.keyboard.press('Enter')
  await until('a second Command Prompt', async () => (await named('Command Prompt').count()) === 2)
  await app.close()
  assert.equal(box.state().shell, 'git-bash')
  ;({ app, page } = await box.launch())
  await until('restored terminals', async () => (await named('Command Prompt').count()) === 2 && (await named('Git Bash').count()) === 2)
  assert.deepEqual(errors, [])
})
