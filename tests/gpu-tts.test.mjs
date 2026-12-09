import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
const source = fs.readFileSync(new URL('../server/gpu-tts.cjs', import.meta.url), 'utf8')

function harness(t, { missing = false, fail = false, fallback = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qreader-gpu-test-'))
  const lib = path.join(root, 'gpu-runtime')
  const dependencies = path.join(root, 'cuda')
  fs.mkdirSync(lib)
  fs.mkdirSync(dependencies)
  for (const file of ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'sherpa-onnx-cxx-api.dll', 'onnxruntime.dll', 'onnxruntime_providers_cuda.dll', 'onnxruntime_providers_shared.dll']) fs.writeFileSync(path.join(lib, file), '')
  for (const file of ['cublas64_13.dll', 'cublasLt64_13.dll', 'cudart64_13.dll', 'cudnn64_9.dll']) fs.writeFileSync(path.join(dependencies, file), '')
  if (!missing) fs.writeFileSync(path.join(lib, 'runtime.json'), JSON.stringify({ version: '2.0.1', dllPaths: [dependencies] }))
  fs.mkdirSync(path.join(root, 'vits-melo-tts-zh_en'))
  fs.writeFileSync(path.join(root, 'vits-melo-tts-zh_en', 'model.onnx'), '')
  const children = []
  const idleCallbacks = []
  const module = { exports: {} }
  vm.runInNewContext(source, {
    module, __dirname: path.resolve('server'), process: { platform: 'win32', arch: 'x64', env: { PATH: 'original' } },
    setTimeout(callback, ms) {
      if (ms === 30000) { idleCallbacks.push(callback); return { unref() {} } }
      return setTimeout(callback, ms)
    },
    clearTimeout(value) { if (typeof value === 'object' && value?.unref && !value.hasRef) return; clearTimeout(value) },
    require: name => ({ fs, path, child_process: {
      execFile(_bin, _args, _options, callback) { callback(null, 'NVIDIA fixture, 8192\n') },
      fork(_file, _args, options) {
        const child = new EventEmitter()
        Object.assign(child, { stderr: new EventEmitter(), connected: true, killed: false, options })
        child.kill = () => { child.killed = true; child.connected = false; child.emit('exit', 0) }
        child.send = (request, callback) => {
          callback?.(null)
          queueMicrotask(() => {
            if (fallback) child.stderr.emit('data', Buffer.from('Fallback to cpu!'))
            child.emit('message', fail && request.type === 'generate'
              ? { id: request.id, error: 'GPU inference failed' }
              : { id: request.id, ready: true, samples: new Float32Array(128), sampleRate: 24000 })
          })
        }
        children.push(child)
        return child
      },
    } })[name],
  })
  const gpu = module.exports.createGpuTts(() => root)
  t.after(() => { gpu.stop(); fs.rmSync(root, { recursive: true, force: true }) })
  return { gpu, children, idleCallbacks }
}

test('GPU defaults off and detection never starts a worker; explicit enable and disable control its lifetime', async t => {
  const { gpu, children } = harness(t)
  assert.equal(gpu.status().enabled, false)
  assert.equal((await gpu.detect()).available, true)
  assert.equal(children.length, 0)
  const enabled = await gpu.setEnabled(true)
  assert.equal(enabled.enabled, true)
  assert.equal(children.length, 1)
  assert.equal(children[0].options.windowsHide, true)
  assert.equal(children[0].options.serialization, 'advanced')
  assert.equal((await gpu.generate({ name: 'melo', text: '测试' })).sampleRate, 24000)
  await gpu.setEnabled(false)
  assert.equal(gpu.status().enabled, false)
  assert.equal(children[0].killed, true)
})

test('missing components cannot enable GPU even when NVIDIA hardware is present', async t => {
  const { gpu, children } = harness(t, { missing: true })
  assert.equal((await gpu.detect()).available, false)
  assert.match(gpu.status().reason, /组件未就绪/)
  await assert.rejects(gpu.setEnabled(true))
  assert.equal(children.length, 0)
})

test('GPU inference failure disables and kills the worker for CPU fallback', async t => {
  const { gpu, children } = harness(t, { fail: true })
  await gpu.setEnabled(true)
  await assert.rejects(gpu.generate({ name: 'melo', text: '测试' }), /inference failed/)
  assert.equal(gpu.status().enabled, false)
  assert.equal(children[0].killed, true)
})

test('silent native CPU fallback never appears as enabled GPU', async t => {
  const { gpu, children } = harness(t, { fallback: true })
  await assert.rejects(gpu.setEnabled(true), /GPU 不可用/)
  assert.equal(gpu.status().enabled, false)
  assert.equal(children[0].killed, true)
})

test('idle timeout ends the worker and releases its GPU context', async t => {
  const { gpu, children, idleCallbacks } = harness(t)
  await gpu.setEnabled(true)
  idleCallbacks.at(-1)()
  assert.equal(gpu.status().enabled, false)
  assert.equal(children[0].killed, true)
  assert.match(gpu.status().reason, /空闲 30 秒/)
})
