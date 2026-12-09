<template>
  <section class="listening-panel" aria-label="朗读播放器">
    <div class="listening-player" :data-state="phase">
      <div class="player-heading">
        <span class="player-eyebrow">听见文字</span>
        <span class="player-status" role="status" aria-live="polite"><i :class="{ busy }" aria-hidden="true"></i>{{ statusLabel }}</span>
      </div>
      <h3 class="player-chapter" :title="chapterTitle">{{ chapterTitle || '当前章节' }}</h3>
      <p class="player-voice">{{ fallback ? '设备默认声音' : selectedVoice?.name || '选择一个声音' }}<span v-if="selectedVoice"> · {{ engineLabel }}</span></p>

      <div class="player-transport">
        <button class="player-primary" :class="{ 'is-busy': busy }" :disabled="(!selectedVoice && !busy) || !!gpuBusy" @click="busy ? emit('stop') : emit('toggle')">
          <svg v-if="busy" class="loading-ring" viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" opacity=".25"/><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
          <svg v-else-if="phase === 'playing'" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
          <svg v-else viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M7 4.5a1 1 0 0 1 1.55-.83l11 7.5a1 1 0 0 1 0 1.66l-11 7.5A1 1 0 0 1 7 19.5z"/></svg>
          {{ busy ? '取消准备' : phase === 'playing' ? '暂停朗读' : phase === 'paused' ? '继续朗读' : phase === 'error' && failedSegments ? `重试 ${failedSegments} 段` : phase === 'error' ? '重新尝试' : '开始朗读' }}
        </button>
        <button v-if="phase === 'playing' || phase === 'paused'" class="player-stop" @click="emit('stop')" aria-label="停止朗读" title="停止朗读"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>
      </div>

      <div class="player-feedback" :aria-busy="busy">
        <template v-if="phase === 'starting' && buffer?.phase === 'loading'">
          <div class="progress-caption"><span>整章准备中</span><span>{{ buffer.done + buffer.failed }} / {{ buffer.total }} 段</span></div>
          <progress :value="buffer.done + buffer.failed" :max="Math.max(1, buffer.total)" aria-label="整章音频加载进度"></progress>
          <p>{{ buffer.failed ? `${buffer.failed} 段暂未加载；其余部分继续准备，随后可单独重试。` : '本章全部音频就绪后开始播放，离线音色可能需要更久。' }}</p>
        </template>
        <template v-else-if="busy">
          <div class="indeterminate-track" aria-hidden="true"><span></span></div>
          <p>{{ phase === 'retrying' ? '正在重新连接，可以取消或换一个音色。' : phase === 'buffering' ? '整章音频已就绪，正在开始播放。' : '正在准备声音，完成后自动播放。' }}</p>
        </template>
        <template v-else-if="phase === 'error'">
          <p class="player-error" role="alert">{{ error || '暂时无法朗读，请重试或换一个音色。' }}</p>
        </template>
        <template v-else-if="phase === 'playing' || phase === 'paused'">
          <div class="progress-caption"><span>{{ phase === 'paused' ? '位置已保留' : '本章进度' }}</span><span>第 {{ Math.min(sentence + 1, total) }} / {{ total }} 段</span></div>
          <progress :value="sentence + 1" :max="Math.max(1, total)" aria-label="本章朗读进度"></progress>
          <p>{{ phase === 'paused' ? '点击继续，从当前段接着听。' : '点击正文中的其他段落，可以跳转朗读。' }}</p>
        </template>
        <p v-else>{{ engineLabel === '系统语音' ? '使用设备语音，点击即可开始聆听。' : '先准备本章全部音频，完成后连续播放。' }}</p>
      </div>
    </div>

    <div v-if="buffer && buffer.phase !== 'loading' && phase !== 'idle'" class="buffer-card">
      <div class="progress-caption"><span class="buffer-title"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></svg>{{ buffer.phase === 'error' ? '本章音频未全部就绪' : '本章音频已就绪' }}</span><span>{{ buffer.done }} / {{ buffer.total }} 已就绪</span></div>
      <progress :value="buffer.done" :max="Math.max(1, buffer.total)" aria-label="整章音频加载进度"></progress>
      <p v-if="buffer.failed">{{ buffer.failed }} 段未能加载，已成功的音频会保留；点击上方按钮只重试失败段。</p>
      <p v-else-if="nextProgress">下一章也在准备中 · {{ nextProgress.done }} / {{ nextProgress.total }} 段</p>
      <p v-else-if="nextReady">下一章音频已就绪，可接着听。</p>
      <p v-else>当前章节音频已全部就绪，可以连续播放。</p>
    </div>

    <section class="voice-section" aria-labelledby="voice-section-title">
      <div class="section-heading"><h3 id="voice-section-title">选择声音</h3><button class="text-button" :disabled="voicesLoading" @click="emit('reload')">{{ voicesLoading ? '正在刷新…' : '刷新音色' }}</button></div>
      <div class="voice-filters" role="group" aria-label="音色来源">
        <button v-for="group in groups" :key="group.id" :aria-pressed="voiceGroup === group.id" :class="{ selected: voiceGroup === group.id }" @click="voiceGroup = group.id">{{ group.label }}<span>{{ voices.filter(v => v.group === group.id).length }}</span></button>
      </div>
      <div v-if="voicesLoading && !visibleVoices.length" class="voice-skeleton" role="status" aria-label="正在加载音色"><span v-for="i in 4" :key="i"></span></div>
      <div v-else-if="visibleVoices.length" class="voice-options" role="group" aria-label="可用音色">
        <button v-for="voice in visibleVoices" :key="voice.id" class="voice-option" :class="{ selected: selected === voice.id }" :aria-pressed="selected === voice.id" @click="emit('voice', voice.id)">
          <span class="voice-monogram" aria-hidden="true">{{ voice.name.slice(0, 1) }}</span>
          <span class="voice-copy"><strong>{{ voice.name }}</strong><small>{{ [voice.gender && `${voice.gender}声`, voice.style].filter(Boolean).join(' · ') || '设备默认声音' }}</small></span>
          <svg v-if="selected === voice.id" class="voice-check" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
        </button>
      </div>
      <p v-else class="voice-empty">{{ voiceGroup === 'local' ? '还没有安装离线音色，可以在下方添加。' : '暂未发现音色，请刷新后重试。' }}</p>
      <p v-if="voicesError" class="voice-notice" role="status">{{ voicesError }} <button class="text-button" :disabled="voicesLoading" @click="emit('reload')">重试</button></p>
      <template v-if="voiceGroup === 'local' && !mobile">
        <div class="compute-options" :aria-busy="gpuBusy">
          <div class="section-heading"><h3>合成模式</h3><span>{{ localStatus?.gpu?.enabled ? 'GPU 加速' : '省资源 · CPU' }}</span></div>
          <p>默认使用少量 CPU 线程，加载稍慢；音频缓存仍会保留。</p>
          <p v-if="localStatus?.gpu?.device">{{ localStatus.gpu.device }}</p>
          <div class="compute-actions">
            <button type="button" :disabled="gpuBusy" @click="emit('gpuDetect')">{{ gpuBusy && !localStatus?.gpu?.enabled ? '正在处理…' : '检测 GPU' }}</button>
            <button v-if="localStatus?.gpu?.available || localStatus?.gpu?.enabled" type="button" :aria-pressed="!!localStatus?.gpu?.enabled" :disabled="(gpuBusy && localStatus?.gpu?.phase !== 'starting') || !['idle', 'error'].includes(phase)" @click="emit('gpuToggle', localStatus?.gpu?.phase === 'starting' ? false : !localStatus?.gpu?.enabled)">{{ localStatus?.gpu?.phase === 'starting' ? '取消 GPU 准备' : localStatus?.gpu?.enabled ? '关闭 GPU' : '使用 GPU' }}</button>
          </div>
          <p role="status">{{ gpuError || localStatus?.gpu?.reason || 'GPU 默认关闭；检测不会启动合成或占用显存。' }}</p>
          <p v-if="localStatus?.gpu?.available && !localStatus.gpu.enabled">按需开启会增加显存、耗电和风扇噪声。空闲 30 秒后自动关闭；下次启动仍默认关闭。</p>
          <p v-if="!['idle', 'error'].includes(phase)">停止朗读后可以切换合成模式。</p>
        </div>
        <p class="section-note">离线音色不需要联网，首次准备可能稍久。</p>
        <div v-if="localStatus" class="model-options">
          <button v-if="!localStatus.melo" :disabled="!!localStatus.downloading" @click="emit('download', 'melo')">{{ localStatus.downloading === 'melo' ? `${downloadStage} MeloTTS…` : '添加 MeloTTS' }}<span>约 170 MB</span></button>
          <button v-if="!localStatus.kokoro" :disabled="!!localStatus.downloading" @click="emit('download', 'kokoro')">{{ localStatus.downloading === 'kokoro' ? `${downloadStage} Kokoro…` : '添加 Kokoro' }}<span>约 365 MB</span></button>
          <div v-if="localStatus.downloading" class="model-progress" :aria-busy="true">
            <div class="progress-caption"><span role="status">{{ localStatus.downloading === 'melo' ? 'MeloTTS' : 'Kokoro' }} · {{ downloadStage }}</span><span v-if="downloadPercent !== null && download?.phase === 'downloading'">{{ downloadPercent }}%</span></div>
            <progress :value="download?.phase === 'downloading' && downloadPercent !== null ? downloadPercent : undefined" max="100" aria-label="离线音色安装进度" :aria-valuetext="downloadStage"></progress>
            <p>{{ download?.phase === 'extracting' ? '下载已完成，正在解压和检查音色文件。' : download?.receivedBytes ? `已下载 ${formatBytes(download.receivedBytes)}${download.totalBytes ? ' / ' + formatBytes(download.totalBytes) : '，等待服务器提供总大小'}` : '正在连接下载服务，开始传输后会显示实际进度。' }}</p>
          </div>
          <p v-if="localStatus.downloadError" class="player-error" role="alert">下载未完成，可点击添加音色重新下载。</p>
        </div>
      </template>
    </section>

    <section class="speed-section">
      <div class="section-heading"><label for="read-aloud-speed">播放速度</label><output for="read-aloud-speed">{{ Number(rate).toFixed(1) }}×</output></div>
      <input id="read-aloud-speed" type="range" min="0.5" max="1.5" step="0.1" :value="rate" @input="emit('rate', Number(($event.target as HTMLInputElement).value))" @change="emit('rateCommit')" />
      <div class="speed-labels"><span>慢一些</span><span>标准 1.0×</span><span>快一些</span></div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
