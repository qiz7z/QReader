import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const source = fs.readFileSync(new URL('../server/local-tts.cjs', import.meta.url), 'utf8')

// Exercise the real download lifecycle with controllable child processes.
// No model download, registry access or native speech engine is needed.
function harness(t, sherpa = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qreader-tts-'))
  const children = []
  const childProcess = {
    execSync() { throw new Error('No system proxy in this test') },
    spawn(bin, args) {
      const child = new EventEmitter()
      Object.assign(child, { bin, args, stdout: new EventEmitter(), stderr: new EventEmitter(), closed: false })
      child.finish = code => { child.closed = true; child.emit('close', code) }
      child.kill = () => child.finish(1)
      children.push(child)
      return child
    },
  }
  const module = { exports: {} }
  const env = { QR_TTS_MODELS_DIR: root }
  vm.runInNewContext(source, {
    module, exports: module.exports, Buffer, setTimeout, clearTimeout,
    process: { platform: process.platform, env },
    console: { log() {}, warn() {}, error() {} },
    require: name => name === 'child_process' ? childProcess
      : name === './gpu-tts.cjs' ? require('../server/gpu-tts.cjs')
      : name === './kokoro-lexicon.cjs' ? require('../server/kokoro-lexicon.cjs')
      : name === 'sherpa-onnx-node' && sherpa ? sherpa : require(name),
  })
  t.after(() => {
    children.filter(child => !child.closed).forEach(child => child.kill())
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { tts: module.exports, root, children, env }
}

const settle = () => new Promise(resolve => setImmediate(resolve))

function installFixture(root) {
  for (const [dir, files] of [
    ['vits-melo-tts-zh_en', ['lexicon.txt', 'tokens.txt']],
    ['kokoro-multi-lang-v1_1', ['voices.bin', 'tokens.txt']],
  ]) {
    const target = path.join(root, dir)
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'model.onnx'), '')
    fs.truncateSync(path.join(target, 'model.onnx'), 51 * 1024 * 1024)
    for (const file of files) fs.writeFileSync(path.join(target, file), 'fixture')
  }
}

test('native inference settings are nested under model and status reports the effective CPU settings', async t => {
  let config
  const { tts, root, env } = harness(t, { OfflineTts: class {
    constructor(value) { config = value }
    async generateAsync() { return { samples: new Float32Array(128), sampleRate: 24000 } }
  } })
  installFixture(root)
  assert.ok(tts.getStatus().threads <= 2, 'Default CPU budget is conservative even on high-core devices')
  env.QR_TTS_THREADS = '8'
  env.QR_TTS_PROVIDER = 'cuda'
  await tts.synthesize('local:melo', '测试推理参数')
  assert.equal(config.model.numThreads, 8, 'Top-level settings are ignored by the native runtime')
  assert.equal(config.model.provider, 'cpu', 'The bundled CPU runtime must not pretend to use CUDA')
  assert.equal(config.numThreads, undefined)
  assert.equal(tts.getStatus().threads, 8)
  assert.equal(tts.getStatus().provider, 'cpu')
  assert.equal(tts.getStatus().requestedProvider, 'cuda')
})

test('duplicate and repeated requests reuse audio, while speaker and speed changes synthesize separately', async t => {
  const calls = []
  const { tts, root } = harness(t, { OfflineTts: class {
    async generateAsync(request) {
      calls.push(request)
      await settle()
      return { samples: new Float32Array(128).fill(0.25), sampleRate: 24000 }
    }
  } })
  installFixture(root)
  const [a, b] = await Promise.all([
    tts.synthesize('local:kokoro:0', '测试音频'),
    tts.synthesize('local:kokoro:0', '测试音频'),
  ])
  assert.equal(calls.length, 1)
  assert.equal(a, b)
  assert.equal(a.toString('ascii', 0, 4), 'RIFF')
  await tts.synthesize('local:kokoro:0', '<p>测试音频</p>')
  assert.equal(calls.length, 1, 'Replay after stopping uses the server cache')
  await tts.synthesize('local:kokoro:10', '测试音频')
  await tts.synthesize('local:kokoro:0', '测试音频', '+20%')
  await tts.synthesize('local:melo', '测试音频')
  assert.equal(calls.length, 4)
})

