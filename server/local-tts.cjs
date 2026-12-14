/**
 * 本地离线神经 TTS 引擎（sherpa-onnx）
 *
 * 三层朗读架构的第 2 层：
 *   1. Edge TTS（在线，音质最好）—— 见 http-server.js / main.cjs
 *   2. 本地离线（MeloTTS / Kokoro）—— 本模块
 *   3. 系统语音（Web Speech API）—— 浏览器/移动端内置
 *
 * 模型目录（首次使用按需下载，不打包进安装包）：
 *   Windows: %APPDATA%/QReader/tts-models/{melo,kokoro}/
 *   其他:    ~/.config/QReader/tts-models/{melo,kokoro}/
 *   Electron 会通过 QR_TTS_MODELS_DIR 环境变量指向 userData 目录。
 */

const path = require('path')
const fs = require('fs')
const os = require('os')
const { createHash } = require('crypto')
const { spawn } = require('child_process')
const { createGpuTts } = require('./gpu-tts.cjs')
const { kokoroLexicon, prepareKokoroText } = require('./kokoro-lexicon.cjs')

// ---------- 模型目录 ----------

function modelsRoot() {
  if (process.env.QR_TTS_MODELS_DIR) return process.env.QR_TTS_MODELS_DIR
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'QReader', 'tts-models')
  }
  return path.join(os.homedir(), '.config', 'QReader', 'tts-models')
}
const gpu = createGpuTts(modelsRoot)

const MODEL_SPECS = {
  melo: {
    dir: 'vits-melo-tts-zh_en',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-zh_en.tar.bz2',
    sizeMB: 170,
    engine: 'vits',
    valid: (dir) => {
      try {
        return fs.statSync(path.join(dir, 'model.onnx')).size > 50 * 1024 * 1024
          && fs.existsSync(path.join(dir, 'lexicon.txt'))
          && fs.existsSync(path.join(dir, 'tokens.txt'))
      } catch { return false }
    },
  },
  kokoro: {
    dir: 'kokoro-multi-lang-v1_1',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2',
    sizeMB: 365,
    engine: 'kokoro',
    valid: (dir) => {
      try {
        return fs.statSync(path.join(dir, 'model.onnx')).size > 50 * 1024 * 1024
          && fs.existsSync(path.join(dir, 'voices.bin'))
          && fs.existsSync(path.join(dir, 'tokens.txt'))
      } catch { return false }
    },
  },
}

// 语音面板展示的 Kokoro 推荐音色（全部 100 个见试听页，用户可指定编号调整此列表）
const KOKORO_RECOMMENDED_SIDS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]

// ---------- 状态 ----------

const state = {
  engines: new Map(),   // key: 'melo' | 'kokoro' -> OfflineTts 实例（懒加载后常驻）
  downloading: null,    // 'melo' | 'kokoro' | null
  downloadError: null,
  downloadProgress: null,
}

function updateDownloadedBytes() {
  const progress = state.downloadProgress
  if (!state.downloading || !progress || !['connecting', 'downloading'].includes(progress.phase)) return
  try {
    progress.receivedBytes = fs.statSync(path.join(modelsRoot(), `${state.downloading}.download.tar.bz2`)).size
    if (progress.receivedBytes > 0) progress.phase = 'downloading'
  } catch { /* curl has not created the file yet */ }
}

function modelDir(name) {
  const spec = MODEL_SPECS[name]
  if (!spec) return null
  return path.join(modelsRoot(), spec.dir)
}

function isInstalled(name) {
  const spec = MODEL_SPECS[name]
  if (!spec) return false
  const dir = modelDir(name)
  return dir ? spec.valid(dir) : false
}

function getStatus() {
  updateDownloadedBytes()
  return {
    melo: isInstalled('melo'),
    kokoro: isInstalled('kokoro'),
    downloading: state.downloading,
    downloadError: state.downloadError,
    downloadProgress: state.downloadProgress ? { ...state.downloadProgress } : null,
    provider: gpu.status().enabled ? 'cuda' : 'cpu',
    requestedProvider: process.env.QR_TTS_PROVIDER || 'cpu',
    threads: inferenceThreads(),
    gpu: gpu.status(),
    modelsRoot: modelsRoot(),
  }
}

