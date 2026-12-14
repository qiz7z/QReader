// 段间停顿按两段实际发声的间距计算，单位为秒；段内韵律仍由语音引擎处理。
export function paragraphPause(rate: number): number {
  const safeRate = Math.max(0.5, Math.min(1.5, rate))
  return 0.3 / Math.pow(safeRate, 0.6)
}

// 在解码得到的独立缓冲区上处理，原始音频仍可用于跳转、重试和兼容播放。
export function prepareSpeech(buffer: AudioBuffer) {
  const { length, sampleRate, numberOfChannels } = buffer
  const channels = Array.from({ length: numberOfChannels }, (_, i) => buffer.getChannelData(i))
  // 以短窗口的峰值过滤编码底噪。任一声道超过阈值就保留该窗口。
  const windowSize = Math.max(1, Math.round(sampleRate * 0.005))
  const threshold = 0.005
  function hasSpeech(from: number, to: number) {
    for (const samples of channels) {
      for (let i = from; i < to; i++) {
        if (Math.abs(samples[i]) >= threshold) return true
      }
    }
    return false
  }

  let first = 0
  let end = length
  while (first < length && !hasSpeech(first, Math.min(length, first + windowSize))) first += windowSize
  // 过轻或全静音的片段没有可靠的边界，不裁切。
  if (first >= length) return { offset: 0, duration: buffer.duration, head: 0, tail: 0 }
  while (end > first && !hasSpeech(Math.max(first, end - windowSize), end)) end -= windowSize

  const start = Math.max(0, first - Math.round(sampleRate * 0.020))
  const stop = Math.min(length, end + Math.round(sampleRate * 0.050))
  // 在裁切点附近做短淡入淡出，避免波形突变产生咔嗒声。
  const fade = Math.min(Math.round(sampleRate * 0.003), Math.floor((stop - start) / 2))
  for (const samples of channels) {
    for (let i = 0; i < fade; i++) {
      const gain = i / fade
      samples[start + i] *= gain
      samples[stop - 1 - i] *= gain
    }
  }
  return {
    offset: start / sampleRate,
    duration: (stop - start) / sampleRate,
    head: (first - start) / sampleRate,
    tail: (stop - end) / sampleRate,
  }
}
