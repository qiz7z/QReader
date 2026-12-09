import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, beforeEach, after } from 'node:test'
import { db } from '../src/services/db.ts'
import { StorageService } from '../src/services/StorageService.ts'
import { backupBlob, emptyBackup, parseBackup } from '../src/services/backup.ts'
import { migrateIndexedDBToOPFS } from '../src/services/storageMigration.ts'
import { useLibraryStore } from '../src/stores/library.ts'
import { createPinia, setActivePinia } from 'pinia'
import { saveAnnotations, loadAnnotationsAsync, flushAnnotationWrites } from '../src/utils/annotationStorage.ts'
import { getPdfFileId } from '../src/utils/pdfFileId.ts'
import { MemoryOPFS, raw, book, parsed, drawing } from './helpers.mjs'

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

test('library loading scans metadata once for a multi-batch library', async () => {
  setActivePinia(createPinia())
  const original = StorageService.getAllBooks
  let calls = 0
  StorageService.getAllBooks = async () => { calls++; return Array.from({ length: 12 }, (_, i) => book(String(i))) }
  try {
    const store = useLibraryStore()
    await store.loadBooks()
    assert.equal(calls, 1)
    assert.equal(store.books.length, 12)
    assert.equal(store.loadProgress, 100)
  } finally { StorageService.getAllBooks = original }
})