function inferenceThreads() {
  const requested = Number(process.env.QR_TTS_THREADS)
  if (Number.isFinite(requested) && requested >= 1) return Math.min(12, Math.floor(requested))
  // Default to a small CPU budget, even on high-core developer machines.
  return Math.max(1, Math.min(2, Math.floor(os.cpus().length / 4) || 1))
}

// ---------- 懒加载 ----------

let sherpaMod = null
function getSherpa() {
  if (!sherpaMod) {
    try {
      sherpaMod = require('sherpa-onnx-node')
    } catch (e) {
      throw new Error('sherpa-onnx-node 未安装: ' + e.message)
    }
  }
  return sherpaMod
}

function ensureLoaded(name) {
  if (!MODEL_SPECS[name]) throw new Error(`未知模型: ${name}`)
  if (state.engines.has(name)) return state.engines.get(name)
  if (!isInstalled(name)) throw new Error(`本地语音包 ${name} 未安装`)

  const sherpa = getSherpa()
  const dir = modelDir(name)
  const spec = MODEL_SPECS[name]

  const modelConfig = spec.engine === 'kokoro'
    ? { kokoro: {
        model: path.join(dir, 'model.onnx'),
        voices: path.join(dir, 'voices.bin'),
        tokens: path.join(dir, 'tokens.txt'),
        dictDir: path.join(dir, 'dict'),
        lexicon: kokoroLexicon(dir),
      } }
    : { vits: {
        model: path.join(dir, 'model.onnx'),
        lexicon: path.join(dir, 'lexicon.txt'),
        dictDir: path.join(dir, 'dict'),
        tokens: path.join(dir, 'tokens.txt'),
      } }

  const t0 = Date.now()
  const requestedProvider = String(process.env.QR_TTS_PROVIDER || 'cpu').toLowerCase()
  if (requestedProvider !== 'cpu') console.warn(`[LocalTTS] 当前内置运行库仅支持 CPU，未启用 ${requestedProvider}`)
  // sherpa-onnx reads execution settings from model, not the top-level config.
  // Top-level numThreads/provider are silently ignored by its native binding.
  const config = { model: { ...modelConfig, numThreads: inferenceThreads(), debug: 0, provider: 'cpu' } }
  const tts = new sherpa.OfflineTts(config)
  // 首次加载 2-3 秒，之后常驻内存（Melo ~250MB / Kokoro ~500MB）
  state.engines.set(name, tts)
  console.log(`[LocalTTS] ${name} 模型加载完成 ${Date.now() - t0}ms`)
  return tts
}

// ---------- 数字转中文（朗读预处理） ----------

function intToCn(n) {
  const D = '零一二三四五六七八九', U = ['', '十', '百', '千'], S = ['', '万', '亿']
  if (n === 0) return '零'
  let out = '', secIdx = 0, needZero = false, n0 = n
  while (n0 > 0) {
    const part = n0 % 10000
    n0 = Math.floor(n0 / 10000)
    if (part === 0) { secIdx++; continue }
    let str = '', zero = false
    for (let i = 3; i >= 0; i--) {
      const v = Math.floor(part / Math.pow(10, i)) % 10
      if (v === 0) { if (str) zero = true }
      else {
        if (zero && str) str += '零'
        if (i === 1 && v === 1 && part < 20) str += '十'
        else str += D[v] + U[i]
        zero = false
      }
    }
    out = str + S[secIdx] + (needZero ? '零' : '') + out
    needZero = part < 1000
    secIdx++
  }
  return out
}

function normalizeNumbers(text) {
  const DIGITS = '零一二三四五六七八九'
  const perDigit = (s) => s.split('').map(d => DIGITS[+d]).join('')
  return text
    .replace(/([12]\d{3})年/g, (_, y) => perDigit(y) + '年')            // 年份逐位读
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => intToCn(+a) + '点' + perDigit(b)) // 小数
    .replace(/\d+/g, (m) => intToCn(+m))
    .replace(/([A-Za-z]+)-(\d+)/g, '$1-$2')                             // 保留编号格式
}

// ---------- WAV 打包 ----------

