# 离线朗读性能验证

测试日期：2026-12-09。硬件：Intel Core Ultra 9 275HX（24 个逻辑核心），NVIDIA RTX 5060 Laptop（约 8 GB 显存）。运行库：sherpa-onnx 2.0.1 / ONNX Runtime 1.28.2。

## 已部署的优化

- 将 `numThreads`、`provider` 放入 `OfflineTtsConfig.model`。原先放在顶层的设置被原生绑定忽略，线程配置未生效。
- 默认使用省资源 CPU，线程数随核心数调整，最多 2 线程；可通过 `QR_TTS_THREADS` 显式覆盖。增加线程通常会提高 CPU 占用与耗电。
- 在服务内复用成功音频和正在合成的相同请求。缓存键包含模型目录、模型、说话人、有效语速、规范化文本。
- 内存缓存使用 LRU 淘汰，最多 64 MiB / 256 段；进程退出即清除，不向磁盘写入正文或音频。
- 保留整章就绪后播放、失败段重试和取消逻辑；推理实例仍串行调用，避免多个请求竞争同一实例。
- GPU 默认关闭。离线面板先检测硬件与组件，再由用户点击“使用 GPU”；检测本身不创建推理进程、不分配模型显存。
- GPU 模型由独立子进程持有，可取消准备、手动关闭；空闲 30 秒自动关闭并释放显存。异常或原生库静默回退时关闭 GPU，使用 CPU 合成。重启不保留开启状态，不自动安装依赖。

## 历史同文基准（12 线程对比）

每个配置启动独立进程，按顺序执行。文本为：

> 清晨的阳光穿过窗户，轻轻落在书页上。他翻开手中的书，开始了新一天的阅读。

每项合成三次，表中为后两次耗时的平均值，不包括模型加载。原配置与修复后配置的有效线程数不同；这是整个配置修复的收益，不是单纯增加线程的收益。12 线程数据仅作显式调高线程数后的历史比较，不代表当前最多 2 线程默认模式的速度。

| 模型 | 原配置 | 正确配置，12 线程 | 隔离 CUDA 实验 |
| --- | ---: | ---: | ---: |
| MeloTTS | 4666 ms | 868 ms | 437 ms |
| Kokoro #0 | 8415 ms | 1438 ms | 250 ms |

合成结果均为非空音频。MeloTTS 音频约 6.82 秒，Kokoro 约 7.66–7.67 秒。生成存在微小变化，因此不同推理结果不要求字节完全一致。此处只测短段，不能据此承诺所有章节有相同倍数的提升。

当时 12 线程 HTTP 服务端到端实测（含首次模型加载、WAV 打包和传输）：

| 模型 | 首次请求 | 缓存请求 |
| --- | ---: | ---: |
| MeloTTS | 2895 ms | 5 ms |
| Kokoro #0 | 2508 ms | 26 ms |

缓存请求与首次结果字节一致，并验证了 WAV 头及音频时长。

## 按需 GPU 与资源释放

官方 Windows CUDA 13 / cuDNN 9 运行库已在临时目录隔离测试。归档 SHA-256 为 `206f56c80cca702ca564fb21e48462f4210a13f941de32c336a4c6debb1e9efb`，与发行页一致。复制原生 addon 至隔离的 GPU DLL 目录，通过子进程专属 PATH 加载 CUDA 13.1 和 cuDNN 9.19，未替换项目的 CPU 依赖。

GPU 热启动有额外收益，但最初测得 MeloTTS 首次模型加载加首次合成约 20.5 秒，Kokoro 约 18.3 秒，因此界面提示首次准备可能约 20 秒并支持取消。默认选择最多 2 线程的 CPU；`QR_TTS_PROVIDER=cuda` 不会自动开启 GPU，状态接口报告实际 provider 和 GPU 状态。

当前预览已接入手动开关：先点击“检测 GPU”，环境可用后点击“使用 GPU”，停止朗读后可切换模式。检测只检查 Windows x64、NVIDIA 显存（至少 2 GB）、运行库与依赖文件，实际可用性由启动预热进一步验证；缺失组件、启动失败或推理失败均回退 CPU。

本机集成验证：检测 RTX 5060 Laptop 后仍保持关闭；已有 CUDA 缓存时开启预热约 9.2 秒，单次短段合成 337 ms，生成有效音频。开启时可见独立 Node GPU 进程；关闭后该进程消失，`nvidia-smi` 未再列出 QReader GPU 工作进程。此数据不能代表其他硬件或整章耗时。

## 开发者配置可选 GPU 组件

普通用户无需安装 GPU 组件即可使用 CPU 离线朗读。当前可选方案要求 Windows x64、兼容 NVIDIA 显卡、CUDA 13 和 cuDNN 9；应用不会自动下载或修改这些依赖。

由开发者或管理员另行取得与 sherpa-onnx 2.0.1 匹配的官方 GPU 运行库并校验来源后，指定解压后的 `lib`、CUDA DLL 和 cuDNN DLL 目录：

```powershell
node scripts/configure-tts-gpu.cjs "<GPU运行库的lib目录>" "<CUDA的DLL目录>" "<cuDNN的DLL目录>"
```

脚本将 GPU 库及原生 addon 放入模型目录的 `gpu-runtime` 子目录，记录依赖路径，不替换内置 CPU 运行库；目标已存在时拒绝覆盖。配置完成仍默认关闭，需在离线朗读面板检测并手动开启。端点 `POST /api/tts/local/gpu/detect` 仅检测，`POST /api/tts/local/gpu` 接收 `{ "enabled": true/false }`；开发服务与 Electron 使用同一实现。

## 复现

```powershell
node scripts/benchmark-tts.cjs melo 6 cpu legacy
node scripts/benchmark-tts.cjs melo 12 cpu nested
node scripts/benchmark-tts.cjs kokoro 6 cpu legacy
node scripts/benchmark-tts.cjs kokoro 12 cpu nested
```

可追加段数，例如 `node scripts/benchmark-tts.cjs melo 12 cpu nested 10`，串行合成十段。此脚本直接测推理，不经过服务缓存。避免同时运行其他基准，否则 CPU 争用会影响比较。

隔离 GPU 基准使用 `QR_TTS_BENCH_ADDON` 指定 GPU DLL 同目录下的 addon，运行脚本前在该子进程的 PATH 加入匹配的 CUDA、cuDNN 目录。该变量只供基准使用。

验证通过：36 项单元测试、类型检查、生产构建、朗读浏览器回归、阅读浏览器回归。
