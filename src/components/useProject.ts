import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { projectKey } from '../cards'
import type { Worktree } from '../types'

export interface Project {
  /** Null when the folder isn't a git repository. */
  branch: string | null
  worktrees: Worktree[]
}

async function look(cwd: string): Promise<Project> {
  const project = await api.gitProject(cwd)
  if (!project) return { branch: null, worktrees: [] }
  return { branch: project.branch ?? 'the current commit', worktrees: await api.listWorktrees(cwd).catch(() => []) }
}

/** The git state of some folders, looked up again when `key` changes or the window gets focus. */
export function useProjects(cwds: string[], key: string) {
  const [projects, setProjects] = useState<Record<string, Project>>({})
  const list = cwds.join('\n')
  const refresh = useCallback(async () => {
    const found = await Promise.all(list.split('\n').filter(Boolean).map(async (cwd) => [projectKey(cwd), await look(cwd)] as const))
    setProjects(Object.fromEntries(found))
  }, [list])
  useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh, key])
  return { projects, refresh }
}

/** `branch` is undefined until known. */
export function useProject(cwd: string, key: string) {
  const { projects, refresh } = useProjects([cwd], key)
  const project: Project | undefined = projects[projectKey(cwd)]
  return { branch: project?.branch, worktrees: project?.worktrees ?? [], refresh }
}
