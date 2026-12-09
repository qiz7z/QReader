// Installs a separately downloaded GPU runtime without changing CPU dependencies.
// node scripts/configure-tts-gpu.cjs <sherpa GPU lib directory> <CUDA bin> <cuDNN bin>
const fs = require('fs')
const path = require('path')
const { modelsRoot } = require('../server/local-tts.cjs')
const args = process.argv.slice(2)
if (args.length !== 3) throw new Error('需要 GPU lib、CUDA bin 和 cuDNN bin 三个目录')
const [source, cuda, cudnn] = args.map(p => path.resolve(p))
const files = ['sherpa-onnx-c-api.dll', 'sherpa-onnx-cxx-api.dll', 'onnxruntime.dll', 'onnxruntime_providers_cuda.dll', 'onnxruntime_providers_shared.dll']
for (const file of files) fs.accessSync(path.join(source, file))
for (const file of ['cublas64_13.dll', 'cublasLt64_13.dll', 'cudart64_13.dll']) fs.accessSync(path.join(cuda, file))
fs.accessSync(path.join(cudnn, 'cudnn64_9.dll'))
const target = path.join(modelsRoot(), 'gpu-runtime')
if (fs.existsSync(target)) throw new Error(`目标已存在，请先检查现有配置: ${target}`)
fs.mkdirSync(target, { recursive: true })
for (const file of files) fs.copyFileSync(path.join(source, file), path.join(target, file))
fs.copyFileSync(require.resolve('sherpa-onnx-win-x64/sherpa-onnx.node'), path.join(target, 'sherpa-onnx.node'))
fs.writeFileSync(path.join(target, 'runtime.json'), JSON.stringify({ version: '2.0.1', dllPaths: [cuda, cudnn] }, null, 2))
console.log(`加速组件已配置: ${target}。GPU 仍默认关闭，请在朗读面板检测并手动开启。`)
