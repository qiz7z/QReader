import http from 'http';
import msedgeTTS from 'msedge-tts';

const { MsEdgeTTS, OUTPUT_FORMAT } = msedgeTTS;

const PORT = 3004;
const REQUEST_TIMEOUT = 15000; // 15s 超时
const MAX_BODY_SIZE = 1024 * 1024; // 请求体上限 1MB，防止恶意大包耗尽内存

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

        const audioBuffer = await synthesizeWithRetry(combinedText, voice, rate, volume, pitch);

        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': audioBuffer.length,
          'Cache-Control': 'no-cache'
        });
        res.end(audioBuffer);
        console.log(`[TTS] 批量完成: ${audioBuffer.length} bytes`);
      } catch (error) {
        console.error('[TTS Batch] 错误:', error.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'TTS 合成失败', message: error.message }));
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

        // 带超时与重试的合成
        const audioBuffer = await synthesizeWithRetry(cleanText, voice, rate, volume, pitch);

        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': audioBuffer.length,
          'Cache-Control': 'no-cache'
        });
        res.end(audioBuffer);
        console.log(`[TTS] 完成: ${audioBuffer.length} bytes`);
      } catch (error) {
        console.error('[TTS] 错误:', error.message);
        const statusCode = error.message === 'TTS 合成超时' ? 504 : 500;
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'TTS 合成失败', message: error.message }));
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
