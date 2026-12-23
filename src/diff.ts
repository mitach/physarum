export interface DiffLine {
  type: 'hunk' | 'add' | 'del' | 'same'
  text: string
  /** Where the line is now, or where it was if it was removed. */
  line?: number
}

export interface FileDiff {
  path: string
  /** Its old path, when it was renamed. */
  from?: string
  kind: 'new' | 'deleted' | 'renamed' | 'changed'
  added: number
  removed: number
  binary: boolean
  lines: DiffLine[]
}

/** Git quotes paths that contain quotes or control characters. */
const unquote = (path: string) => (path.startsWith('"') ? path.slice(1, -1).replace(/\\(["\\])/g, '$1') : path)
const strip = (path: string) => unquote(path.replace(/\t$/, '')).replace(/^[ab]\//, '')

/** Read git's unified diff. */
export function parseDiff(patch: string): FileDiff[] {
  const files: FileDiff[] = []
  let file: FileDiff | undefined
  let oldLine = 0
  let newLine = 0
  let inHunk = false
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      // Both halves name the same file here; renames and edits say more below.
      const names = line.slice('diff --git '.length)
      file = { path: strip(names.slice(0, (names.length - 1) / 2)), kind: 'changed', added: 0, removed: 0, binary: false, lines: [] }
      files.push(file)
      inHunk = false
      continue
    }
    if (!file) continue
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/.exec(line)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      inHunk = true
      file.lines.push({ type: 'hunk', text: hunk[3] })
    } else if (!inHunk) {
      if (line.startsWith('new file')) file.kind = 'new'
      else if (line.startsWith('deleted file')) file.kind = 'deleted'
      else if (line.startsWith('rename from ')) Object.assign(file, { kind: 'renamed', from: unquote(line.slice('rename from '.length)) })
      else if (line.startsWith('rename to ')) file.path = unquote(line.slice('rename to '.length))
      else if (line.startsWith('+++ ') && line !== '+++ /dev/null') file.path = strip(line.slice(4))
      else if (line.startsWith('Binary files ')) file.binary = true
    } else if (line[0] === '+') {
      file.added++
      file.lines.push({ type: 'add', text: line.slice(1), line: newLine++ })
    } else if (line[0] === '-') {
      file.removed++
      file.lines.push({ type: 'del', text: line.slice(1), line: oldLine++ })
    } else if (line[0] === ' ') {
      oldLine++
      file.lines.push({ type: 'same', text: line.slice(1), line: newLine++ })
    }
  }
  return files
}
