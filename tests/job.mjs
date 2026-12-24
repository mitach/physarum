import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { until } from './harness.mjs'

export function gitProject(box) {
  const git = (...args) => execFileSync('git', ['-C', box.project, ...args], { encoding: 'utf8' }).trim()
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  writeFileSync(join(box.project, 'readme.txt'), 'hello')
  git('add', '-A')
  git('commit', '-qm', 'Start')
  return git
}

/** Ways to act as the lead of a job, whose fake agent runs what is typed. */
export function leader(box, getPage) {
  const dialog = () => getPage().getByRole('dialog')
  const open = async () => {
    if (!(await dialog().count())) await getPage().keyboard.press('Control+Shift+KeyH')
    await dialog().waitFor()
  }
  const shut = async () => {
    if (await dialog().count()) await getPage().keyboard.press('Escape')
  }
  const agent = (text) => box.agents().filter((a) => a.log.includes(text))
  /** Everything any lead process has logged. */
  const lead = () => box.agents().filter((a) => /You lead a job|\[Physarum\] The job was paused/.test(a.log)).map((a) => a.log).join('')
  const type = async (text) => {
    await shut()
    await getPage().locator('.pane', { hasText: 'Lead' }).last().locator('.term').click()
    await getPage().keyboard.type(text)
  }
  /** Have the lead use a tool, and return what it was told. */
  async function tool(name, args = {}) {
    const count = () => lead().split(`\n${name}:`).length
    const was = count()
    await type(`tool ${name} ${JSON.stringify(args)}`)
    await getPage().keyboard.press('Enter')
    await until(`${name} to answer`, () => count() > was).catch((e) => {
      throw new Error(`${e.message}\nThe lead got:\n${lead().slice(-1500)}`)
    })
    return lead().split(`\n${name}:`).at(-1).split('\ngot:')[0]
  }
  async function told(text) {
    await until(`the lead to hear "${text}"`, () => lead().includes(text))
    // Its first line can be there before the rest and Enter.
    await getPage().waitForTimeout(600)
  }
  return { dialog, open, shut, agent, lead, type, tool, told }
}
