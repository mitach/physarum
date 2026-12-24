export type Token = [kind: '' | 'word' | 'text' | 'number' | 'note' | 'call', text: string]

const WORDS = new Set(
  ('abstract and as async await break case catch class const continue crate def default del delete do elif else enum export extends extern False false final finally fn for from func function global go if impl implements import in instanceof interface is lambda let loop match mod move mut namespace new nil None not null or package pass private protected pub public raise readonly ref return self Self static struct super switch template this throw trait True true try type typeof undefined union unless unsafe use using var virtual void where while with yield').split(' ')
)
/** Strings, comments, numbers and names, in most languages. */
const PARTS = /(\/\/.*|\/\*.*?(?:\*\/|$)|<!--.*?(?:-->|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|\b(\d[\w.]*)|([A-Za-z_$][\w$]*)(?=(\s*\()?)/g
const HASH = /(^|\s)#(?!\[|!|include|define|if|end|else|pragma)\s.*/
/** Languages in which # begins a comment. */
const HASH_FILES = /\.(py|rb|sh|ya?ml|toml|ps1|pl|r|ex|exs|conf|ini|tf)$|(^|\/)(Dockerfile|Makefile|\.gitignore|\.env[\w.]*)$/i
const PLAIN = /\.(md|txt|csv|svg|lock|log)$/i

/** Split a line of code by what it is. Knows lines, not files, so a comment over several lines isn't found. */
export function highlight(line: string, path: string): Token[] {
  // Very long lines are generated, and nobody reads those.
  if (PLAIN.test(path) || line.length > 500) return [['', line]]
  const tokens: Token[] = []
  const add = (kind: Token[0], text: string) => {
    const last = tokens.at(-1)
    if (last?.[0] === kind) last[1] += text
    else if (text) tokens.push([kind, text])
  }
  let code = line
  let note = ''
  const hash = HASH_FILES.test(path) && HASH.exec(line)
  if (hash) {
    // One inside a string isn't a comment. An even number of quotes before it means it is outside.
    const before = line.slice(0, hash.index)
    if ((before.match(/["']/g)?.length ?? 0) % 2 === 0) {
      code = before
      note = line.slice(hash.index)
    }
  }
  let at = 0
  for (const m of code.matchAll(PARTS)) {
    add('', code.slice(at, m.index))
    const [all, comment, text, number, name, call] = m
    add(comment ? 'note' : text ? 'text' : number ? 'number' : WORDS.has(name) ? 'word' : call ? 'call' : '', all)
    at = m.index + all.length
  }
  add('', code.slice(at))
  add('note', note)
  return tokens
}
