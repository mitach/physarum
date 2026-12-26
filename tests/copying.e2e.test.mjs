import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'

const box = sandbox()
let app, page, errors
before(async () => {
  const state = box.state()
  state.agents[0].command = box.claude
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
  // Someone may be using this PC, so their clipboard is left alone.
  await page.evaluate(() => {
    window.copied = []
    window.pasted = 0
    const real = window.fetch
    window.fetch = (url, options) => {
      const name = decodeURIComponent(String(url?.url ?? url)).split('/').pop()
      const answer = (body) => Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }))
      if (name === 'write_clipboard') return window.copied.push(JSON.parse(new TextDecoder().decode(new TextEncoder().encode(options.body))).text), answer('null')
      if (name === 'read_clipboard') return window.pasted++, answer('""')
      return real(url, options)
    }
  })
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
  await until('the agent', () => box.agents().length === 1)
  await page.waitForTimeout(1500)
})
after(async () => {
  await app?.close()
  box.clean()
})
const copied = () => page.evaluate(() => window.copied)
const last = async (text) => until(`"${text}" to be copied`, async () => (await copied()).at(-1)?.includes(text)).catch(async (e) => { throw new Error(`${e.message}. Copied: ${JSON.stringify(await copied())}`) })
const log = () => box.agents()[0].log
/** Mark an element's text by dragging over it, as a person does. */
async function drag(locator) {
  const b = await locator.boundingBox()
  await page.mouse.move(b.x + 1, b.y + 4)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
  await page.mouse.move(b.x + b.width - 1, b.y + b.height - 4, { steps: 4 })
  await page.mouse.up()
}

test('text in a dialog is copied with Ctrl+C or a right click', async () => {
  await page.keyboard.press('Control+Comma')
  const text = page.getByText('Changes show right away.')
  await drag(text)
  await page.keyboard.press('Control+KeyC')
  await last('show right away')
  await page.evaluate(() => (window.copied = []))
  await text.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy' }).click()
  await last('show right away')
  await page.keyboard.press('Escape')
})

test('text outside of dialogs stays marked, and typing goes on in the terminal', async () => {
  const path = page.locator('.statusbar span[title]').first()
  await drag(path)
  await page.waitForTimeout(200)
  await page.keyboard.press('Control+KeyC')
  await last('demo project')
  assert.ok(!log().includes('\u0003'))
  await page.keyboard.type('hello there')
  await page.keyboard.press('Enter')
  await until('the agent to get it', () => log().includes('got:hello there'))
})

test('in a terminal, Ctrl+C and a right click copy what is marked', async () => {
  const rows = page.locator('.term .xterm-screen')
  const mark = async () => {
    const b = await rows.boundingBox()
    await page.mouse.move(b.x + 2, b.y + 8)
    await page.mouse.down()
    await page.mouse.move(b.x + 260, b.y + 8, { steps: 6 })
    await page.mouse.up()
    return b
  }
  await page.evaluate(() => (window.copied = []))
  await mark()
  await page.keyboard.press('Control+KeyC')
  await last('fake agent')
  await page.evaluate(() => (window.copied = []))
  const b = await mark()
  await page.mouse.click(b.x + 50, b.y + 8, { button: 'right' })
  await last('fake agent')
  assert.equal(await page.evaluate(() => window.pasted), 0)
  await page.mouse.click(b.x + 50, b.y + 8, { button: 'right' })
  await until('it to paste', () => page.evaluate(() => window.pasted === 1))
  assert.equal(box.agents()[0].log.includes('crashed'), false)
})

test('an agent can copy in the terminal in use, but not in others', async () => {
  await page.evaluate(() => (window.copied = []))
  await page.keyboard.type('osc from the agent')
  await page.keyboard.press('Enter')
  await last('from the agent')
  await page.keyboard.type('osclater not this')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Comma')
  await until('it to have tried', () => log().includes('copied:not this'))
  await page.waitForTimeout(400)
  assert.equal((await copied()).length, 1)
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
})
