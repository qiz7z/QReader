import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { spawn, type ChildProcess } from 'child_process'
import { createConnection, type Socket } from 'node:net'

const projectRoot = process.cwd()

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  build: {
    cssMinify: false,
  },
  plugins: [
    vue(),
    {
      name: 'tts-proxy',
      configureServer(server) {
        let tts: ChildProcess | null = null
        let closed = false
        let tester: Socket | null = null
        server.httpServer?.once('listening', () => {
          const address = server.httpServer?.address()
          const port = address && typeof address === 'object' ? address.port : server.config.server.port ?? 5173
          tester = createConnection({ host: '127.0.0.1', port: 3004 }, () => { tester?.destroy() })
          tester.on('error', (error: NodeJS.ErrnoException) => {
            if (closed || error.code !== 'ECONNREFUSED') return
            try {
              tts = spawn(process.execPath, ['server/http-server.js'], {
                cwd: projectRoot,
                env: {
                  ...process.env,
                  QR_TTS_ALLOWED_ORIGINS: [
                    process.env.QR_TTS_ALLOWED_ORIGINS,
                    `http://localhost:${port}`,
                    `http://127.0.0.1:${port}`,
                  ].filter(Boolean).join(','),
                },
                stdio: 'inherit',
                shell: false,
                windowsHide: true,
              })
              tts.on('error', (error) => console.warn('[Vite] TTS 代理启动失败:', error))
              console.log('[Vite] TTS 代理服务器已自动启动 (localhost:3004)')
            } catch (error) { console.warn('[Vite] TTS 代理启动失败:', error) }
          })
        })
        // configureServer's return value is a post-middleware hook, not teardown.
        server.httpServer?.once('close', () => {
          closed = true
          tester?.destroy()
          tts?.kill()
        })
      },
    },
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
})
