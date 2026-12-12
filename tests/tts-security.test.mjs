import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createSessionGuard, readJson, errorStatus, createConcurrencyGate } = require('../server/tts-security.cjs')
const { createTtsHttpHandler } = require('../server/tts-http.cjs')

test('local TTS rejects foreign origins and hosts, requires a session token, and bounds request bytes', async t => {
  const authorize = createSessionGuard()
  let effects = 0
  const server = http.createServer(async (req, res) => {
    if (!authorize(req, res)) return
    try {
      const body = await readJson(req, 32)
      effects++
      res.end(JSON.stringify(body))
    } catch (error) { res.writeHead(errorStatus(error)); res.end(error.message) }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = `http://127.0.0.1:${server.address().port}`
  const request = (path, options = {}) => new Promise((resolve, reject) => {
    const req = http.request(url + path, { method: options.method || 'POST', headers: {
      Host: 'localhost:3004', Origin: 'http://localhost:5173', 'Content-Type': 'application/json', ...options.headers,
    } }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', chunk => { body += chunk }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    })
    req.on('error', reject)
    for (const chunk of options.chunks || ['{}']) req.write(chunk)
    req.end()
  })
  assert.equal((await request('/api/session', { method: 'GET', chunks: [], headers: { Origin: 'https://example.com' } })).status, 403)
  assert.equal((await request('/api/session', { method: 'GET', chunks: [], headers: { Host: 'attacker.example:3004' } })).status, 403)
  assert.equal((await request('/api/session', { method: 'GET', chunks: [], headers: { Origin: 'null' } })).status, 403)
  const session = await request('/api/session', { method: 'GET', chunks: [] })
  assert.equal(session.headers['access-control-allow-origin'], 'http://localhost:5173')
  assert.equal(session.headers['cache-control'], 'no-store')
  const token = JSON.parse(session.body).token
  assert.equal((await request('/api/tts')).status, 401)
  assert.equal((await request('/api/tts', { headers: { 'X-QReader-Token': 'wrong' } })).status, 401)
  const headers = { 'X-QReader-Token': token }
  assert.equal((await request('/api/tts', { headers, chunks: ['{"text":"你好"}'] })).status, 200)
  assert.equal((await request('/api/tts', { headers, chunks: ['{'] })).status, 400)
  assert.equal((await request('/api/tts', { headers, chunks: ['null'] })).status, 400)
  assert.equal((await request('/api/tts', { headers, chunks: ['你'.repeat(11)] })).status, 413, 'size is measured in bytes, including chunked bodies')
  assert.equal((await request('/api/tts', { headers: { ...headers, 'Content-Length': '100' }, chunks: [' '.repeat(100)] })).status, 413)
  assert.equal(effects, 1, 'rejected requests never reach synthesis')
})

test('bounded TTS concurrency refuses overflow and can be reused after completion', () => {
  const gate = createConcurrencyGate(4)
  for (let i = 0; i < 4; i++) assert.equal(gate.tryAcquire(), true)
  assert.equal(gate.tryAcquire(), false)
  gate.release()
  assert.equal(gate.tryAcquire(), true)
  for (let i = 0; i < 5; i++) gate.release()
  assert.equal(gate.active(), 0)
})

test('shared desktop/dev endpoints reject oversized controls and synthesis overflow before doing work', async t => {
  let effects = 0
  const jobs = []
  const server = http.createServer(createTtsHttpHandler({
    localTTS: { getStatus: () => ({}), downloadModel() { effects++; return {} }, detectGpu() { effects++ }, setGpuEnabled() { effects++ } },
    synthesizeAny: () => new Promise(resolve => { effects++; jobs.push(() => resolve({ buffer: Buffer.from('audio'), contentType: 'audio/wav', engine: 'local' })) }),
  }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { jobs.forEach(finish => finish()); server.closeAllConnections(); server.close() })
  const base = `http://127.0.0.1:${server.address().port}`
  let token = ''
  const request = (path, body) => new Promise((resolve, reject) => {
    const req = http.request(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { Host: 'localhost:3004', Origin: 'http://localhost:5173', 'Content-Type': 'application/json', 'X-QReader-Token': token } }, res => {
      let data = ''
      res.setEncoding('utf8').on('data', chunk => { data += chunk }).on('end', () => resolve({ status: res.statusCode, body: data }))
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
  token = JSON.parse((await request('/api/session')).body).token
  assert.equal((await request('/api/tts/local/download', { model: 'melo', padding: 'x'.repeat(2000) })).status, 413)
  assert.equal((await request('/api/tts/local/gpu', { enabled: true, padding: 'x'.repeat(2000) })).status, 413)
  assert.equal((await request('/api/tts', { text: 'x'.repeat(20001) })).status, 413)
  assert.equal((await request('/api/tts/batch', { sentences: Array(129).fill('text') })).status, 400)
  assert.equal((await request('/api/tts', { text: 'hello', voice: 123 })).status, 400)
  assert.equal(effects, 0)
  const pending = Array.from({ length: 4 }, () => request('/api/tts', { text: 'hello', voice: 'local:melo' }))
  const deadline = Date.now() + 3000
  while (jobs.length < 4 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(jobs.length, 4)
  assert.equal((await request('/api/tts', { text: 'overflow' })).status, 429)
  jobs.forEach(finish => finish())
  assert.deepEqual((await Promise.all(pending)).map(result => result.status), [200, 200, 200, 200])
  assert.equal(effects, 4)
})
