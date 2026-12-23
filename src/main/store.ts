import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SavedState } from '../shared/types'

export class Store {
  private file: string

  constructor(dir: string) {
    this.file = join(dir, 'state.json')
  }

  load(): SavedState | null {
    if (!existsSync(this.file)) return null
    try {
      const state = JSON.parse(readFileSync(this.file, 'utf8')) as SavedState
      if (state.version !== 1 || !Array.isArray(state.workspaces)) throw new Error('Unknown state format')
      return state
    } catch (e) {
      // Keep the unreadable file so nothing is lost when fresh state is saved.
      console.error('Could not read saved state:', e)
      renameSync(this.file, `${this.file}.${Date.now()}.bak`)
      return null
    }
  }

  save(state: SavedState): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2))
    renameSync(tmp, this.file)
  }
}