export type PlaybackPhase = 'idle' | 'starting' | 'buffering' | 'playing' | 'paused' | 'retrying' | 'error'
export interface ReaderVoice { id: string; name: string; gender: string; style: string; group?: string }
export interface AudioBufferProgress { total: number; done: number; failed: number; chapter: number; phase: 'loading' | 'complete' | 'error' }
export interface ModelDownloadProgress { phase: 'connecting' | 'downloading' | 'extracting' | 'complete' | 'error'; receivedBytes: number; totalBytes: number | null }
export interface LocalTtsStatus { melo: boolean; kokoro: boolean; downloading: string | null; downloadError: string | null; downloadProgress?: ModelDownloadProgress | null; gpu?: { checked: boolean; available: boolean; enabled: boolean; phase: string; device: string; reason: string } }
const props = defineProps<{
  phase: PlaybackPhase; error: string; chapterTitle: string; sentence: number; total: number
  voices: ReaderVoice[]; selected: string; voicesLoading: boolean; voicesError: string
  rate: number; mobile: boolean; buffer: AudioBufferProgress | null
  nextProgress: { total: number; done: number } | null; nextReady: boolean; fallback: boolean
  localStatus: LocalTtsStatus | null
  gpuBusy?: boolean; gpuError?: string
}>()
const emit = defineEmits<{ toggle: []; stop: []; reload: []; voice: [id: string]; rate: [value: number]; rateCommit: []; download: [model: 'melo' | 'kokoro']; gpuDetect: []; gpuToggle: [enabled: boolean] }>()
const groups = computed(() => props.mobile ? [{ id: 'speech', label: '系统' }] : [{ id: 'edge', label: '在线' }, { id: 'local', label: '离线' }, { id: 'speech', label: '系统' }])
const voiceGroup = ref(props.mobile ? 'speech' : props.selected.split(':')[0] || 'edge')
watch(() => props.selected, id => { if (id) voiceGroup.value = id.split(':')[0] })
const visibleVoices = computed(() => props.voices.filter(v => v.group === voiceGroup.value))
const selectedVoice = computed(() => props.voices.find(v => v.id === props.selected))
const engineLabel = computed(() => props.fallback || props.selected.startsWith('speech:') ? '系统语音' : props.selected.startsWith('local:') ? '离线音色' : '在线音色')
const busy = computed(() => ['starting', 'buffering', 'retrying'].includes(props.phase))
const failedSegments = computed(() => props.buffer?.phase === 'error' ? props.buffer.failed : 0)
const statusLabel = computed(() => ({ idle: props.voicesLoading && !props.voices.length ? '加载音色' : props.voices.length ? '准备就绪' : '暂无音色', starting: '准备播放', buffering: '等待音频', playing: '正在朗读', paused: '已暂停', retrying: '正在重试', error: '需要重试' })[props.phase])
const download = computed(() => props.localStatus?.downloadProgress)
const downloadPercent = computed(() => download.value?.totalBytes && download.value.totalBytes > 0 ? Math.min(100, Math.floor(download.value.receivedBytes / download.value.totalBytes * 100)) : null)
const downloadStage = computed(() => download.value?.phase === 'extracting' ? '正在安装' : download.value?.phase === 'downloading' ? '正在下载' : '正在连接')
function formatBytes(bytes: number) { return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB` }
</script>

<style scoped>
.listening-panel { display: grid; gap: 18px; color: var(--qr-text-primary); font-family: Inter, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; font-size: 13px; line-height: 1.55; }
.compute-options { margin-top: 12px; padding: 12px; border: 1px solid var(--qr-border); border-radius: 12px; background: var(--qr-surface-muted); }
.compute-options p { font-size: 12px; color: var(--qr-text-secondary); margin-top: 6px; overflow-wrap: anywhere; }
.compute-options .section-heading { margin-bottom: 4px; font-size: 12px; }
.compute-actions { display: flex; gap: 8px; margin-top: 10px; }
.compute-actions button { flex: 1; min-height: 44px; border: 1px solid var(--qr-border); border-radius: 9px; color: var(--qr-text-primary); background: var(--qr-surface-solid); }
.compute-actions button[aria-pressed='true'] { border-color: var(--qr-primary); background: var(--qr-primary-soft); }
button, input { font: inherit; } button { cursor: pointer; } button:disabled { cursor: default; opacity: .55; } button:focus-visible, input:focus-visible { outline: 2px solid var(--qr-primary); outline-offset: 3px; } h3, p { margin: 0; }
.listening-player { padding: 20px; border: 1px solid var(--qr-border); border-radius: 18px; background: linear-gradient(145deg, var(--qr-primary-soft), transparent 75%), var(--qr-surface-solid); }
.player-heading, .section-heading, .progress-caption { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.player-eyebrow { font-size: 11px; font-weight: 650; letter-spacing: .12em; color: var(--qr-text-secondary); }
.player-status { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: var(--qr-text-secondary); white-space: nowrap; }
.player-status i { width: 6px; height: 6px; border-radius: 50%; background: var(--qr-text-secondary); } [data-state='playing'] .player-status i, .player-status i.busy { background: var(--qr-primary); } [data-state='error'] .player-status { color: var(--qr-danger); }
.player-chapter { margin: 16px 0 4px; font-size: 19px; line-height: 1.5; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.player-voice { color: var(--qr-text-secondary); font-size: 12px; }
.player-transport { display: flex; gap: 8px; margin-top: 18px; }
.player-primary { flex: 1; display: flex; align-items: center; justify-content: center; gap: 9px; min-height: 46px; border: 1px solid transparent; border-radius: 12px; background: var(--qr-primary-hover); color: var(--listening-action-ink, #fff); font-weight: 600; transition: background 160ms; }
:global(.theme-dark) .listening-panel { --listening-action-ink: var(--qr-bg); }
.player-primary:hover:not(:disabled):not(.is-busy) { background: var(--qr-primary-hover); } .player-primary.is-busy { background: var(--qr-primary-soft); border-color: var(--qr-border-strong); color: var(--qr-text-primary); }
.player-stop { display: grid; place-items: center; width: 46px; border: 1px solid var(--qr-border); border-radius: 12px; color: var(--qr-text-secondary); background: var(--qr-surface-solid); }
.player-feedback { min-height: 68px; margin-top: 16px; } .player-feedback > p:only-child { padding-top: 10px; } .player-feedback p, .buffer-card p, .section-note { color: var(--qr-text-secondary); font-size: 12px; line-height: 1.7; }
.progress-caption { font-size: 11px; color: var(--qr-text-secondary); font-variant-numeric: tabular-nums; } .progress-caption span:last-child { flex-shrink: 0; }
progress { appearance: none; display: block; border: 0; width: 100%; height: 5px; margin: 9px 0; border-radius: 99px; overflow: hidden; background: var(--qr-surface-muted); color: var(--qr-primary); }
progress::-webkit-progress-bar { background: var(--qr-surface-muted); border-radius: 99px; } progress::-webkit-progress-value { background: var(--qr-primary); border-radius: 99px; transition: width 180ms; } progress::-moz-progress-bar { background: var(--qr-primary); }
.buffer-card { padding: 12px 14px; border: 1px solid var(--qr-border); border-radius: 12px; margin-top: -8px; } .buffer-title { display: inline-flex; align-items: center; gap: 6px; }
.section-heading { margin-bottom: 10px; } .section-heading h3, .section-heading label { font-size: 13px; font-weight: 600; } .text-button { border: 0; background: none; color: var(--qr-primary); font-size: 11px; padding: 4px 0; min-height: 28px; }
.voice-filters { display: flex; padding: 3px; border: 1px solid var(--qr-border); border-radius: 10px; background: var(--qr-surface-muted); margin-bottom: 12px; gap: 3px; }
.voice-filters button { flex: 1; padding: 7px 4px; border: 1px solid transparent; border-radius: 7px; background: none; color: var(--qr-text-secondary); font-size: 12px; } .voice-filters button.selected { background: var(--qr-surface-solid); color: var(--qr-text-primary); border-color: var(--qr-border); box-shadow: var(--qr-shadow-sm); } .voice-filters span { font-size: 10px; margin-left: 5px; opacity: .75; }
.voice-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; } .voice-option { position: relative; display: flex; align-items: center; gap: 8px; min-height: 58px; min-width: 0; padding: 10px; border: 1px solid var(--qr-border); border-radius: 11px; text-align: left; background: var(--qr-surface-solid); color: var(--qr-text-primary); transition: border-color 160ms, background 160ms; }
.voice-option:hover { border-color: var(--qr-primary); } .voice-option.selected { border-color: var(--qr-primary); background: var(--qr-primary-soft); } .voice-monogram { display: grid; place-items: center; width: 29px; height: 29px; flex-shrink: 0; border-radius: 9px; background: var(--qr-surface-muted); color: var(--qr-text-secondary); font-size: 12px; } .selected .voice-monogram { background: var(--qr-primary); color: #fff; }
.voice-copy { display: grid; min-width: 0; gap: 1px; } .voice-copy strong { font-size: 12px; font-weight: 600; overflow-wrap: anywhere; } .voice-copy small { font-size: 10px; color: var(--qr-text-secondary); } .voice-check { position: absolute; right: 5px; top: 5px; color: var(--qr-primary); }
.voice-notice, .voice-empty { color: var(--qr-text-secondary); font-size: 12px; line-height: 1.7; margin-top: 10px; } .player-error { color: var(--qr-danger) !important; } .section-note { margin-top: 10px; }
.model-options { display: grid; gap: 6px; margin-top: 10px; } .model-options button { display: flex; justify-content: space-between; gap: 8px; padding: 10px 12px; border: 1px solid var(--qr-border); border-radius: 9px; background: var(--qr-surface-solid); color: var(--qr-text-primary); font-size: 12px; } .model-options span { color: var(--qr-text-secondary); }
.model-progress { padding: 12px; border: 1px solid var(--qr-border); border-radius: 9px; background: var(--qr-surface-muted); } .model-progress p { color: var(--qr-text-secondary); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
.speed-section { padding-top: 16px; border-top: 1px solid var(--qr-border); } output { color: var(--qr-primary); font-weight: 600; font-variant-numeric: tabular-nums; } .speed-section input { width: 100%; margin: 0; height: 24px; accent-color: var(--qr-primary); } .speed-labels { display: flex; justify-content: space-between; color: var(--qr-text-secondary); font-size: 10px; margin-top: 2px; }
.loading-ring { animation: listening-spin .85s linear infinite; } .indeterminate-track { height: 5px; margin: 9px 0; border-radius: 99px; background: var(--qr-surface-muted); overflow: hidden; } .indeterminate-track span { display: block; height: 100%; width: 35%; border-radius: inherit; background: var(--qr-primary); animation: listening-progress 1.6s ease-in-out infinite; } .voice-skeleton { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .voice-skeleton span { height: 58px; border-radius: 11px; background: var(--qr-surface-muted); animation: listening-pulse 1.4s ease-in-out infinite; }
@keyframes listening-spin { to { transform: rotate(360deg); } } @keyframes listening-progress { from { transform: translateX(-100%); } to { transform: translateX(390%); } } @keyframes listening-pulse { 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
@media (max-width: 380px) { .listening-player { padding: 16px; } .voice-option { padding: 9px 7px; gap: 6px; } }
</style>
