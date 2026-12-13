import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

const server = await createServer({ configFile: false, logLevel: 'error', plugins: [vue()], resolve: { alias: { '@': resolve('src') } }, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const browser = await chromium.launch({ channel: process.env.QREADER_BROWSER_CHANNEL || 'msedge', headless: true })
try {
  const base = `http://127.0.0.1:${server.httpServer.address().port}`
  const context = await browser.newContext()
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', dialog => dialog.accept())
  await page.goto(base + '/guest')
  await page.locator('#guest-name').fill('备份测试')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL('**/')
  await page.goto(base + '/library')
  await page.locator('input[type=file]').setInputFiles({ name: 'backup-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('第1章 备份\n这本书用于验证新的备份文件可以完整恢复。') })
  await page.getByText('backup-fixture', { exact: true }).waitFor()
  await page.goto(base + '/settings')
  const downloadReady = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出数据', exact: true }).click()
  const download = await downloadReady
  assert.ok(download.suggestedFilename().endsWith('.qreader'))
  const bytes = await readFile(await download.path())
  assert.ok(bytes.subarray(0, 17).toString().startsWith('QREADER-BACKUP-3\n'))
  await page.evaluate(async () => {
    const { StorageService: storage } = await import('/src/services/StorageService.ts')
    const [{ id: bookId }] = await storage.getBookIndex()
    const backup = await storage.exportBackup()
    const snapshot = new Blob([await backup.arrayBuffer()])
    await storage.addBookmark({ bookId, title: 'after backup', createdAt: 1 })
    await storage.addNote({ bookId, note: 'after backup', createdAt: 1 })
    await storage.importBackup(snapshot)
    if ((await storage.getNotes(bookId)).length !== 1 || (await storage.getBookmarks(bookId)).length !== 1) {
      throw new Error('Empty backup lists must not clear newer local records')
    }
  })
  await page.evaluate(async () => (await import('/src/services/StorageService.ts')).StorageService.clearAllData())
  const restored = page.waitForEvent('dialog', { predicate: dialog => dialog.message().includes('数据导入成功') })
  const reloaded = page.waitForEvent('load')
  await page.locator('input[type=file]').setInputFiles({ name: 'restore.qreader', mimeType: 'application/x-qreader-backup', buffer: bytes })
  await restored
  await reloaded
  await page.goto(base + '/library')
  await page.getByText('backup-fixture', { exact: true }).click()
  await page.locator('.reader-content').getByText('这本书用于验证新的备份文件可以完整恢复。', { exact: false }).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS: settings export a binary archive and restore the original book through the file picker')
} finally {
  await browser.close()
  await server.close()
}
