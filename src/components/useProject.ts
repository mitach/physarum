import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { Worktree } from '../types'

/** A folder's branch and worktrees, looked up again when `key` changes or the window gets focus. */
export function useProject(cwd: string, key: string) {
  /** Null when the folder isn't a git repository, undefined until known. */
  const [branch, setBranch] = useState<string | null | undefined>(undefined)
  const [worktrees, setWorktrees] = useState<Worktree[]>([])
  const refresh = useCallback(async () => {
    const project = await api.gitProject(cwd)
    setBranch(project ? (project.branch ?? 'the current commit') : null)
    setWorktrees(project ? await api.listWorktrees(cwd).catch(() => []) : [])
  }, [cwd])
  useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh, key])
  return { branch, worktrees, refresh }
}