function samplesToWav(samples, sampleRate) {
  const n = samples.length
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  }
  return buf
}

// ---------- 合成 ----------

/**
 * 合成一段文本为 WAV Buffer。
 * @param {string} voiceId 'local:melo' | 'local:kokoro:<sid>'
 * @param {string} text    待读文本
 * @param {string} rate    Edge 风格语速字符串（'+0%' / '+30%' / '-20%'）
 *
 * 单个模型实例串行推理，使用模型内线程并行加速。
 * 成功音频使用有容量上限的内存缓存；停止/重播无需重新推理。
 */
let synthChain = Promise.resolve()
const synthRequests = new Map()
const synthCache = new Map()
const SYNTH_CACHE_BYTES = 64 * 1024 * 1024
const SYNTH_CACHE_ENTRIES = 256
let synthCacheBytes = 0

async function synthesize(voiceId, text, rate = '+0%') {
  const m = /^local:(melo|kokoro)(?::(\d+))?$/.exec(voiceId || '')
  if (!m) throw new Error(`无效的本地音色 ID: ${voiceId}`)
  const name = m[1]
  const sid = name === 'kokoro' ? (m[2] !== undefined ? +m[2] : 0) : 0
  const pct = parseFloat(rate) || 0
  const speed = Math.max(0.5, Math.min(2, 1 + pct / 100))
  const clean = normalizeNumbers(text.replace(/<[^>]*>/g, ' ').trim())
  if (!clean) throw new Error('文本内容为空')
  const key = createHash('sha256').update(JSON.stringify([modelsRoot(), name, sid, speed, clean])).digest('hex')
  const cached = synthCache.get(key)
  if (cached) {
    synthCache.delete(key)
    synthCache.set(key, cached)
    return cached
  }
  if (synthRequests.has(key)) return synthRequests.get(key)
  const run = async () => {
    const request = { text: name === 'kokoro' ? prepareKokoroText(clean, modelDir(name)) : clean, sid, speed }
    let audio
    if (gpu.status().enabled) {
      try { audio = await gpu.generate({ name, ...request }) }
      catch (error) { console.warn(`[LocalTTS] GPU 失败，回退 CPU: ${error.message}`) }
    }
    if (!audio) {
      const tts = ensureLoaded(name)
      audio = typeof tts.generateAsync === 'function'
        ? await tts.generateAsync(request)
        : tts.generate(request)
    }
    if (!audio || audio.samples.length < 100) throw new Error('本地合成无音频输出')
    const buffer = samplesToWav(audio.samples, audio.sampleRate)
    if (buffer.length <= SYNTH_CACHE_BYTES) {
      while (synthCache.size && (synthCacheBytes + buffer.length > SYNTH_CACHE_BYTES || synthCache.size >= SYNTH_CACHE_ENTRIES)) {
        const oldest = synthCache.keys().next().value
        synthCacheBytes -= synthCache.get(oldest).length
        synthCache.delete(oldest)
      }
      synthCache.set(key, buffer)
      synthCacheBytes += buffer.length
    }
    return buffer
  }
  const p = synthChain.then(run, run)
  // 链上吞掉错误，避免一条失败堵死后续
  synthChain = p.then(() => undefined, () => undefined)
  synthRequests.set(key, p)
  try { return await p }
  finally { synthRequests.delete(key) }
}

// ---------- 模型下载（curl + 系统 tar，跟随系统代理） ----------

function detectSystemProxy() {
  if (process.platform !== 'win32') return process.env.HTTPS_PROXY || process.env.HTTP_PROXY || ''
  try {
    const { execSync } = require('child_process')
    const out = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable', { encoding: 'utf8' })
    if (!/0x1/i.test(out)) return process.env.HTTPS_PROXY || process.env.HTTP_PROXY || ''
    const so = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer', { encoding: 'utf8' })
    const m = so.match(/REG_SZ\s+(.+)/)
    if (m) {
      let p = m[1].trim()
      if (p && !p.startsWith('http')) p = 'http://' + p
      return p
    }
  } catch {}
  return process.env.HTTPS_PROXY || process.env.HTTP_PROXY || ''
}

