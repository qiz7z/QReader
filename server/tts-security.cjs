const { randomBytes, timingSafeEqual } = require('node:crypto')
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const DEFAULT_UI_ORIGINS = [
  'http://localhost:5173', 'http://127.0.0.1:5173',
  'http://localhost:9527', 'http://127.0.0.1:9527',
]

function allowedOrigins() {
  return new Set([
    ...DEFAULT_UI_ORIGINS,
    ...(process.env.QR_TTS_ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean),
  ])
}

function isAllowedOrigin(origin) {
  if (!origin) return true
  return allowedOrigins().has(origin)
}

function isAllowedHost(host) {
  if (!host) return false
  try {
    const url = new URL(`http://${host}`)
    return LOOPBACK_HOSTS.has(url.hostname) && url.port === '3004' && !url.username && !url.password
  } catch { return false }
}

function applyCors(req, res) {
  const origin = req.headers.origin
  if (!isAllowedHost(req.headers.host) || !isAllowedOrigin(origin)) return false
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-QReader-Token')
  res.setHeader('Access-Control-Expose-Headers', 'X-TTS-Engine')
  res.setHeader('Access-Control-Max-Age', '300')
  return true
}

function rejectOrigin(res) {
  res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify({ error: '不允许的请求来源' }))
}

async function readBody(req, maxBytes) {
  const declaredLength = Number(req.headers['content-length'])
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    req.resume()
    throw Object.assign(new Error('请求体过大'), { statusCode: 413 })
  }
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    const finish = (error) => {
      clearTimeout(timer)
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      req.off('aborted', onAborted)
      if (error) { req.resume(); reject(error) }
      else resolve(Buffer.concat(chunks).toString('utf8'))
    }
    const onData = chunk => {
      total += chunk.length
      if (total > maxBytes) finish(Object.assign(new Error('请求体过大'), { statusCode: 413 }))
      else chunks.push(chunk)
    }
    const onEnd = () => finish()
    const onError = error => finish(error)
    const onAborted = () => finish(Object.assign(new Error('请求已取消'), { statusCode: 400 }))
    const timer = setTimeout(() => finish(Object.assign(new Error('读取请求超时'), { statusCode: 408 })), 10000)
    req.on('data', onData).once('end', onEnd).once('error', onError).once('aborted', onAborted)
  })
}

async function readJson(req, maxBytes) {
  const body = await readBody(req, maxBytes)
  try {
    const value = JSON.parse(body)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch {
    throw Object.assign(new Error('请求 JSON 无效'), { statusCode: 400 })
  }
}

/** Token never leaves process memory except to an explicitly allowed local UI. */
function createSessionGuard() {
  const token = randomBytes(32).toString('hex')
  return (req, res) => {
    if (!applyCors(req, res)) { rejectOrigin(res); return false }
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return false }
    if (req.url === '/api/session' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ token }))
      return false
    }
    if (req.method === 'POST') {
      const supplied = Buffer.from(String(req.headers['x-qreader-token'] || ''))
      const expected = Buffer.from(token)
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ error: '本地语音会话已失效，请重试' }))
        return false
      }
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        res.writeHead(415, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: '需要 JSON 请求' }))
        return false
      }
    }
    return true
  }
}

function errorStatus(error, fallback = 500) {
  return Number.isInteger(error?.statusCode) ? error.statusCode : fallback
}

function createConcurrencyGate(limit) {
  let active = 0
  return {
    tryAcquire() {
      if (active >= limit) return false
      active++
      return true
    },
    release() { active = Math.max(0, active - 1) },
    active() { return active },
  }
}

module.exports = { applyCors, rejectOrigin, readBody, readJson, errorStatus, createConcurrencyGate, isAllowedOrigin, isAllowedHost, createSessionGuard }
