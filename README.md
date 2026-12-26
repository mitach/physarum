<p align="center">
  <img src="docs/images/banner.png" alt="Physarum: many coding agents, one place to lead them" width="100%">
</p>

<p align="center">
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-f2c14e?style=flat-square&labelColor=141816">
  <img alt="Built with Tauri and Rust" src="https://img.shields.io/badge/Tauri%202-Rust-e08a63?style=flat-square&labelColor=141816">
  <img alt="Installer about 1.7 MB" src="https://img.shields.io/badge/installer-1.7%20MB-8ccf8e?style=flat-square&labelColor=141816">
  <img alt="No telemetry" src="https://img.shields.io/badge/telemetry-none-86b6e8?style=flat-square&labelColor=141816">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#your-first-five-minutes">First five minutes</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#develop">Develop</a>
</p>

Physarum is a small, fast Windows app for working with many AI coding agents at once. Run
Claude Code, Codex or any other command side by side, hand them tasks from a board, or give
one of them a big job to lead. Every agent can work in its own copy of your project, so
nothing reaches your branch until you merge it.

![Four agents at work beside the task board](docs/images/main.png)

## What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/job.png" alt="A job shown as a network of tasks">
      <h3>A lead for big jobs</h3>
      Describe a goal. A lead agent plans it, hands out the parts to a team of architects, builders and testers, reviews their work and combines it on one branch. You approve the plan and merge the result.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/review.png" alt="Reviewing the changes of a finished task">
      <h3>Review before you merge</h3>
      See everything an agent changed, run your tests on it, ask a second agent for its opinion, or click a line and send the work back.
    </td>
  </tr>
  <tr>
    <td valign="top" colspan="2">
      <img src="docs/images/leads.png" alt="Three leads side by side, each with its own project">
      <h3>A lead for every project, in one window</h3>
      Each lead has its own plan, team and questions, and works on without waiting for the others. You set how many agents may work at once in all of them together. <a href="docs/guide.md#several-leads">How it works</a>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/board.png" alt="The task board of all projects">
      <h3>A board that moves by itself</h3>
      Cards follow what agents really do: working, waiting for you, ready to review. Queue tasks, compare agents on the same one, or let them work overnight.
    </td>
    <td valign="top">
      <img src="docs/images/inbox.png" alt="The inbox with everything that waits for you">
      <h3>One inbox for everything</h3>
      Questions, permission requests, failed checks and finished work from all your projects in one list. Answer without hunting through terminals.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/phone.png" alt="Answering agents from a phone, in Telegram">
      <h3>Your agents, on your phone</h3>
      Hear in Telegram when an agent needs you. If you allow it, answer from there too: approve a command, pick an answer, add a task, or stop an agent. <a href="docs/guide.md#your-phone">Set it up</a>
    </td>
    <td valign="top">
      <img src="docs/images/browser.png" alt="A web app open beside the agent that builds it">
      <h3>See what they build</h3>
      Open your web app in a pane beside the agent that works on it, also as wide as a phone. Servers in your terminals are found by themselves.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/chores.png" alt="Chores that come back every week or month">
      <h3>Chores that do themselves</h3>
      Update packages every Monday, look for bugs every morning. Physarum starts an agent when it is time, and you review what it did.
    </td>
    <td valign="top">
      <img src="docs/images/usage.png" alt="Tokens used per day, by project and by model">
      <h3>See what it uses</h3>
      Claude's tokens by day, project and model, counted from the logs on your own PC.
    </td>
  </tr>
</table>

### And also

