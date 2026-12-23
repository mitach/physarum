import { join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import type { SavedState, SpawnRequest } from '../shared/types'
import { startAgentHooks, type AgentHooks } from './hooks'
import { Ptys } from './ptys'
import { Store } from './store'

if (process.env.ORCHESTRATOR_DATA_DIR) app.setPath('userData', process.env.ORCHESTRATOR_DATA_DIR)

// Two instances would overwrite each other's saved state.
if (!app.requestSingleInstanceLock()) app.quit()
else start()

function start(): void {
  let win: BrowserWindow | null = null
  let hooks: AgentHooks | null = null
  const emit = (channel: string, id: string, payload: unknown) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, id, payload)
  }
  const ptys = new Ptys(emit, () => hooks)

  const openExternal = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  }

  const createWindow = () => {
    win = new BrowserWindow({
      width: 1500,
      height: 920,
      minWidth: 720,
      minHeight: 480,
      show: false,
      backgroundColor: '#101214',
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#101214', symbolColor: '#9aa3ab', height: 40 },
      webPreferences: { preload: join(__dirname, '../preload/index.js') }
    })
    win.once('ready-to-show', () => win?.show())
    win.on('closed', () => {
      win = null
      ptys.killAll()
    })
    // A reload starts every terminal again, so drop the old processes.
    win.webContents.on('did-start-navigation', (e) => {
      if (e.isMainFrame && !e.isSameDocument) ptys.killAll()
    })
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url)
      return { action: 'deny' }
    })
    if (!app.isPackaged) {
      win.webContents.on('before-input-event', (_e, input) => {
        if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools()
      })
    }
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
    else void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.on('window-all-closed', () => app.quit())

  void app.whenReady().then(async () => {
    // The default menu claims Ctrl+W, Ctrl+R and others that belong to the terminals.
    Menu.setApplicationMenu(null)
    app.setAppUserModelId('local.orchestrator')

    const store = new Store(app.getPath('userData'))
    ipcMain.handle('state:load', () => store.load())
    ipcMain.on('state:save', (_e, state: SavedState) => store.save(state))
    ipcMain.handle('dialog:folder', async (_e, current?: string) => {
      if (!win) return null
      const res = await dialog.showOpenDialog(win, { defaultPath: current, properties: ['openDirectory'] })
      return res.canceled ? null : res.filePaths[0]
    })
    ipcMain.handle('pty:spawn', (_e, req: SpawnRequest) => ptys.spawn(req))
    ipcMain.on('pty:write', (_e, id: string, data: string) => ptys.write(id, data))
    ipcMain.on('pty:resize', (_e, id: string, cols: number, rows: number) => ptys.resize(id, cols, rows))
    ipcMain.on('pty:kill', (_e, id: string) => ptys.kill(id))
    ipcMain.handle('clipboard:read', () => clipboard.readText())
    ipcMain.on('clipboard:write', (_e, text: string) => clipboard.writeText(text))
    ipcMain.on('open:external', (_e, url: string) => openExternal(url))
    ipcMain.on('window:focus', () => {
      if (win?.isMinimized()) win.restore()
      win?.focus()
    })
    try {
      hooks = await startAgentHooks(app.getPath('userData'), (id, event) => emit('agent:event', id, event))
    } catch (e) {
      // Panes still work; Claude's status then falls back to watching its output.
      console.error('Could not start the agent status listener:', e)
    }
    createWindow()
  })
}
