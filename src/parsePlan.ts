/** Read the tasks out of an agent's answer, even with other text around them. */
export function parsePlan(answer: string): string[] {
  for (let start = answer.indexOf('['); start >= 0; start = answer.indexOf('[', start + 1)) {
    for (let end = answer.lastIndexOf(']'); end > start; end = answer.lastIndexOf(']', end - 1)) {
      try {
        const list: unknown = JSON.parse(answer.slice(start, end + 1))
        if (!Array.isArray(list)) continue
        const tasks = list.flatMap((t) => (typeof t?.title === 'string' && t.title.trim() ? [`${t.title.trim()}\n${typeof t.details === 'string' ? t.details.trim() : ''}`.trim()] : []))
        if (tasks.length) return tasks
      } catch {
        // Not the array yet.
      }
    }
  }
  return []
}
