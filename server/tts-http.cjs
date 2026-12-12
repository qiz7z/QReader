const { createSessionGuard, readJson, errorStatus, createConcurrencyGate } = require('./tts-security.cjs')
const { handleGpuRequest } = require('./tts-gpu-http.cjs')

/** Identical HTTP rules in the dev proxy and packaged desktop app. */
function createTtsHttpHandler({ localTTS, synthesizeAny, health = () => ({ status: 'ok' }) }) {
  const authorize = createSessionGuard()
  const gate = createConcurrencyGate(4)
  const json = (res, status, value, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
    res.end(JSON.stringify(value))
  }
  return async (req, res) => {
    if (!authorize(req, res)) return
    try {
      if (await handleGpuRequest(req, res, localTTS)) return
      if (req.url === '/api/health' && req.method === 'GET') return json(res, 200, health())
      if (req.url === '/api/tts/local/status' && req.method === 'GET') {
        return json(res, 200, localTTS?.getStatus() || { melo: false, kokoro: false, downloading: null, downloadError: null })
      }
      if (req.url === '/api/tts/local/download' && req.method === 'POST') {
        const { model } = await readJson(req, 1024)
        if (!['melo', 'kokoro'].includes(model)) throw Object.assign(new Error('无效模型名'), { statusCode: 400 })
        if (!localTTS) throw Object.assign(new Error('本地语音服务不可用'), { statusCode: 503 })
        return json(res, 200, await localTTS.downloadModel(model))
      }
      if (['/api/tts', '/api/tts/batch'].includes(req.url) && req.method === 'POST') {
        if (!gate.tryAcquire()) return json(res, 429, { message: 'TTS 请求过多，请稍后重试' }, { 'Retry-After': '2' })
        try {
          const body = await readJson(req, 1024 * 1024)
          const { voice = 'zh-CN-XiaoxiaoNeural', rate = '+0%', volume = '+0%', pitch = '+0Hz' } = body
          for (const value of [voice, rate, volume, pitch]) {
            if (typeof value !== 'string' || value.length > 128) throw Object.assign(new Error('音色或语音参数无效'), { statusCode: 400 })
          }
          let text = body.text
          if (req.url === '/api/tts/batch') {
            if (!Array.isArray(body.sentences) || !body.sentences.length || body.sentences.length > 128 || body.sentences.some(value => typeof value !== 'string')) {
              throw Object.assign(new Error('sentences 必须包含 1-128 段文本'), { statusCode: 400 })
            }
            text = body.sentences.join('\n')
          }
          if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('缺少朗读文本'), { statusCode: 400 })
          if (text.length > 20000) throw Object.assign(new Error('文本过长，请分段朗读'), { statusCode: 413 })
          const clean = text.replace(/<[^>]*>/g, ' ').trim()
          if (!clean) throw Object.assign(new Error('朗读文本为空'), { statusCode: 400 })
          const { buffer, contentType, engine } = await synthesizeAny(clean, voice, rate, volume, pitch)
          if (res.destroyed) return
          res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': buffer.length, 'X-TTS-Engine': engine, 'Cache-Control': 'no-store' })
          res.end(buffer)
        } finally { gate.release() }
        return
      }
      json(res, 404, { message: 'Not found' })
    } catch (error) {
      if (res.destroyed || res.headersSent) return
      const status = error.code === 'NO_LOCAL' ? 503 : /TTS.*(?:timeout|超时)/i.test(error.message) ? 504 : errorStatus(error)
      json(res, status, { message: error.message, code: error.code || null })
    }
  }
}
module.exports = { createTtsHttpHandler }
