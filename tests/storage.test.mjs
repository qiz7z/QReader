import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, beforeEach, after } from 'node:test'
import { db } from '../src/services/db.ts'
import { StorageService } from '../src/services/StorageService.ts'
import { backupBlob, emptyBackup, parseBackup } from '../src/services/backup.ts'
import { migrateIndexedDBToOPFS } from '../src/services/storageMigration.ts'
import { useLibraryStore } from '../src/stores/library.ts'
import { createPinia, setActivePinia } from 'pinia'
import { saveAnnotations, loadAnnotationsAsync, flushAnnotationWrites, addAnnotation, deleteAnnotations } from '../src/utils/annotationStorage.ts'
import { getPdfFileId } from '../src/utils/pdfFileId.ts'
import { MemoryOPFS, raw, book, parsed, drawing } from './helpers.mjs'
import { createBackupArchive, openBackupArchive } from '../src/services/backupArchive.ts'
import { opfs } from '../src/services/opfs.ts'

beforeEach(async () => {
  await db.deleteAllData()
  Object.assign(StorageService, { initialized: true, useOPFS: false, initializing: null })
})
after(() => db.close())

async function seed() {
  await db.books.put(book())
  await db.parsedBooks.put(parsed())
  await db.bookmarks.put({ id: 'bookmark-original', bookId: 'book-1', chapterId: 'c1', position: 0, title: '书签', createdAt: 1 })
  await db.notes.put({ id: 'note-original', bookId: 'book-1', chapterId: 'c1', position: 0, selectedText: '你好', note: '笔记', highlightColor: '#ff0', createdAt: 1, updatedAt: 1 })
  await db.progress.put({ bookId: 'book-1', chapterId: 'c1', position: 0.4, positionMode: 'scroll', percentage: 40, readingTime: 120, updatedAt: 1 })
}

for (const failure of ['books/book-1_parsed.json', 'notes/book-1.json', 'progress/book-1.json']) {
  test(`interrupted migration retains old records and resumes without duplicates: ${failure}`, async () => {
    await seed()
    const target = new MemoryOPFS()
    // Reproduce an earlier migration that wrote metadata but not all dependent data.
    await target.writeJSON(['books'], 'book-1.json', { id: 'book-1', title: '测试书籍' })
    target.failOn = failure
    await assert.rejects(migrateIndexedDBToOPFS(db, target), /disk failure/)
    assert.equal(await db.books.count(), 1)
    assert.equal(await db.notes.count(), 1)
    await migrateIndexedDBToOPFS(db, target)
    assert.equal(await db.books.count(), 0)
    assert.equal((await target.readJSON(['books'], 'book-1_parsed.json')).content[0].content, '<p>你好</p>')
    assert.deepEqual((await target.readJSON(['notes'], 'book-1.json')).map(x => x.id), ['note-original'])
    assert.deepEqual((await target.readJSON(['bookmarks'], 'book-1.json')).map(x => x.id), ['bookmark-original'])
    assert.equal((await target.readJSON(['progress'], 'book-1.json')).readingTime, 120)
  })
}

test('migration refuses cleanup when read-back verification fails', async () => {
  await seed()
  const target = new MemoryOPFS()
  target.corruptOn = 'books/book-1_parsed.json'
  await assert.rejects(migrateIndexedDBToOPFS(db, target), /校验失败/)
  assert.equal(await db.books.count(), 1)
  assert.equal(await db.parsedBooks.count(), 1)
})

test('migration keeps newer OPFS progress and annotations, and stable IDs', async () => {
  await seed()
  const target = new MemoryOPFS()
  await target.writeJSON(['notes'], 'book-1.json', [{ id: 'note-original', note: 'newer', updatedAt: 10 }])
  await target.writeJSON(['progress'], 'book-1.json', { bookId: 'book-1', readingTime: 500, updatedAt: 10 })
  await migrateIndexedDBToOPFS(db, target)
  assert.equal((await target.readJSON(['notes'], 'book-1.json'))[0].note, 'newer')
  assert.equal((await target.readJSON(['progress'], 'book-1.json')).readingTime, 500)
})

