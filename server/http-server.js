import http from 'http';
import msedgeTTS from 'msedge-tts';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const localTTS = require('./local-tts.cjs');
const { handleGpuRequest } = require('./tts-gpu-http.cjs');

const { MsEdgeTTS, OUTPUT_FORMAT } = msedgeTTS;

const PORT = 3004;
const REQUEST_TIMEOUT = 15000; // 15s 超时
const MAX_BODY_SIZE = 1024 * 1024; // 请求体上限 1MB，防止恶意大包耗尽内存

// 三层架构第 2 层：本地离线引擎的默认音色（Edge 失败时按此顺序降级）
function pickLocalFallback() {
  const st = localTTS.getStatus();
  if (st.melo) return 'local:melo';
  if (st.kokoro) return 'local:kokoro:0';
  return null;
}

/**
 * 合成一段文本为 MP3 Buffer。
 * 使用 msedge-tts（2026-10 仍活跃维护，适配微软新 DRM 校验）。
 * 旧库 edge-tts-universal 的 WebSocket 握手被微软 403 拒绝（DRM 轮换后未跟进）。
 */
async function synthesize(text, voice, rate, volume, pitch) {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    // 签名是 toStream(input, options)：文本在前、韵律参数在后
    // （误传单对象会把 "[object Object]" 当作待读文本）
    const { audioStream } = tts.toStream(text, { rate, volume, pitch });
    const chunks = [];
    for await (const chunk of audioStream) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    if (buffer.length === 0) throw new Error('No audio was received');
    return buffer;
  } finally {
    try { tts.close(); } catch {}
  }
}

/** 带超时与重试的合成（微软服务偶发空音频/抖动） */
async function synthesizeWithRetry(text, voice, rate, volume, pitch, maxRetries = 2) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('TTS 合成超时')), REQUEST_TIMEOUT)
      );
      const buffer = await Promise.race([
        synthesize(text, voice, rate, volume, pitch),
        timeout
      ]);
      if (buffer.length > 0) return buffer;
      console.log(`[TTS] 第${attempt}次: 收到空音频${attempt < maxRetries ? '，重试...' : ''}`);
      lastErr = new Error('No audio was received');
    } catch (err) {
      lastErr = err;
      console.log(`[TTS] 第${attempt}次失败: ${err.message}${attempt < maxRetries ? '，重试...' : ''}`);
      if (attempt < maxRetries) await new Promise(r => setTimeout(r, 800));
    }
  }
  throw lastErr;
}

/**
 * 统一入口：三层降级。
 *  voice 以 'local:' 开头 → 直接走本地引擎（未安装则报错）
 *  其他 → Edge 优先，失败自动降级到本地离线；本地也未安装时抛 NO_LOCAL
 *  返回 { buffer, contentType, engine }
 */
async function synthesizeAny(text, voice, rate, volume, pitch) {
  // 1. 用户显式选择本地音色
  if (voice && voice.startsWith('local:')) {
    const buffer = await localTTS.synthesize(voice, text, rate);
    return { buffer, contentType: 'audio/wav', engine: 'local' };
  }

  // 2. Edge 在线优先
  try {
    const buffer = await synthesizeWithRetry(text, voice || 'zh-CN-XiaoxiaoNeural', rate, volume, pitch);
    return { buffer, contentType: 'audio/mpeg', engine: 'edge' };
  } catch (edgeErr) {
    // 3. 降级到本地离线
    const fallback = pickLocalFallback();
    if (!fallback) {
      const e = new Error(edgeErr.message);
      e.code = 'NO_LOCAL';
      throw e;
    }
    console.log(`[TTS] Edge 失败（${edgeErr.message}），降级本地离线 → ${fallback}`);
    const buffer = await localTTS.synthesize(fallback, text, rate);
    return { buffer, contentType: 'audio/wav', engine: 'local' };
  }
}

const PROXY = process.env.TTS_PROXY || ''; // msedge-tts 直连稳定，代理仅在显式配置时提示

