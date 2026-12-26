# Guide

- [Tabs and panes](#tabs-and-panes)
- [Terminals](#terminals)
- [The browser](#the-browser)
- [Worktrees](#worktrees)
- [Tasks](#tasks)
- [Checks and reviews](#checks-and-reviews)
- [The lead](#the-lead)
- [Your team](#your-team)
- [Overnight](#overnight)
- [Chores](#chores)
- [The inbox](#the-inbox)
- [Your phone](#your-phone)
- [The report](#the-report)
- [Usage](#usage)
- [Themes](#themes)
- [Shortcuts](#shortcuts)

## Tabs and panes

A tab is a project folder with up to 16 terminals. Drag a pane by its header to dock it
beside another one, or onto the middle of one to swap them. Drag tabs to reorder them.
Right-click a tab, a pane or a task for everything you can do with it, and double-click a
name to change it. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> finds text in a terminal.

Closed a pane or a tab by mistake, or deleted a task? Press **Undo** in the message, or
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> later on. Panes return to their place with their
task, and Claude continues its conversation. Other programs start afresh. This works for the
last 20 things until you close Physarum.

Closing Physarum while agents work, or wait for an answer, asks first. **Close when they
finish** keeps it open until nothing is going on any more, including checks, a night run and a
job. The status bar shows what it waits for, and a click there keeps it open after all.

A mix of agents you often open can be saved as a preset when you open a tab. After a
restart your tabs come back, and Claude continues its conversations.

## Terminals

Physarum finds PowerShell, PowerShell 7, Command Prompt and Git Bash on your PC. Pick the
default in Settings (Ctrl+,), choose any mix when opening a tab, or add one from the
command palette. For anything else, such as WSL, add its command as an agent in Settings.

**Copying.** Mark text and press Ctrl+C, or right-click it. That works in terminals and
everywhere else, such as reports, reviews and messages. In a terminal, Ctrl+C without marked
text interrupts as usual, and a right click pastes. What Claude copies itself arrives too. A
right click on a task has **Copy text**.

## The browser

Ctrl+Shift+9 opens a web page beside your agents. Type an address, or just a port such as
`3000`. Servers that run in the same tab are offered by themselves, and clicking a link to this
PC in a terminal opens it here too (Ctrl+click opens your usual browser).

The phone button shows the page as wide as a phone, and F12 opens the developer tools. While a
page has the keyboard, only the shortcuts for moving between panes and tabs, and for
maximizing, work. Pages have their own cookies, apart from your usual browser, and can't reach
anything in Physarum.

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

The board beside your terminals holds the project's tasks. Press **Start** to open a new
agent for a task, or drag its card onto an agent that is already running. Cards then move
by themselves: Working, Needs you, and Review. What needs you is on top, and **Answer**
takes you to the agent that asks.

- **Queue.** Drop a card on a busy agent, or choose "After ..." when writing it, and that
  agent takes it once it has finished. If its checks fail, the queue waits until they pass.
- **Compare.** "Compare several agents" gives the same task to each of them, so you can
  keep the best result.
- **Plan.** An agent suggests the tasks for something big, and you pick which to keep.
- **Details.** A task can have its own agent, model, role, priority, labels and attached
  files. Paste or drop files on it. Search finds text and `#label`.
- **Templates** hold text you often start tasks from.
- **From agents.** Claude and Codex can add tasks they come across, unless you turn that
  off in Settings. They only ever land in To do.

Claude reports exactly what it is doing. For other agents Physarum goes by pauses in their
output. Claude and Codex start with the task. Any other agent opens first and gets it when
you press "Send task".

## Checks and reviews

"Set up checks" picks a command, such as your tests, that runs in the agent's folder
whenever it finishes. **Review** on a finished task shows everything it changed. From there
you can send it back with a comment, have a second agent look for problems without being
able to change anything, or merge it.

## The lead

A lead takes a big job. It splits it up, has other agents do the parts, answers their
questions, reviews their work and combines it on a branch of its own. You approve the plan
first, choose how much the lead may decide, and merge the result yourself.

- **The map** shows the job as a network that grows from the lead, through the tasks, into
  the branch. Click a task to go to its agent.
- **Done means** is what has to be true before work counts. Agents work towards it, and the
  lead checks it. A job also can't finish while your checks fail on its branch, unless the
  lead explains that they failed before.
- **No clashes.** The lead says which files a task will change. Tasks that share some never
  run at the same time.
- **Trouble.** When a task runs for long, keeps failing its checks or keeps being sent back,
  the lead is told to look into it. It can look at an agent's terminal and stop it.
- **Decisions** are kept with their time and reason, and stay on the job's card afterwards.
- **Limits.** Pause it at any time, or have it pause after a set time or number of tokens.

- **Going away?** Let the lead go on without you until a time you set. It then decides
  alone, also about changes to the plan, and the PC stays awake.
- **It learns.** What a lead finds out about a project, such as how to run its tests, is
  given to the next one. You can read and change it when you start a job.

Three options take more care, for more tokens:

- **Question the plan.** A second agent looks for holes in it before you see it.
- **Let agents compete.** Two agents do an important task, and the lead keeps the better
  result.
- **Try the result.** Someone has to start it and use it before the job can end.

A lead can't edit files, and it can't answer an agent's permission questions for you.

### Several leads

Every project can have a lead of its own, one at a time. Open the lead window with
Ctrl+Shift+H and choose **New lead**. The cards at its top switch between them and show who
needs you, and so do the buttons beside the search in the title bar.

- Plans, notes, limits and questions are kept apart. Pausing or ending one lead leaves the
  others alone.
- **Agents at work, all leads together** limits how many agents run at once, for a PC with
  little memory or to save tokens. The leads themselves don't count.

### Shared notes

Agents on a job leave each other notes. An agent that starts gets the ones that concern its
task in full, and the beginning of the others, which it can read when it needs them. When there
are many, Physarum asks the lead to merge them and drop what is out of date.

### Memory

The status bar shows how much memory is free. Click it to see what the panes of each project
use. Leads and overnight work start no more agents while less than 1 GB is free, which you can
change there. One agent can always work, so nothing gets stuck.

### Several windows

If you used a window for each project, **Bring in another window** in the main menu moves the
tabs, tasks and leads of one into the window you are in. Close that other window first. Its
leads come paused, and go on where they were once you press Continue. Both windows can't have
a lead for the same project. The other window's data is renamed to `state.joined-<number>.json`
in its folder, so nothing is lost. Its phone connection stays behind.

## Your team

Agents on a job can take on a role: architect, builder, tester, reviewer, documentation
writer, designer or marketing specialist. A role is a short text its agent gets, and
optionally an agent and a model. Change them, turn some off, or add your own under
**Your team**. Any task on the board can have one too.

Agents on the same job share notes, such as a decision or a trap they found, and can write
to each other. A message arrives once the other agent is free.

## Overnight

"Overnight" works through the tasks you pick until a time you set, each in its own
worktree, and ends with a summary. It keeps the PC awake, gives an agent one try to fix
failed checks, and waits out usage limits. It never merges, and never answers an agent's
questions for you: that task waits while the others go on.

## Chores

Work a project needs again and again, such as updating packages or fixing tests that fail
now and then. Pick how often and when. Physarum then adds it to the board, or starts an
agent for it right away in its own worktree if you allow that. You review the result like
any other task. A chore that finds nothing to do puts itself away.

An agent that starts by itself still asks for permission as usual, and waits for you. For
each chore you can let Claude edit files and commit in that worktree without asking.

Physarum has to be open. A chore that came due while it was closed runs once when you open
it. A chore isn't added again while its last one is still open.

## The inbox

Everything that waits for you, in every project: questions from the lead, agents that ask
for permission, failed checks and finished work. Answer the lead right there, or peek at
an agent's terminal before you go to it.

## Your phone

Hear in Telegram that an agent needs you, that work is finished or that checks failed. In
Settings, under Notifications:

1. Make a bot with [@BotFather](https://t.me/BotFather) in Telegram and paste its token.
2. Send the bot the code that Physarum shows. From then on it only listens to you.

Choose what to hear about in the table above it. Normally the phone stays quiet while someone
uses this PC. During a night run or while a lead works alone, only the summary makes a sound.

**Let me answer from the phone** is off until you turn it on. Then you can:

- allow or deny what Claude asks, or choose one of its answers. **Allow, then auto mode** also
  lets Claude decide by itself what is safe until its session ends. The question is open in
  the terminal too, and the first answer counts. Something too long to show in full can only
  be denied from the phone.
- approve or decline what a lead asks, or write to it.
- reply to a message to write to its agent.
- send a command:

| Command | What it does |
| --- | --- |
| `/status` | Shows what every agent is doing. Pick one to write to it. |
| `/inbox` | Shows what waits for you, with buttons to answer. |
| `/tasks` | Shows how far every project is. |
| `/new Fix the login` | Puts a task on the board. It starts only when you press **Start it now**. |
| `/screen` | Shows the end of an agent's terminal. |
| `/stop` | Interrupts an agent, or pauses and continues a lead. |
| `/report` | Sums up the last 24 hours. |
| `/quiet 2` | No sounds for 2 hours. `/quiet off` ends that. |
| `/help` | Lists all of these. |

Messages then show what agents ask for, such as commands. They pass through Telegram, which can
read them, and anyone who can open your Telegram can answer for you. Codex's questions can't be
answered from the phone, and Physarum has to be running. The bot's token is stored encrypted
for your Windows account. Use a bot of its own on each PC.

## The report

What got done in every project in the last 24 hours, 3 days or 7 days: finished tasks with
what their agent said, what still waits for you, and your commits, also those on branches
that aren't merged yet. It finds projects by your tabs, your tasks and Claude's logs, so it
includes work outside Physarum. No AI writes it, so it uses no tokens.

**Open as a page** saves it as one file and shows it in your browser. **Copy as text** is
for a message. Tasks you deleted from the board are missing, but their commits are not.

## Usage

The tokens Claude used on this PC in the last 7 or 30 days, by day, project and model. They
come from the logs Claude keeps, so they include what you did outside Physarum. Those read
again from the cache are left out, since they cost far less. Other agents keep no count.

## Themes

Four themes (Forest floor, Midnight, Agar and Contrast) and five accents, under Settings.
They change terminals too.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Shift+T | New tab: pick a folder, agents and number of tabs |
| Ctrl+Shift+1, 2, 3, 4, 6, 8 | New tab with that many Claude sessions |
| Ctrl+Shift+Z | Bring back what you closed or deleted last |
| Ctrl+Shift+A / X / S | Add a Claude / Codex / terminal pane |
| Ctrl+Shift+D | Add Claude in its own worktree |
| Ctrl+Shift+M | Review and merge worktrees |
| Ctrl+Shift+9 | Add a browser pane |
| Ctrl+Shift+E / O | Split right / down with a terminal |
| Ctrl+Shift+Arrows | Move between panes |
| Ctrl+Shift+Enter | Maximize or restore the pane |
| Ctrl+Shift+G | Tile panes evenly |
| Ctrl+Shift+R / W | Restart / close the pane |
| Ctrl+Tab, Ctrl+1-9 | Switch tabs |
| Ctrl+Shift+Q | Close the tab |
| Ctrl+Shift+F | Find in the terminal |
| Ctrl+Shift+K | Write a new task |
| Ctrl+Shift+H | Give a lead agent a big job |
| Ctrl+Shift+U | Work through tasks overnight |
| Ctrl+Shift+Y | Have an agent plan tasks |
| Ctrl+Shift+L | Show or hide the task board |
| Ctrl+Shift+J | Tasks of all projects, full screen |
| Ctrl+Shift+B | Send one prompt to several panes |
| Ctrl+Shift+N | Go to the next waiting agent |
| Ctrl+Shift+P | Command palette |
| Ctrl+Shift+I | Everything that waits for you |
| Ctrl+, | Settings |
