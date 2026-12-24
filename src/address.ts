/** Whether an address is on this PC, such as that of a development server. */
export function isLocal(address: string): boolean {
  try {
    const { protocol, hostname } = new URL(address)
    return /^https?:$/.test(protocol) && (/^(localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0)$/.test(hostname) || hostname.endsWith('.localhost'))
  } catch {
    return false
  }
}

/** The address someone meant: a port is enough, and so is a name without http. Null when it isn't one. */
export function readAddress(typed: string): string | null {
  const text = typed.trim()
  if (!text || /\s/.test(text)) return null
  if (/^:?\d{2,5}$/.test(text)) return `http://localhost:${text.replace(':', '')}/`
  const local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0|[\w-]+\.localhost)/i.test(text)
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `${local ? 'http' : 'https'}://${text}`)
    if (!/^https?:$/.test(url.protocol) || (!url.hostname.includes('.') && !isLocal(url.href))) return null
    // Servers say they listen here, but Windows can't open it.
    if (url.hostname === '0.0.0.0') url.hostname = 'localhost'
    return url.href
  } catch {
    return null
  }
}

/** Addresses on this PC that a terminal printed, newest first. */
export function findLocal(text: string): string[] {
  const found = [...text.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w-]+\.localhost)(?::\d+)?[^\s"'<>)\]]*/gi)]
  return [...new Set(found.toReversed().map((m) => readAddress(m[0].replace(/[.,;:]+$/, ''))).filter((a) => a !== null))]
}
