// Run each configuration in its own process so native model memory is released.
// Usage: node scripts/benchmark-tts.cjs [melo|kokoro] [threads] [provider] [nested|legacy] [segments]
const path = require('node:path')
const { performance } = require('node:perf_hooks')
// For isolated GPU probes, point to a copy of the addon beside the GPU DLLs.
// Production dependencies are never replaced by this benchmark.
const addon = process.env.QR_TTS_BENCH_ADDON ? require(process.env.QR_TTS_BENCH_ADDON) : null
const sherpa = addon ? { OfflineTts: class {
  constructor(config) { this.handle = addon.createOfflineTts(config) }
  generateAsync(request) { return addon.offlineTtsGenerateAsync(this.handle, request) }
} } : require('sherpa-onnx-node')
const { modelsRoot } = require('../server/local-tts.cjs')
const { kokoroLexicon } = require('../server/kokoro-lexicon.cjs')

async function main() {
  const [name = 'melo', threads = '6', provider = 'cpu', layout = 'nested', segments = '1'] = process.argv.slice(2)
  if (!['melo', 'kokoro'].includes(name) || !['nested', 'legacy'].includes(layout)
    || !Number.isInteger(Number(threads)) || Number(threads) < 1 || Number(threads) > 24
    || !Number.isInteger(Number(segments)) || Number(segments) < 1 || Number(segments) > 100) {
    throw new Error('Use melo|kokoro, 1–24 threads, nested|legacy, and 1–100 segments')
  }
  const dir = path.join(modelsRoot(), name === 'melo' ? 'vits-melo-tts-zh_en' : 'kokoro-multi-lang-v1_1')
  const model = name === 'melo'
    ? { vits: { model: path.join(dir, 'model.onnx'), lexicon: path.join(dir, 'lexicon.txt'), dictDir: path.join(dir, 'dict'), tokens: path.join(dir, 'tokens.txt') } }
    : { kokoro: { model: path.join(dir, 'model.onnx'), voices: path.join(dir, 'voices.bin'), tokens: path.join(dir, 'tokens.txt'), dictDir: path.join(dir, 'dict'), lexicon: kokoroLexicon(dir) } }
  const settings = { numThreads: Number(threads), provider, debug: 0 }
  const config = layout === 'legacy' ? { model, ...settings } : { model: { ...model, ...settings } }
  const loaded = performance.now()
  const tts = new sherpa.OfflineTts(config)
  const loadMs = Math.round(performance.now() - loaded)
  const text = '清晨的阳光穿过窗户，轻轻落在书页上。他翻开手中的书，开始了新一天的阅读。'
  const samples = []
  let audioSeconds = 0
  for (let i = 0; i < 3; i++) {
    const start = performance.now()
    let duration = 0
    for (let segment = 0; segment < Number(segments); segment++) {
      const audio = await tts.generateAsync({ text, sid: 0, speed: 1 })
      if (!audio || audio.samples.length < 100) throw new Error('Synthesis returned empty audio')
      duration += audio.samples.length / audio.sampleRate
    }
    samples.push(Math.round(performance.now() - start))
    audioSeconds = +duration.toFixed(2)
  }
  console.log(JSON.stringify({ name, provider, threads: Number(threads), layout, segments: Number(segments), loadMs, samples, audioSeconds, warmMs: Math.round((samples[1] + samples[2]) / 2) }))
}

main().catch(error => { console.error(error); process.exitCode = 1 })