test('migration aborts cleanup if a note changes while files are being copied', async () => {
  await seed()
  const target = new MemoryOPFS()
  const write = target.writeJSON.bind(target)
  target.writeJSON = async (path, name, value) => {
    await write(path, name, value)
    if (name === 'book-1.json' && path[0] === 'notes') await db.notes.update('note-original', { note: 'edited during copy', updatedAt: 8 })
  }
  await assert.rejects(migrateIndexedDBToOPFS(db, target), /发生变化/)
  assert.equal(await db.books.count(), 1)
  assert.equal((await db.notes.get('note-original')).note, 'edited during copy')
  target.writeJSON = write
  await migrateIndexedDBToOPFS(db, target)
  assert.equal((await target.readJSON(['notes'], 'book-1.json'))[0].note, 'edited during copy')
})

test('migration repairs an interrupted binary copy before cleaning the old database', async () => {
  await seed()
  const target = new MemoryOPFS()
  await target.writeBinary(['books'], 'book-1_raw', new Uint8Array([0]).buffer)
  await migrateIndexedDBToOPFS(db, target)
  assert.deepEqual(new Uint8Array(await target.readBinary(['books'], 'book-1_raw')), new Uint8Array(raw()))
  assert.equal(await db.books.count(), 0)
})

test('standalone PDF drawings and settings migrate without any books and are not resurrected', async () => {
  await db.pdfAnnotationFiles.put(drawing())
  await db.settings.put({ key: 'reader', theme: 'dark' })
  const target = new MemoryOPFS()
  await migrateIndexedDBToOPFS(db, target)
  assert.deepEqual(await target.readJSON(['pdf-annotations'], 'pdf-hash.json'), drawing())
  assert.equal((await target.readJSON([], 'settings.json')).theme, 'dark')
  assert.equal(await db.pdfAnnotationFiles.count(), 0)
  assert.equal(await db.settings.count(), 0)
  await target.clearAll()
  await migrateIndexedDBToOPFS(db, target)
  assert.equal(target.files.size, 0)
})

test('OPFS -> IndexedDB -> OPFS preserves binary files, hash-keyed PDF drawings and notes', async () => {
  const source = new MemoryOPFS()
  const { rawFile, cover, ...metadata } = book()
  await source.writeJSON(['books'], 'book-1.json', metadata)
  await source.writeBinary(['books'], 'book-1_raw', rawFile)
  await source.writeBinary(['books'], 'book-1_cover', cover)
  await source.writeJSON(['books'], 'book-1_parsed.json', { ...parsed(), id: 'book-1' })
  await source.writeJSON(['pdf-annotations'], 'pdf-hash.json', drawing())
  await source.writeJSON(['notes'], 'book-1.json', [{ id: 'note-1', bookId: 'book-1', note: '保留' }])
  const firstExport = await (await source.exportAllData()).text()
  assert.deepEqual(Object.keys(JSON.parse(firstExport).books), ['book-1'])
  await StorageService.importAllData(firstExport)
  assert.deepEqual(new Uint8Array((await db.books.get('book-1')).rawFile), new Uint8Array(raw()))
  assert.deepEqual(await db.pdfAnnotationFiles.get('pdf-hash'), drawing())
  const secondExport = await (await StorageService.getAllDataExport()).text()
  const restored = new MemoryOPFS()
  await restored.importAllData(secondExport)
  assert.deepEqual(new Uint8Array(await restored.readBinary(['books'], 'book-1_raw')), new Uint8Array(raw()))
  assert.deepEqual(await restored.readJSON(['pdf-annotations'], 'pdf-hash.json'), drawing())
  assert.equal((await restored.readJSON(['notes'], 'book-1.json'))[0].note, '保留')
})

test('IndexedDB export refuses incomplete books instead of creating unusable backups', async () => {
  await db.books.put(book())
  await assert.rejects(StorageService.getAllDataExport(), /解析内容缺失/)
  await db.parsedBooks.put(parsed())
  await db.books.update('book-1', { rawFile: undefined })
  await assert.rejects(StorageService.getAllDataExport(), /原始书籍缺失/)
})

test('deleting a PDF book removes both legacy and hash-keyed annotation records', async () => {
  await seed()
  const fileId = getPdfFileId(raw())
  await db.pdfAnnotationFiles.put(drawing(fileId))
  await db.pdfAnnotations.put({ id: 'legacy-ann', bookId: 'book-1', pageNum: 1, type: 'pen', color: '#f00', opacity: 1, width: 2, points: [{ x: 1, y: 1 }], scale: 1, createdAt: 1 })
  await StorageService.deleteBook('book-1')
  assert.equal(await db.books.get('book-1'), undefined)
  assert.equal(await db.pdfAnnotationFiles.get(fileId), undefined)
  assert.equal(await db.pdfAnnotations.where('bookId').equals('book-1').count(), 0)
})

