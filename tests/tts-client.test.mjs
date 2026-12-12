import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ttsFetch } from '../src/services/ttsClient.ts'

test('TTS client renews a stale session once after the local server restarts', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let sessions = 0, writes = 0
  const tokens = []
  globalThis.fetch = async (url, init = {}) => {
    if (url.endsWith('/api/session')) return Response.json({ token: `session-${++sessions}` })
    writes++
    tokens.push(new Headers(init.headers).get('X-QReader-Token'))
    return writes === 1 ? new Response('{}', { status: 401 }) : Response.json({ ok: true })
  }
  const response = await ttsFetch('http://localhost:3004/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  assert.equal(response.ok, true)
  assert.equal(sessions, 2)
  assert.deepEqual(tokens, ['session-1', 'session-2'])
  await assert.rejects(ttsFetch('http://example.com/api/tts', { method: 'POST' }), /地址/)
})
