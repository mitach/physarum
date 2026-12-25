import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { telegram, TOKEN } from './telegram.mjs'

const box = sandbox()
let app, page, errors, phone
before(async () => {
  phone = await telegram()
  const state = box.state()
  state.agents[0].command = box.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  ;({ app, page, errors } = await box.launch({ PHYSARUM_TELEGRAM: phone.url }))
  page.setDefaultTimeout(8000)
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
  await until('the agent', () => box.agents().length === 1)
  await page.waitForTimeout(1500)
})
after(async () => {
  await app?.close()
  phone.close()
  box.clean()
})
const log = () => box.agents()[0].log
const type = async (text) => {
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
const message = (part) => until(`a message with ${part}`, () => phone.sent.findLast((m) => m.text.includes(part)))
const labels = (m) => m.reply_markup.inline_keyboard.flat().map((b) => b.text)
const answersTo = () => log().split('\n').filter((l) => l.startsWith('answer:'))
const settings = async () => {
  await page.keyboard.press('Control+Comma')
  await page.getByRole('button', { name: 'Notifications' }).click()
}

test('a phone is linked by the code, and by nobody else', async () => {
  await settings()
  assert.equal(await page.locator('dialog.settings').evaluate((d) => d.scrollHeight - d.clientHeight), 0, 'only its contents scroll')
  await page.getByLabel('Bot token').fill('999:wrong-wrong-wrong-wrong-wrong')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText("Telegram doesn't know this token").waitFor()
  await page.getByLabel('Bot token').fill(TOKEN)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  const code = (await page.getByLabel('Code', { exact: true }).textContent()).replace(' ', '')
  assert.match(code, /^\d{8}$/)
  await page.waitForTimeout(500)
  phone.write('/start', { from: 66 })
  phone.write('00000000', { from: 66 })
  phone.write(code, { from: 66, type: 'group' })
  await page.waitForTimeout(800)
  assert.equal(phone.sent.length, 0)
  phone.write(code)
  await page.getByText('Connected to Ana through the Telegram bot @my_test_bot.').waitFor()
  assert.equal((await message('Connected to Physarum')).chat_id, 77)
  assert.ok(!readFileSync(join(box.data, 'phone.bin')).includes(TOKEN.slice(7, 20)), 'the token is encrypted')
  assert.ok(!JSON.stringify(box.state()).includes(TOKEN))
  // The tests can't wait until nobody uses this PC.
  await page.getByLabel(/Only when I'm away/).uncheck()
  await page.getByLabel('An agent has finished: phone').check()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
})

test('without answers, it only hears that an agent needs you', async () => {
  await type('ask ["Bash",{"command":"echo secret"}]')
  const m = await message('Claude needs you')
  assert.ok(!phone.sent.some((x) => x.text.includes('secret')))
  assert.deepEqual(labels(m), [])
  phone.write('yes', { about: m.id })
  await page.waitForTimeout(600)
  assert.equal(answersTo().length, 0)
  await type('1')
  await until('the terminal to answer', () => answersTo().length === 1)
  await message('Claude has finished')
})

test('a command can be allowed or denied from the phone, once', async () => {
  await settings()
  await page.getByLabel(/Let me answer from the phone/).check()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForTimeout(1800)
  await type('ask ["Bash",{"command":"echo one\u202e"}]')
  const m = await message('echo one')
  assert.ok(m.text.includes('\\u{202e}'), 'hidden characters show')
  assert.deepEqual(labels(m), ['Allow once', 'Deny', 'Allow, then auto mode', 'Show screen'])
  // Someone else who got hold of the button.
  phone.press(m, 'Allow once', 66)
  phone.write('yes', { about: m.id })
  await message('Use the buttons')
  assert.equal(answersTo().length, 1)
  const { reply_markup } = m
  phone.press(m, 'Allow once')
  await until('it to go on', () => answersTo().length === 2)
  assert.match(answersTo()[1], /"behavior":"allow"/)
  await until('the message to say so', () => m.text.includes('You allowed it once.') && !labels(m).length)
  assert.equal(phone.answered.length, 1)
  phone.press({ ...m, reply_markup }, 'Deny')
  await message('answered already')

  await type('ask ["Bash",{"command":"echo two"}]')
  phone.press(await message('echo two'), 'Deny')
  await until('it to hear no', () => answersTo().length === 3)
  assert.match(answersTo()[2], /"behavior":"deny"/)
})

test('what was answered at the PC is over on the phone too', async () => {
  await type('ask ["Bash",{"command":"echo three"}]')
  const m = await message('echo three')
  await type('1')
  await until('the message to say so', () => m.text.includes('Answered on the PC.') && !labels(m).length)
  assert.equal(answersTo()[3], 'answer:terminal 1')
})

test('what is too long to show can only be denied', async () => {
  await type(`ask ["Bash",{"command":"echo long LONG; rm -rf /"}]`)
  const m = await message('echo long')
  assert.deepEqual(labels(m), ['Deny', 'Show screen'])
  phone.press(m, 'Deny')
  await until('the denial', () => answersTo().length === 5)
})

test('a choice is made with a button or in your own words', async () => {
  const input = JSON.stringify({ questions: [{ question: 'Which color?', options: [{ label: 'Red' }, { label: 'Blue' }] }] })
  await type(`ask ["AskUserQuestion",${input}]`)
  let m = await message('Which color?')
  assert.deepEqual(labels(m), ['Red', 'Blue', 'Show screen'])
  phone.press(m, 'Blue')
  await until('the choice', () => answersTo().length === 6)
  assert.deepEqual(JSON.parse(answersTo()[5].slice(7)).hookSpecificOutput.decision.updatedInput.answers, { 'Which color?': 'Blue' })
  await type(`ask ["AskUserQuestion",${input}]`)
  m = await until('the next question', () => phone.sent.findLast((x) => x.id > m.id && x.text.includes('Which color?')))
  phone.write('Green, like moss', { about: m.id })
  await until('the answer', () => answersTo().length === 7)
  assert.ok(answersTo()[6].includes('Green, like moss'))
})

test('Claude can be switched to auto mode, and help lists what there is', async () => {
  const before = answersTo().length
  await type('ask ["Bash",{"command":"echo auto"}]')
  const m = await message('echo auto')
  phone.press(m, 'Allow, then auto mode')
  await until('it to go on', () => answersTo().length === before + 1)
  const { decision } = JSON.parse(answersTo().at(-1).slice(7)).hookSpecificOutput
  assert.deepEqual(decision, { behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] })
  await until('the message to say so', () => m.text.includes('switched it to auto mode'))
  phone.write('/help')
  const help = await message('/status  See')
  for (const command of phone.commands) assert.ok(help.text.includes(`/${command} `))
  assert.deepEqual(phone.commands, ['status', 'help'])
  phone.write('/dance')
  await message('There is no such command.')
})

test('agents can be written to, and strangers are ignored', async () => {
  phone.write('/status', { from: 66 })
  phone.write('do something')
  await message('Reply to a message from an agent')
  phone.write('/status')
  const m = await message('Pick one to write to it.')
  assert.match(m.text, /Claude in demo project: idle/)
  phone.press(m, 'Claude in demo project')
  const talk = await message('Reply to this message to write to it.')
  phone.write('make it green', { about: talk.id, from: 66 })
  phone.write('make it blue', { about: talk.id })
  await message('Sent to Claude in demo project.')
  await until('the agent to get it', () => log().includes('got:make it blue'))
  assert.ok(!log().includes('make it green'))
})

test('a question ends with its pane', async () => {
  await page.keyboard.press('Control+Shift+KeyA')
  await until('a second agent', () => box.agents().length === 2)
  await page.waitForTimeout(1500)
  await type('ask ["Bash",{"command":"echo last"}]')
  const m = await message('echo last')
  await page.keyboard.press('Control+Shift+KeyW')
  await until('the message to say so', () => m.text.includes('Its pane was closed.') && !labels(m).length)
})

test('it stays linked after a restart, and old messages do nothing', async () => {
  await page.waitForTimeout(1500)
  const old = phone.sent.findLast((m) => labels(m).includes('Claude in demo project'))
  await app.close()
  phone.press(old, 'Claude in demo project')
  const count = phone.sent.length
  ;({ app, page, errors } = await box.launch({ PHYSARUM_TELEGRAM: phone.url }))
  page.setDefaultTimeout(8000)
  await until('word that it was missed', () => phone.sent.length > count && phone.sent.at(-1).text.includes("wasn't listening"))
  phone.press(old, 'Claude in demo project')
  await message('before Physarum was last started')
  assert.equal(phone.sent.length, count + 2)
  await settings()
  await page.getByRole('button', { name: 'Send a test message' }).click()
  await message('This is what a message')
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await page.getByLabel('Bot token').waitFor()
  assert.ok(!existsSync(join(box.data, 'phone.bin')))
  await until('answers to be off', () => box.state().phone.answers === false)
  assert.deepEqual(errors, [])
})
