import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { openTab, sandbox, until } from './harness.mjs'
import { gitProject, leader } from './job.mjs'

const box = sandbox()
let app, page, errors
const { dialog, open, shut, agent, lead, tool, told } = leader(box, () => page)
before(async () => {
  gitProject(box)
  const state = box.state()
  state.agents[0].command = box.claude
  state.board = true
  writeFileSync(join(box.data, 'state.json'), JSON.stringify(state))
  ;({ app, page, errors } = await box.launch())
  page.setDefaultTimeout(8000)
  await openTab(page, box.project, () => page.getByLabel('Fewer: Claude panes').click())
})
after(async () => {
  await app?.close()
  box.clean()
})
const working = (text) => agent(`task:"${text}`)

test('you can change your team', async () => {
  await open()
  await dialog().getByLabel('Goal').fill('Build it together')
  await dialog().getByRole('button', { name: 'Edit the team' }).click()
  await dialog().getByRole('button', { name: /^T ?Tester/ }).click()
  await dialog().getByLabel('What its agent is told').fill('Break things kindly.')
  await dialog().getByLabel('Model').fill('haiku')
  await dialog().getByLabel('Let a lead use Marketing specialist').uncheck()
  await dialog().getByRole('button', { name: 'Save' }).click()
  await open()
  assert.equal(await dialog().getByLabel('Goal').inputValue(), 'Build it together', 'what you wrote is still there')
  assert.equal(await dialog().getByText('Marketing specialist').count(), 0)
  await dialog().getByLabel('Done means').fill('It has a tail.')
  await dialog().getByRole('combobox', { name: 'Freedom' }).selectOption('alone')
  await dialog().getByRole('button', { name: 'Start the lead' }).click()
  await told('Build it together')
  assert.match(lead(), /- Tester: /)
  assert.match(lead(), /It has a tail\./)
  assert.doesNotMatch(lead(), /Marketing specialist/)
})

test('tasks go to the right agent, and those that change the same files take turns', async () => {
  const task = (id, title, more) => ({ id, title, details: '', after: [], ...more })
  assert.match(await tool('propose_plan', { summary: 's', tasks: [task('T1', 'x', { role: 'Wizard' })] }), /no role "Wizard".*Tester/)
  await tool('propose_plan', { summary: 'Together.', tasks: [
    task('T1', 'commit one.txt', { role: 'tester', files: ['src/a.ts'] }),
    task('T2', 'commit two.txt', { files: ['src/'], model: 'opus' }),
    task('T3', 'commit three.txt', { files: ['docs'] })
  ] })
  await open()
  assert.equal(await dialog().getByLabel('Role of T1').evaluate((e) => e.selectedOptions[0].text), 'Tester')
  await dialog().getByRole('button', { name: 'Approve 3 tasks' }).click()
  await until('T1 and T3 to start', () => working('commit one')[0]?.log.includes('args:') && working('commit three').length)
  const [one] = working('commit one')
  assert.match(one.log, /Your role: Tester\. Break things kindly\./)
  assert.match(one.log, /--model=?\s?haiku/)
  assert.match(one.log, /only counts as done.*It has a tail\./)
  await told('T1 "commit one.txt" has stopped')
  await open()
  await dialog().getByText('Waits for T1, same files').waitFor()
  assert.equal(working('commit two').length, 0)
})

test('agents share notes and write to each other', async () => {
  await told('T3 "commit three.txt" has stopped')
  await tool('message_task', { id: 'T1', text: `tool add_note ${JSON.stringify({ text: 'The port is 4100' })}` })
  await until('the note', () => working('commit one')[0].log.includes('add_note:Saved'))
  await until('T1 to stop', () => lead().split('T1 "commit one.txt" has stopped').length > 2)
  await page.waitForTimeout(600)
  assert.match(await tool('read_notes'), /T1: The port is 4100/)
  await tool('message_task', { id: 'T1', text: `tool message_agent ${JSON.stringify({ task: 'T3', text: 'Mention the port' })}` })
  await until('the message to arrive', () => working('commit three')[0].log.includes('T1 writes: Mention the port'))
  await until('T1 to stop again', () => lead().split('T1 "commit one.txt" has stopped').length > 3)
  await page.waitForTimeout(600)
  await tool('message_task', { id: 'T1', text: `tool accept_task ${JSON.stringify({ id: 'T1' })}` })
  await until('it to be refused', () => working('commit one')[0].log.includes('accept_task:refused'))
  await until('T1 to stop once more', () => lead().split('T1 "commit one.txt" has stopped').length > 4)
  await page.waitForTimeout(600)
  assert.match(await tool('accept_task', { id: 'T1', note: '' }), /Merged/)
  await until('T2 to start', () => working('commit two')[0]?.log.includes('args:'))
  assert.match(working('commit two')[0].log, /T1: The port is 4100/)
  assert.match(working('commit two')[0].log, /--model=?\s?opus/)
  await open()
  await dialog().getByText('Shared notes (1)').click()
  await dialog().getByText('The port is 4100').first().waitFor()
  await dialog().getByRole('group', { name: 'Map of the job' }).getByText('T2', { exact: true }).waitFor()
})

test('the lead can look at a task and stop it, and you find its questions in the inbox', async () => {
  await told('T2 "commit two.txt" has stopped')
  assert.match(await tool('review_task', { id: 'T2' }), /check each point that applies:\nIt has a tail/)
  // Answers after 300 ms, so this one is kept busy with a permission question instead.
  await tool('message_task', { id: 'T2', text: 'question' })
  await until('T2 to ask', async () => (await page.getByRole('button', { name: /^Inbox/ }).textContent()) !== '')
  assert.match(await tool('look_at_task', { id: 'T2' }), /asks the user for permission[^]*end of its terminal:[^]*fake agent/)
  assert.match(await tool('stop_task', { id: 'T2' }), /isn't working/)
  await tool('ask_user', { question: 'Tail or no tail?' })
  await page.keyboard.press('Control+Shift+KeyI')
  await dialog().getByText('Its agent asks for permission').waitFor()
  await dialog().getByRole('button', { name: 'Peek' }).first().click()
  await dialog().getByText(/fake agent/).first().waitFor()
  await dialog().getByLabel('Your answer').fill('Tail')
  await dialog().getByRole('button', { name: 'Answer' }).click()
  await told('answered your question "Tail or no tail?": Tail')
  await shut()
  await open()
  await dialog().getByRole('button', { name: 'Only decisions' }).click()
  await dialog().getByText('You answered "Tail or no tail?": Tail').waitFor()
  assert.equal(await dialog().getByText('noted: The port').count(), 0)
  assert.deepEqual(errors, [])
})
