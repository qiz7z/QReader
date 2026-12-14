import assert from 'node:assert/strict'
import { test } from 'node:test'
import { paragraphPause, prepareSpeech } from '../src/utils/ttsTiming.ts'
import { playChapter, warmChapterAudioContext } from '../src/services/chapterPlayer.ts'

function makeBuffer({ silent = false, amplitude = 0.01 } = {}) {
  const samples = new Float32Array(1000)
  if (!silent) samples.fill(amplitude, 200, 900)
  return {
    length: samples.length,
    sampleRate: 1000,
    numberOfChannels: 1,
    duration: 1,
    getChannelData: () => samples,
  }
}

test('paragraph pauses use the 300ms baseline and rate curve', () => {
  assert.equal(paragraphPause(1), 0.3)
  assert.ok(Math.abs(paragraphPause(1.5) - 0.3 / Math.pow(1.5, 0.6)) < 1e-12)
  assert.ok(paragraphPause(0.5) > paragraphPause(1))
})

test('speech trimming preserves safe edges and leaves silent audio intact', () => {
  const speech = prepareSpeech(makeBuffer())
  assert.ok(Math.abs(speech.offset - 0.18) < 0.01)
  assert.ok(Math.abs(speech.head - 0.02) < 0.01)
  assert.ok(Math.abs(speech.tail - 0.05) < 0.01)
  assert.ok(speech.duration < 1)
  const silence = prepareSpeech(makeBuffer({ silent: true }))
  assert.deepEqual(silence, { offset: 0, duration: 1, head: 0, tail: 0 })
  const quiet = prepareSpeech(makeBuffer({ amplitude: 0.004 }))
  assert.deepEqual(quiet, { offset: 0, duration: 1, head: 0, tail: 0 }, 'Quiet speech below the trim threshold remains untouched')
})

test('chapter player schedules one clock with a fixed paragraph gap and bounded lookahead', async t => {
  let suspended = false
  const scheduled = []
  class FakeSource {
    buffer
    onended = null
    stopped = false
    connect() {}
    disconnect() {}
    start(when, offset, duration) { scheduled.push({ when, offset, duration, source: this }) }
    stop() { this.stopped = true }
    end() { this.onended?.() }
  }
  class FakeAudioContext {
    state = 'running'
    currentTime = 0
    destination = {}
    async resume() { suspended = false; this.state = 'running' }
    async suspend() { suspended = true; this.state = 'suspended' }
    async close() { this.state = 'closed' }
    async decodeAudioData() { return makeBuffer() }
    createBufferSource() { return new FakeSource() }
  }
  const audioContext = new FakeAudioContext()
  const played = []
  let ended = false
  let fallback
  const player = playChapter({
    start: 0, count: 6, rate: 1, audioContext,
    segment: index => ({ blob: new Blob([String(index)]), text: index === 0 ? '有个问题吗？' : '普通陈述。' }),
    onPlaying: index => played.push(index),
    onEnd: () => { ended = true },
    onFallback: index => { fallback = index },
  })
  t.after(() => player.stop())
  for (let i = 0; i < 30 && scheduled.length < 3; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 3, 'Only three decoded segments are held ahead')
  assert.equal(scheduled[0].offset, 0.18)
  const firstSpeechEnd = scheduled[0].when + scheduled[0].duration - 0.05
  const secondSpeechStart = scheduled[1].when + 0.02
  assert.ok(Math.abs(secondSpeechStart - firstSpeechEnd - 0.3) < 0.02, 'Every paragraph gets the same rate-adjusted gap without replaying encoded silence')
  await player.resume()
  assert.equal(scheduled.length, 3)
  player.pause()
  assert.equal(suspended, true)
  await player.resume()
  assert.equal(suspended, false)
  player.stop()
  await new Promise(resolve => setImmediate(resolve))
  assert.notEqual(audioContext.state, 'closed', 'Stopping preserves the reusable audio clock')
  assert.ok(scheduled.every(item => item.source.stopped), 'Stopping cancels audio already placed on the shared clock')
  assert.equal(ended, false)
  assert.equal(fallback, undefined)
  assert.deepEqual(played, [])
})

test('paragraph highlighting waits until the retained lead-in has passed', async t => {
  const scheduled = []
  const played = []
  class FakeSource {
    onended = null
    connect() {}
    disconnect() {}
    start(when, offset, duration) { scheduled.push({ when, offset, duration, source: this }) }
    stop() {}
  }
  class FakeAudioContext {
    state = 'running'
    currentTime = 0
    destination = {}
    async resume() {}
    async suspend() {}
    async close() {}
    async decodeAudioData() { return makeBuffer() }
    createBufferSource() { return new FakeSource() }
  }
  const audioContext = new FakeAudioContext()
  const player = playChapter({
    start: 0, count: 1, rate: 1, audioContext,
    segment: () => ({ blob: new Blob(['audio']), text: '测试。' }),
    onPlaying: index => played.push(index), onEnd() {}, onFallback() {},
  })
  t.after(() => player.stop())
  for (let i = 0; i < 30 && !scheduled.length; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 1)
  assert.deepEqual(played, [], 'Queued lead-in silence is not highlighted as speech')
  audioContext.currentTime = scheduled[0].when + 0.019
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.deepEqual(played, [])
  audioContext.currentTime += 0.002
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.deepEqual(played, [0], 'Highlight begins when the retained lead-in ends')
})

