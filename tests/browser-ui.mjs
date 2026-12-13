import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import { createServer as createNetServer } from 'node:net'

const reservation = createNetServer()
await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve))
const port = reservation.address().port
await new Promise(resolve => reservation.close(resolve))
const server = await createServer({ configFile: false, logLevel: 'error', plugins: [vue()], resolve: { alias: { '@': resolve('src') } }, server: { host: '127.0.0.1', port, strictPort: true } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ channel: process.env.QREADER_BROWSER_CHANNEL || 'msedge', headless: true })
  const context = await browser.newContext({ viewport: { width: 900, height: 800 }, reducedMotion: 'reduce', hasTouch: true })
  const base = `http://127.0.0.1:${port}`
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    window.__coverUrls = new Set()
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); window.__coverUrls.add(url); return url }
    URL.revokeObjectURL = url => { window.__coverUrls.delete(url); revoke(url) }
  })
  const snapshot = async name => {
    if (process.env.QREADER_REVIEW_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.QREADER_REVIEW_SCREENSHOT_DIR, name + '.png') })
  }
  async function withinViewport(selector) {
    return page.locator(selector).evaluateAll(elements => elements.every(el => {
      const r = el.getBoundingClientRect()
      return r.left >= -1 && r.right <= innerWidth + 1
    }))
  }
  await page.goto(base + '/guest')
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    assert.ok(await withinViewport('.guest-masthead, .guest-card-inner, .guest-card h1, .guest-create-row, .guest-create button'), `Workspace chooser fits ${width}px`)
    if (width === 1440) await snapshot('workspace-chooser')
    if (width === 375) await snapshot('workspace-chooser-mobile')
  }
  assert.equal(await page.getByRole('heading', { name: '选择你的阅读空间' }).count(), 1)
  await page.locator('#guest-name').fill('界面回归测试的一个较长游客名称')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL('**/')
  await page.locator('.workspace-profile').waitFor()
  assert.ok((await page.locator('.workspace-profile').textContent()).includes('界面回归测试的一个较长游客名称'))
  for (const width of [320, 375, 900, 1280]) {
    await page.setViewportSize({ width, height: 700 })
    const enter = page.getByRole('button', { name: '进入我的书架' })
    await enter.scrollIntoViewIfNeeded()
    assert.ok(await withinViewport('.workspace-header, .home-hero .cta-button'), `Home fits ${width}px`)
    assert.ok(await page.getByRole('heading', { name: /把时间/ }).isVisible())
    assert.ok(await enter.evaluate(el => {
      const r = el.getBoundingClientRect()
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return el.contains(at)
    }), 'Home entry can be reached and clicked after scrolling')
  }
  console.log('PASS: the home entry remains reachable in small windows')

  await page.goto(base + '/library')
  await page.locator('input[type=file]').setInputFiles({ name: 'ui-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('第1章 界面回归\n' + '这是用于检查阅读器交互的正文。\n'.repeat(120)) })
  await page.getByRole('button', { name: '打开 ui-fixture', exact: true }).waitFor()
  const id = await page.evaluate(async () => (await import('/src/services/StorageService.ts')).StorageService.getBookIndex().then(books => books.find(b => b.title === 'ui-fixture').id))
  for (const width of [320, 375, 600, 768, 900, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok(await withinViewport('.book-card'), `Book cards fit ${width}px`)
    await page.getByRole('button', { name: '展开搜索' }).click()
    assert.equal(await page.getByRole('textbox', { name: '搜索书名或作者' }).evaluate(el => document.activeElement === el), true)
    assert.ok(await withinViewport('.search-input, .header-actions'), `Expanded search fits ${width}px`)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('button', { name: '展开搜索' }).evaluate(el => document.activeElement === el), true)
  }
  const rejectedDelete = page.waitForEvent('dialog')
  page.once('dialog', dialog => dialog.dismiss())
  await page.locator('.delete-btn').focus()
  await page.keyboard.press('Enter')
  await rejectedDelete
  assert.equal(new URL(page.url()).pathname, '/library', 'Delete key activation cannot open the book')
  assert.equal(await page.locator('.book-open').count(), 1, 'Cancelling deletion retains the book')
  await page.getByRole('button', { name: '清除所有数据' }).click()
  const dialog = page.getByRole('dialog', { name: '清除数据', exact: true })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: '取消', exact: true }).focus()
  await page.keyboard.press('Tab')
  assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, 'Focus stays inside the modal')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: '清除所有数据' }).evaluate(el => document.activeElement === el), true)
  await page.getByRole('button', { name: '展开搜索' }).click()
  await page.getByRole('textbox', { name: '搜索书名或作者' }).fill('不存在的书')
  await page.getByRole('heading', { name: '没有找到匹配的书籍' }).waitFor()
  await page.getByRole('button', { name: '清除搜索', exact: true }).last().click()
  await page.getByRole('button', { name: '打开 ui-fixture', exact: true }).waitFor()
  await snapshot('library-responsive')
  console.log('PASS: library layouts, search focus, empty results and destructive keyboard actions')

  await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    for (let i = 0; i < 25; i++) await StorageService.saveBook({ id: `ui-library-${i}`, title: `界面分页 ${i}`, author: '', format: 'txt', fileSize: 0, rawFile: new ArrayBuffer(0), cover: null, createdAt: i, updatedAt: i })
  })
  await page.reload()
  await page.getByRole('navigation', { name: '书库分页' }).waitFor()
  const oldUrls = await page.locator('.book-cover img').evaluateAll(imgs => imgs.map(img => img.src))
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByText('第 2 /', { exact: false }).waitFor()
  assert.equal(await page.evaluate(urls => urls.every(url => !window.__coverUrls.has(url)), oldUrls), true, 'Previous page cover URLs are released')
  assert.ok(await page.evaluate(() => window.__coverUrls.size <= 20), 'Cover cache stays within one page')

  // A slow obsolete search must not move the current page or overwrite newer results.
  await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const original = StorageService.getBooksPage.bind(StorageService)
    const originalParsed = StorageService.getParsedBook.bind(StorageService)
    StorageService.getParsedBook = async (...args) => {
      await new Promise(resolve => { window.__releaseBookLoad = resolve })
      return originalParsed(...args)
    }
    StorageService.getBooksPage = async (...args) => {
      if (args[2] === '慢查询') {
        window.__slowSearchStarted = true
        await new Promise(resolve => { window.__releaseSlowSearch = resolve })
      }
      return original(...args)
    }
  })
  await page.getByRole('button', { name: '展开搜索' }).click()
  const search = page.getByRole('textbox', { name: '搜索书名或作者' })
  await search.fill('慢查询')
  await page.waitForFunction(() => window.__slowSearchStarted)
  await search.fill('ui-fixture')
  await page.getByRole('button', { name: '打开 ui-fixture', exact: true }).waitFor()
  await page.evaluate(() => window.__releaseSlowSearch())
  await page.waitForFunction(() => document.querySelectorAll('.book-open').length === 1)
  assert.equal(await page.locator('.library-feedback').textContent(), '找到 1 本书')
  console.log('PASS: old cover resources are released and stale searches preserve the newest results')

  await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    window.__shelfPageRequests = 0
    const original = StorageService.getBooksPage.bind(StorageService)
    StorageService.getAllBooks = async () => { throw new Error('Reader must not load every original file') }
    StorageService.getBooksPage = (...args) => { window.__shelfPageRequests++; return original(...args) }
    // Stay in this document so storage request instrumentation remains active.
    document.querySelector('.book-open').click()
  })
  await page.waitForURL(`**/book/${id}`)
  await page.getByText('正在打开书籍…', { exact: true }).waitFor()
  await page.waitForFunction(() => !!window.__releaseBookLoad)
  await page.evaluate(() => window.__releaseBookLoad())
  await page.locator('.reader-content p').first().waitFor()
  assert.equal(await page.evaluate(() => window.__shelfPageRequests), 0, 'Book opens without preloading the shelf')
  for (const width of [320, 375, 480, 900]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok(await withinViewport('.bottom-bar, .bot-btn'), `Reading controls fit ${width}px`)
    await page.getByRole('button', { name: '朗读', exact: true }).click()
    const panel = page.getByRole('region', { name: '朗读', exact: true })
    await panel.waitFor()
    assert.ok(await withinViewport('.bottom-panel'), `Listening panel fits ${width}px`)
    assert.ok(await panel.evaluate(el => {
      const r = el.getBoundingClientRect(), toolbar = document.querySelector('.bottom-bar').getBoundingClientRect()
      return r.top >= 0 && r.bottom <= toolbar.top
    }), 'Listening panel stays above the toolbar')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'detached' })
    assert.equal(await page.getByRole('button', { name: '朗读', exact: true }).evaluate(el => document.activeElement === el), true)
  }
  await page.getByRole('button', { name: '书架', exact: true }).click()
  await page.locator('.shelf-card').first().waitFor()
  assert.equal(await page.locator('.shelf-card').count(), 20)
  assert.equal(await page.evaluate(() => window.__shelfPageRequests), 1)
  await page.keyboard.press('Escape')
  const expectedReaderText = await page.locator('.reader-content > p').allTextContents().then(parts => parts.join(''))
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '翻页', exact: true }).click()
  const pageBefore = await page.locator('.page-indicator-text').textContent()
  await page.getByRole('button', { name: '增大字体', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('.page-indicator-text').textContent(), pageBefore, 'Arrow keys inside settings do not turn the page')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: '朗读', exact: true }).click()
  await page.getByRole('region', { name: '朗读', exact: true }).waitFor()
  assert.equal(await page.locator('.page-col-right').evaluate(el => getComputedStyle(el).display), 'none')
  await page.waitForFunction(() => document.querySelector('.page-col-right')?.childElementCount === 0)
  await snapshot('reader-listening-responsive')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('.page-col-right') && getComputedStyle(document.querySelector('.page-col-right')).display === 'none')
  while (Number((await page.locator('.page-indicator-text').textContent()).split('/')[0]) > 1) {
    await page.getByRole('button', { name: '上一页', exact: true }).click()
  }
  const pageTotal = Number((await page.locator('.page-indicator-text').textContent()).split('/')[1])
  const readerParts = []
  for (let i = 0; i < pageTotal; i++) {
    readerParts.push(await page.locator('.page-col-left').textContent())
    assert.equal(await page.locator('.page-col-right').textContent(), '', 'Single-column layout never puts content in the hidden column')
    if (i + 1 < pageTotal) await page.getByRole('button', { name: '下一页', exact: true }).click()
  }
  assert.equal(readerParts.join(''), expectedReaderText, 'Narrow pagination preserves every character')
  console.log('PASS: reader opens without eager shelf loading, controls fit, and panels support Escape')

  await page.goto(base + '/settings')
  await page.getByLabel('默认字体大小').waitFor()
  for (const theme of ['light', 'dark', 'green', 'parchment']) {
    await page.evaluate(async theme => (await import('/src/stores/reader.ts')).useReaderStore().setTheme(theme), theme)
    for (const width of [320, 375, 900]) {
      await page.setViewportSize({ width, height: 812 })
      assert.ok(await withinViewport('.settings-view, .setting-item, .setting-item-vertical, .btn'), `Settings fit ${theme} ${width}px`)
      assert.ok(await page.locator('.workspace-header').isVisible())
    }
    await page.setViewportSize({ width: 375, height: 812 })
    await snapshot('settings-' + theme)
  }
  await page.getByLabel('默认字体大小').selectOption('4')
  await page.getByText('阅读设置已保存', { exact: true }).waitFor()
  await page.reload()
  await page.getByLabel('默认字体大小').waitFor()
  assert.equal(await page.evaluate(async () => (await import('/src/stores/reader.ts')).useReaderStore().fontSize), 4, 'Settings update the actual reader and persist after reload')
  await page.getByLabel('界面语言').selectOption('en')
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
  await page.getByLabel('Default font size').selectOption('5')
  await page.getByRole('status').filter({ hasText: 'Preferences saved' }).waitFor()
  await page.getByLabel('Interface language').selectOption('zh')
  await page.getByRole('status').filter({ hasText: '阅读设置已保存' }).waitFor()
  await page.getByLabel('界面语言').selectOption('en')
  await page.getByRole('status').filter({ hasText: 'Preferences saved' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Interface language').inputValue(), 'en', 'English selection persists after reload')
  await page.getByLabel('Interface language').selectOption('zh')
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('*')].some(el => getComputedStyle(el).animationName !== 'none')), false, 'Reduced-motion disables decorative animation')
  assert.deepEqual(errors, [])
  console.log('PASS: settings fit all themes, expose labelled controls and confirm saves')
  await page.evaluate(async () => (await import('/src/stores/reader.ts')).useReaderStore().setTheme('dark'))
  await page.goto(base + '/library')
  await page.locator('.clear-all-btn').click()
  await page.locator('.modal-option').filter({ hasText: '阅读设置' }).locator('input').check()
  await page.getByRole('button', { name: '确认清除', exact: true }).click()
  await page.locator('dialog').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(async () => (await import('/src/stores/reader.ts')).useReaderStore().theme), 'parchment', 'Clearing reading settings resets the active reader')
  assert.equal(await page.evaluate(() => localStorage.getItem('reader-theme')), null, 'Clearing reading settings removes the persisted theme')
  console.log('PASS: clearing reading settings resets runtime and profile preferences')
  await page.goto(base + '/book/missing-ui-fixture')
  await page.getByRole('alert').getByText('这本书已不存在', { exact: false }).waitFor()
  await page.getByRole('button', { name: '返回书架', exact: true }).click()
  await page.waitForURL('**/library')
  console.log('PASS: book loading stays visible and missing books offer recovery')
} finally {
  await browser?.close()
  await server.close()
}