test('Kokoro keeps known English, splits compounds, and spells unknown names without changing Melo input', async t => {
  const configs = []
  const requests = []
  const { tts, root } = harness(t, { OfflineTts: class {
    constructor(value) { configs.push(value.model) }
    async generateAsync(request) {
      requests.push(request)
      return { samples: new Float32Array(128), sampleRate: 24000 }
    }
  } })
  installFixture(root)
  const dir = path.join(root, 'kokoro-multi-lang-v1_1')
  const zh = path.join(dir, 'lexicon-zh.txt')
  const en = path.join(dir, 'lexicon-us-en.txt')
  const words = [...'abcdefghijklmnopqrstuvwxyz', 'hello', 'reader', 'read', 'est', "don't", 'micro', 'soft', 'micros', 'oft']
  fs.writeFileSync(en, words.map(word => word + ' phonemes').join('\r\n'))
  const text = '你好Hello，QReader / Readest / ZYX / Microsoft，Don’t！'
  await tts.synthesize('local:kokoro:20', text, '+20%')
  assert.equal(configs[0].kokoro.lexicon, [zh, en].join(','))
  assert.equal(requests[0].text, "你好Hello，Q Reader / Read est / z y x / Micro soft，Don't！")
  assert.equal(requests[0].speed, 1.2)
  assert.equal(requests[0].sid, 20)
  await tts.synthesize('local:melo', text)
  assert.equal(requests[1].text, text)
})

test('Kokoro can use a British lexicon or spell names on a Chinese-only installation', t => {
  const { root } = harness(t)
  const { kokoroLexicon, prepareKokoroText } = require('../server/kokoro-lexicon.cjs')
  const zh = path.join(root, 'lexicon-zh.txt')
  assert.equal(kokoroLexicon(root), zh)
  assert.equal(prepareKokoroText('读ABC。', root), '读诶 比 西。')
  const gb = path.join(root, 'lexicon-gb-en.txt')
  fs.writeFileSync(gb, 'colour k\n')
  assert.equal(kokoroLexicon(root), [zh, gb].join(','))
  assert.equal(prepareKokoroText('读Colour。', root), '读Colour。')
})

test('failed synthesis is retriable and does not block subsequent queued requests', async t => {
  let calls = 0
  const { tts, root } = harness(t, { OfflineTts: class {
    async generateAsync() {
      if (++calls === 1) throw new Error('fixture inference failed')
      return { samples: new Float32Array(128), sampleRate: 24000 }
    }
  } })
  installFixture(root)
  await assert.rejects(tts.synthesize('local:melo', '需要重试'), /fixture inference failed/)
  await tts.synthesize('local:melo', '需要重试')
  await tts.synthesize('local:melo', '下一段')
  assert.equal(calls, 3)
})

test('audio cache evicts the least recently used entry at its entry limit', async t => {
  let calls = 0
  const { tts, root } = harness(t, { OfflineTts: class {
    async generateAsync() {
      calls++
      return { samples: new Float32Array(128), sampleRate: 24000 }
    }
  } })
  installFixture(root)
  for (let i = 0; i < 256; i++) await tts.synthesize('local:melo', `段落${i}`)
  await tts.synthesize('local:melo', '段落0') // refresh the oldest entry
  await tts.synthesize('local:melo', '段落256')
  assert.equal(calls, 257)
  await tts.synthesize('local:melo', '段落0')
  assert.equal(calls, 257, 'Recently used audio stays cached')
  await tts.synthesize('local:melo', '段落1')
  assert.equal(calls, 258, 'The oldest unused audio is regenerated')
})

