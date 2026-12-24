import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findLocal, isLocal, readAddress } from '../src/address.ts'

test('reads what someone types as an address', () => {
  const cases: [string, string | null][] = [
    ['3000', 'http://localhost:3000/'], [':5173', 'http://localhost:5173/'], ['localhost:80/a b', null], ['localhost:8080/x?y=1', 'http://localhost:8080/x?y=1'],
    ['example.com', 'https://example.com/'], [' http://example.com/a ', 'http://example.com/a'], ['0.0.0.0:8000', 'http://localhost:8000/'], ['127.0.0.1:9', 'http://127.0.0.1:9/'],
    ['app.localhost:3000', 'http://app.localhost:3000/'], ['hello', null], ['', null], ['file:///C:/x', null], ['javascript:alert(1)', null], ['two words', null]
  ]
  for (const [typed, address] of cases) assert.equal(readAddress(typed), address, typed)
})

test('knows which addresses are on this PC', () => {
  for (const a of ['http://localhost:1/', 'http://127.0.0.1', 'https://[::1]:3/', 'http://x.localhost']) assert.ok(isLocal(a), a)
  for (const a of ['http://localhost.evil.com', 'https://example.com', 'ftp://localhost', 'nonsense']) assert.ok(!isLocal(a), a)
})

test('finds servers in what a terminal printed, newest first', () => {
  const text = '  Local:   http://localhost:5173/\n  Network: http://192.168.1.4:5173/\nListening on http://0.0.0.0:8000.\nsee http://localhost:5173/ (http://127.0.0.1:9/x)'
  assert.deepEqual(findLocal(text), ['http://127.0.0.1:9/x', 'http://localhost:5173/', 'http://localhost:8000/'])
})
