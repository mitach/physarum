import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDiff } from '../src/diff.ts'

test('edits, new, deleted, renamed and binary files are read', () => {
  const files = parseDiff(`diff --git a/a b.txt b/a b.txt
index 1..2 100644
--- a/a b.txt\t
+++ b/a b.txt\t
@@ -3,3 +3,3 @@ function x() {
 same
--- old
+++ new
\\ No newline at end of file
@@ -20 +20,2 @@
 tail
+more
diff --git a/n.txt b/n.txt
new file mode 100644
--- /dev/null
+++ b/n.txt
@@ -0,0 +1 @@
+diff --git a/x b/x
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/old/name.txt b/name.txt
similarity index 100%
rename from old/name.txt
rename to name.txt
diff --git a/p.png b/p.png
new file mode 100644
Binary files /dev/null and b/p.png differ`)
  assert.deepEqual(files.map((f) => [f.path, f.kind, f.added, f.removed, f.binary]), [
    ['a b.txt', 'changed', 2, 1, false],
    ['n.txt', 'new', 1, 0, false],
    ['gone.txt', 'deleted', 0, 1, false],
    ['name.txt', 'renamed', 0, 0, false],
    ['p.png', 'new', 0, 0, true]
  ])
  assert.equal(files[3].from, 'old/name.txt')
  assert.deepEqual(files[0].lines.map((l) => [l.type, l.text, l.line]), [
    ['hunk', 'function x() {', undefined], ['same', 'same', 3], ['del', '-- old', 4], ['add', '++ new', 4],
    ['hunk', '', undefined], ['same', 'tail', 20], ['add', 'more', 21]
  ])
  assert.deepEqual(parseDiff(''), [])
})