const server = http.createServer(async (req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  if (await handleGpuRequest(req, res, localTTS)) return;

  // 健康检查
  if (req.url === '/api/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', proxy: PROXY || 'none', timestamp: new Date().toISOString() }));
    return;
  }

  // TTS 批量合成（一次请求合成多句，减少连接开销）
  if (req.url === '/api/tts/batch' && req.method === 'POST') {
    let body = '';
    let oversized = false;
    req.on('data', chunk => {
      body += chunk.toString();
      if (body.length > MAX_BODY_SIZE) { oversized = true; req.destroy(); }
    });

    req.on('end', async () => {
      try {
        const { sentences, voice = 'zh-CN-XiaoxiaoNeural', rate = '+0%', volume = '+0%', pitch = '+0Hz' } = JSON.parse(body);

        if (!sentences || !Array.isArray(sentences) || sentences.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '缺少 sentences 参数或为空数组' }));
          return;
        }

        // 拼接所有句子
        const combinedText = sentences
          .map(s => typeof s === 'string' ? s.replace(/<[^>]*>/g, ' ').trim() : '')
          .filter(s => s.length > 0)
          .join('\n');

        if (!combinedText) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '所有句子均为空' }));
          return;
        }

        console.log(`[TTS] 批量请求: ${sentences.length}句, voice=${voice}, rate=${rate}, total=${combinedText.length}字`);

        const { buffer: audioBuffer, contentType, engine } = await synthesizeAny(combinedText, voice, rate, volume, pitch);

        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': audioBuffer.length,
          'X-TTS-Engine': engine,
          'Cache-Control': 'no-cache'
        });
        res.end(audioBuffer);
        console.log(`[TTS] 批量完成: ${audioBuffer.length} bytes (${engine})`);
      } catch (error) {
        console.error('[TTS Batch] 错误:', error.message);
        const statusCode = error.code === 'NO_LOCAL' ? 503 : (error.message === 'TTS 合成超时' ? 504 : 500);
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'TTS 合成失败', message: error.message, code: error.code || null }));
      }
    });
    return;
  }

  // 本地离线语音包状态（三层架构第 2 层）
  if (req.url === '/api/tts/local/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(localTTS.getStatus()));
    return;
  }

  // 下载本地语音包（后台执行，用 status 轮询结果）
  if (req.url === '/api/tts/local/download' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c.toString(); });
    req.on('end', async () => {
      try {
        const { model } = JSON.parse(body);
        if (!['melo', 'kokoro'].includes(model)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '无效模型名，仅支持 melo / kokoro' }));
          return;
        }
        const r = await localTTS.downloadModel(model);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(r));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '启动下载失败', message: error.message }));
      }
    });
    return;
  }

  // TTS 单句合成（兼容旧版本）
  if (req.url === '/api/tts' && req.method === 'POST') {
    let body = '';
    let oversized = false;
    req.on('data', chunk => {
      body += chunk.toString();
      if (body.length > MAX_BODY_SIZE) { oversized = true; req.destroy(); }
    });

    req.on('end', async () => {
      try {
        const { text, voice = 'zh-CN-XiaoxiaoNeural', rate = '+0%', volume = '+0%', pitch = '+0Hz' } = JSON.parse(body);

        if (!text || typeof text !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '缺少 text 参数' }));
          return;
        }

        const cleanText = text.replace(/<[^>]*>/g, ' ').trim();
        if (!cleanText) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '文本内容为空' }));
          return;
        }

        console.log(`[TTS] 请求: voice=${voice}, rate=${rate}, text="${cleanText.substring(0, 50)}..."`);

        // 统一入口：local: 直连本地引擎 / Edge 优先失败降级本地
        const { buffer: audioBuffer, contentType, engine } = await synthesizeAny(cleanText, voice, rate, volume, pitch);

        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': audioBuffer.length,
          'X-TTS-Engine': engine,
          'Cache-Control': 'no-cache'
        });
        res.end(audioBuffer);
        console.log(`[TTS] 完成: ${audioBuffer.length} bytes (${engine})`);
      } catch (error) {
        console.error('[TTS] 错误:', error.message);
        const statusCode = error.code === 'NO_LOCAL' ? 503 : (error.message === 'TTS 合成超时' ? 504 : 500);
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'TTS 合成失败', message: error.message, code: error.code || null }));
      }
    });
    return;
  }

  // 404
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

// 仅监听本机回环地址，避免局域网内其他设备访问 TTS 服务
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[TTS Server] 运行在 http://localhost:${PORT}`);
  console.log(`[TTS Server] 代理: ${PROXY || '未设置（直连）'}`);
  console.log(`[TTS Server] 提示: 如需代理，请设置环境变量 TTS_PROXY，如 TTS_PROXY=http://127.0.0.1:10809`);
  console.log(`[TTS Server] 单句端点: POST http://localhost:${PORT}/api/tts`);
  console.log(`[TTS Server] 批量端点: POST http://localhost:${PORT}/api/tts/batch`);
});

// 优雅退出
process.on('SIGINT', () => {
  localTTS.stopGpu();
  console.log('[TTS Server] 正在关闭...');
  server.close(() => process.exit(0));
});

// 未捕获异常
process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason);
});
