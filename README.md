# Orchestrator

A desktop app for running many AI coding agents side by side. Each tab is a project
folder with up to 16 tiled terminals running Claude, Codex, a plain shell, or any
command you add.

## Run it

```
npm install
npm run dev      # development, with hot reload
npm run build && npm start
npm run dist     # Windows installer in dist/
```

If Electron reports it isn't installed, run `npx install-electron` once.

## Shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+Shift+T | New tab: pick a folder, agents and number of tabs |
| Ctrl+Shift+1, 2, 3, 4, 6, 8 | New tab with that many Claude sessions |
| Ctrl+Shift+A / X / S | Add a Claude / Codex / shell pane |
| Ctrl+Shift+E / O | Split right / down with a shell |
| Ctrl+Shift+Arrows | Move between panes |
| Ctrl+Shift+Enter | Maximize or restore the pane |
| Ctrl+Shift+G | Tile panes evenly |
| Ctrl+Shift+R / W | Restart / close the pane |
| Ctrl+Tab, Ctrl+1-9 | Switch tabs |
| Ctrl+Shift+Q | Close the tab |
| Ctrl+Shift+B | Send one prompt to several panes |
| Ctrl+Shift+N | Go to the next waiting agent |
| Ctrl+Shift+P | Command palette |

Drag a pane by its header to dock it beside another pane, or onto the middle of one
to swap them. Drag tabs to reorder. Double-click a tab or pane name to rename it.
Shortcuts are defined in `src/renderer/src/commands.ts`.

## How it works

- **Layout** (`src/renderer/src/layout.ts`): a split tree of pure functions. Panes are
  rendered as a flat list positioned from it, so rearranging never restarts a terminal.
- **Processes** (`src/main/ptys.ts`): each pane is a PowerShell running the agent's
  command, so quitting the agent leaves you at a prompt.
- **Claude conversations** (`src/main/claude.ts`): each Claude pane has its own session
  id and resumes it after a restart.
- **Status**: Claude reports through hooks to a token-protected listener on 127.0.0.1
  (`src/main/hooks.ts`), passed with `--settings` so your own Claude settings are
  untouched. Other agents count as finished when their output pauses.
- **Saved state**: `%APPDATA%\Orchestrator\state.json`.

## Tests

```
npm run typecheck
npm test            # layout, Claude command and hook tests
npm run test:e2e    # drives the real app with a fake agent, no tokens used
```
