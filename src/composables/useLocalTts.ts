import { ref, onScopeDispose, type Ref } from 'vue'
import type { LocalTtsStatus, PlaybackPhase } from '@/components/ReadAloudPanel.vue'
import { ttsFetch } from '@/services/ttsClient'
interface LocalTtsOptions {
  mobile: Readonly<Ref<boolean>>
  playbackPhase: Ref<PlaybackPhase>
  voicesError: Ref<string>
  notify: (message: string, duration?: number) => void
  translate: (source: string, values?: Record<string, string | number>) => string
  onInstalled: () => Promise<void>
}
export function useLocalTts(options: LocalTtsOptions) {
  let disposed = false
  // ---- 音色加载 ----
  // 本地离线语音包状态（三层架构第 2 层）
  const localTtsStatus = ref<LocalTtsStatus | null>(null)
  const gpuBusy = ref(false)
  const gpuError = ref('')
  let gpuConfigureGeneration = 0
  let gpuStatusTimer: ReturnType<typeof setTimeout> | null = null
  function pollGpuStatus() {
    if (disposed || !localTtsStatus.value?.gpu?.enabled) {
      if (gpuStatusTimer) clearTimeout(gpuStatusTimer)
      gpuStatusTimer = null
      return
    }
    if (gpuStatusTimer) return
    gpuStatusTimer = setTimeout(async () => {
      gpuStatusTimer = null
      try { await refreshLocalTtsStatus() } catch {}
      pollGpuStatus()
    }, 5000)
  }
  async function configureGpu(enabled?: boolean) {
    if ((gpuBusy.value && enabled !== false) || (enabled !== undefined && !['idle', 'error'].includes(options.playbackPhase.value))) return
    const generation = ++gpuConfigureGeneration
    gpuBusy.value = true
    gpuError.value = ''
    if (enabled && localTtsStatus.value?.gpu) {
      localTtsStatus.value.gpu.phase = 'starting'
      localTtsStatus.value.gpu.reason = '正在准备 GPU，首次启动可能需要约 20 秒，可以取消。'
    }
    try {
      const response = await ttsFetch(`http://localhost:3004/api/tts/local/gpu${enabled === undefined ? '/detect' : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enabled === undefined ? {} : { enabled }), signal: AbortSignal.timeout(100000),
      })
      const result = await response.json()
      if (disposed || generation !== gpuConfigureGeneration) return
      if (!response.ok) {
        if (result.status) localTtsStatus.value = result.status
        throw new Error(result.message || 'GPU 设置未完成')
      }
      localTtsStatus.value = result
      pollGpuStatus()
    } catch (error) {
      if (!disposed && generation === gpuConfigureGeneration) {
        gpuError.value = error instanceof Error ? error.message : 'GPU 设置未完成'
        try { await refreshLocalTtsStatus() } catch {}
      }
    }
    finally { if (generation === gpuConfigureGeneration) gpuBusy.value = false }
  }

  let localStatusTimer: number | null = null
  let localStatusPolling = false

  function pollLocalTtsDownload() {
    if (disposed || localStatusTimer !== null || localStatusPolling) return
    localStatusTimer = window.setTimeout(async () => {
      localStatusTimer = null
      localStatusPolling = true
      try {
        await refreshLocalTtsStatus()
        if (disposed) return
        if (!localTtsStatus.value?.downloading) {
          if (localTtsStatus.value?.downloadError) {
            options.notify(options.translate('离线音色下载未完成，可以重试。'), 4000)
          } else {
            options.notify(options.translate('本地语音包安装完成'), 3000)
            await options.onInstalled()
          }
        }
      } catch {
        if (!disposed) options.voicesError.value = options.translate('暂时无法获取下载进度，正在重新连接。')
      } finally {
        localStatusPolling = false
        if (!disposed && localTtsStatus.value?.downloading) pollLocalTtsDownload()
      }
    }, 1000)
  }

  async function refreshLocalTtsStatus() {
    if (options.mobile.value) return
    try {
      const resp = await fetch('http://localhost:3004/api/tts/local/status', { signal: AbortSignal.timeout(3000) })
      if (!resp.ok) throw new Error(options.translate('语音服务暂时无法连接'))
      const status: LocalTtsStatus = await resp.json()
      if (disposed) return
      localTtsStatus.value = status
      options.voicesError.value = ''
      pollGpuStatus()
      if (status.downloading) pollLocalTtsDownload()
    } catch { throw new Error(options.translate('离线音色暂未连接，在线和系统音色仍可选择。')) }
  }

  async function downloadLocalModel(model: 'melo' | 'kokoro') {
    if (localTtsStatus.value?.downloading) return
    if (localTtsStatus.value) {
      localTtsStatus.value.downloading = model
      localTtsStatus.value.downloadError = null
      localTtsStatus.value.downloadProgress = { phase: 'connecting', receivedBytes: 0, totalBytes: null }
    }
    try {
      const resp = await ttsFetch('http://localhost:3004/api/tts/local/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(10000),
      })
      const r = await resp.json()
      if (!resp.ok) throw new Error(r.message || options.translate('启动下载失败'))
      options.notify(options.translate('开始下载 {model} 语音包（约 {size} MB），完成后自动出现', { model: model === 'melo' ? 'MeloTTS' : 'Kokoro', size: model === 'melo' ? 170 : 365 }), 4000)
      if (disposed) return
      try {
        await refreshLocalTtsStatus()
        if (!localTtsStatus.value?.downloading) await options.onInstalled()
      } catch {
        options.voicesError.value = options.translate('暂时无法获取下载进度，正在重新连接。')
        pollLocalTtsDownload()
      }
    } catch (error) {
      if (disposed) return
      if (localTtsStatus.value) {
        localTtsStatus.value.downloading = null
        localTtsStatus.value.downloadProgress = null
        localTtsStatus.value.downloadError = error instanceof Error ? error.message : '下载失败'
      }
      options.notify(options.translate('TTS 代理不可用，无法下载'), 3000)
    }
  }
  onScopeDispose(() => {
    disposed = true
    gpuConfigureGeneration++
    if (gpuStatusTimer) clearTimeout(gpuStatusTimer)
    if (localStatusTimer) clearTimeout(localStatusTimer)
  })
  return { localTtsStatus, gpuBusy, gpuError, configureGpu, refreshLocalTtsStatus, downloadLocalModel }
}
