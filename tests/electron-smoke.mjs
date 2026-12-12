import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'qreader-desktop-smoke-'))
const app = await electron.launch({ args: [path.resolve('tests/electron-bootstrap.cjs')], env: { ...process.env, QREADER_TEST_PROFILE: profile } })
try {
  const info = await app.evaluate(async ({ BrowserWindow, app }) => {
    const deadline = Date.now() + 10000
    while (!BrowserWindow.getAllWindows().some(window => window.webContents.getURL().startsWith('http://localhost:9527/')) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100))
    return { profile: app.getPath('userData'), windows: BrowserWindow.getAllWindows().map(window => window.webContents.getURL()) }
  })
  assert.equal(info.profile, profile)
  const page = (await app.windows()).find(page => page.url().startsWith('http://localhost:9527/'))
  assert.ok(page)
  await page.waitForLoadState('domcontentloaded')
  const result = await page.evaluate(async () => {
    const headers = { 'Content-Type': 'application/json' }
    const base = 'http://localhost:3004'
    const status = await fetch(base + '/api/tts/local/status').then(response => response.json())
    const missing = await fetch(base + '/api/tts/local/gpu', { method: 'POST', headers, body: '{}' })
    const { token } = await fetch(base + '/api/session').then(response => response.json())
    const invalid = await fetch(base + '/api/tts/local/download', { method: 'POST', headers: { ...headers, 'X-QReader-Token': token }, body: JSON.stringify({ model: 'invalid' }) })
    return { provider: status.provider, enabled: status.gpu.enabled, missing: missing.status, invalid: invalid.status }
  })
  assert.deepEqual(result, { provider: 'cpu', enabled: false, missing: 401, invalid: 400 })
  console.log('PASS: desktop runtime serves the production build with isolated data, CPU default and authenticated local endpoints')
} finally {
  await app.close()
  await fs.rm(profile, { recursive: true, force: true })
}
