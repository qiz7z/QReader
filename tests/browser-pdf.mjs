import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'

// An ephemeral origin and browser profile keep the user's books untouched.
const server = await createServer({ configFile: false, logLevel: 'error', plugins: [vue()], resolve: { alias: { '@': resolve('src') } }, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ channel: process.env.QREADER_BROWSER_CHANNEL || 'msedge', headless: true })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true })
  const base = `http://127.0.0.1:${server.httpServer.address().port}`
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    // External requests are deliberately blocked in this isolated test.
    if ((message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) || message.text().includes('Render error:')) errors.push(message.text())
  })
  await page.goto(base + '/guest')
  await page.locator('#guest-name').fill('PDF 绘制回归测试')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL('**/')
  const pdf = await PDFDocument.create()
  for (let i = 0; i < 12; i++) pdf.addPage(i === 0 ? [300, 400] : i === 2 ? [400, 500] : [600, 800])
  const outlinePage = pdf.getPages()[2]
  const outlineRoot = pdf.context.nextRef()
  const outlineItem = pdf.context.nextRef()
  pdf.context.assign(outlineRoot, pdf.context.obj({ Type: 'Outlines', First: outlineItem, Last: outlineItem, Count: 1 }))
  pdf.context.assign(outlineItem, pdf.context.obj({ Title: PDFString.of('Third page'), Parent: outlineRoot, Dest: [outlinePage.ref, PDFName.of('Fit')] }))
  pdf.catalog.set(PDFName.of('Outlines'), outlineRoot)
  const pdfBytes = Buffer.from(await pdf.save())
  await page.goto(base + '/library')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'drawing-fixture.pdf', mimeType: 'application/pdf', buffer: pdfBytes })
  await page.getByRole('button', { name: '打开 drawing-fixture', exact: true }).click()
  await page.waitForURL('**/book/**')
  const bookUrl = page.url()
  const bookId = new URL(bookUrl).pathname.split('/').at(-1)
  const parsedPdf = await page.evaluate(async id => (await import('/src/services/StorageService.ts')).StorageService.getParsedBook(id), bookId)
  assert.equal(parsedPdf.toc[0].position, 3, 'Explicit PDF outline destinations resolve to their target page')
  const overlay = page.locator('.pdf-page-wrapper[data-page="1"] .annotation-overlay')
  async function ready() {
    await page.waitForFunction(() => document.querySelector('.pdf-page-wrapper[data-page="1"] .annotation-overlay')?.width > 300)
    await page.getByRole('button', { name: '标注模式', exact: true }).click()
  }
  async function annotations() {
    return page.evaluate(async bookId => {
      const { flushAnnotationWrites } = await import('/src/utils/annotationStorage.ts')
      const { StorageService } = await import('/src/services/StorageService.ts')
      const { getPdfFileId } = await import('/src/utils/pdfFileId.ts')
      await flushAnnotationWrites()
      const file = await StorageService.getBook(bookId)
      return (await StorageService.getAnnotationFile(getPdfFileId(file.rawFile)))?.annotations ?? []
    }, bookId)
  }
  async function stroke(y = 160) {
    const rect = await overlay.boundingBox()
    await page.mouse.move(rect.x + 120, rect.y + y)
    await page.mouse.down()
    await page.mouse.move(rect.x + 300, rect.y + y, { steps: 8 })
    await page.mouse.up()
  }
  await ready()
  await page.evaluate(async id => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const original = await StorageService.getBook(id)
    await StorageService.saveBook({ ...original, id: 'duplicate' })
  }, bookId)
  assert.equal(await overlay.evaluate(canvas => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    canvas.dispatchEvent(event)
    return event.defaultPrevented
  }), true, 'Annotation mode suppresses context menus that would interrupt a stroke')
  await page.getByRole('button', { name: '标注模式', exact: true }).click()
  assert.equal(await overlay.evaluate(canvas => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    canvas.dispatchEvent(event)
    return event.defaultPrevented
  }), false, 'Normal reading keeps the browser context menu')
  await page.getByRole('button', { name: '标注模式', exact: true }).click()
  assert.equal(await overlay.evaluate(canvas => canvas.width), 600, 'The first page uses its actual smaller width')
  await page.waitForFunction(() => document.querySelector('.pdf-page-wrapper[data-page="2"] canvas')?.width === 1200)
  const thirdTop = await page.locator('.pdf-page-wrapper[data-page="3"]').evaluate(el => parseFloat(getComputedStyle(el).top))
  assert.equal(thirdTop, 2488, 'Later page offsets account for the smaller first page and full-size second page')
  await stroke()
  await stroke(200)
  let drawn = await annotations()
  assert.equal(drawn.length, 2, 'Every gesture saves exactly one stroke, including the second gesture')
  assert.equal(new Set(drawn.map(a => a.id)).size, 2, 'Stored strokes never have duplicate IDs')
  console.log('PASS: consecutive real mouse gestures save exactly once')
  await page.evaluate(async () => (await import('/src/services/StorageService.ts')).StorageService.deleteBook('duplicate'))
  const sharedInk = await annotations()
  assert.ok(sharedInk.length > 0)
  await page.reload()
  await ready()
  assert.deepEqual(await annotations(), sharedInk)
  console.log('PASS: deleting a duplicate PDF keeps shared annotations after reload')

  const rect = await overlay.boundingBox()
  await page.mouse.move(rect.x + 120, rect.y + 240)
  await page.mouse.down()
  await page.mouse.move(rect.x + 240, rect.y + 240)
  await page.mouse.move(rect.x - 15, rect.y + 240)
  await page.mouse.up()
  drawn = await annotations()
  assert.equal(drawn.length, 3, 'Releasing outside the canvas preserves the stroke')
  console.log('PASS: pointer capture preserves strokes released outside the page')

  await overlay.dispatchEvent('pointerdown', { pointerId: 23, pointerType: 'pen', isPrimary: true, button: 0, buttons: 1, clientX: rect.x + 100, clientY: rect.y + 280 })
  await overlay.dispatchEvent('pointermove', { pointerId: 23, pointerType: 'pen', isPrimary: true, buttons: 1, clientX: rect.x + 220, clientY: rect.y + 280 })
  await overlay.dispatchEvent('pointercancel', { pointerId: 23, pointerType: 'pen', isPrimary: true })
  assert.equal((await annotations()).length, 3, 'A cancelled pen gesture never saves a partial stroke')
  await stroke(300)
  assert.equal((await annotations()).length, 4, 'Drawing works immediately after pointer cancellation')
  console.log('PASS: pen cancellation resets the gesture')

  await overlay.evaluate((canvas, rect) => {
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 29, button: 0, isPrimary: true, clientX: rect.x + 180, clientY: rect.y + 510 }))
    const move = new PointerEvent('pointermove', { pointerId: 29, clientX: rect.x + 280, clientY: rect.y + 510 })
    Object.defineProperty(move, 'getCoalescedEvents', { value: () => [new PointerEvent('pointermove', { pointerId: 999, clientX: rect.x + 800, clientY: rect.y + 800 })] })
    canvas.dispatchEvent(move)
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 29, clientX: rect.x + 300, clientY: rect.y + 510 }))
  }, rect)
  assert.equal((await annotations()).length, 5, 'Unrelated coalesced pointer samples cannot corrupt an active stroke')
  await overlay.evaluate((canvas, rect) => {
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 30, button: 0, isPrimary: true, clientX: rect.x + 180, clientY: rect.y + 540 }))
    const move = new PointerEvent('pointermove', { pointerId: 30, clientX: rect.x + 280, clientY: rect.y + 540 })
    Object.defineProperty(move, 'getCoalescedEvents', { value: () => { throw new Error('unsupported') } })
    canvas.dispatchEvent(move)
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 30, clientX: rect.x + 300, clientY: rect.y + 540 }))
  }, rect)
  assert.equal((await annotations()).length, 6, 'Unavailable coalesced events safely fall back to pointer events')
  console.log('PASS: coalesced pointer samples are filtered with a safe fallback')

  await page.reload()
  await ready()
  assert.equal((await annotations()).length, 6, 'Reload retains every completed stroke')
  const initial = await overlay.evaluate(canvas => ({ width: canvas.width, height: canvas.height, image: canvas.toDataURL() }))
  await page.evaluate(() => Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true }))
  await page.locator('.pdf-pages-wrapper').evaluate(el => { el.scrollTop = el.scrollHeight * 0.8 })
  await page.waitForFunction(() => !document.querySelector('.pdf-page-wrapper[data-page="1"]'))
  await page.locator('.pdf-pages-wrapper').evaluate(el => { el.scrollTop = 0 })
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.pdf-page-wrapper[data-page="1"] .annotation-overlay')
    return canvas?.width > 300 && canvas.getContext('2d').getImageData(100, 100, 500, 600).data.some((v, i) => i % 4 === 3 && v > 0)
  })
  assert.deepEqual(await overlay.evaluate(canvas => ({ width: canvas.width, height: canvas.height, image: canvas.toDataURL() })), initial, 'Screen DPI changes cannot move or resize saved ink')
  console.log('PASS: page disposal and screen DPI changes preserve exact ink placement')

  // Rapid erase motion must test the swept segment, not just event positions.
  await page.getByRole('button', { name: '线条擦除', exact: true }).click()
  let bounds = await overlay.boundingBox()
  await page.mouse.move(bounds.x + 200, bounds.y + 50)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 200, bounds.y + 600)
  await page.mouse.up()
  assert.equal((await annotations()).length, 0, 'A fast eraser sweep removes every intersected stroke')
  await page.getByRole('button', { name: '画笔', exact: true }).click()
  await stroke(380)
  await page.getByRole('button', { name: '线条擦除', exact: true }).click()
  bounds = await overlay.boundingBox()
  await page.mouse.click(bounds.x + 200, bounds.y + 392)
  assert.equal((await annotations()).length, 1, 'The eraser hit area does not extend beyond its visible 20px diameter')
  await page.mouse.click(bounds.x + 200, bounds.y + 389)
  assert.equal((await annotations()).length, 0, 'The eraser still removes ink inside its visible radius')
  await page.getByRole('button', { name: '画笔', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '画笔颜色 #ff0000', exact: true }).getAttribute('aria-pressed'), 'true', 'Switching tools retains the pen color')
  await page.mouse.click(bounds.x + 200, bounds.y + 200)
  assert.equal((await annotations()).length, 1, 'A single tap saves a visible dot')
  assert.ok(await overlay.evaluate(canvas => canvas.getContext('2d').getImageData(200, 200, 1, 1).data[3] > 0), 'A tap paints a visible mark, not only an invisible record')
  await page.mouse.click(bounds.x + 200, bounds.y + 230, { button: 'right' })
  assert.equal((await annotations()).length, 1, 'Right clicks cannot add unwanted strokes')
  await page.touchscreen.tap(bounds.x + 240, bounds.y + 200)
  assert.equal((await annotations()).length, 2, 'Touch input saves exactly one dot')
  assert.ok(await overlay.evaluate(canvas => canvas.getContext('2d').getImageData(240, 200, 1, 1).data[3] > 0), 'Touch taps also paint a visible mark')
  console.log('PASS: swept erasing, taps, right clicks and touch input')

  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '清除全部', exact: true }).click()
  await annotations()
  // Use only endpoints to reproduce a lasso crossing a sparsely sampled line.
  for (const [type, x] of [['pointerdown', 100], ['pointermove', 400], ['pointerup', 400]]) {
    await overlay.dispatchEvent(type, { pointerId: 24, pointerType: 'pen', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: bounds.x + x, clientY: bounds.y + 200 })
  }
  await page.getByRole('button', { name: '圈套擦除', exact: true }).click()
  await page.mouse.move(bounds.x + 220, bounds.y + 180)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 260, bounds.y + 180)
  await page.mouse.move(bounds.x + 260, bounds.y + 220)
  await page.mouse.move(bounds.x + 220, bounds.y + 220)
  await page.mouse.move(bounds.x + 220, bounds.y + 180)
  await page.mouse.up()
  assert.equal((await annotations()).length, 0, 'Lasso erases crossing segments even when neither endpoint is inside')
  console.log('PASS: lasso detects crossings between sparse points')

  await page.getByRole('button', { name: '荧光笔', exact: true }).click()
  await page.getByRole('button', { name: '荧光笔颜色 #ffff00', exact: true }).click()
  await page.mouse.move(bounds.x + 100, bounds.y + 200)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 250, bounds.y + 200)
  await page.mouse.move(bounds.x + 400, bounds.y + 200)
  await page.evaluate(() => new Promise(requestAnimationFrame))
  const alphaBefore = await overlay.evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(100, 198, 300, 4).data
    return [...data].filter((_, i) => i % 4 === 3)
  })
  await page.mouse.up()
  await annotations()
  assert.ok(Math.max(...alphaBefore) <= 80, 'Live highlighter has uniform opacity without segment seams')
  assert.equal((await annotations())[0].type, 'highlighter')
  assert.equal((await annotations())[0].color, '#ffff00')
  const highlightedImage = await overlay.evaluate(canvas => canvas.toDataURL())
  const inkSummary = () => overlay.evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0, sum = 0, minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0
    for (let i = 3; i < data.length; i += 4) if (data[i]) {
      count++; sum += data[i]
      const x = ((i - 3) / 4) % canvas.width, y = Math.floor((i - 3) / 4 / canvas.width)
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
    }
    return { count, sum, minX, minY, maxX, maxY, width: canvas.width, height: canvas.height }
  })
  const beforeReload = await inkSummary()
  await page.getByRole('button', { name: '缩小 PDF', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.zoom-label')?.textContent.trim() === '175%')
  assert.equal(await overlay.evaluate(canvas => canvas.toDataURL()), highlightedImage, 'Zoom cannot modify stored bitmap coordinates')
  await page.reload()
  await ready()
  // GPU/CPU canvas rasterizers can differ at antialiased edges. Check actual
  // location and opacity, with a small tolerance for those edge pixels.
  const afterReload = await inkSummary()
  for (const key of ['minX', 'minY', 'maxX', 'maxY', 'width', 'height']) assert.equal(afterReload[key], beforeReload[key])
  assert.ok(Math.abs(afterReload.sum - beforeReload.sum) / beforeReload.sum < 0.01, 'Saved highlighter preserves opacity after reload')
  console.log('PASS: highlighter opacity, zoom and reload remain consistent')

  await page.getByRole('button', { name: '画笔', exact: true }).click()
  bounds = await overlay.boundingBox()
  await page.mouse.move(bounds.x + 100, bounds.y + 280)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 200, bounds.y + 280)
  await page.getByRole('button', { name: '缩小 PDF', exact: true }).evaluate(el => el.click())
  await page.mouse.up()
  assert.equal((await annotations()).length, 2, 'Zoom during a gesture safely commits the current stroke once')
  console.log('PASS: zoom during drawing terminates the gesture safely')

  // Broken storage must produce a visible, recoverable save state.
  await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    window.__originalAnnotationSave = StorageService.saveAnnotationFile
    StorageService.saveAnnotationFile = async () => { throw new Error('Simulated disk failure') }
  })
  const errorStart = errors.length
  await stroke(340)
  await page.getByRole('button', { name: '重试保存 PDF 标注', exact: true }).waitFor()
  const expectedFailures = errors.splice(errorStart)
  assert.ok(expectedFailures.length > 0 && expectedFailures.every(error => error.includes('[AnnotationStorage] 保存标注失败:')), 'Only simulated storage failures are expected')
  const blockedNavigation = await page.evaluate(async () => {
    try {
      const failure = await (await import('/src/router/index.ts')).default.push('/library')
      return failure?.message || ''
    } catch (error) { return error.message }
  })
  assert.match(blockedNavigation, /Navigation aborted/, 'A failed save prevents leaving the PDF reader')
  const guardFailures = errors.splice(errorStart)
  assert.ok(guardFailures.every(error => error.includes('[AnnotationStorage] 保存标注失败:')))
  assert.match(new URL(page.url()).pathname, /^\/book\//)
  await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    StorageService.saveAnnotationFile = window.__originalAnnotationSave
  })
  await page.getByRole('button', { name: '重试保存 PDF 标注', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  assert.equal((await annotations()).length, 3, 'Retry writes every stroke without duplication')
  console.log('PASS: disk failures are visible, block accidental navigation and can be retried')

  // Imported legacy strokes retain their previous placement at the same DPI.
  await page.evaluate(async bookId => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const { getPdfFileId } = await import('/src/utils/pdfFileId.ts')
    const book = await StorageService.getBook(bookId)
    const fileId = getPdfFileId(book.rawFile)
    await StorageService.saveAnnotationFile({ fileId, fileName: 'drawing-fixture.pdf', lastModified: Date.now(), annotations: [
      { id: 'legacy', page: 1, type: 'pen', color: '#ff0000', width: 4, points: [{ x: 100, y: 100 }, { x: 300, y: 100 }], createdAt: 1 },
    ] })
  }, bookId)
  await page.reload()
  await ready()
  assert.ok(await overlay.evaluate(canvas => canvas.getContext('2d').getImageData(150, 100, 1, 1).data[3] > 0), 'Legacy stroke stays at its original location')
  await stroke(200)
  assert.equal((await annotations()).length, 2, 'New ink appends to legacy ink without a shared-array duplicate')
  console.log('PASS: legacy ink and newly appended strokes coexist')

  // A corrupt new-format file must not be replaced with legacy data or [] .
  const corruptFileId = await page.evaluate(async bookId => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const { getPdfFileId } = await import('/src/utils/pdfFileId.ts')
    return getPdfFileId((await StorageService.getBook(bookId)).rawFile)
  }, bookId)
  await page.evaluate(async fileId => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('pdf-annotations', { create: true })
    const handle = await dir.getFileHandle(fileId + '.json', { create: true })
    const writer = await handle.createWritable()
    await writer.write('{"damaged":')
    await writer.close()
    localStorage.setItem('qreader_pdf_annotations_' + fileId, JSON.stringify({ fileId, fileName: 'drawing-fixture.pdf', annotations: [{ id: 'recoverable', page: 1, type: 'pen', color: '#00aa00', width: 3, points: [{ x: 80, y: 80 }, { x: 120, y: 80 }], createdAt: 1 }] }))
  }, corruptFileId)
  await page.reload()
  await page.getByRole('alert').filter({ hasText: 'PDF 标注暂时无法读取' }).waitFor()
  await page.locator('.pdf-page-wrapper[data-page="1"] canvas.pdf-page').waitFor()
  assert.equal(await page.getByRole('button', { name: '标注模式', exact: true }).isDisabled(), true, 'Corrupt data pauses drawing without blocking the PDF text')
  const damaged = await page.evaluate(async fileId => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('pdf-annotations')
    return (await (await dir.getFileHandle(fileId + '.json')).getFile()).text()
  }, corruptFileId)
  assert.equal(damaged, '{"damaged":', 'Corrupt annotations remain intact and recoverable')
  assert.ok(await page.evaluate(fileId => localStorage.getItem('qreader_pdf_annotations_' + fileId), corruptFileId))
  await page.evaluate(async fileId => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    await StorageService.saveAnnotationFile({ fileId, fileName: 'drawing-fixture.pdf', annotations: [], lastModified: Date.now() })
    localStorage.removeItem('qreader_pdf_annotations_' + fileId)
  }, corruptFileId)
  await page.reload()
  await ready()
  console.log('PASS: corrupt drawing data is preserved for recovery')

  // The smaller first page and its taller successor must contribute separate offsets.
  await page.locator('.pdf-pages-wrapper').evaluate(el => { el.scrollTop = 2500 })
  const third = page.locator('.pdf-page-wrapper[data-page="3"] .annotation-overlay')
  await page.waitForFunction(() => document.querySelector('.pdf-page-wrapper[data-page="3"] .annotation-overlay')?.width === 800)
  const thirdBounds = await third.boundingBox()
  await page.mouse.move(thirdBounds.x + 100, Math.max(100, thirdBounds.y + 150))
  await page.mouse.down()
  await page.mouse.move(thirdBounds.x + 200, Math.max(100, thirdBounds.y + 150))
  await page.mouse.up()
  const mixed = (await annotations()).find(a => a.page === 3)
  assert.equal(mixed.coordinateWidth, 800)
  assert.equal(mixed.coordinateHeight, 1000)
  console.log('PASS: drawing on mixed-size PDF pages uses each page dimensions')

  // The same PDF imported into another workspace starts without its old ink.
  await page.evaluate(async () => (await import('/src/router/index.ts')).default.push('/guest'))
  await page.locator('#guest-name').fill('PDF 标注隔离空间')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.waitForURL('**/')
  await page.goto(base + '/library')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'drawing-fixture.pdf', mimeType: 'application/pdf', buffer: pdfBytes })
  await page.getByRole('button', { name: '打开 drawing-fixture', exact: true }).click()
  await page.waitForURL('**/book/**')
  const guestAnnotations = await page.evaluate(async () => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const { getPdfFileId } = await import('/src/utils/pdfFileId.ts')
    const id = (await StorageService.getBookIndex()).find(book => book.format === 'pdf').id
    const file = await StorageService.getBook(id)
    return StorageService.getAnnotationFile(getPdfFileId(file.rawFile))
  })
  assert.equal(guestAnnotations, undefined, 'PDF annotations remain isolated across guest workspaces')
  console.log('PASS: PDF drawings stay isolated when switching workspaces')

  // A broken PDF should announce the error and provide a recovery action.
  const activeBookId = new URL(page.url()).pathname.split('/').at(-1)
  await page.evaluate(async id => {
    const { StorageService } = await import('/src/services/StorageService.ts')
    const book = await StorageService.getBook(id)
    const rawFile = new TextEncoder().encode('not a valid PDF document').buffer
    await StorageService.saveBook({ ...book, rawFile })
  }, activeBookId)
  await page.reload()
  const pdfError = page.locator('.pdf-reader [role="alert"]')
  await pdfError.waitFor()
  assert.equal(await page.locator('.pdf-reader').getAttribute('aria-busy'), 'false')
  await pdfError.getByRole('button', { name: '重试', exact: true }).click()
  await pdfError.waitFor()
  console.log('PASS: invalid PDFs expose an announced error and an actionable retry')
  if (process.env.QREADER_REVIEW_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.QREADER_REVIEW_SCREENSHOT_DIR, 'pdf-drawing.png') })
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
