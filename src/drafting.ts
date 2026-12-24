/**
 * How much unsent text is in a terminal after the keys in `data`. `escaped` says that the
 * key before was Esc too: agents keep the text at the first one and clear it at the second.
 */
export function drafted(count: number, data: string, escaped: boolean): number {
  // Enter sends it, and Ctrl+C and Ctrl+U clear it.
  if (/^[\r\x03\x15]$/.test(data)) return 0
  if (data === '\x1b') return escaped ? 0 : count
  if (data === '\x7f') return Math.max(0, count - 1)
  // Other shortcuts, such as Ctrl+O, and sequences, such as arrows, write nothing.
  if (/^[\x00-\x09\x0b-\x1f]$/.test(data) || (data.startsWith('\x1b') && !data.startsWith('\x1b[200~'))) return count
  return count + [...data].length
}
