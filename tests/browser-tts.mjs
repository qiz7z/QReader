import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import { createServer as createNetServer } from 'node:net'

const reservation = createNetServer()
await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve))
const port = reservation.address().port
await new Promise(resolve => reservation.close(resolve))
const server = await createServer({ configFile: false, logLevel: 'error', plugins: [vue()], resolve: { alias: { '@': resolve('src') } }, server: { host: '127.0.0.1', port, strictPort: true } })
await server.listen()
const browser = await chromium.launch({ channel: process.env.QREADER_BROWSER_CHANNEL || 'msedge', headless: true })
let jobs = []
let mode = 'hold'
const requestedTexts = []
let localStatus = { melo: true, kokoro: false, downloading: null, downloadError: null, downloadProgress: null }
let releaseStatus
const statusGate = new Promise(resolve => { releaseStatus = resolve })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  const base = `http://127.0.0.1:${port}`
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  await context.route('http://localhost:3004/**', async route => {
    const path = new URL(route.request().url()).pathname
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ headers }); return }
    if (route.request().method() === 'POST') assert.equal(route.request().headers()['x-qreader-token'], 'fixture-session', 'All local writes and synthesis use the session token')
    if (path === '/api/session') {
      await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ token: 'fixture-session' }) })
    } else if (path.endsWith('/local/status')) {
      await statusGate
      await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(localStatus) })
    } else if (path.endsWith('/local/gpu/detect')) {
      await page.waitForTimeout(100)
      localStatus.gpu = { checked: true, available: true, enabled: false, phase: 'off', device: 'NVIDIA fixture', reason: '环境可用。GPU 默认关闭。' }
      await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(localStatus) })
    } else if (path.endsWith('/local/gpu')) {
      const { enabled } = route.request().postDataJSON()
      localStatus.gpu = { ...localStatus.gpu, enabled, phase: enabled ? 'on' : 'off', reason: enabled ? 'GPU 已开启，空闲 30 秒后自动关闭。' : 'GPU 已关闭，使用省资源 CPU。' }
      await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(localStatus) })
    } else if (path.endsWith('/local/download')) {
      localStatus = { ...localStatus, downloading: 'kokoro', downloadError: null, downloadProgress: { phase: 'connecting', receivedBytes: 0, totalBytes: null } }
      await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify({ started: true }) })
    } else if (path.endsWith('/health')) {
      await route.fulfill({ headers, contentType: 'application/json', body: '{}' })
    } else if (path === '/api/tts') {
      const job = { release: null, body: route.request().postDataJSON() }
      requestedTexts.push(job.body.text)
      if (mode === 'hold') await new Promise(resolve => { job.release = resolve; jobs.push(job) })
      const failed = mode === 'fail' || (mode === 'partial-fail' && job.body.text.includes('第3段正文'))
      await route.fulfill({ status: failed ? 503 : 200, headers, contentType: failed ? 'application/json' : 'audio/mpeg', body: failed ? JSON.stringify({ code: 'NO_LOCAL' }) : 'mock audio' }).catch(() => {})
    } else await route.abort()
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    window.__audioStarts = 0
    window.__audioContexts = []
    window.__scheduledAudioSources = []
    window.__installFakeAudioContext = () => {
      class FakeSource {
        buffer = null
        onended = null
        start(when, offset, duration) {
          this.when = when
          this.offset = offset
          this.duration = duration
          window.__scheduledAudioSources.push(this)
          window.__audioStarts++
        }
        stop() { this.stopped = true }
        connect() {}
        disconnect() {}
        finish() { this.finished = true; this.onended?.() }
      }
      window.AudioContext = class {
        state = 'running'
        destination = {}
        started = performance.now()
        constructor() { window.__audioContexts.push(this) }
        get currentTime() { return (performance.now() - this.started) / 1000 }
        async resume() { this.state = 'running' }
        async suspend() { this.state = 'suspended' }
        async close() { this.state = 'closed' }
        async decodeAudioData() {
          const samples = new Float32Array(100)
          samples.fill(0.01, 20, 80)
          return { length: samples.length, sampleRate: 1000, numberOfChannels: 1, duration: 0.1, getChannelData: () => samples }
        }
        createBufferSource() { return new FakeSource() }
      }
    }
    window.__speechMode = 'fail'
    window.__speechCalls = []
    class FakeAudio {
      paused = true
      constructor(src) { this.src = src; window.__currentAudio = this }
      play() { this.paused = false; window.__audioStarts++; this.onplay?.(); return Promise.resolve() }
      pause() { this.paused = true }
    }
    window.Audio = FakeAudio
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
    const synth = new EventTarget()
    synth.getVoices = () => [{ name: '测试系统音色', lang: 'zh-CN' }]
    synth.cancel = () => {}
    synth.pause = () => {}
    synth.resume = () => {}
    synth.speak = utterance => {
      window.__speechCalls.push(utterance.voice?.name || 'default')
      window.__utterance = utterance
      setTimeout(() => window.__speechMode === 'default-only' && !utterance.voice
        ? utterance.onstart?.() : utterance.onerror?.({ error: 'synthesis-failed' }), 20)
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth })
  })
  await page.goto(base + '/guest')
  await page.locator('#guest-name').fill('朗读界面测试')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL('**/')
  await page.goto(base + '/library')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'listening-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('第1章 把文字读给你听\n' + Array.from({ length: 10 }, (_, i) => `这是第${i + 1}段正文，用于验证声音加载时的状态与操作反馈。`).join('\n')) })
  await page.getByText('listening-fixture', { exact: true }).first().click()
  await page.waitForURL('**/book/**')
  await page.getByRole('button', { name: '朗读', exact: true }).click()
  const panel = page.getByRole('region', { name: '朗读播放器' })
  await panel.locator('.voice-option').first().waitFor()
  assert.equal(await panel.locator('.voice-option').count(), 6, 'Online voices appear before offline checks finish')
  await panel.getByRole('button', { name: '云希', exact: false }).click()
  releaseStatus()
  await panel.getByRole('button', { name: '刷新音色', exact: true }).waitFor()
  assert.ok((await panel.locator('.player-voice').textContent()).includes('云希'), 'Late voice discovery must preserve user selection')
  console.log('PASS: online voices load independently and late results preserve the chosen voice')

  async function waitJobs(count) {
    const deadline = Date.now() + 10000
    while (jobs.length < count && Date.now() < deadline) await page.waitForTimeout(30)
    assert.ok(jobs.length >= count, `Expected ${count} pending synthesis requests`)
  }
  const releaseJobs = () => { const batch = jobs; jobs = []; batch.forEach(job => job.release()) }
  const snapshot = async name => {
    if (process.env.QREADER_TTS_SCREENSHOT_DIR) {
      await page.waitForTimeout(350)
      await page.screenshot({ path: resolve(process.env.QREADER_TTS_SCREENSHOT_DIR, name + '.png') })
    }
  }
  await page.evaluate(() => window.__installFakeAudioContext())
  await panel.getByRole('button', { name: '开始朗读', exact: true }).click()
  await waitJobs(1)
  await panel.getByRole('progressbar', { name: '整章音频加载进度' }).waitFor()
  await panel.getByRole('button', { name: '取消准备', exact: true }).click()
  releaseJobs()
  await page.waitForTimeout(120)
  assert.equal(await page.evaluate(() => window.__audioStarts), 0, 'Cancelling prevents late requests from starting playback')
  await panel.getByRole('button', { name: '开始朗读', exact: true }).waitFor()
  console.log('PASS: preparation can be cancelled without late autoplay')

  const chapterRequestStart = requestedTexts.length
  await panel.getByRole('button', { name: '开始朗读', exact: true }).click()
  await waitJobs(4)
  const chapterTotal = Number(await panel.getByRole('progressbar', { name: '整章音频加载进度' }).getAttribute('max'))
  assert.ok((await panel.getByText('整章准备中').textContent()).includes('整章准备中'))
  await snapshot('tts-preparing')
  jobs.shift().release()
  await page.waitForTimeout(120)
  assert.equal(await page.evaluate(() => window.__audioStarts), 0, 'A completed first paragraph must not start playback before the chapter is ready')
  releaseJobs()
  const loadDeadline = Date.now() + 10000
  while (await page.evaluate(() => window.__audioStarts) === 0 && Date.now() < loadDeadline) {
    if (jobs.length) releaseJobs()
    await page.waitForTimeout(40)
  }
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.__audioStarts), 3, 'The chapter player schedules three short decoded paragraphs after the whole chapter is ready')
  assert.equal(await page.evaluate(() => window.__audioContexts.length), 1, 'One audio clock is shared across consecutive paragraphs')
  assert.equal(requestedTexts.length - chapterRequestStart, chapterTotal, 'Every paragraph in the chapter is synthesized before playback starts')
  await panel.getByText('本章音频已就绪', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('progressbar', { name: '整章音频加载进度' }).getAttribute('value'), String(chapterTotal))
  await snapshot('tts-playing')
  const requestsBeforeNext = requestedTexts.length
  await page.evaluate(() => window.__scheduledAudioSources[0].finish())
  await page.waitForFunction(() => window.__scheduledAudioSources.length === 4)
  await page.waitForTimeout(150)
  assert.equal(requestedTexts.length, requestsBeforeNext, 'Playback reuses the prepared full-chapter cache without resynthesizing')
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).waitFor()
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).click()
  await panel.getByRole('button', { name: '继续朗读', exact: true }).waitFor()
  await panel.getByRole('button', { name: '继续朗读', exact: true }).click()
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).waitFor()
  await panel.getByRole('button', { name: '停止朗读', exact: true }).click()
  assert.equal(await page.evaluate(() => window.__scheduledAudioSources.every(source => source.stopped || source.finished)), true, 'Stopping cancels every scheduled audio segment')
  releaseJobs()
  await page.waitForTimeout(100)
  console.log('PASS: full chapter stays preloaded; one bounded Web Audio clock smooths transitions and supports pause/resume')

  mode = 'partial-fail'
  const audioStartsBeforeFailure = await page.evaluate(() => window.__audioStarts)
  await panel.getByRole('button', { name: '开始朗读', exact: true }).click()
  await panel.getByRole('button', { name: '重试失败片段', exact: true }).waitFor()
  await panel.getByRole('alert').waitFor()
  assert.equal(await page.evaluate(() => window.__audioStarts), audioStartsBeforeFailure, 'A chapter with a failed segment must not begin playback')
  const failedProgress = panel.getByRole('progressbar', { name: '整章音频加载进度' })
  assert.equal(Number(await failedProgress.getAttribute('value')), Number(await failedProgress.getAttribute('max')) - 1)
  const failedTextRequestCount = requestedTexts.filter(text => text.includes('第3段正文')).length
  await snapshot('tts-error')
  console.log('PASS: a failed chapter segment blocks playback and offers a targeted retry')
  mode = 'hold'
  await panel.getByRole('button', { name: '重试失败片段', exact: true }).click()
  await panel.getByRole('button', { name: '取消准备', exact: true }).waitFor()
  await waitJobs(1)
  assert.equal(jobs.length, 1, 'Retry only requests the previously failed paragraph')
  jobs.shift().release()
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.__audioStarts), audioStartsBeforeFailure + 3, 'Playback queues the current and next two segments after the missing one is retried')
  assert.equal(requestedTexts.filter(text => text.includes('第3段正文')).length, failedTextRequestCount + 1, 'Successful cached segments are not synthesized again during retry')
  await panel.getByRole('button', { name: '停止朗读', exact: true }).click()
  releaseJobs()

  await panel.getByRole('group', { name: '音色来源', exact: true }).getByRole('button', { name: '系统', exact: false }).click()
  await panel.getByRole('button', { name: '测试系统音色', exact: false }).click()
  await page.evaluate(() => { window.__speechMode = 'default-only'; window.__speechCalls = [] })
  await panel.getByRole('button', { name: '开始朗读', exact: true }).click()
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.__speechCalls), ['测试系统音色', 'default'], 'First retry must use the device default voice')
  assert.ok((await panel.locator('.player-voice').textContent()).includes('设备默认声音'))
  await page.evaluate(() => window.__utterance.onend())
  await page.waitForFunction(() => window.__speechCalls.length === 3)
  assert.equal(await page.evaluate(() => window.__speechCalls[2]), 'default', 'Later paragraphs keep the working default voice')
  await panel.getByRole('button', { name: '暂停朗读', exact: true }).waitFor()
  await panel.getByRole('button', { name: '停止朗读', exact: true }).click()
  console.log('PASS: a broken system voice falls back on its first retry and stays on the working default')

  const sources = panel.getByRole('group', { name: '音色来源', exact: true })
  await sources.getByRole('button', { name: '离线', exact: false }).click()
  await panel.getByText('省资源 · CPU', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('button', { name: '使用 GPU', exact: true }).count(), 0, 'GPU cannot be enabled before detection')
  await panel.getByRole('button', { name: '检测 GPU', exact: true }).click()
  await panel.getByRole('button', { name: '使用 GPU', exact: true }).waitFor()
  await panel.getByText('省资源 · CPU', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '使用 GPU', exact: true }).click()
  await panel.getByRole('button', { name: '关闭 GPU', exact: true }).waitFor()
  await panel.getByText('GPU 加速', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '关闭 GPU', exact: true }).click()
  await panel.getByText('省资源 · CPU', { exact: true }).waitFor()
  console.log('PASS: GPU stays off after detection and requires explicit enable; users can return to CPU')

  // A reopened reader must also observe a GPU session started before it mounted.
  localStatus.gpu = { ...localStatus.gpu, enabled: true, phase: 'on', reason: 'GPU 已开启，空闲 30 秒后自动关闭。' }
  await page.reload()
  await page.getByRole('button', { name: '朗读', exact: true }).click()
  await sources.getByRole('button', { name: '离线', exact: false }).click()
  await panel.getByText('GPU 加速', { exact: true }).waitFor()
  localStatus.gpu = { ...localStatus.gpu, enabled: false, phase: 'off', reason: '空闲 30 秒，已自动关闭 GPU 并释放显存。' }
  await panel.getByText('省资源 · CPU', { exact: true }).waitFor({ timeout: 10000 })
  await panel.getByText('空闲 30 秒，已自动关闭 GPU 并释放显存。', { exact: true }).waitFor()
  console.log('PASS: reopening the reader keeps GPU status synchronized after automatic release')

  await panel.getByRole('button', { name: '添加 Kokoro', exact: false }).click()
  const installProgress = panel.getByRole('progressbar', { name: '离线音色安装进度' })
  await installProgress.waitFor()
  assert.equal(await installProgress.getAttribute('value'), null, 'Unknown total uses indeterminate progress')
  localStatus.downloadProgress = { phase: 'downloading', receivedBytes: 50 * 1024 * 1024, totalBytes: 100 * 1024 * 1024 }
  await page.waitForFunction(() => document.querySelector('progress[aria-label="离线音色安装进度"]')?.value === 50)
  await panel.locator('.model-progress p').filter({ hasText: '50.0 MB' }).waitFor()
  await snapshot('tts-downloading')
  localStatus.downloadProgress = { phase: 'downloading', receivedBytes: 55 * 1024 * 1024, totalBytes: null }
  await panel.locator('.model-progress p').filter({ hasText: '55.0 MB' }).waitFor()
  assert.equal(await installProgress.getAttribute('value'), null, 'Unknown content length never invents a percentage')
  localStatus.downloadProgress.phase = 'extracting'
  await panel.getByText('Kokoro · 正在安装', { exact: true }).waitFor()
  localStatus = { ...localStatus, downloading: null, downloadError: 'fixture download failed', downloadProgress: { ...localStatus.downloadProgress, phase: 'error' } }
  await panel.getByRole('alert').waitFor()
  await panel.getByRole('button', { name: '添加 Kokoro', exact: false }).click()
  await installProgress.waitFor()
  localStatus = { ...localStatus, kokoro: true, downloading: null, downloadError: null, downloadProgress: { phase: 'complete', receivedBytes: 100, totalBytes: 100 } }
  await panel.getByRole('button', { name: 'Kokoro #0', exact: false }).waitFor()
  assert.equal(await installProgress.count(), 0)
  console.log('PASS: download bytes, unknown totals, installation, retry and completed voices are reflected in the panel')

  for (const [theme, width, height] of [['dark', 1280, 900], ['parchment', 375, 812], ['parchment', 812, 375]]) {
    await page.evaluate(async theme => (await import('/src/stores/reader.ts')).useReaderStore().setTheme(theme), theme)
    await page.setViewportSize({ width, height })
    const shell = await page.locator('.bottom-panel.readAloud').boundingBox()
    assert.ok(shell.y >= 0 && shell.y + shell.height <= height, 'Player container fits vertically')
    const bounds = await panel.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, 'Player fits horizontally')
    await panel.getByRole('group', { name: '音色来源', exact: true }).getByRole('button', { name: '系统', exact: false }).click()
    await panel.getByRole('button', { name: '测试系统音色', exact: false }).waitFor()
    await snapshot(`tts-${theme}-${width}`)
  }
  assert.deepEqual(errors, [], 'Unexpected UI runtime errors')
  console.log('PASS: voice groups, dark theme, narrow screens and landscape stay usable')
} finally {
  releaseStatus()
  jobs.forEach(job => job.release())
  await browser.close()
  await server.close()
}
