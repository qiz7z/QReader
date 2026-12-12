import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { createServer as createNetServer } from 'node:net'

// Fresh port + fresh browser context isolate all test data from an existing library.
const reservation = createNetServer()
await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve))
const port = reservation.address().port
await new Promise(resolve => reservation.close(resolve))
const server = await createServer({ configFile: false, logLevel: 'error', plugins: [vue()], resolve: { alias: { '@': resolve('src') } }, server: { host: '127.0.0.1', port, strictPort: true } })
await server.listen()
let browser
let page
try {
  browser = await chromium.launch({ channel: process.env.QREADER_BROWSER_CHANNEL || 'msedge', headless: true })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const base = `http://127.0.0.1:${server.httpServer.address().port}`
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'warning' && message.text().includes('Render error:')) errors.push(message.text())
  })
  await page.goto(base + '/guest')
  await page.locator('#guest-name').fill('浏览器测试游客')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL('**/')
  async function importBook(name, mimeType, buffer) {
    await page.goto(base + '/library')
    await page.locator('input[type=file]').first().setInputFiles({ name, mimeType, buffer })
    await page.getByText(name.replace(/\.[^.]+$/, ''), { exact: true }).first().click()
    await page.waitForURL('**/book/**')
    return new URL(page.url()).pathname.split('/').at(-1)
  }
  async function saved(id, mode, minimum) {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      const progress = await page.evaluate(async id => {
        const { StorageService } = await import('/src/services/StorageService.ts')
        return StorageService.getProgress(id)
      }, id)
      if (progress?.positionMode === mode && progress.position >= minimum) return
      await page.waitForTimeout(100)
    }
    throw new Error(`Progress was not saved: ${id}, mode=${mode}, minimum=${minimum}`)
  }

  const paragraphs = Array.from({ length: 100 }, (_, i) => `这是第${i + 1}段测试正文，用于验证重新打开书籍后恢复到章内位置。`.repeat(5)).join('\n')
  const textId = await importBook('progress-fixture.txt', 'text/plain', Buffer.from('第1章 测试\n' + paragraphs))
  await page.locator('.reader-content p').first().waitFor()
  await page.locator('.reader-main').evaluate(el => { el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.55 })
  await saved(textId, 'scroll', 0.5)
  await page.reload()
  await page.waitForFunction(() => {
    const el = document.querySelector('.reader-main')
    return el && el.scrollTop / (el.scrollHeight - el.clientHeight) > 0.5
  })
  console.log('PASS: text scroll location survives reload')

  const scrollAnchor = await page.locator('.reader-main').evaluate(el => {
    const top = el.getBoundingClientRect().top + 64
    return [...el.querySelectorAll('.reader-content > p')].find(p => p.getBoundingClientRect().bottom > top)?.textContent.slice(0, 12)
  })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '翻页', exact: true }).click()
  await page.waitForFunction(text => document.querySelector('.page-viewport')?.textContent.includes(text), scrollAnchor)
  assert.ok(Number((await page.locator('.page-indicator-text').textContent()).split('/')[0]) > 1, 'Switching from mid-chapter must not return to page 1')
  await page.getByRole('button', { name: '滚动', exact: true }).click()
  await page.waitForFunction(() => {
    const el = document.querySelector('.reader-main')
    return el && el.scrollTop / (el.scrollHeight - el.clientHeight) > 0.45
  })
  await page.getByRole('button', { name: '翻页', exact: true }).click()
  console.log('PASS: switching between scroll and page modes preserves the current passage')
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await saved(textId, 'page', 2)
  await page.reload()
  await page.getByRole('button', { name: '上一页', exact: true }).waitFor()
  await page.waitForFunction(() => !document.querySelector('button[aria-label="上一页"]')?.disabled)
  console.log('PASS: page number survives reload')

  // A long rich paragraph exercises splitting inside tags and HTML entities.
  const richText = Array.from({ length: 100 }, (_, i) => `片段${i}：A &amp; B &lt; C，<strong>保留加粗与链接<a href="#local">正文</a></strong>。`).join('')
  await importBook('pagination-fixture.md', 'text/markdown', Buffer.from(
    '# 第一章\n\n<p><span style="font-size: 26px">' + richText + '</span></p>\n\n本章结束。\n\n# 第二章\n\n第二章正文。'
  ))
  await page.evaluate(async () => (await import('/src/stores/reader.ts')).useReaderStore().setReaderMode('scroll'))
  await page.locator('.reader-content > p').first().waitFor()
  const expectedText = await page.locator('.reader-content > p').allTextContents().then(parts => parts.join(''))
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '翻页', exact: true }).click()
  const indicator = page.locator('.page-indicator-text')
  await indicator.waitFor()

  async function pageState() {
    return page.evaluate(() => {
      const vp = document.querySelector('.page-viewport')
      const style = getComputedStyle(vp)
      const bounds = vp.getBoundingClientRect()
      const columns = [...vp.querySelectorAll('.page-col-left, .page-col-right')].filter(el => getComputedStyle(el).display !== 'none')
      const controls = [...document.querySelectorAll('.nav-circle, .guest-chip')].map(el => el.getBoundingClientRect())
      return {
        page: document.querySelector('.page-indicator-text').textContent.trim(),
        text: columns.map(el => el.textContent).join(''),
        clipped: columns.some(el => {
          const rect = el.getBoundingClientRect()
          return rect.top < bounds.top + parseFloat(style.paddingTop) - 1
            || rect.bottom > bounds.bottom - parseFloat(style.paddingBottom) + 1
            || el.scrollWidth > el.clientWidth + 1
        }),
        obscured: columns.some(el => {
          const rect = el.getBoundingClientRect()
          return controls.some(control => control.left < rect.right && control.right > rect.left
            && control.top < rect.bottom && control.bottom > rect.top)
        }),
      }
    })
  }
  async function collectChapter() {
    const parts = []
    const count = Number((await indicator.textContent()).split('/')[1])
    assert.ok(count > 1 && count < 100, 'Long paragraph should produce multiple finite pages')
    for (let i = 1; i <= count; i++) {
      const state = await pageState()
      assert.equal(state.page, `${i} / ${count}`)
      assert.ok(!state.clipped, `Page ${i} must fit inside its viewport`)
      assert.ok(!state.obscured, `Page ${i} controls must leave the text unobscured`)
      assert.ok(state.text.trim(), `Page ${i} must contain text`)
      parts.push(state.text)
      if (i < count) await page.getByRole('button', { name: '下一页', exact: true }).click()
    }
    assert.equal(parts.join(''), expectedText, 'Paging must preserve all text and decoded entities exactly once')
    return count
  }
  const originalCount = await collectChapter()
  console.log('PASS: rich paragraphs fit and preserve every character across pages')

  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.chapter-indicator')?.textContent.trim() === '2 / 2')
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await page.waitForFunction(count => document.querySelector('.page-indicator-text')?.textContent.trim() === `${count} / ${count}`, originalCount)
  console.log('PASS: previous page across a chapter boundary opens the last page')

  // Re-enter scroll mode before changing the viewport to catch a missing observer.
  await page.getByRole('button', { name: '滚动', exact: true }).click()
  await page.getByRole('button', { name: '翻页', exact: true }).click()
  const resizeAnchor = (await pageState()).text.slice(0, 12)
  await page.setViewportSize({ width: 900, height: 620 })
  await page.waitForFunction(count => Number(document.querySelector('.page-indicator-text')?.textContent.split('/')[1]) > count, originalCount)
  assert.ok(!(await pageState()).clipped, 'Resize must recalculate page dimensions')
  assert.ok((await pageState()).text.includes(resizeAnchor), 'Resize should keep the current passage visible')
  const resizedCount = Number((await indicator.textContent()).split('/')[1])
  const lineHeightGroup = page.locator('.setting-group').filter({ hasText: '行间距' })
  await lineHeightGroup.getByRole('button', { name: '增大行距', exact: true }).click()
  await lineHeightGroup.getByRole('button', { name: '增大行距', exact: true }).click()
  await page.waitForFunction(count => Number(document.querySelector('.page-indicator-text')?.textContent.split('/')[1]) > count, resizedCount)
  assert.ok(!(await pageState()).clipped, 'Line-height changes must repaginate')
  await page.getByRole('button', { name: '等宽', exact: true }).click()
  await page.waitForTimeout(200)
  assert.ok(!(await pageState()).clipped, 'Font changes must repaginate')
  const weightGroup = page.locator('.setting-group').filter({ hasText: '字体粗细' })
  await weightGroup.getByRole('button', { name: '增大字重', exact: true }).click()
  await weightGroup.getByRole('button', { name: '增大字重', exact: true }).click()
  while (Number((await indicator.textContent()).split('/')[0]) > 1) {
    await page.getByRole('button', { name: '上一页', exact: true }).click()
  }
  await collectChapter()
  console.log('PASS: resized text with changed font, weight and spacing stays complete')
  // Test a position inside the rich paragraph, with room to align it in scroll mode.
  const middlePage = Math.ceil(Number((await indicator.textContent()).split('/')[1]) / 2)
  while (Number((await indicator.textContent()).split('/')[0]) > middlePage) {
    await page.getByRole('button', { name: '上一页', exact: true }).click()
  }
  const longParagraphPassage = (await pageState()).text.slice(0, 28)
  await page.getByRole('button', { name: '滚动', exact: true }).click()
  await page.waitForFunction(() => {
    const el = document.querySelector('.reader-main')
    return el && el.scrollTop / (el.scrollHeight - el.clientHeight) > 0.2
  })
  await page.getByRole('button', { name: '翻页', exact: true }).click()
  await page.waitForFunction(text => document.querySelector('.page-viewport')?.textContent.includes(text), longParagraphPassage)
  console.log('PASS: switching modes preserves a position inside a long rich paragraph')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.waitForTimeout(200)
  if (process.env.QREADER_PAGINATION_SCREENSHOT) {
    while (Number((await indicator.textContent()).split('/')[0]) > 1) {
      await page.getByRole('button', { name: '上一页', exact: true }).click()
    }
    await page.screenshot({ path: process.env.QREADER_PAGINATION_SCREENSHOT })
  }
  console.log('PASS: resize and typography changes recalculate pagination')

  // Image data arrives after the initial pagination, on a fresh local route.
  let releaseImage
  const imageGate = new Promise(resolve => { releaseImage = resolve })
  await context.route('**/pagination-image.svg', async route => {
    await imageGate
    await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="steelblue"/></svg>' })
  })
  const imageText = Array.from({ length: 10 }, (_, i) => `图片前的段落${i}。`).join('\n\n')
  await importBook('delayed-image-fixture.md', 'text/markdown', Buffer.from('# 插图章节\n\n' + imageText + '\n\n<p><img src="/pagination-image.svg" alt="测试插图"></p>\n\n图片之后的正文。'))
  await page.locator('.page-indicator-text').waitFor()
  await page.waitForTimeout(150)
  const beforeImageCount = Number((await indicator.textContent()).split('/')[1])
  releaseImage()
  await page.waitForFunction(count => Number(document.querySelector('.page-indicator-text')?.textContent.split('/')[1]) > count, beforeImageCount)
  const imagePageCount = Number((await indicator.textContent()).split('/')[1])
  let imageCopies = 0
  let imageChapterText = ''
  for (let i = 1; i <= imagePageCount; i++) {
    const state = await pageState()
    assert.ok(!state.clipped, `Loaded image page ${i} fits inside its viewport`)
    imageCopies += await page.locator('.page-col-left img, .page-col-right img').count()
    if (process.env.QREADER_PAGINATION_SCREENSHOT && await page.locator('.page-col-left img, .page-col-right img').count()) {
      await page.screenshot({ path: process.env.QREADER_PAGINATION_SCREENSHOT.replace(/\.png$/, '-image.png') })
    }
    imageChapterText += state.text
    if (i < imagePageCount) await page.getByRole('button', { name: '下一页', exact: true }).click()
  }
  assert.equal(imageCopies, 1, 'Image is preserved once after repagination')
  assert.ok(imageChapterText.includes('图片前的段落0。') && imageChapterText.endsWith('图片之后的正文。'))
  console.log('PASS: delayed images trigger pagination without clipping or lost content')

  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < 120; i++) pdf.addPage(i % 3 === 0 ? [600, 900] : [600, 800]).drawText(`PDF progress fixture, page ${i + 1}`, { x: 50, y: 700, font, size: 20 })
  const pdfId = await importBook('pdf-fixture.pdf', 'application/pdf', Buffer.from(await pdf.save()))
  await page.locator('.pdf-pages-wrapper').waitFor()
  await page.evaluate(async () => {
    const wrapper = document.querySelector('.pdf-pages-wrapper')
    // Repeated scroll checks overlap the initial getPage/render operations.
    for (let i = 0; i < 12; i++) {
      wrapper.dispatchEvent(new Event('scroll'))
      await new Promise(requestAnimationFrame)
    }
  })
  await page.waitForFunction(() => [...document.querySelectorAll('.pdf-page')].some(canvas =>
    canvas.width > 300 && canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255))
  await page.waitForFunction(() => {
    const wrapper = document.querySelector('.pdf-pages-wrapper')
    const main = document.querySelector('.reader-main')
    return wrapper && main && Math.max(wrapper.scrollHeight - wrapper.clientHeight, main.scrollHeight - main.clientHeight) > 1000
  })
  const scrollPDF = () => {
    const wrapper = document.querySelector('.pdf-pages-wrapper')
    const el = wrapper.scrollHeight > wrapper.clientHeight + 1 ? wrapper : document.querySelector('.reader-main')
    el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.6
  }
  await page.evaluate(scrollPDF)
  await saved(pdfId, 'pdf', 0.5)
  await page.reload()
  await page.waitForFunction(() => {
    const wrapper = document.querySelector('.pdf-pages-wrapper')
    if (!wrapper) return false
    const el = wrapper.scrollHeight > wrapper.clientHeight + 1 ? wrapper : document.querySelector('.reader-main')
    return el.scrollTop / (el.scrollHeight - el.clientHeight) > 0.5
  })
  console.log('PASS: PDF scroll location survives reload')
  assert.ok(await page.locator('.pdf-page-wrapper').count() < 12, 'Long PDFs mount only a small window of pages')
  const released = await page.evaluate(async () => {
    const before = [...document.querySelectorAll('.pdf-page')]
    const wrapper = document.querySelector('.pdf-pages-wrapper')
    wrapper.scrollTop = 0
    await new Promise(resolve => setTimeout(resolve, 500))
    return before.filter(canvas => !canvas.isConnected).every(canvas => canvas.width === 0 && canvas.height === 0)
  })
  assert.equal(released, true, 'Unmounting PDF pages releases their bitmap storage')
  await page.waitForFunction(() => document.querySelector('.pdf-page-wrapper[data-page="1"] canvas')?.width > 0)
  console.log('PASS: long PDFs bound mounted canvases, release distant pages and render them again on return')
  await page.getByRole('button', { name: '标注模式', exact: true }).click()
  const overlay = page.locator('.pdf-page-wrapper[data-page="1"] .annotation-overlay')
  await overlay.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0, clientX: 560, clientY: 160 })
  await overlay.dispatchEvent('pointermove', { pointerId: 1, clientX: 580, clientY: 170 })
  await overlay.dispatchEvent('pointermove', { pointerId: 1, clientX: 600, clientY: 180 })
  await overlay.dispatchEvent('pointerup', { pointerId: 1, clientX: 600, clientY: 180 })
  const drawn = await page.evaluate(async () => {
    const { flushAnnotationWrites } = await import('/src/utils/annotationStorage.ts')
    const { StorageService } = await import('/src/services/StorageService.ts')
    const { getPdfFileId } = await import('/src/utils/pdfFileId.ts')
    await flushAnnotationWrites()
    const book = (await StorageService.getBookIndex()).find(book => book.format === 'pdf')
    const file = await StorageService.getBook(book.id)
    return StorageService.getAnnotationFile(getPdfFileId(file.rawFile))
  })
  assert.equal(drawn.annotations.length, 1)
  const ink = () => {
    const canvas = document.querySelector('.pdf-page-wrapper[data-page="1"] .annotation-overlay')
    if (!canvas || !canvas.width || !canvas.height) return false
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return data.some((value, index) => index % 4 === 3 && value > 0)
  }
  assert.equal(await page.evaluate(ink), true)
  await page.locator('.pdf-pages-wrapper').evaluate(el => { el.scrollTop = el.scrollHeight * 0.8 })
  await page.waitForFunction(() => !document.querySelector('.pdf-page-wrapper[data-page="1"]'))
  await page.locator('.pdf-pages-wrapper').evaluate(el => { el.scrollTop = 0 })
  await page.waitForFunction(ink)
  if (process.env.QREADER_REVIEW_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.QREADER_REVIEW_SCREENSHOT_DIR, 'pdf-virtual-pages.png') })
  console.log('PASS: drawn PDF annotations survive page disposal and appear again when returning')
  assert.deepEqual(errors, [], 'PDF rendering must complete without concurrent-canvas warnings')

  const other = await context.newPage()
  other.on('pageerror', error => errors.push(error.message))
  await other.goto(base + '/guest')
  await other.locator('#guest-name').fill('另一标签页的游客')
  await other.getByRole('button', { name: '创建并进入' }).click()
  await other.waitForURL('**/')
  await other.goto(base + '/library')
  await other.locator('input[type=file]').first().setInputFiles({ name: 'guest-b-book.txt', mimeType: 'text/plain', buffer: Buffer.from('这是游客 B 独立的书库。') })
  await other.getByText('guest-b-book', { exact: true }).first().waitFor()
  const guestB = await other.evaluate(async () => {
    const { getActiveGuest, profileStorageKey } = await import('/src/services/GuestService.ts')
    const { useReaderStore } = await import('/src/stores/reader.ts')
    useReaderStore().setFontSize(2)
    return { id: getActiveGuest().id, key: profileStorageKey('reader-fontSize') }
  })
  const guestA = await page.evaluate(async () => {
    const { getActiveGuest, profileStorageKey } = await import('/src/services/GuestService.ts')
    const { useReaderStore } = await import('/src/stores/reader.ts')
    useReaderStore().setFontSize(5)
    return { id: getActiveGuest().id, key: profileStorageKey('reader-fontSize') }
  })
  assert.equal(guestA.id, 'default')
  assert.notEqual(guestA.key, guestB.key)
  assert.equal(await other.evaluate(key => localStorage.getItem(key), guestB.key), '2')
  await page.reload()
  await page.goto(base + '/library')
  await page.locator('.workspace-profile').waitFor()
  assert.ok((await page.locator('.workspace-profile').textContent()).includes('浏览器测试游客'))
  await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    for (let i = 0; i < 45; i++) await StorageService.saveBook({ id: `library-page-${i}`, title: `分页测试 ${String(i).padStart(2, '0')}`, author: '', format: 'txt', fileSize: 0, rawFile: new ArrayBuffer(0), cover: null, createdAt: i, updatedAt: 1000 + i })
  })
  await page.reload()
  await page.getByRole('navigation', { name: '书库分页' }).waitFor()
  assert.equal(await page.locator('.book-card:not(.import-card):not(.importing-card)').count(), 20)
  await page.getByRole('navigation', { name: '书库分页' }).getByRole('button', { name: '下一页' }).click()
  await page.getByText('第 2 /', { exact: false }).waitFor()
  await page.getByRole('navigation', { name: '书库分页' }).getByRole('button', { name: '下一页' }).waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('.library-pagination button:last-child')?.disabled)
  if (process.env.QREADER_REVIEW_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.QREADER_REVIEW_SCREENSHOT_DIR, 'library-pagination.png'), fullPage: true })
  await page.getByRole('button', { name: '展开搜索', exact: true }).click()
  await page.getByPlaceholder('搜索书名或作者...').fill('分页测试 00')
  await page.getByText('分页测试 00', { exact: true }).waitFor()
  assert.equal(await page.locator('.book-card:not(.import-card):not(.importing-card)').count(), 1, 'Search covers books beyond the current page')
  console.log('PASS: library pages bound mounted cards and search the complete metadata index')
  assert.equal(await page.getByText('guest-b-book', { exact: true }).count(), 0)
  const remainingA = await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    await StorageService.clearAllData()
    return (await StorageService.getAllBooks()).length
  })
  assert.equal(remainingA, 0)
  await other.reload()
  await other.getByText('guest-b-book', { exact: true }).first().waitFor()
  assert.equal(await other.evaluate(async () => (await import('/src/stores/reader.ts')).useReaderStore().fontSize), 2)
  assert.equal(await other.evaluate(async () => (await import('/src/services/StorageService.ts')).StorageService.getAllBooks().then(books => books.length)), 1)
  console.log('PASS: tabs keep independent guests and default cleanup preserves the other library')
  assert.deepEqual(errors, [], 'Unexpected application runtime errors')
} catch (error) {
  if (page) console.error('Browser diagnostics:', await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const { opfs } = await import('/src/services/opfs.ts')
    const id = location.pathname.split('/').at(-1)
    return {
      url: location.href, progress: await StorageService.getProgress(id),
      opfs: StorageService.isOPFS(), files: await opfs.listDirectory(['progress']),
      elements: ['.reader-main', '.reader-content', '.pdf-pages-wrapper'].map(selector => {
        const el = document.querySelector(selector)
        return { selector, top: el?.scrollTop, height: el?.scrollHeight, client: el?.clientHeight }
      }),
    }
  }).catch(diagnostic => ({ diagnostic: diagnostic.message })))
  throw error
} finally {
  await browser?.close()
  await server.close()
}