test('deleting one copy keeps shared PDF ink, deleting the last clears disk and cache', async () => {
  await db.books.bulkPut([book(), book('copy')])
  const id = getPdfFileId(raw())
  saveAnnotations(id, 'sample.pdf', drawing(id).annotations)
  await StorageService.deleteBook('book-1')
  assert.equal((await db.pdfAnnotationFiles.get(id)).annotations.length, 1)
  await StorageService.deleteBook('copy')
  assert.equal(await db.pdfAnnotationFiles.get(id), undefined)
  assert.deepEqual(await loadAnnotationsAsync(id), [])
})

test('version 1 OPFS and IndexedDB shapes decode into the same backup schema', () => {
  const item = { ...book(), rawFile: [...new Uint8Array(raw())], cover: null }
  for (const books of [[item], { 'book-1': item }]) {
    const data = parseBackup(JSON.stringify({ version: 1, books, parsedBooks: [parsed()], bookmarks: [{ id: 'bm', bookId: 'book-1' }], progress: [{ bookId: 'book-1', readingTime: 9 }] }))
    assert.deepEqual(new Uint8Array(data.books['book-1'].rawFile), new Uint8Array(raw()))
    assert.equal(data.bookmarks['book-1'][0].id, 'bm')
    assert.equal(data.progress['book-1'].readingTime, 9)
  }
})

test('invalid binary or path identifiers are rejected before writing any records', async () => {
  const data = emptyBackup()
  data.books['valid'] = book('valid')
  const json = JSON.parse(await backupBlob(data).text())
  json.books.invalid = { ...book('invalid'), rawFile: {}, cover: null }
  await assert.rejects(StorageService.importAllData(JSON.stringify(json)), /二进制/)
  assert.equal(await db.books.count(), 0)
  json.books.invalid.id = '../escape'
  assert.throws(() => parseBackup(JSON.stringify(json)), /无效的数据标识/)
})

test('concurrent chapter and time writes preserve both location and cumulative seconds', async () => {
  await seed()
  await Promise.all([
    StorageService.addReadingTime('book-1', 30),
    StorageService.saveProgress({ bookId: 'book-1', chapterId: 'c2', position: 3, positionMode: 'page', percentage: 60, updatedAt: 2 }),
    StorageService.addReadingTime('book-1', 7),
  ])
  const progress = await db.progress.get('book-1')
  assert.equal(progress.readingTime, 157)
  assert.equal(progress.chapterId, 'c2')
  assert.equal(progress.position, 3)
})

test('PDF drawings persist on IndexedDB fallback and are included in its backup', async () => {
  const file = drawing('fallback-pdf')
  saveAnnotations(file.fileId, file.fileName, file.annotations)
  await flushAnnotationWrites()
  assert.deepEqual((await db.pdfAnnotationFiles.get(file.fileId)).annotations, file.annotations)
  assert.deepEqual(await loadAnnotationsAsync(file.fileId), file.annotations)
  const data = parseBackup(await (await StorageService.getAllDataExport()).text())
  assert.deepEqual(data.pdfAnnotationFiles[file.fileId].annotations, file.annotations)
})

test('drawing state never aliases its cache and batched erasing persists once', async () => {
  const file = drawing('isolated-strokes')
  saveAnnotations(file.fileId, file.fileName, file.annotations)
  await flushAnnotationWrites()
  file.annotations[0].points[0].x = 900
  const view = await loadAnnotationsAsync(file.fileId)
  const added = addAnnotation(file.fileId, file.fileName, { ...view[0], points: [{ x: 20, y: 30 }] })
  view.push(added)
  view[0].points[0].x = 500
  const next = await loadAnnotationsAsync(file.fileId)
  assert.equal(next.length, 2)
  assert.equal(next[0].points[0].x, 5)
  let writes = 0
  const original = StorageService.saveAnnotationFile
  StorageService.saveAnnotationFile = async function (data) { writes++; return original.call(this, data) }
  try {
    await flushAnnotationWrites()
    writes = 0
    deleteAnnotations(file.fileId, next.map(a => a.id))
    await flushAnnotationWrites()
    assert.equal(writes, 1)
    assert.deepEqual((await db.pdfAnnotationFiles.get(file.fileId)).annotations, [])
  } finally { StorageService.saveAnnotationFile = original }
})

