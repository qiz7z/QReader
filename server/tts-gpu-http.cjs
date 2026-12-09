// Shared by the development proxy and Electron's embedded server.
async function handleGpuRequest(req, res, localTts) {
  const detect = req.url === '/api/tts/local/gpu/detect'
  const configure = req.url === '/api/tts/local/gpu'
  if (!detect && !configure) return false
  if (req.method !== 'POST') { res.writeHead(405); res.end(); return true }
  try {
    if (!localTts) throw new Error('本地语音服务不可用')
    let body = ''
    for await (const chunk of req) {
      body += chunk.toString()
      if (body.length > 1024) throw new Error('请求过大')
    }
    if (detect) await localTts.detectGpu()
    else {
      const { enabled } = JSON.parse(body)
      if (typeof enabled !== 'boolean') throw new Error('enabled 必须为布尔值')
      await localTts.setGpuEnabled(enabled)
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(localTts.getStatus()))
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ message: error.message, status: localTts?.getStatus() }))
  }
  return true
}
module.exports = { handleGpuRequest }
