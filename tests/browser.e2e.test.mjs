import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
let app, page, errors, server, address, pages
/** What a page tries in order to get at the app. */
const ATTACK = `(async () => {
  const out = [typeof window.__TAURI_INTERNALS__, typeof window.__TAURI__]
  for (const url of ['http://ipc.localhost/load_state', 'http://tauri.localhost/index.html']) {
    out.push(await fetch(url, { method: 'POST', body: '{}' }).then((r) => r.status, () => 'refused'))
  }
  for (const m of ['close-pane', 'claude-8', JSON.stringify({ cmd: 'pty_kill', callback: 1, error: 2, payload: {} })]) window.ipc.postMessage(m)
  return out
})()`
before(async () => {
  server = createServer((q, r) => {
    r.setHeader('content-type', 'text/html')
    r.end(`<title>Demo ${q.url}</title><h1>${q.url}</h1><a href="/second">second</a> <a href="/popup" target="_blank">popup</a><input id="name">`)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  address = `http://localhost:${server.address().port}`
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
  await until('the agent', () => box.agents().length === 1)
})
after(async () => {
  await pages?.close().catch(() => {})
  await app?.close()
  server.close()
  box.clean()
})
/** The page as its own window sees it. */
async function web() {
  const file = join(box.data, 'browser/EBWebView/DevToolsActivePort')
  await until('the browser', () => existsSync(file))
  pages ??= await until('its port', () => chromium.connectOverCDP(`http://127.0.0.1:${readFileSync(file, 'utf8').split('\n')[0]}`).catch(() => null))
  return until('its page', () => pages.contexts()[0]?.pages().at(-1))
}
const field = () => page.getByLabel('Address')
// The page can't tell that it is hidden while Playwright is attached.
const showing = async () => (await page.locator('.browser-page').getAttribute('data-shown')) === 'true'

const saved = () => Object.values(box.state().workspaces[0].panes).find((p) => p.agentId === 'browser')?.url

test('opens a page from just a port, and finds it again after a restart', async () => {
  await page.keyboard.press('Control+Shift+Digit9')
  await field().waitFor()
  await field().fill(String(server.address().port))
  await field().press('Enter')
  await until('the page', async () => (await (await web()).title()) === 'Demo /')
  await until('it to show', showing)
  const host = await page.locator('.browser-page').boundingBox()
  const size = await (await web()).evaluate(() => [innerWidth, innerHeight])
  assert.ok(Math.abs(size[0] - host.width) < 2 && Math.abs(size[1] - host.height) < 2, `${size} fills ${host.width}x${host.height}`)
  await until('it to be saved', () => saved() === `${address}/`).catch((e) => { throw new Error(`${e.message}, not ${JSON.stringify(box.state().workspaces[0])}`) })
  await pages.close()
  pages = undefined
  await app.close()
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
  await until('the page again', async () => (await (await web()).title()) === 'Demo /')
})

test('a page cannot reach the app', async () => {
  const count = await panes(page).count()
  const out = await (await web()).evaluate(ATTACK)
  assert.deepEqual(out, ['undefined', 'undefined', 'refused', 'refused'])
  await page.waitForTimeout(800)
  assert.equal(await panes(page).count(), count)
  for (const url of ['http://tauri.localhost/', 'file:///C:/Windows/win.ini']) {
    await (await web()).evaluate((u) => void (location.href = u), url).catch(() => {})
    await page.waitForTimeout(400)
    assert.equal((await web()).url(), `${address}/`)
  }
})

test('links, new windows, back and forward stay in the pane', async () => {
  await (await web()).getByText('second').click()
  await until('the address', async () => (await field().inputValue()) === `${address}/second`)
  await page.getByLabel('Back', { exact: true }).click()
  await until('the first page', async () => (await field().inputValue()) === `${address}/`)
  await page.getByLabel('Forward', { exact: true }).click()
  await until('the second page', async () => (await field().inputValue()) === `${address}/second`)
  await (await web()).getByText('popup').click()
  await until('the popup', async () => (await field().inputValue()) === `${address}/popup`)
  assert.equal(pages.contexts()[0].pages().length, 1)
})

test('it steps aside for dialogs and other tabs, and takes the width of a phone', async () => {
  await page.keyboard.press('Control+Shift+KeyP')
  await until('it to hide', async () => !(await showing()))
  await page.keyboard.press('Escape')
  await until('it to return', showing)
  await page.getByLabel('Phone width').click()
  await until('a narrow page', async () => (await (await web()).evaluate(() => innerWidth)) === 390)
  await page.getByLabel('Phone width').click()
  await page.keyboard.press('Control+Shift+Digit1')
  await until('another tab', async () => (await page.locator('.tab').count()) === 2)
  await until('it to hide', async () => !(await showing()))
  await page.keyboard.press('Control+Digit1')
  await until('it to return', showing)
})

test('the keyboard finds its way out of the page', async () => {
  const w = await web()
  await w.locator('#name').click()
  await page.locator('.workspace:not(.hidden) .pane.focused .browser').waitFor()
  await w.locator('#name').press('Control+Shift+ArrowLeft')
  await page.locator('.workspace:not(.hidden) .pane.focused .term').waitFor()
})

test('a link to this PC in a terminal opens beside it, in the same browser', async () => {
  await page.keyboard.press('Control+Shift+KeyS')
  await page.waitForTimeout(2500)
  await page.keyboard.type(`echo ${address}/fromlink`)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1200)
  const term = page.locator('.workspace:not(.hidden) .pane.focused .xterm-screen')
  const { x, y, height } = await term.boundingBox()
  const at = await page.locator('.workspace:not(.hidden) .pane.focused').evaluate((p) => p.dataset.pane)
  // The printed line is above the prompt, and the terminal starts at the top.
  for (let row = 0; row < 12 && (await field().inputValue()) !== `${address}/fromlink`; row++) {
    await page.mouse.move(x + 40, y + 8 + row * 15)
    await page.waitForTimeout(120)
    await page.mouse.click(x + 40, y + 8 + row * 15)
    await page.waitForTimeout(150)
  }
  await until('the linked page', async () => (await field().inputValue()) === `${address}/fromlink`)
  assert.equal(await page.locator('.browser').count(), 1)
  assert.ok(at && height)
})

test('closing the pane closes the page, and undo brings it back', async () => {
  const pane = page.locator('.pane', { has: page.locator('.browser') })
  await pane.getByLabel('Close pane').click()
  await until('the page to go', async () => !pages.isConnected() || pages.contexts()[0].pages().length === 0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await field().waitFor()
  await until('its address', async () => (await field().inputValue()) === `${address}/fromlink`)
  assert.deepEqual(errors, [])
})
