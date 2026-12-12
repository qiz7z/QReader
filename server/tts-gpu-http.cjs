const { readJson, errorStatus } = require('./tts-security.cjs')

// Shared by the development proxy and Electron's embedded server.
async function handleGpuRequest(req, res, localTts) {
  const detect = req.url === '/api/tts/local/gpu/detect'
  const configure = req.url === '/api/tts/local/gpu'
  if (!detect && !configure) return false
  if (req.method !== 'POST') { res.writeHead(405); res.end(); return true }
  try {
    if (!localTts) throw new Error('本地语音服务不可用')
    const body = await readJson(req, 1024)
    if (detect) await localTts.detectGpu()
    else {
      const { enabled } = body
      if (typeof enabled !== 'boolean') throw new Error('enabled 必须为布尔值')
      await localTts.setGpuEnabled(enabled)
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(localTts.getStatus()))
  } catch (error) {
    res.writeHead(errorStatus(error, 400), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ message: error.message, status: localTts?.getStatus() }))
  }
  return true
}
module.exports = { handleGpuRequest }
