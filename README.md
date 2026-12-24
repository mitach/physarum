# Physarum

A small Windows app for running many AI coding agents side by side. Each tab is a
project folder with up to 16 tiled terminals running Claude, Codex, a plain shell, or
any command you add.

It is named after *Physarum polycephalum*, a slime mold with no brain that explores
many paths at once and settles on an efficient network between them.

## Install

Run `Physarum_<version>_x64-setup.exe` from the Releases page. It installs for your
user account only. The installer isn't signed, so SmartScreen may warn you: choose
"More info", then "Run anyway". Claude Code and Codex are installed separately.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Shift+T | New tab: pick a folder, agents and number of tabs |
| Ctrl+Shift+1, 2, 3, 4, 6, 8 | New tab with that many Claude sessions |
| Ctrl+Shift+A / X / S | Add a Claude / Codex / terminal pane |
| Ctrl+Shift+D | Add Claude in its own worktree |
| Ctrl+Shift+M | Review and merge worktrees |
| Ctrl+Shift+E / O | Split right / down with a terminal |
| Ctrl+Shift+Arrows | Move between panes |
| Ctrl+Shift+Enter | Maximize or restore the pane |
| Ctrl+Shift+G | Tile panes evenly |
| Ctrl+Shift+R / W | Restart / close the pane |
| Ctrl+Tab, Ctrl+1-9 | Switch tabs |
| Ctrl+Shift+Q | Close the tab |
| Ctrl+Shift+K | Write a new task |
| Ctrl+Shift+H | Give a lead agent a big job |
| Ctrl+Shift+U | Work through tasks overnight |
| Ctrl+Shift+Y | Have an agent plan tasks |
| Ctrl+Shift+L | Show or hide the task board |
| Ctrl+Shift+J | Tasks of all projects, full screen |
| Ctrl+Shift+B | Send one prompt to several panes |
| Ctrl+Shift+N | Go to the next waiting agent |
| Ctrl+Shift+P | Command palette |

Drag a pane by its header to dock it beside another pane, or onto the middle of one
to swap them. Drag tabs to reorder. Double-click a tab or pane name to rename it.
Shortcuts are defined in `src/commands.ts`.

## Worktrees

Turn on "Give each agent its own git worktree" when opening a tab, and every agent works
in its own copy of the project, in `<project>.worktrees/` beside it, on a branch named
`physarum/<agent>-<number>`. Copies start from your last commit, without uncommitted
changes or ignored files such as `node_modules` and `.env`.

Ctrl+Shift+M lists them: merge an agent's commits into your branch, reopen one, or
discard it. A conflicting merge is undone, and "Ask to resolve" has the agent combine both
sides in its own copy so you can merge again. Closing a pane removes its worktree only when
there is nothing in it that your branch doesn't have.

## Tasks

Ctrl+Shift+L shows the project's task board beside its terminals, and Ctrl+Shift+K adds a
task from anywhere. Press Start to open a new agent for a task, or drag its card onto an
agent that is already running. Cards then move by themselves: Working, Needs you, and
Review, where you can merge the agent's worktree. Click a card to go to its terminal.

Drop a card on a busy agent, or choose "After ..." when writing it, and that agent takes it
once it has finished. If its checks fail, the queue waits until they pass. "Compare several
agents" gives the same task to each of them, so you can keep the best result. "Plan" has an
agent suggest the tasks for something big. Claude and Codex can also add tasks themselves,
unless you turn that off in Settings. They only ever land in To do.

"Lead" gives a big job to one agent, which splits it up, has other agents do the parts,
answers their questions, reviews their work and combines it on a branch of its own. You
approve the plan, choose how much it may decide, and merge the result. It can be paused at
any time or after a set time or number of tokens. It can't edit files, and it can't answer
an agent's permission questions for you.

"Overnight" works through the tasks you pick until a time you set, each in its own worktree,
and ends with a summary. It keeps the PC awake, gives an agent one try to fix failed checks,
and waits out usage limits. It never merges, and never answers an agent's questions for you:
that task waits while the others go on.

A task can have its own agent and model, a priority, labels, and attached files: paste or
drop them on the task. Search finds text and `#label`. Templates hold text you often start
tasks from.

"Review" on a finished task shows everything it changed. From there you can send it back with
a comment, have a second agent look for problems without being able to change anything, or
merge it. "Set up checks" picks a command, such as your tests, to run in the agent's folder
whenever it finishes.

Claude reports exactly what it is doing. For other agents Physarum goes by pauses in their
output. Claude and Codex start with the task; any other agent opens first and gets it when
you press "Send task".

## Terminals

Physarum finds PowerShell, PowerShell 7, Command Prompt and Git Bash on your PC. Pick the
default in Settings (Ctrl+,), choose any mix when opening a tab, or add one from the
command palette. For anything else, such as WSL, add its command as an agent in Settings.

## Develop

You need Node, Rust, and the Visual Studio C++ build tools with a Windows SDK.

```
npm install
npm run dev         # hot reload
npm run build       # installer in src-tauri/target/release/bundle/nsis/
npm run typecheck
npm test            # layout and Rust unit tests
npm run test:e2e    # drives the real app with a fake agent, no tokens used
```

## How it works

A Rust backend (Tauri) and a React interface using xterm.js, shown in the WebView2
that ships with Windows.

- **Layout** (`src/layout.ts`): a split tree of pure functions. Panes are rendered as a
  flat list positioned from it, so rearranging never restarts a terminal.
- **Processes** (`src-tauri/src/ptys.rs`, `command.rs`): agents start directly. When you
  quit one, your default terminal takes over the pane. Commands using shell syntax run in
  PowerShell from the start.
- **Claude conversations** (`claude.rs`): each Claude pane has its own session id and
  resumes it after a restart.
- **Status** (`hooks.rs`): Claude reports through hooks to a token-protected listener on
  127.0.0.1, passed with `--settings` so your own Claude settings are untouched. Other
  agents count as finished when their output pauses.
- **Saved state**: `%APPDATA%\dev.physarum.desktop\state.json`.
