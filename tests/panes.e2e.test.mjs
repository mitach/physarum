import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { alive, openTab, panes, sandbox, until } from './harness.mjs'

const box = sandbox()
let app, page, errors
before(async () => ({ app, page, errors } = await box.launch()))
after(async () => {
  await app?.close()
  box.clean()
})

test('launcher opens several tabs of mixed panes', async () => {
  await openTab(page, box.project, async () => {
    await page.getByLabel('More: PowerShell panes').click()
    await page.getByLabel('More: Number of tabs').click()
  })
  await until('two tabs', async () => (await page.getByRole('tab').count()) === 2)
  assert.equal(await panes(page).count(), 3)
  await until('agents in both tabs to start', () => box.agents().length === 4)
})

test('shortcuts open, add, close and move between panes and tabs', async () => {
  await page.keyboard.press('Control+Shift+Digit4')
  await until('four panes', async () => (await panes(page).count()) === 4)
  await until('four more agents', () => box.agents().length === 8)
  await page.keyboard.press('Control+Shift+KeyA')
  await until('five panes', async () => (await panes(page).count()) === 5)
  await until('the new agent', () => box.agents().length === 9)
  await page.keyboard.press('Control+Shift+KeyW')
  await until('four panes again', async () => (await panes(page).count()) === 4)
  await until('its process to stop', () => box.agents().filter((a) => alive(a.id)).length === 8)

  await page.keyboard.press('Control+Digit1')
  assert.equal(await panes(page).count(), 3)
  await page.keyboard.press('Control+Shift+Tab')
  assert.equal(await panes(page).count(), 4)
})

test('terminals out of view keep their size and draw nothing', async () => {
  // It prints for five seconds, and its tab is left meanwhile.
  await page.keyboard.type('work')
  await page.keyboard.press('Enter')
  await until('it to begin', () => box.agents().some((a) => a.log.includes('got:work')))
  await page.keyboard.press('Control+Digit1')
  const hidden = page.locator('.workspace.hidden .term')
  assert.ok((await hidden.count()) >= 4)
  await page.waitForTimeout(500)
  const { sizes, changes } = await hidden.evaluateAll(async (terms) => {
    let changes = 0
    const seen = new MutationObserver((list) => (changes += list.length))
    for (const t of terms) seen.observe(t.querySelector('.xterm-screen'), { childList: true, subtree: true, characterData: true })
    await new Promise((r) => setTimeout(r, 1500))
    return { changes, sizes: terms.map((t) => t.clientWidth > 100 && t.clientHeight > 100) }
  })
  assert.ok(sizes.every(Boolean))
  assert.equal(changes, 0)
  await page.keyboard.press('Control+Shift+Tab')
  assert.equal(await panes(page).count(), 4)
})

test('tabs that are left and panes that are closed leave no timers running', async () => {
  await page.evaluate(() => {
    const running = (window.running = new Set())
    window.begun = 0
    for (const kind of ['Interval', 'Timeout']) {
      const set = window[`set${kind}`].bind(window), clear = window[`clear${kind}`].bind(window)
      window[`set${kind}`] = (run, ...rest) => {
        const id = set((...args) => { if (kind === 'Timeout') running.delete(id); run(...args) }, ...rest)
        window.begun++
        running.add(id)
        return id
      }
      window[`clear${kind}`] = (id) => { running.delete(id); clear(id) }
    }
  })
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Control+Tab')
    await page.waitForTimeout(150)
  }
  const had = await panes(page).count()
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Control+Shift+KeyS')
    await until('a pane', async () => (await panes(page).count()) === had + 1)
    await page.waitForTimeout(400)
    await page.keyboard.press('Control+Shift+KeyW')
    await until('it to go', async () => (await panes(page).count()) === had)
  }
  await page.waitForTimeout(3500)
  const { begun, left } = await page.evaluate(() => ({ begun: window.begun, left: window.running.size }))
  assert.ok(begun > 15, `${begun} were begun`)
  // The terminals in view may each have a blinking cursor.
  assert.ok(left <= had + 2, `${left} are still running`)
})

