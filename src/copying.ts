import { api } from './api'

/** Text marked anywhere outside of terminals and text fields, which look after their own. */
export function marked(): string {
  const selection = getSelection()
  if (!selection || selection.isCollapsed) return ''
  const at = selection.anchorNode
  const place = at instanceof Element ? at : at?.parentElement
  return place?.closest('.term') ? '' : selection.toString()
}

/** Copy what is marked. False when nothing is. */
export function copyMarked(): boolean {
  const text = marked()
  if (text.trim()) api.writeClipboard(text)
  return !!text.trim()
}

const MAX_COPY = 1_000_000

/** What a program in a terminal wants to have copied (OSC 52), or null. It never gets to read the clipboard. */
export function copiedBy(data: string): string | null {
  const encoded = data.slice(data.indexOf(';') + 1)
  if (!data.includes(';') || !encoded || encoded === '?' || encoded.length > MAX_COPY) return null
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))) || null
  } catch {
    return null
  }
}