test('flush waits for newer drawing writes that arrive while an earlier write is pending', async () => {
  const original = StorageService.saveAnnotationFile
  let releaseFirst, releaseSecond, enteredFirst, enteredSecond
  const firstGate = new Promise(resolve => { releaseFirst = resolve })
  const secondGate = new Promise(resolve => { releaseSecond = resolve })
  const firstEntered = new Promise(resolve => { enteredFirst = resolve })
  const secondEntered = new Promise(resolve => { enteredSecond = resolve })
  const stored = []
  let count = 0
  StorageService.saveAnnotationFile = async data => {
    count++
    if (count === 1) { enteredFirst(); await firstGate }
    if (count === 2) { enteredSecond(); await secondGate }
    stored.push(data.annotations)
  }
  try {
    const first = drawing('flush-race')
    saveAnnotations(first.fileId, first.fileName, first.annotations)
    await firstEntered
    let flushed = false
    const pendingFlush = flushAnnotationWrites().then(() => { flushed = true })
    saveAnnotations(first.fileId, first.fileName, [...first.annotations, { ...first.annotations[0], id: 'stroke-2' }])
    releaseFirst()
    await secondEntered
    assert.equal(flushed, false, 'The flush must stay pending until the newer queued write completes')
    releaseSecond()
    await pendingFlush
    assert.equal(flushed, true)
    assert.equal(stored.at(-1).length, 2, 'The final persisted snapshot includes both strokes')
  } finally {
    releaseFirst()
    releaseSecond()
    StorageService.saveAnnotationFile = original
    await flushAnnotationWrites()
  }
})

test('a failed drawing read stays retriable instead of caching an empty file', async () => {
  const file = drawing('read-retry-strokes')
  const original = StorageService.getAnnotationFile
  let fail = true
  StorageService.getAnnotationFile = async () => {
    if (fail) throw new Error('Temporary read failure')
    return file
  }
  try {
    await assert.rejects(loadAnnotationsAsync(file.fileId), /Temporary read failure/)
    fail = false
    assert.deepEqual(await loadAnnotationsAsync(file.fileId), file.annotations)
  } finally { StorageService.getAnnotationFile = original }
})

test('library loading retains metadata only and scans the index once', async () => {
  setActivePinia(createPinia())
  const original = StorageService.getBookIndex
  let calls = 0
  StorageService.getBookIndex = async () => { calls++; return Array.from({ length: 12 }, (_, i) => ({ ...book(String(i)), rawFile: undefined, cover: null })) }
  try {
    const store = useLibraryStore()
    await store.loadBooks()
    assert.equal(calls, 1)
    assert.equal(store.books.length, 12)
    assert.equal(store.loadProgress, 100)
    assert.equal(store.books[0].rawFile, undefined)
  } finally { StorageService.getBookIndex = original }
})

test('library pagination loads only the current page covers and searches the whole index', async () => {
  const index = Array.from({ length: 75 }, (_, i) => ({ ...book(`page-${i}`), title: `书籍 ${i}`, rawFile: undefined, cover: null }))
  const original = StorageService.getBookCover
  const requested = []
  StorageService.getBookCover = async id => { requested.push(id); return raw() }
  try {
    const page = await StorageService.getBooksPage(20, 20, '', index)
    assert.equal(page.total, 75)
    assert.equal(page.books.length, 20)
    assert.equal(page.books[0].id, 'page-20')
    assert.equal(requested.length, 20)
    assert.equal(page.books[0].rawFile, undefined)
    const searched = await StorageService.getBooksPage(0, 20, '书籍 74', index)
    assert.equal(searched.total, 1)
    assert.equal(searched.books[0].id, 'page-74')
  } finally { StorageService.getBookCover = original }
})

