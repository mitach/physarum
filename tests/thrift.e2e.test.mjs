import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { gitProject, leader } from './job.mjs'

// What keeps agents cheap: short notes, and no more of them than fit into memory.
const box = sandbox()
let app, page, errors
const { dialog, open, shut, lead, tool, told } = leader(box, () => page)
const plan = (...names) => ({ summary: 'Parts', tasks: names.map((n, i) => ({ id: `T${i + 1}`, title: n, details: '', after: [] })) })
async function launch() {
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(12000)
  // How much is free, in GB, as this test wants it. Null for the truth.
  await page.evaluate(() => {
    window.free = 9
    const real = window.fetch
    window.fetch = async (url, options) => {
      const reply = await real(url, options)
      if (!decodeURIComponent(String(url?.url ?? url)).endsWith('/memory_left') || window.free === null) return reply
      return new Response(JSON.stringify({ ...(await reply.json()), free: window.free * 1024 ** 3 }), { status: reply.status, headers: reply.headers })
    }
  })
}
before(async () => {
  gitProject(box)
  const state = box.state()
  state.agents[0].command = box.claude
  state.keepFree = 1
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  await launch()
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await app?.close()
  box.clean()
})
const free = async (gb) => {
  await page.evaluate((n) => (window.free = n), gb)
  await page.getByRole('button', { name: gb < 1 ? `${Math.round(gb * 1024)} MB free` : `${gb.toFixed(1)} GB free` }).waitFor()
}
const agent = (text) => box.agents().find((a) => a.log.includes(`task:"${text}`))

test('the status bar and its dialog show what the panes use', async () => {
  await free(9)
  await page.getByRole('button', { name: '9.0 GB free' }).click()
  const bar = dialog().locator('.bars li')
  await bar.getByText('demo project, 1 pane').waitFor()
  // The agent is a real node process.
  assert.ok(parseInt(await bar.locator('b').textContent()) > 15, await bar.locator('b').textContent())
  await shut()
})

test('a second agent waits for memory, but the first never does', async () => {
  await open()
  await dialog().getByLabel('Goal').fill('Save memory')
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await until('the lead', () => lead())
  await page.waitForTimeout(1000)
  await free(0.4)
  assert.match(await tool('propose_plan', plan('busy one', 'commit two')), /sees the plan/)
  await open()
  await dialog().getByRole('button', { name: 'Approve 2 tasks' }).click()
  await until('the first agent', () => agent('busy one'))
  await page.waitForTimeout(3000)
  assert.ok(!agent('commit two'), 'the second waits')
  await dialog().getByText('Waits for free memory').waitFor()
  await shut()
  await free(9)
  await until('the second agent', () => agent('commit two'))
  const both = () => box.state().cards.filter((c) => !c.lead)
  // It is saved a moment after the agent has begun.
  await until('its start to be saved', () => both()[1].started)
  const [one, two] = both()
  assert.equal(one.stage, 'working', 'it did not wait for the first to finish')
  assert.ok(two.started - one.started > 3000)
  await told('has stopped')
  await shut()
})

test('many notes are shortened by the lead, and agents get what they need', async () => {
  await app.close()
  const state = box.state()
  const notes = Array.from({ length: 28 }, (_, i) => ({ by: `T${40 + i}`, text: `Fact ${i + 1}: ${'detail '.repeat(180)}` }))
  notes[4].text = `server.ts listens on 4100. ${'detail '.repeat(150)}`
  writeFileSync(join(box.data, 'state.json'), JSON.stringify({ ...state, jobs: [{ ...state.jobs[0], notes }] }))
  await launch()
  await open()
  await dialog().getByRole('button', { name: 'Continue' }).click()
  await told('The shared notes have grown to 28')
  assert.match(await tool('get_job'), /N5, T44: server\.ts listens on 4100\. [detail ]+\.\.\./)
  assert.match(await tool('read_notes', { ids: ['N5'] }), /^- N5, T44: server\.ts/)
  assert.match(await tool('change_plan', { reason: 'More', add: [{ id: 'T3', title: 'commit three', details: '', after: [], files: ['src/server.ts'] }], change: [], drop: [] }), /has to approve/)
  await open()
  await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
  const task = await until('the third agent', () => agent('commit three'))
  assert.ok(task.log.length < 16_000, `it was told ${task.log.length} characters of ${JSON.stringify(notes).length}`)
  assert.match(task.log, /N5, T44: server\.ts listens on 4100\.[^\\]{900}/)
  assert.match(task.log, /There are 2\d more/)
  assert.match(await tool('tidy_notes', { merge: [{ notes: Array.from({ length: 27 }, (_, i) => `N${i + 1}`), text: 'Port 4100.' }], drop: ['N99'] }), /no note N99/)
  assert.match(await tool('tidy_notes', { merge: [{ notes: Array.from({ length: 27 }, (_, i) => `N${i + 1}`), text: 'Port 4100.' }], drop: ['N28'] }), /There are 1 notes now, with 10 characters/)
  await until('it to be saved', () => box.state().jobs[0].notes.length === 1)
  await page.waitForTimeout(2500)
  assert.equal(lead().split('The shared notes have grown').length, 2, 'the lead is asked once')
  assert.deepEqual(errors, [])
})
