import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

const api: Api = {
  homeDir: process.env.USERPROFILE || process.env.HOME || '',
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.send('state:save', state),
  pickFolder: (current) => ipcRenderer.invoke('dialog:folder', current),
  spawn: (req) => ipcRenderer.invoke('pty:spawn', req),
  write: (id, data) => ipcRenderer.send('pty:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  kill: (id) => ipcRenderer.send('pty:kill', id),
  onData: (cb) => void ipcRenderer.on('pty:data', (_e, id, data) => cb(id, data)),
  onExit: (cb) => void ipcRenderer.on('pty:exit', (_e, id, code) => cb(id, code)),
  onAgentEvent: (cb) => void ipcRenderer.on('agent:event', (_e, id, event) => cb(id, event)),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.send('clipboard:write', text),
  openExternal: (url) => ipcRenderer.send('open:external', url),
  focusWindow: () => ipcRenderer.send('window:focus')
}

contextBridge.exposeInMainWorld('api', api)
