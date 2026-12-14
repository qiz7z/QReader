// A separate process owns CUDA contexts, so disabling GPU actually releases VRAM.
const path = require('path')
const fs = require('fs')
const { kokoroLexicon } = require('./kokoro-lexicon.cjs')
const engines = new Map()
const addon = require(process.env.QR_GPU_ADDON)

function engine(name) {
  if (engines.has(name)) return engines.get(name)
  const root = process.env.QR_TTS_MODELS_DIR
  const dir = path.join(root, name === 'melo' ? 'vits-melo-tts-zh_en' : 'kokoro-multi-lang-v1_1')
  const model = name === 'melo'
    ? { vits: { model: path.join(dir, 'model.onnx'), lexicon: path.join(dir, 'lexicon.txt'), tokens: path.join(dir, 'tokens.txt'), dictDir: path.join(dir, 'dict') } }
    : { kokoro: { model: path.join(dir, 'model.onnx'), voices: path.join(dir, 'voices.bin'), tokens: path.join(dir, 'tokens.txt'), lexicon: kokoroLexicon(dir), dictDir: path.join(dir, 'dict') } }
  const handle = addon.createOfflineTts({ model: { ...model, provider: 'cuda', numThreads: 2, debug: 0 } })
  engines.set(name, handle)
  return handle
}

async function generate({ name, text, sid = 0, speed = 1 }) {
  const audio = await addon.offlineTtsGenerateAsync(engine(name), { text, sid, speed })
  if (!audio || audio.samples.length < 100) throw new Error('GPU 未生成有效音频')
  return audio
}

let chain = Promise.resolve()
process.on('message', request => {
  chain = chain.then(async () => {
    try {
      if (request.type === 'warmup') {
        const name = fs.existsSync(path.join(process.env.QR_TTS_MODELS_DIR, 'vits-melo-tts-zh_en', 'model.onnx')) ? 'melo' : 'kokoro'
        await generate({ name, text: '语音准备就绪。' })
        process.send?.({ id: request.id, ready: true })
      } else {
        const audio = await generate(request)
        process.send?.({ id: request.id, samples: audio.samples, sampleRate: audio.sampleRate })
      }
    } catch (error) { process.send?.({ id: request.id, error: error.message }) }
  }).catch(() => {})
})
process.on('disconnect', () => process.exit(0))
