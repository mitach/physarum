import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'

let box, app, page, errors
beforeEach(async () => {
  box = sandbox()
  const state = box.state()
  state.agents[1].command = box.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
})
afterEach(async () => {
  await app?.close()
  box.clean()
  assert.deepEqual(errors, [])
})
const type = async (text) => {
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
const press = () => page.getByLabel('Close window').click()
const asks = () => page.getByRole('heading', { name: 'Close while agents work?' })
const one = (name) => async () => {
  await page.getByLabel('Fewer: Claude panes').click({ clickCount: 2 })
  await page.getByLabel(`More: ${name} panes`).click()
}
const gone = async () => page.evaluate(() => 1).then(() => false, () => true)

test('closes at once when nothing works', async () => {
  await openTab(page, box.project, one('Claude'))
  await until('the agent', () => box.agents().length === 1)
  await until('it to be idle', async () => (await page.locator('.statusbar', { hasText: '1 idle' }).count()) === 1)
  await press()
  await until('the window to go', gone, 6000)
})

test('asks while an agent works, stays open, and can close once it has finished', async () => {
  await openTab(page, box.project, one('Claude'))
  await until('the agent', () => box.agents().length === 1)
  await page.waitForTimeout(1700)
  await type('work')
  await page.locator('.statusbar', { hasText: '1 at work' }).waitFor()
  await press()
  await asks().waitFor()
  assert.match(await page.locator('.quit li').innerText(), /Claude is working in/)
  // Longer than the window waits for an answer.
  await page.waitForTimeout(2200)
  await page.getByRole('button', { name: 'Keep open' }).click()
  await asks().waitFor({ state: 'detached' })
  await type('work')
  await press()
  await page.getByRole('button', { name: 'Close when they finish' }).click()
  await page.getByRole('button', { name: /Closes when 1 more finishes/ }).waitFor()
  await until('the window to go by itself', gone, 25000)
  assert.equal(box.agents()[0].log.match(/got:work/g).length, 2)
})

test('an unanswered question counts, and waiting can be called off', async () => {
  await openTab(page, box.project, one('Codex'))
  await until('the agent', () => box.agents().length === 1)
  await page.waitForTimeout(1700)
  await type('question')
  await page.locator('.statusbar', { hasText: '1 agent needs you' }).waitFor()
  await press()
  await asks().waitFor()
  assert.match(await page.locator('.quit li').innerText(), /asks you something/)
  await page.getByRole('button', { name: 'Close when they finish' }).click()
  await page.waitForTimeout(6000)
  await page.getByRole('button', { name: /Closes when 1 more finishes/ }).click()
  await page.getByText('Physarum stays open.').waitFor()
})