**Terminals and tabs**
- Up to 16 terminals in a tab: drag them into place, maximize one, or tile them evenly.
- Any agent or command, with PowerShell, Command Prompt and Git Bash found by themselves.
- Tabs and layouts come back after a restart, and Claude continues its conversations. Save a mix you often open as a preset.
- [Undo](docs/guide.md#tabs-and-panes) a closed pane, a closed tab or a deleted task.
- Send one prompt to several agents at once, or find text in a terminal.
- Used a window for each project? [Bring them into one](docs/guide.md#several-windows).

**Work without watching**
- [Overnight](docs/guide.md#overnight), agents go through the tasks you pick, wait out usage limits and leave you a summary.
- Closing Physarum while agents work asks first, and can [wait until they finish](docs/guide.md#tabs-and-panes).
- Your [checks](docs/guide.md#checks-and-reviews), such as tests, run whenever an agent finishes. A second agent can review the result.
- Queue a task for when a busy agent is free, or have an agent [plan the tasks](docs/guide.md#tasks) for something big.

**Keep the overview**
- What each project takes of your PC's [memory](docs/guide.md#memory). Leads wait before starting more agents than fit.
- A [report](docs/guide.md#the-report) on what got done in every project in the last days.
- [Worktrees](docs/guide.md#worktrees): merge, reopen or discard each agent's copy. If a merge conflicts, an agent can resolve it.
- A [team](docs/guide.md#your-team) with roles you can change, from architect to marketing specialist.
- Four [themes](docs/guide.md#themes), five accents, and a shortcut for [almost everything](docs/guide.md#shortcuts).

## Install

1. Get `Physarum_<version>_x64-setup.exe` from the [releases page](https://github.com/mitach/physarum/releases) and run it.
2. The installer isn't signed yet, so Windows may warn you. Choose **More info**, then **Run anyway**.
3. Install the agents you want to use, such as [Claude Code](https://code.claude.com/docs) or Codex. Physarum runs them with your own account and settings.

It installs for your user account only and needs no administrator rights. Worktrees, tasks
in their own copy, and jobs need [git](https://git-scm.com).

## Your first five minutes

1. **Open a project.** Pick a folder, choose two Claude panes, press Open.
2. **Write a task** with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd>, and press Start on its card. A new agent opens in its own worktree and gets to work.
3. **Review it.** When the card reaches Review, look through the changes and press Merge.
4. **Think bigger.** Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> and give a lead a whole feature.
5. **Walk away.** Connect your phone in Settings, under Notifications, and hear when someone needs you.

Lost? <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> finds every command, pane and task. The
[guide](docs/guide.md) explains each part.

## You stay in control

- **Nothing merges by itself** into your branch. Agents work on branches of their own, and conflicting merges are undone.
- **Agents still ask** before doing what they normally ask about. Physarum never answers for you, though you can answer from your phone if you turn that on.
- **Your settings stay yours.** Physarum doesn't change your Claude or Codex configuration.
- **It stays on your PC.** No account and no telemetry. State is one file in `%APPDATA%\dev.physarum.desktop`. Your agents talk to their own services as always, and messages to your phone go through Telegram if you connect it.

Several agents use several times the tokens of one. A job can have a limit on time and tokens.

## How it works

```mermaid
flowchart LR
  UI["Interface<br/>React, xterm.js"] <-->|Tauri| Core["Core<br/>Rust"]
  Core <-->|ConPTY| A["Agents and shells"]
  A -->|"hooks: what it is doing"| L["Local listener<br/>127.0.0.1, a key per agent"]
  A -->|"MCP: tasks, notes, plans"| L
  L --> Core
  Core -->|git| W["A worktree<br/>for each agent"]
```

| Part | Where | What to know |
| --- | --- | --- |
| Layout | `src/layout.ts` | A split tree of pure functions. Rearranging panes never restarts a terminal. |
| Terminals | `src/terminals.ts`, `src-tauri/src/ptys.rs` | Agents start directly. When you quit one, your default terminal takes over the pane. |
| Status | `src-tauri/src/hooks.rs` | Claude reports through hooks, passed with `--settings`. Others count as finished when their output pauses. |
| Agent tools | `src-tauri/src/mcp.rs` | What an agent may do here depends on its key: add tasks, work in a team, or lead. |
| Browser | `src-tauri/src/browser.rs`, `src/components/BrowserView.tsx` | Pages get a webview made without Tauri, so they have no way to call the app. |
| Phone | `src-tauri/src/phone.rs`, `src/phone.ts` | A Telegram bot. An answer is tied to the one question it was given for. |
| Jobs | `src/lead.ts`, `src/team.ts`, `src/jobplan.ts` | Runs the plan of every lead, keeps clashing tasks apart, and carries messages. |
| Shared notes | `src/notes.ts` | Picks the notes that concern a task, so that an agent doesn't pay for reading all of them. |
| Memory | `src/memory.ts`, `src-tauri/src/memory.rs` | Counts each pane with everything it started, and holds back agents while memory is short. |
| Joining windows | `src/joining.ts`, `src-tauri/src/windows.rs` | Takes only closed windows, and sets their data aside once it is saved here. |
| Long tasks | `src-tauri/src/longtask.rs` | Windows limits a command line to 32,767 characters. The rest of a longer task goes into a file that only its agent may read without asking. |
| Chores | `src/chores.ts`, `src/caretaker.ts` | Goes by the calendar. What came due while the app was closed runs once when it opens. |
| Worktrees | `src-tauri/src/worktree.rs` | Creates, compares, merges and removes each agent's copy. |

## Develop

You need Node 24, Rust, and the Visual Studio C++ build tools with a Windows SDK.

```sh
npm install
npm run dev         # hot reload
npm run build       # installer in src-tauri/target/release/bundle/nsis/
npm run typecheck
npm test            # unit tests, TypeScript and Rust
npm run test:e2e    # drives the real app with a fake agent, no tokens used
npm run pictures    # takes the pictures on this page again, except the banner
```

## The name

*Physarum polycephalum* is a slime mold without a brain. It explores many paths at once,
keeps the ones that work, and ends up with networks as efficient as ones people design. The
start screen grows one, and the map of a job is drawn like one.