test('a decode failure falls back at the failed segment after scheduled speech finishes', async t => {
  const scheduled = []
  let fallback
  class FakeSource {
    onended = null
    connect() {}
    disconnect() {}
    start() { scheduled.push(this) }
    stop() {}
    end() { this.onended?.() }
  }
  class FakeAudioContext {
    state = 'running'
    currentTime = 0
    destination = {}
    async resume() {}
    async suspend() {}
    async close() {}
    async decodeAudioData(data) {
      if (new Uint8Array(data)[0] === 1) throw new Error('bad audio')
      return makeBuffer()
    }
    createBufferSource() { return new FakeSource() }
  }
  const audioContext = new FakeAudioContext()
  const player = playChapter({
    start: 0, count: 3, rate: 1, audioContext,
    segment: index => ({ blob: new Blob([new Uint8Array([index])]), text: '测试。' }),
    onPlaying() {},
    onEnd() {},
    onFallback: index => { fallback = index },
  })
  t.after(() => player.stop())
  for (let i = 0; i < 30 && !scheduled.length; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 1)
  assert.equal(fallback, undefined, 'Existing scheduled speech is not interrupted by a later bad segment')
  scheduled[0].end()
  assert.equal(fallback, 1, 'The compatibility player resumes from the first undecodable segment')
})

test('pausing while a segment is decoding never lets it start in the background', async t => {
  const scheduled = []
  let releaseDecode
  let decodeCount = 0
  class FakeSource {
    onended = null
    connect() {}
    disconnect() {}
    start() { scheduled.push(this) }
    stop() {}
  }
  class FakeAudioContext {
    state = 'running'
    currentTime = 0
    destination = {}
    async resume() {}
    async suspend() { this.state = 'suspended' }
    async close() {}
    decodeAudioData() {
      decodeCount++
      if (decodeCount === 1) return new Promise(resolve => { releaseDecode = () => resolve(makeBuffer()) })
      return Promise.resolve(makeBuffer())
    }
    createBufferSource() { return new FakeSource() }
  }
  const audioContext = new FakeAudioContext()
  const player = playChapter({
    start: 0, count: 1, rate: 1, audioContext,
    segment: () => ({ blob: new Blob(['audio']), text: '测试。' }),
    onPlaying() {},
    onEnd() {},
    onFallback() {},
  })
  t.after(() => player.stop())
  for (let i = 0; i < 30 && !releaseDecode; i++) await new Promise(resolve => setImmediate(resolve))
  player.pause()
  releaseDecode()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 0, 'Decoded audio is not scheduled while paused')
  await player.resume()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 1, 'Resume safely retries the unscheduled segment')
})

test('a long paragraph bounds decoded lookahead until it finishes', async t => {
  const scheduled = []
  class FakeSource {
    onended = null
    connect() {}
    disconnect() {}
    start(when, offset, duration) { scheduled.push({ source: this, when, offset, duration }) }
    stop() {}
    finish() { this.onended?.() }
  }
  class FakeAudioContext {
    state = 'running'
    currentTime = 0
    destination = {}
    async resume() {}
    async suspend() {}
    async close() {}
    async decodeAudioData(data) {
      if (new Uint8Array(data)[0] !== 0) return makeBuffer()
      const samples = new Float32Array(60_000)
      samples.fill(0.01, 200, 59_900)
      return { ...makeBuffer(), length: samples.length, duration: 60, getChannelData: () => samples }
    }
    createBufferSource() { return new FakeSource() }
  }
  const audioContext = new FakeAudioContext()
  const player = playChapter({
    start: 0, count: 3, rate: 1, audioContext,
    segment: index => ({ blob: new Blob([new Uint8Array([index])]), text: '长段落。' }),
    onPlaying() {},
    onEnd() {},
    onFallback() {},
  })
  t.after(() => player.stop())
  for (let i = 0; i < 30 && !scheduled.length; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 1, 'A 60-second paragraph does not trigger multiple long PCM buffers')
  scheduled[0].source.finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 2, 'The next paragraph is prepared when the long segment finishes')
})

test('the user-activated chapter audio clock is reused and remains open between playbacks', async t => {
  const original = globalThis.AudioContext
  let created = 0
  let closed = false
  class FakeSource {
    onended = null
    connect() {}
    disconnect() {}
    start() {}
    stop() {}
  }
  class FakeAudioContext {
    state = 'suspended'
    currentTime = 0
    destination = {}
    constructor() { created++ }
    async resume() { this.state = 'running' }
    async suspend() { this.state = 'suspended' }
    async close() { closed = true; this.state = 'closed' }
    async decodeAudioData() { return makeBuffer() }
    createBufferSource() { return new FakeSource() }
  }
  globalThis.AudioContext = FakeAudioContext
  t.after(() => { globalThis.AudioContext = original })
  assert.equal(warmChapterAudioContext(), true)
  const options = {
    start: 0, count: 1, rate: 1,
    segment: () => ({ blob: new Blob(['audio']), text: '测试。' }),
    onPlaying() {}, onEnd() {}, onFallback() {},
  }
  const first = playChapter(options)
  t.after(() => first.stop())
  for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve))
  first.stop()
  const second = playChapter(options)
  t.after(() => second.stop())
  assert.equal(created, 1)
  assert.equal(closed, false)
})