test('model download reports final response bytes, installation and verified completion', async t => {
  const { tts, root, children } = harness(t)
  assert.equal((await tts.downloadModel('melo')).started, true)
  assert.equal(tts.getStatus().downloadProgress.phase, 'connecting')
  await assert.rejects(tts.downloadModel('kokoro'), /已有下载任务/)
  const curl = children[0]
  assert.ok(curl.args.includes('--dump-header'))
  curl.stdout.emit('data', Buffer.from('HTTP/1.1 302 Found\r\nContent-Length: 5\r\n\r\nHTTP/2 200\r\nContent-Len'))
  curl.stdout.emit('data', Buffer.from('gth: 1000\r\n\r\n'))
  fs.writeFileSync(path.join(root, 'melo.download.tar.bz2'), Buffer.alloc(400))
  let progress = tts.getStatus().downloadProgress
  assert.equal(progress.totalBytes, 1000, 'Redirect length must not be used as the download total')
  assert.equal(progress.receivedBytes, 400)
  assert.equal(progress.phase, 'downloading')
  fs.appendFileSync(path.join(root, 'melo.download.tar.bz2'), Buffer.alloc(600))
  curl.finish(0)
  await settle()
  progress = tts.getStatus().downloadProgress
  assert.equal(progress.phase, 'extracting')
  assert.equal(progress.receivedBytes, 1000)
  assert.equal(tts.getStatus().melo, false, 'A downloaded archive is not an installed voice')
  const tar = children[1]
  const extracted = path.join(root, '.extract-melo', 'vits-melo-tts-zh_en')
  fs.mkdirSync(extracted, { recursive: true })
  fs.writeFileSync(path.join(extracted, 'model.onnx'), '')
  fs.truncateSync(path.join(extracted, 'model.onnx'), 51 * 1024 * 1024)
  fs.writeFileSync(path.join(extracted, 'lexicon.txt'), 'fixture')
  fs.writeFileSync(path.join(extracted, 'tokens.txt'), 'fixture')
  tar.finish(0)
  await settle()
  const status = tts.getStatus()
  assert.equal(status.melo, true)
  assert.equal(status.downloading, null)
  assert.equal(status.downloadProgress.phase, 'complete')
  assert.equal(status.downloadError, null)
})

test('unknown content length stays unknown and a failed download can be retried', async t => {
  const { tts, root, children } = harness(t)
  await tts.downloadModel('kokoro')
  children[0].stdout.emit('data', Buffer.from('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'))
  fs.writeFileSync(path.join(root, 'kokoro.download.tar.bz2'), Buffer.alloc(120))
  assert.equal(tts.getStatus().downloadProgress.totalBytes, null)
  assert.equal(tts.getStatus().downloadProgress.receivedBytes, 120)
  children[0].stderr.emit('data', Buffer.from('connection interrupted'))
  children[0].finish(22)
  await settle()
  assert.equal(tts.getStatus().downloading, null)
  assert.equal(tts.getStatus().downloadProgress.phase, 'error')
  assert.match(tts.getStatus().downloadError, /connection interrupted/)
  assert.equal(fs.existsSync(path.join(root, 'kokoro.download.tar.bz2')), false)
  await tts.downloadModel('kokoro')
  assert.equal(tts.getStatus().downloadError, null)
  assert.equal(tts.getStatus().downloadProgress.receivedBytes, 0)
  children[1].finish(1)
  await settle()
})

test('download directory failure does not leave installation permanently busy', async t => {
  const { tts, root, env } = harness(t)
  const blocked = path.join(root, 'file-instead-of-directory')
  fs.writeFileSync(blocked, 'fixture')
  env.QR_TTS_MODELS_DIR = blocked
  await assert.rejects(tts.downloadModel('melo'))
  assert.equal(tts.getStatus().downloading, null)
})