async function downloadModel(name) {
  const spec = MODEL_SPECS[name]
  if (!spec) throw new Error(`未知模型: ${name}`)
  if (state.downloading) throw new Error('已有下载任务进行中')
  if (isInstalled(name)) return { already: true }

  const root = modelsRoot()
  fs.mkdirSync(root, { recursive: true })
  state.downloading = name
  state.downloadError = null
  state.downloadProgress = { phase: 'connecting', receivedBytes: 0, totalBytes: null }

  // 后台执行，通过 getStatus() 轮询结果
  ;(async () => {
    const tmpTar = path.join(root, `${name}.download.tar.bz2`)
    try {
      // A leftover partial archive must not count towards this new transfer.
      fs.rmSync(tmpTar, { force: true })
      const proxy = detectSystemProxy()
      const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl'
      const args = ['-L', '--fail', '--silent', '--show-error', '--dump-header', '-', '--connect-timeout', '20', '-o', tmpTar, spec.url]
      if (proxy) args.push('-x', proxy)
      console.log(`[LocalTTS] 开始下载 ${name}（约 ${spec.sizeMB}MB）${proxy ? ' via ' + proxy : ''}`)
      let headers = ''
      await runProc(curlBin, args, null, 600000, chunk => {
        headers += chunk.toString()
        let boundary
        while ((boundary = headers.indexOf('\r\n\r\n')) !== -1) {
          const block = headers.slice(0, boundary)
          headers = headers.slice(boundary + 4)
          // Follow redirects, but only use the final successful response's
          // byte length. Estimated model sizes are never progress totals.
          if (!/^HTTP\/\S+\s+2\d\d\b/i.test(block)) continue
          const length = Number(block.match(/^content-length:\s*(\d+)\s*$/im)?.[1])
          state.downloadProgress.totalBytes = Number.isSafeInteger(length) && length > 0 ? length : null
          state.downloadProgress.phase = 'downloading'
        }
      })

      updateDownloadedBytes()
      state.downloadProgress.phase = 'extracting'
      console.log(`[LocalTTS] 解压 ${name}...`)
      const tmpDir = path.join(root, `.extract-${name}`)
      fs.rmSync(tmpDir, { recursive: true, force: true })
      fs.mkdirSync(tmpDir, { recursive: true })
      await runProc('tar', ['-xjf', tmpTar, '-C', tmpDir], root, 300000)

      const extractedDir = path.join(tmpDir, spec.dir)
      if (!fs.existsSync(extractedDir) || !spec.valid(extractedDir)) {
        throw new Error('解压后模型文件校验失败')
      }
      const finalDir = modelDir(name)
      fs.rmSync(finalDir, { recursive: true, force: true })
      fs.renameSync(extractedDir, finalDir)
      fs.rmSync(tmpDir, { recursive: true, force: true })
      fs.rmSync(tmpTar, { force: true })
      state.downloadProgress.phase = 'complete'
      console.log(`[LocalTTS] ${name} 安装完成 → ${finalDir}`)
    } catch (e) {
      state.downloadError = `${name}: ${e.message}`
      state.downloadProgress.phase = 'error'
      console.error('[LocalTTS] 下载失败:', e.message)
      try { fs.rmSync(tmpTar, { force: true }) } catch {}
    } finally {
      state.downloading = null
    }
  })()

  return { started: true }
}

function runProc(bin, args, cwd, timeoutMs, onStdout) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd: cwd || undefined, shell: false, windowsHide: true })
    let errOut = ''
    const timer = setTimeout(() => { p.kill(); reject(new Error(`${bin} 超时`)) }, timeoutMs)
    p.stdout?.on('data', d => { onStdout?.(d) })
    p.stderr?.on('data', d => { errOut = (errOut + d).slice(-1000) })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`${bin} 退出码 ${code}: ${errOut.slice(-300)}`))
    })
    p.on('error', (e) => { clearTimeout(timer); reject(e) })
  })
}

module.exports = {
  detectGpu: gpu.detect,
  setGpuEnabled: gpu.setEnabled,
  stopGpu: gpu.stop,
  modelsRoot,
  getStatus,
  synthesize,
  downloadModel,
  KOKORO_RECOMMENDED_SIDS,
  normalizeNumbers,
}