for (const backend of ['OPFS', 'IndexedDB']) {
  for (const format of ['archive', 'legacy']) {
    test(`${backend} merges ${format} without rolling back local notes, bookmarks or progress`, async t => {
      await seed()
      await db.pdfAnnotationFiles.put(drawing())
      const saved = format === 'archive' ? await StorageService.exportBackup() : await StorageService.getAllDataExport()
      await db.deleteAllData()
      if (backend === 'OPFS') {
        const target = new MemoryOPFS()
        for (const method of ['writeJSON', 'readJSON', 'fileExists', 'writeBinary', 'listDirectory', 'importAllData']) {
          t.mock.method(opfs, method, target[method].bind(target))
        }
        Object.assign(StorageService, { useOPFS: true })
      }
      await StorageService.importBackup(saved)
      await StorageService.updateNote('note-original', { note: 'edited', updatedAt: 10 })
      await StorageService.addNote({ bookId: 'book-1', note: 'new', createdAt: 11 })
      await StorageService.addBookmark({ bookId: 'book-1', title: 'new', createdAt: 12 })
      await StorageService.saveProgress({ bookId: 'book-1', position: 0.9, readingTime: 240, updatedAt: 11 })
      await StorageService.saveAnnotationFile({ ...drawing(), annotations: [], lastModified: 11 })
      await StorageService.importBackup(saved)
      assert.deepEqual((await StorageService.getNotes('book-1')).map(x => x.note).sort(), ['edited', 'new'])
      assert.equal((await StorageService.getBookmarks('book-1')).length, 2)
      assert.equal((await StorageService.getProgress('book-1')).readingTime, 240)
      assert.equal((await StorageService.getAnnotationFile('pdf-hash')).annotations.length, 0)
    })
  }
}

test('binary archives round-trip books and standalone PDF drawings through both storage backends', async () => {
  await seed()
  await db.pdfAnnotationFiles.put(drawing())
  const blob = await StorageService.exportBackup()
  const frames = await openBackupArchive(blob)
  assert.ok(frames.some(frame => frame.collection === 'raw'))
  const target = new MemoryOPFS()
  const originals = new Map()
  for (const method of ['readJSON', 'writeJSON', 'readBinary', 'writeBinary', 'listDirectory', 'fileExists', 'deleteFile']) {
    originals.set(method, opfs[method])
    opfs[method] = method === 'deleteFile' ? async (path, name) => target.files.delete(target.key(path, name)) : target[method].bind(target)
  }
  originals.set('readBlob', opfs.readBlob)
  opfs.readBlob = async (path, name) => {
    const value = await target.readBinary(path, name)
    return value ? new Blob([value]) : null
  }
  try {
    Object.assign(StorageService, { useOPFS: true })
    await StorageService.importBackup(blob)
    assert.deepEqual(new Uint8Array(await target.readBinary(['books'], 'book-1_raw')), new Uint8Array(raw()))
    assert.equal((await target.readJSON(['pdf-annotations'], 'pdf-hash.json')).annotations[0].id, 'stroke-1')
    const again = await StorageService.exportBackup()
    Object.assign(StorageService, { useOPFS: false })
    await db.deleteAllData()
    await StorageService.importBackup(again)
    assert.deepEqual(new Uint8Array((await db.books.get('book-1')).rawFile), new Uint8Array(raw()))
    assert.equal((await db.notes.get('note-original')).note, '笔记')
    assert.equal((await db.pdfAnnotationFiles.get('pdf-hash')).annotations.length, 1)
    const before = await db.books.count()
    await assert.rejects(StorageService.importBackup(blob.slice(0, blob.size - 50)))
    assert.equal(await db.books.count(), before)
  } finally {
    for (const [method, original] of originals) opfs[method] = original
    Object.assign(StorageService, { useOPFS: false })
  }
})

test('archive schema validation rejects incomplete books before writing anything', async () => {
  const blob = await createBackupArchive((async function* () {
    yield { collection: 'books', id: 'incomplete', value: { ...book('incomplete'), rawFile: undefined, cover: null } }
  })())
  await assert.rejects(StorageService.importBackup(blob), /不完整/)
  assert.equal(await db.books.count(), 0)
})

test('archive accepts books with empty notes and bookmarks and rejects mismatched associations', async () => {
  await db.books.put(book())
  await db.parsedBooks.put(parsed())
  const blob = await StorageService.exportBackup()
  await db.deleteAllData()
  await StorageService.importBackup(blob)
  assert.equal(await db.books.count(), 1)
  assert.equal(await db.bookmarks.count(), 0)
  const invalid = await createBackupArchive((async function* () {
    yield { collection: 'notes', id: 'book-1', value: [{ bookId: 'other-book', id: 'note' }] }
  })())
  await assert.rejects(StorageService.importBackup(invalid), /不匹配/)
  assert.equal(await db.notes.count(), 0)
})