test('the letters kept for drawing never fill up', async () => {
  // Past 16 pages of 512 pixels they are merged into bigger ones, and all is drawn again each time.
  await page.evaluate(() => {
    const create = document.createElement.bind(document)
    window.made = []
    document.createElement = (tag, ...rest) => {
      const made = create(tag, ...rest)
      if (tag === 'canvas') window.made.push(made)
      return made
    }
  })
  await page.keyboard.type('colors')
  await page.keyboard.press('Enter')
  await until('all colors', () => box.agents().some((a) => a.log.includes('all colors shown')), 40_000)
  await page.waitForTimeout(1500)
  const { kept, merged } = await page.evaluate(() => {
    const pages = window.made.filter((c) => c.width === c.height && !c.isConnected)
    return { kept: pages.filter((c) => c.width === 512).length, merged: pages.filter((c) => c.width > 512).length }
  })
  assert.ok(kept >= 12, `${kept} pages were made`)
  assert.equal(merged, 0)
  await page.keyboard.type('still here')
  await page.keyboard.press('Enter')
  await until('typing to arrive', () => box.agents().some((a) => a.log.includes('got:still here')))
})

test('typing reaches only the focused pane, broadcast reaches all', async () => {
  await page.keyboard.type('just one')
  await page.keyboard.press('Enter')
  const got = (text) => box.agents().filter((a) => a.log.includes(`got:${text}`)).length
  await until('typed line', () => got('just one') === 1)

  await page.keyboard.press('Control+Shift+KeyB')
  await page.getByLabel('Prompt to send').fill('hello all')
  await page.keyboard.press('Enter')
  await until('broadcast', () => got('hello all') === 4)
  await page.keyboard.press('Escape')
  assert.equal(got('just one'), 1)
})

test('quitting an agent leaves a shell, and an ended pane starts again', async () => {
  const running = () => box.agents().filter((a) => alive(a.id)).length
  const before = running()
  await page.keyboard.type('quit')
  await page.keyboard.press('Enter')
  await until('the agent to quit', () => running() === before - 1)
  await page.waitForTimeout(1500)
  await page.keyboard.type('Set-Content shell.txt ok')
  await page.keyboard.press('Enter')
  await until('the shell to run a command', () => existsSync(join(box.project, 'shell.txt')))
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await page.locator('.pane.focused.exited').waitFor()
  await page.keyboard.press('Enter')
  await until('a fresh agent', () => running() === before)
})

test('resizing, docking and maximizing keep processes alive', async () => {
  const before = box.agents().filter((a) => alive(a.id)).map((a) => a.id)
  const first = panes(page).first()
  const width = async () => (await first.boundingBox()).width
  const original = await width()
  await page.keyboard.press('Control+Shift+KeyG')
  await until('a 2x2 layout', async () => (await width()) > original * 1.3)
  const start = await width()

  const d = await page.locator('.workspace:not(.hidden) .divider.row').first().boundingBox()
  await page.mouse.move(d.x + d.width / 2, d.y + 40)
  await page.mouse.down()
  await page.mouse.move(d.x + 150, d.y + 40, { steps: 5 })
  await page.mouse.up()
  assert.ok((await width()) > start + 100, 'divider drag widens the first pane')

  await first.locator('header').dragTo(panes(page).nth(3), { targetPosition: { x: 300, y: 5 } })
  await until('pane to dock at the bottom right', async () => {
    const a = await first.boundingBox()
    return a.y > 200
  })
  await page.keyboard.press('Control+Shift+Enter')
  await until('maximized pane', async () => (await page.locator('.workspace:not(.hidden) .slot:visible').count()) >= 1 && (await width()) > start * 1.8)
  await page.keyboard.press('Control+Shift+Enter')
  await page.keyboard.press('Control+Shift+KeyG')
  await until('even tiling', async () => Math.abs((await width()) - start) < 3)
  assert.ok(before.every((id) => alive(id)), 'no process restarted')
})

test('an agent that finishes in another tab asks for attention', async () => {
  await page.keyboard.type('work')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Digit1')
  await page.locator('.waiting').waitFor({ timeout: 15000 })
  await page.keyboard.press('Control+Shift+KeyN')
  await until('the waiting pane to open', async () => (await panes(page).count()) === 4)
  assert.equal(await page.locator('.waiting').count(), 0)
  assert.deepEqual(errors, [])
})
