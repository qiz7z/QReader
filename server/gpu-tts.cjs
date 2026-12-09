const fs = require('fs')
const path = require('path')
const { fork, execFile } = require('child_process')

function createGpuTts(modelsRoot) {
  let worker = null
  let sequence = 0
  let generation = 0
  let idleTimer = null
  let capability = null
  const pending = new Map()
  const state = { checked: false, available: false, enabled: false, phase: 'off', device: '', reason: '点击检测，确认显卡与加速组件是否可用。' }
  const status = () => ({ ...state })

  function stop(reason = 'GPU 已关闭，使用省资源 CPU。') {
    generation++
    clearTimeout(idleTimer)
    idleTimer = null
    const old = worker
    worker = null
    state.enabled = false
    state.phase = 'off'
    state.reason = reason
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(reason)) }
    pending.clear()
    old?.kill()
  }

  function scheduleRelease() {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => stop('空闲 30 秒，已自动关闭 GPU 并释放显存。'), 30000)
    idleTimer.unref?.()
  }

  async function detect() {
    if (state.enabled || state.phase === 'starting') return status()
    state.checked = true
    capability = null
    state.available = false
    state.device = ''
    if (process.platform !== 'win32' || process.arch !== 'x64') {
      state.reason = '当前 GPU 加速组件支持 Windows x64 的 NVIDIA 显卡。'
      return status()
    }
    try {
      const output = await new Promise((resolve, reject) => execFile('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: 5000, windowsHide: true, maxBuffer: 16384 }, (err, stdout) => err ? reject(err) : resolve(stdout)))
      const line = String(output).trim().split(/\r?\n/)[0]
      const [name, memory] = line.split(',').map(s => s.trim())
      state.device = name || ''
      if (!name || !Number.isFinite(Number(memory)) || Number(memory) < 2048) throw new Error('未检测到至少 2 GB 显存的 NVIDIA 显卡。')
      const root = path.join(modelsRoot(), 'gpu-runtime')
      const config = JSON.parse(fs.readFileSync(path.join(root, 'runtime.json'), 'utf8'))
      const addon = path.join(root, 'sherpa-onnx.node')
      const dllPaths = config.dllPaths
      if (config.version !== '2.0.1' || !Array.isArray(dllPaths) || !dllPaths.length || dllPaths.some(p => typeof p !== 'string' || !path.isAbsolute(p))) throw new Error('加速组件配置不完整。')
      for (const file of ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'sherpa-onnx-cxx-api.dll', 'onnxruntime.dll', 'onnxruntime_providers_cuda.dll', 'onnxruntime_providers_shared.dll']) fs.accessSync(path.join(root, file))
      for (const file of ['cublas64_13.dll', 'cublasLt64_13.dll', 'cudart64_13.dll', 'cudnn64_9.dll']) {
        if (!dllPaths.some(dir => fs.existsSync(path.join(dir, file)))) throw new Error('缺少 CUDA 13 / cuDNN 9 依赖。')
      }
      capability = { root, addon, dllPaths }
      state.available = true
      state.reason = '环境可用。开启后会使用显存与更多电量，首次准备可能需要约 20 秒。'
    } catch (error) {
      state.reason = state.device ? '检测到显卡，但加速组件未就绪；继续使用 CPU。' : '未检测到可用的 NVIDIA 显卡；继续使用 CPU。'
    }
    return status()
  }

  function request(data, timeout = 90000) {
    return new Promise((resolve, reject) => {
      if (!worker?.connected) return reject(new Error('GPU 进程未连接'))
      const target = worker
      const id = ++sequence
      const timer = setTimeout(() => {
        if (worker === target) stop('GPU 请求超时，已关闭加速并回到 CPU。')
      }, timeout)
      pending.set(id, { resolve, reject, timer })
      target.send({ ...data, id }, error => {
        if (error && pending.has(id)) { clearTimeout(timer); pending.delete(id); reject(error) }
      })
    })
  }

  async function setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('enabled 必须为布尔值')
    if (!enabled) { stop(); return status() }
    if (state.enabled) return status()
    if (state.phase === 'starting') throw new Error('GPU 正在准备，请稍候或关闭')
    if (!capability) await detect()
    if (!capability) throw new Error(state.reason)
    if (!fs.existsSync(path.join(modelsRoot(), 'vits-melo-tts-zh_en', 'model.onnx')) && !fs.existsSync(path.join(modelsRoot(), 'kokoro-multi-lang-v1_1', 'model.onnx'))) throw new Error('请先安装一个离线音色，再开启 GPU。')
    const gen = ++generation
    state.phase = 'starting'
    state.reason = '正在准备 GPU，首次启动可能需要约 20 秒。'
    try {
      const child = fork(path.join(__dirname, 'gpu-tts-worker.cjs'), [], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', QR_GPU_ADDON: capability.addon, QR_TTS_MODELS_DIR: modelsRoot(), PATH: [capability.root, ...capability.dllPaths, process.env.PATH || ''].join(path.delimiter) },
        serialization: 'advanced', windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      })
      worker = child
      let diagnostics = ''
      child.stderr.on('data', data => {
        diagnostics = (diagnostics + data).slice(-12000)
        // Native libraries may silently fall back instead of throwing.
        if (/Fallback to cpu|only.*CPUExecutionProvider|Failed to load library|CUDA failure/i.test(diagnostics) && worker === child) stop('GPU 不可用，已关闭加速并回到 CPU。')
      })
      child.on('message', result => {
        if (worker !== child) return
        const item = pending.get(result.id)
        if (!item) return
        clearTimeout(item.timer)
        pending.delete(result.id)
        result.error ? item.reject(new Error(result.error)) : item.resolve(result)
      })
      const failed = () => { if (worker === child) stop('GPU 进程已退出，使用省资源 CPU。') }
      child.on('error', failed)
      child.on('exit', failed)
      await request({ type: 'warmup' })
      if (gen !== generation) return status()
      state.enabled = true
      state.phase = 'on'
      state.reason = 'GPU 仅用于离线音频合成；空闲 30 秒后自动关闭并释放显存。'
      scheduleRelease()
    } catch (error) {
      if (gen === generation) stop('GPU 启动失败，使用省资源 CPU。')
      throw error
    }
    return status()
  }

  async function generate(data) {
    if (!state.enabled) throw new Error('GPU 未开启')
    clearTimeout(idleTimer)
    try { return await request({ type: 'generate', ...data }) }
    catch (error) { stop('GPU 合成失败，已回到省资源 CPU。'); throw error }
    finally { if (state.enabled) scheduleRelease() }
  }
  return { status, detect, setEnabled, generate, stop }
}
module.exports = { createGpuTts }
