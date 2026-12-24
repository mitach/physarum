import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport, byBranch, headline, HOUR, ticks, toHtml, toMarkdown, totals, type Commit, type Sources } from '../src/report.ts'
import type { Card } from '../src/types.ts'

const now = new Date(2026, 5, 10, 7).getTime()
const from = now - 24 * HOUR
const card = (id: string, stage: Card['stage'], more: Partial<Card> = {}): Card => ({ id, text: `Task ${id}\nmore`, cwd: 'C:\\code\\app', stage, created: 0, since: now - HOUR, ...more })
const commit = (hash: string, ago: number, more: Partial<Commit> = {}): Commit => ({ hash, at: now - ago * HOUR, subject: `Change ${hash}`, branch: null, lines: [3, 1], ...more })
const used = (cwd: string, ago: number, input: number) => ({ time: new Date(now - ago * HOUR).toISOString().slice(0, 15), cwd, model: 'm', tokens: { input, output: 0, cached: 9 } })
const nothing: Sources = { cards: [], open: [], used: [], repos: [] }

test('all folders of a repository are one project', () => {
  const r = buildReport({
    cards: [card('a', 'done', { cwd: 'c:/code/app/web' })],
    open: [{ id: 'o', title: 'Allow it?', project: 'C:\\code\\app' }],
    used: [used('C:\\code\\app.worktrees\\claude-1\\web', 2, 100), used('C:\\code\\app', 30, 999), used('C:\\notes', 1, 50)],
    repos: [{ root: 'C:\\code\\app', dirs: ['C:\\code\\app\\web', 'C:\\code\\app'], branch: 'main', commits: [commit('1', 5, { branch: 'physarum/claude-1' }), commit('2', 3), commit('old', 25)] }]
  }, from, now)
  assert.equal(r.projects.length, 1)
  const [p] = r.projects
  assert.deepEqual([p.name, p.finished.length, p.commits.map((c) => c.hash), p.tokens], ['app', 1, ['2', '1'], 100])
  assert.equal(headline(p), '1 task finished, 2 commits, 1 thing waits for you')
  assert.deepEqual(byBranch(p).map((b) => b.branch), [null, 'physarum/claude-1'])
  assert.deepEqual(r.others, [{ name: 'notes', tokens: 50 }])
  assert.equal(totals(r).tokens, 150)
})

test('counts what was finished in this time, and a job once', () => {
  const cards = [
    card('new', 'done'), card('old', 'done', { since: from - 1 }), card('lost', 'done', { lost: true }),
    card('job', 'done', { job: 'job', lead: true }), card('part', 'done', { job: 'job' }), card('busy', 'working'), card('later', 'todo')
  ]
  const [p] = buildReport({ ...nothing, cards }, from, now).projects
  assert.deepEqual(p.finished.map((f) => f.id), ['new', 'job'])
  assert.deepEqual(p.running, ['Task busy'])
})

test('a project where something waits comes first', () => {
  const r = buildReport({ ...nothing, cards: [card('a', 'done'), card('b', 'done'), card('c', 'done', { cwd: 'C:\\b' })], open: [{ id: 'o', title: 'x', project: 'C:\\b' }, { id: 'night', title: 'Summary', project: '' }] }, from, now)
  assert.deepEqual(r.projects.map((p) => p.name), ['b', 'app'])
  assert.equal(totals(r).open, 1)
})

test('labels are at round hours or at midnight, inside the line', () => {
  const day = ticks(from, now).map((k) => new Date(k.at).getHours())
  assert.deepEqual(day, [12, 18, 0, 6])
  const week = ticks(now - 7 * 24 * HOUR, now)
  assert.equal(week.length, 7)
  assert.ok(week.every((k) => new Date(k.at).getHours() === 0 && k.at < now))
})

test('nothing that agents wrote can become part of the page', () => {
  const bad = `<img src=x onerror="alert(1)">&'`
  const r = buildReport({
    cards: [card('a', 'done', { text: bad, said: bad }), card('b', 'working', { text: bad })], used: [used(`C:\\${bad}`, 1, 5)],
    open: [{ id: 'o', title: bad, detail: bad, project: 'C:\\code\\app' }],
    repos: [{ root: `C:\\${bad}`, dirs: ['C:\\x'], branch: bad, commits: [commit('1', 1, { subject: bad }), commit('2', 1, { branch: bad })] }]
  }, from, now)
  const page = toHtml(r)
  assert.doesNotMatch(page, /<img|onerror="|<script/)
  assert.match(page, /&#60;img/)
  assert.match(page, /default-src 'none'/)
})

test('as text it is a list per project', () => {
  const text = toMarkdown(buildReport({ ...nothing, cards: [card('a', 'done', { said: 'All good.\nDetails' })] }, from, now))
  assert.match(text, /## app\n\n1 task finished\.\n\n\*\*Finished\*\*\n\n- Task a: All good\.\n$/)
  assert.match(toMarkdown(buildReport(nothing, from, now)), /Nothing happened/)
})
