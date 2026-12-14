import { paragraphPause, prepareSpeech } from '@/utils/ttsTiming'

interface PlaybackOptions {
  start: number
  count: number
  rate: number
  audioContext?: AudioContext
  segment: (index: number) => { blob: Blob; text: string } | undefined
  onPlaying: (index: number) => void
  onEnd: () => void
  onFallback: (index: number) => void
}

interface ScheduledParagraph {
  index: number
  source: AudioBufferSourceNode
  speechStart: number
}

const MAX_PREPARED_SEGMENTS = 3
const MAX_PREPARED_SECONDS = 45
let sharedAudioContext: AudioContext | null = null

function getSharedAudioContext() {
  if (sharedAudioContext?.state === 'closed') sharedAudioContext = null
  if (sharedAudioContext) return sharedAudioContext
  if (typeof globalThis.AudioContext !== 'function') throw new Error('Web Audio is unavailable')
  sharedAudioContext = new globalThis.AudioContext()
  return sharedAudioContext
}

// Call synchronously from the reader's start button so browsers can associate
// audio activation with the user's gesture, even while a chapter is prepared.
export function warmChapterAudioContext() {
  try {
    const context = getSharedAudioContext()
    if (context.state !== 'running') void context.resume().catch(() => {})
    return true
  } catch {
    return false
  }
}

// One audio clock for the chapter. Only the current and next two paragraphs
// hold decoded PCM, with a time horizon as a second bound for unusually long
// paragraphs, even when the entire chapter is already in the Blob cache.
export function playChapter(options: PlaybackOptions) {
  const context = options.audioContext ?? getSharedAudioContext()
  const queue: ScheduledParagraph[] = []
  let cursor = options.start
  let nextSpeechTime = 0
  let announced = -1
  let paused = false
  let stopped = false
  let filling = false
  let failedAt: number | undefined
  let highlightTimer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(highlightTimer)
    for (const { source } of queue) {
      source.onended = null
      try { source.stop() } catch {}
      try { source.disconnect() } catch {}
    }
    queue.length = 0
  }

  // Timers only update the UI. Playback runs on the audio clock, including
  // when the reader tab is in the background or the main thread is busy.
  function highlight() {
    clearTimeout(highlightTimer)
    if (stopped || paused) return
    const now = context.currentTime
    const next = queue.find(item => item.speechStart > now)
    const active = [...queue].reverse().find(item => item.speechStart <= now)
    if (active && active.index !== announced) {
      announced = active.index
      options.onPlaying(active.index)
    }
    if (next) {
      highlightTimer = setTimeout(highlight, Math.max(10, (next.speechStart - now) * 1000))
    }
  }

  function finishIfDrained() {
    if (stopped || paused || filling || queue.length) return
    if (failedAt !== undefined) {
      stop()
      options.onFallback(failedAt)
    } else if (cursor >= options.count) {
      stop()
      options.onEnd()
    }
  }

  async function fill() {
    if (stopped || paused || filling) return
    filling = true
    try {
      while (
        !stopped && !paused && failedAt === undefined && cursor < options.count
        && queue.length < MAX_PREPARED_SEGMENTS
        && (!queue.length || nextSpeechTime - context.currentTime < MAX_PREPARED_SECONDS)
      ) {
        const index = cursor
        const segment = options.segment(index)
        if (!segment) { cursor++; continue }
        const data = await segment.blob.arrayBuffer()
        if (stopped || paused) return
        const buffer = await context.decodeAudioData(data)
        if (stopped || paused) return
        const { offset, duration, head, tail } = prepareSpeech(buffer)
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        const start = Math.max(context.currentTime + 0.02, nextSpeechTime - head)
        const speechStart = start + head
        source.onended = () => {
          if (stopped) return
          source.disconnect()
          const position = queue.findIndex(item => item.source === source)
          if (position >= 0) queue.splice(position, 1)
          highlight()
          void fill()
        }
        source.start(start, offset, duration)
        queue.push({ index, source, speechStart })
        nextSpeechTime = start + duration - tail + paragraphPause(options.rate)
        cursor++
        highlight()
      }
    } catch {
      // Do not cut off already scheduled speech if a later decode fails.
      failedAt = cursor
    } finally {
      filling = false
      finishIfDrained()
    }
  }

  function pause() {
    if (stopped || paused) return
    paused = true
    clearTimeout(highlightTimer)
    void context.suspend().catch(() => {})
  }

  async function resume() {
    if (stopped) return
    paused = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      // Some browsers leave resume() pending when audio output is blocked.
      await Promise.race([
        context.resume(),
        new Promise<never>((_, reject) => { timeout = setTimeout(reject, 2500) }),
      ])
    } catch {
      if (stopped || paused) return
      const index = queue[0]?.index ?? cursor
      stop()
      options.onFallback(index)
      return
    } finally {
      clearTimeout(timeout)
    }
    if (stopped || paused) return
    if (announced >= 0) options.onPlaying(announced)
    highlight()
    void fill()
  }

  void resume()
  return { pause, resume, stop }
}
