import { db, setActiveDatabase } from './db'
import { opfs } from './opfs'
import { backupBlob, emptyBackup, mergeProgress, mergeRelated, parseBackup } from './backup'
import { migrateIndexedDBToOPFS } from './storageMigration'
import { createBackupArchive, openBackupArchive, isBackupArchive, type ArchiveEntry, type ArchiveFrame, type ReportBackup } from './backupArchive'
import { forgetAnnotations, flushAnnotationWrites, type AnnotationData } from '@/utils/annotationStorage'
import { getPdfFileId } from '@/utils/pdfFileId'
import type {
  BookRecord,
  BookmarkRecord,
  NoteRecord,
  PdfAnnotation,
  ProgressRecord,
  ReaderSettings,
  ParsedBook,
} from '@/types'

export class StorageService {
  private static useOPFS = false
  private static initialized = false
  private static initializing: Promise<boolean> | null = null
  private static progressWrites = new Map<string, Promise<void>>()
  private static profileId = 'default'

  /** Metadata index excludes raw files and covers; binary data is loaded per page. */
  static async getBookIndex(strict = false): Promise<BookRecord[]> {
    await this.initialize()
    const records: BookRecord[] = []
    const append = (book: BookRecord | null | undefined) => {
      if (!book) return
      const { rawFile: _raw, cover: _cover, ...metadata } = book
      records.push({ ...metadata, cover: null } as BookRecord)
    }
    if (this.useOPFS) {
      const files = (await opfs.listDirectory(['books'])).filter(file => file.endsWith('.json') && !file.endsWith('_parsed.json'))
      // A small pool avoids serial disk latency without an unbounded fan-out.
      let cursor = 0
      await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => {
        while (cursor < files.length) {
          const file = files[cursor++]
          try {
            const book = await opfs.readJSON<BookRecord>(['books'], file)
            if (!book && strict) throw new Error(`书籍元数据损坏，无法完整备份: ${file}`)
            append(book)
          } catch (error) {
            if (strict) throw error
            console.warn(`[StorageService] 跳过无法读取的书籍: ${file}`, error)
          }
        }
      }))
    } else {
      // Process one cursor record at a time instead of retaining all raw files.
      await db.books.each(book => { append(book) })
    }
    return records.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
  }

  static async getBookCover(id: string): Promise<ArrayBuffer | null> {
    await this.initialize()
    if (this.useOPFS) return opfs.readBinary(['books'], `${id}_cover`)
    return (await db.books.get(id))?.cover ?? null
  }

  static async getBooksPage(offset: number, limit: number, query = '', index?: BookRecord[]): Promise<{ books: BookRecord[]; total: number }> {
    const term = query.trim().toLowerCase()
    const all = index ?? await this.getBookIndex()
    const matches = term ? all.filter(book => book.title.toLowerCase().includes(term) || (book.author || '').toLowerCase().includes(term)) : all
    const page = matches.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(1, Math.min(100, limit)))
    const books: BookRecord[] = []
    for (const metadata of page) books.push({ ...metadata, cover: await this.getBookCover(metadata.id) })
    return { books, total: matches.length }
  }

  static async setProfile(profileId: string): Promise<void> {
    if (!profileId || profileId === this.profileId) return
    this.profileId = profileId
    setActiveDatabase(profileId)
    opfs.setNamespace(profileId)
    this.initialized = false
    this.initializing = null
    this.useOPFS = false
    this.progressWrites.clear()
  }

  static async initialize(): Promise<boolean> {
    if (this.initialized) return this.useOPFS
    if (!this.initializing) {
      this.initializing = (async () => {
        this.useOPFS = await opfs.initialize()
        if (this.useOPFS) await migrateIndexedDBToOPFS(db, opfs)
        this.initialized = true
        return this.useOPFS
      })().finally(() => { this.initializing = null })
    }
    return this.initializing
  }

  static isOPFS(): boolean {
    return this.useOPFS
  }

  static async exportBackup(report?: ReportBackup): Promise<Blob> {
    await this.initialize()
    return createBackupArchive(this.backupEntries(), report)
  }

  private static async *backupEntries(): AsyncGenerator<ArchiveEntry> {
    const index = await this.getBookIndex(true)
    for (const metadata of index) {
      const id = metadata.id
      const full = this.useOPFS ? null : await db.books.get(id)
      const raw = this.useOPFS ? await opfs.readBlob(['books'], `${id}_raw`) : full?.rawFile instanceof ArrayBuffer ? new Blob([full.rawFile]) : null
      const cover = this.useOPFS ? await opfs.readBlob(['books'], `${id}_cover`) : full?.cover ? new Blob([full.cover]) : null
      const parsed = await this.getParsedBook(id)
      if (!raw || !parsed) throw new Error(`书籍内容缺失，无法完整备份: ${id}`)
      yield { collection: 'books', id, value: { ...metadata, rawFile: undefined, cover: undefined } }
      yield { collection: 'raw', id, value: raw }
      if (cover) yield { collection: 'covers', id, value: cover }
      yield { collection: 'parsedBooks', id, value: { ...parsed, cover: null } }
      yield { collection: 'bookmarks', id, value: await this.getBookmarks(id) }
      yield { collection: 'notes', id, value: await this.getNotes(id) }
      const progress = await this.getProgress(id)
      if (progress) yield { collection: 'progress', id, value: progress }
    }
    if (this.useOPFS) {
      for (const file of await opfs.listDirectory(['pdf-annotations'])) {
        if (!file.endsWith('.json')) continue
        const value = await opfs.readJSON<AnnotationData | PdfAnnotation[]>(['pdf-annotations'], file)
        if (!value) throw new Error(`PDF 标注损坏: ${file}`)
        yield { collection: Array.isArray(value) ? 'pdfAnnotations' : 'pdfAnnotationFiles', id: file.slice(0, -5), value }
      }
    } else {
      for (const id of await db.pdfAnnotations.orderBy('bookId').uniqueKeys()) {
        const records = await db.pdfAnnotations.where('bookId').equals(id).toArray()
        if (records.length) yield { collection: 'pdfAnnotations', id: String(id), value: records }
      }
      for (const id of await db.pdfAnnotationFiles.toCollection().primaryKeys()) yield { collection: 'pdfAnnotationFiles', id: String(id), value: await db.pdfAnnotationFiles.get(id) }
    }
    const settings = await this.getSettings()
    if (settings) yield { collection: 'settings', id: 'reader', value: settings }
  }

  /** New archives validate every record before the first write; old JSON remains supported. */
  static async importBackup(file: Blob, report?: ReportBackup): Promise<void> {
    await this.initialize()
    if (!await isBackupArchive(file)) {
      report?.({ phase: 'checking', done: 0, total: file.size })
      await this.importAllData(await file.text())
      report?.({ phase: 'importing', done: file.size, total: file.size })
      return
    }
    const frames = await openBackupArchive(file, report)
    const records = new Map(frames.map(frame => [`${frame.collection}:${frame.id}`, frame]))
    const decode = async (frame: ArchiveFrame) => {
      const value = JSON.parse(await frame.payload.text())
      if (['bookmarks', 'notes', 'pdfAnnotations'].includes(frame.collection)) {
        if (!Array.isArray(value) || value.some(record => !record || record.bookId !== frame.id)) throw new Error('备份关联记录标识不匹配')
      }
      const backup = emptyBackup()
      if (frame.collection === 'settings') backup.settings = value
      else if (frame.collection === 'books') backup.books[frame.id] = { ...value, rawFile: { encoding: 'base64', data: '' }, cover: null }
      else (backup as any)[frame.collection][frame.id] = value
      const normalized = parseBackup(JSON.stringify(backup))
      if (frame.collection === 'settings') return normalized.settings
      const record = (normalized as any)[frame.collection][frame.id]
      return record ?? (['bookmarks', 'notes', 'pdfAnnotations'].includes(frame.collection) && !value.length ? [] : undefined)
    }
    for (const frame of frames) {
      if (frame.type === 'json') {
        const value = await decode(frame)
        if (!value) throw new Error('备份记录缺失')
        if (['books', 'parsedBooks'].includes(frame.collection) && value.id !== frame.id) throw new Error('备份书籍标识不匹配')
      }
      if (frame.collection === 'books' && (!records.has(`raw:${frame.id}`) || !records.has(`parsedBooks:${frame.id}`))) throw new Error(`备份中的书籍不完整: ${frame.id}`)
      if (['raw', 'covers', 'parsedBooks'].includes(frame.collection) && !records.has(`books:${frame.id}`)) throw new Error('备份存在孤立的书籍内容')
    }
    let done = 0
    for (const frame of frames) {
      const { collection, id } = frame
      if (collection === 'books') {
        const book = await decode(frame) as BookRecord
        const raw = records.get(`raw:${id}`)!.payload
        const cover = records.get(`covers:${id}`)?.payload
        const parsed = await decode(records.get(`parsedBooks:${id}`)!) as ParsedBook
        if (this.useOPFS) {
          await opfs.writeBinary(['books'], `${id}_raw`, raw)
          if (cover) await opfs.writeBinary(['books'], `${id}_cover`, cover)
          else await opfs.deleteFile(['books'], `${id}_cover`)
          const { rawFile: _raw, cover: _cover, ...metadata } = book
          await opfs.writeJSON(['books'], `${id}.json`, metadata)
          await this.saveParsedBook(id, parsed)
        } else {
          book.rawFile = await raw.arrayBuffer()
          book.cover = cover ? await cover.arrayBuffer() : null
          await db.transaction('rw', db.books, db.parsedBooks, async () => {
            await db.books.put(book)
            const { id: _id, ...value } = parsed
            await db.parsedBooks.put({ ...value, bookId: id })
          })
        }
      } else if (!['raw', 'covers', 'parsedBooks'].includes(collection)) {
        const value = await decode(frame)
        if (collection === 'settings') await this.saveSettings(value)
        else if (this.useOPFS) await opfs.mergeBackupRecord(collection, id, value)
        else await this.mergeDatabaseRecord(collection, id, value)
      }
      done++
      report?.({ phase: 'importing', done, total: frames.length })
    }
  }

  static async getAllDataExport(): Promise<Blob> {
    await this.initialize()
    if (this.useOPFS) return await opfs.exportAllData()

    const data = emptyBackup()
    await db.transaction('r', db.tables, async () => {
      for (const book of await db.books.toArray()) {
        if (!(book.rawFile instanceof ArrayBuffer)) throw new Error(`原始书籍缺失，无法完整备份: ${book.id}`)
        if (!await db.parsedBooks.get(book.id)) throw new Error(`解析内容缺失，无法完整备份: ${book.id}`)
        data.books[book.id] = book
      }
      for (const parsed of await db.parsedBooks.toArray()) {
        const { bookId, ...value } = parsed
        data.parsedBooks[bookId] = { ...value, id: bookId }
      }
      for (const bm of await db.bookmarks.toArray()) (data.bookmarks[bm.bookId] ??= []).push(bm)
      for (const note of await db.notes.toArray()) (data.notes[note.bookId] ??= []).push(note)
      for (const progress of await db.progress.toArray()) data.progress[progress.bookId] = progress
      for (const ann of await db.pdfAnnotations.toArray()) (data.pdfAnnotations[ann.bookId] ??= []).push(ann)
      for (const file of await db.pdfAnnotationFiles.toArray()) data.pdfAnnotationFiles[file.fileId] = file
      data.settings = await db.settings.get('reader') ?? null
    })
    return backupBlob(data)
  }

  private static async mergeDatabaseRecord(collection: string, id: string, value: unknown): Promise<void> {
    if (collection === 'progress') {
      await db.transaction('rw', db.progress, async () => {
        await db.progress.put(mergeProgress(await db.progress.get(id), value as ProgressRecord))
      })
    } else if (collection === 'pdfAnnotationFiles') {
      await db.transaction('rw', db.pdfAnnotationFiles, async () => {
        const current = await db.pdfAnnotationFiles.get(id)
        const incoming = value as AnnotationData
        if (!current || incoming.lastModified > current.lastModified) await db.pdfAnnotationFiles.put(incoming)
      })
    } else if (collection === 'bookmarks' || collection === 'notes' || collection === 'pdfAnnotations') {
      const table = db.table<BookmarkRecord | NoteRecord | PdfAnnotation, string>(collection)
      const records = value as Array<BookmarkRecord | NoteRecord | PdfAnnotation>
      if (!records.length) return
      await db.transaction('rw', table, async () => {
        const current = await table.bulkGet(records.map(record => record.id))
        await table.bulkPut(mergeRelated(current.filter(record => record !== undefined), records))
      })
    }
  }

  static async importAllData(data: string): Promise<void> {
    await this.initialize()
    if (this.useOPFS) return await opfs.importAllData(data)

    const importData = parseBackup(data)
    await db.transaction('rw', db.tables, async () => {
      for (const book of Object.values(importData.books)) await db.books.put(book)
      for (const parsed of Object.values(importData.parsedBooks)) {
        const { id, ...value } = parsed
        await db.parsedBooks.put({ ...value, bookId: id })
      }
      if (importData.settings) await db.settings.put({ ...importData.settings, key: 'reader' })
      for (const collection of ['bookmarks', 'notes', 'progress', 'pdfAnnotations', 'pdfAnnotationFiles'] as const) {
        for (const [id, value] of Object.entries(importData[collection])) await this.mergeDatabaseRecord(collection, id, value)
      }
    })
  }

  static async clearAllData(): Promise<void> {
    await this.initialize()
    if (this.useOPFS) await opfs.clearAll()
    else await db.deleteAllData()
  }

  static async saveBook(book: BookRecord): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const metadata: any = { ...book }
      if (metadata.rawFile) {
        await opfs.writeBinary(['books'], `${book.id}_raw`, new Blob([metadata.rawFile]))
        delete metadata.rawFile
      }
      if (metadata.cover) {
        await opfs.writeBinary(['books'], `${book.id}_cover`, new Blob([metadata.cover]))
        delete metadata.cover
      }
      await opfs.writeJSON(['books'], `${book.id}.json`, metadata)
    } else {
      await db.books.put(book)
    }
  }

  static async getBook(id: string): Promise<BookRecord | undefined> {
    await this.initialize()
    if (this.useOPFS) {
      const metadata: any = await opfs.readJSON(['books'], `${id}.json`)
      if (!metadata) return undefined
      metadata.rawFile = await opfs.readBinary(['books'], `${id}_raw`) || undefined
      metadata.cover = await opfs.readBinary(['books'], `${id}_cover`) || undefined
      return metadata as BookRecord
    }
    return await db.books.get(id)
  }

  /**
   * 轻量元数据读取：跳过原始文件（几十 MB/本），仅用于书架/列表渲染。
   * 封面保留（体积小，列表需要展示）。
   */
  static async getBookMeta(id: string): Promise<BookRecord | undefined> {
    await this.initialize()
    if (this.useOPFS) {
      const metadata: any = await opfs.readJSON(['books'], `${id}.json`)
      if (!metadata) return undefined
      metadata.cover = await opfs.readBinary(['books'], `${id}_cover`) || undefined
      return metadata as BookRecord
    }
    return await db.books.get(id)
  }

  static async getAllBooks(): Promise<BookRecord[]> {
    await this.initialize()
    if (this.useOPFS) {
      const files = await opfs.listDirectory(['books'])
      const books: BookRecord[] = []
      for (const file of files.filter(f => f.endsWith('.json') && !f.endsWith('_parsed.json'))) {
        // 书架列表只需要元数据 + 封面，绝不能把每本的原始文件读进内存；
        // 单本读取失败（如元数据损坏）只跳过该书，不影响整个书架
        try {
          const book = await this.getBookMeta(file.replace('.json', ''))
          if (book) books.push(book)
        } catch (e) {
          console.warn(`[StorageService] 跳过无法读取的书籍: ${file}`, e)
        }
      }
      return books.sort((a, b) => b.updatedAt - a.updatedAt)
    }
    return await db.books.orderBy('updatedAt').reverse().toArray()
  }

  static async getBooksCount(): Promise<number> {
    await this.initialize()
    if (this.useOPFS) {
      const files = await opfs.listDirectory(['books'])
      return files.filter(f => f.endsWith('.json') && !f.endsWith('_parsed.json')).length
    }
    return await db.books.count()
  }

  static async getBooksBatch(offset: number, limit: number): Promise<BookRecord[]> {
    return (await this.getBooksPage(offset, limit)).books
  }

  private static async sharesPdf(fileId: string, excludedId: string): Promise<boolean> {
    if (!this.useOPFS) {
      return !!await db.books.where('format').equals('pdf')
        .filter(book => book.id !== excludedId && getPdfFileId(book.rawFile) === fileId).first()
    }
    for (const book of await this.getBookIndex(true)) {
      if (book.format !== 'pdf' || book.id === excludedId) continue
      const raw = await opfs.readBlob(['books'], `${book.id}_raw`)
      if (raw && getPdfFileId(await raw.slice(0, 1024 * 1024).arrayBuffer()) === fileId) return true
    }
    return false
  }

  static async deleteBook(id: string): Promise<void> {
    await this.initialize()
    const book = await this.getBook(id)
    const pdfFileId = book?.format === 'pdf' && book.rawFile instanceof ArrayBuffer
      ? getPdfFileId(book.rawFile)
      : undefined
    const profileId = this.profileId
    if (pdfFileId) await flushAnnotationWrites()
    let removedInk = false
    if (this.useOPFS) {
      const shared = pdfFileId && await this.sharesPdf(pdfFileId, id)
      await opfs.deleteFile(['books'], `${id}.json`)
      await opfs.deleteFile(['books'], `${id}_raw`)
      await opfs.deleteFile(['books'], `${id}_cover`)
      await opfs.deleteFile(['books'], `${id}_parsed.json`)
      await opfs.deleteFile(['bookmarks'], `${id}.json`)
      await opfs.deleteFile(['notes'], `${id}.json`)
      await opfs.deleteFile(['progress'], `${id}.json`)
      if (pdfFileId !== id) await opfs.deleteFile(['pdf-annotations'], `${id}.json`)
      if (pdfFileId && !shared) {
        await opfs.deleteFile(['pdf-annotations'], `${pdfFileId}.json`)
        removedInk = true
      }
    } else {
      await db.transaction('rw', [db.books, db.parsedBooks, db.bookmarks, db.notes, db.progress, db.pdfAnnotations, db.pdfAnnotationFiles], async () => {
        await db.books.delete(id)
        await db.parsedBooks.where('bookId').equals(id).delete()
        await db.bookmarks.where('bookId').equals(id).delete()
        await db.notes.where('bookId').equals(id).delete()
        await db.progress.where('bookId').equals(id).delete()
        await db.pdfAnnotations.where('bookId').equals(id).delete()
        if (pdfFileId && !await this.sharesPdf(pdfFileId, id)) {
          await db.pdfAnnotationFiles.delete(pdfFileId)
          removedInk = true
        }
      })
    }
    if (pdfFileId && removedInk) forgetAnnotations(pdfFileId, profileId)
  }

  static async saveParsedBook(bookId: string, parsed: ParsedBook): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      await opfs.writeJSON(['books'], `${bookId}_parsed.json`, {
        id: parsed.id,
        title: parsed.title,
        author: parsed.author,
        cover: parsed.cover,
        content: parsed.content,
        toc: parsed.toc,
        metadata: parsed.metadata,
      })
    } else {
      await db.parsedBooks.put({
        bookId: parsed.id,
        title: parsed.title,
        author: parsed.author,
        cover: parsed.cover,
        content: parsed.content,
        toc: parsed.toc,
        metadata: parsed.metadata,
      })
    }
  }

  static async getParsedBook(bookId: string): Promise<ParsedBook | undefined> {
    await this.initialize()
    if (this.useOPFS) {
      const data: any = await opfs.readJSON(['books'], `${bookId}_parsed.json`)
      if (!data) return undefined
      return data as ParsedBook
    }
    const record = await db.parsedBooks.get(bookId)
    if (!record) return undefined
    return {
      id: record.bookId,
      title: record.title,
      author: record.author,
      cover: record.cover,
      content: record.content,
      toc: record.toc,
      metadata: record.metadata,
    }
  }

  static async addBookmark(bookmark: Omit<BookmarkRecord, 'id'>): Promise<BookmarkRecord> {
    await this.initialize()
    const newBookmark: BookmarkRecord = { ...bookmark, id: String(Date.now()) }
    if (this.useOPFS) {
      const bookmarks = await opfs.readJSON<BookmarkRecord[]>(['bookmarks'], `${bookmark.bookId}.json`) || []
      bookmarks.push(newBookmark)
      await opfs.writeJSON(['bookmarks'], `${bookmark.bookId}.json`, bookmarks)
      return newBookmark
    }
    const id = await db.bookmarks.add(newBookmark)
    return { ...newBookmark, id: String(id) }
  }

  static async getBookmarks(bookId: string): Promise<BookmarkRecord[]> {
    await this.initialize()
    if (this.useOPFS) {
      return await opfs.readJSON<BookmarkRecord[]>(['bookmarks'], `${bookId}.json`) || []
    }
    return await db.bookmarks.where('bookId').equals(bookId).sortBy('createdAt')
  }

  static async deleteBookmark(id: string): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const allFiles = await opfs.listDirectory(['bookmarks'])
      for (const file of allFiles) {
        const bookmarks = await opfs.readJSON<BookmarkRecord[]>(['bookmarks'], file) || []
        const filtered = bookmarks.filter(b => b.id !== id)
        if (filtered.length !== bookmarks.length) {
          await opfs.writeJSON(['bookmarks'], file, filtered)
        }
      }
    } else {
      await db.bookmarks.delete(id)
    }
  }

  static async addNote(note: Omit<NoteRecord, 'id'>): Promise<NoteRecord> {
    await this.initialize()
    const newNote: NoteRecord = { ...note, id: String(Date.now()) }
    if (this.useOPFS) {
      const notes = await opfs.readJSON<NoteRecord[]>(['notes'], `${note.bookId}.json`) || []
      notes.push(newNote)
      await opfs.writeJSON(['notes'], `${note.bookId}.json`, notes)
      return newNote
    }
    const id = await db.notes.add(newNote)
    return { ...newNote, id: String(id) }
  }

  static async getNotes(bookId: string): Promise<NoteRecord[]> {
    await this.initialize()
    if (this.useOPFS) {
      return await opfs.readJSON<NoteRecord[]>(['notes'], `${bookId}.json`) || []
    }
    return await db.notes.where('bookId').equals(bookId).sortBy('createdAt')
  }

  static async updateNote(id: string, updates: Partial<NoteRecord>): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const allFiles = await opfs.listDirectory(['notes'])
      for (const file of allFiles) {
        const notes = await opfs.readJSON<NoteRecord[]>(['notes'], file) || []
        const idx = notes.findIndex(n => n.id === id)
        if (idx !== -1) {
          notes[idx] = { ...notes[idx], ...updates, updatedAt: Date.now() }
          await opfs.writeJSON(['notes'], file, notes)
          break
        }
      }
    } else {
      await db.notes.update(id, updates)
    }
  }

  static async deleteNote(id: string): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const allFiles = await opfs.listDirectory(['notes'])
      for (const file of allFiles) {
        const notes = await opfs.readJSON<NoteRecord[]>(['notes'], file) || []
        const filtered = notes.filter(n => n.id !== id)
        if (filtered.length !== notes.length) {
          await opfs.writeJSON(['notes'], file, filtered)
        }
      }
    } else {
      await db.notes.delete(id)
    }
  }

  static async saveProgress(progress: ProgressRecord): Promise<void> {
    return this.updateProgress(progress.bookId, current => ({ ...current, ...progress, readingTime: progress.readingTime ?? current?.readingTime ?? 0 }))
  }

  static async addReadingTime(bookId: string, seconds: number): Promise<void> {
    if (!Number.isFinite(seconds) || seconds <= 0) return
    return this.updateProgress(bookId, current => ({
      bookId, chapterId: '', position: 0, percentage: 0, ...current,
      readingTime: (current?.readingTime ?? 0) + seconds, updatedAt: Date.now(),
    }))
  }

  private static async updateProgress(bookId: string, update: (current: ProgressRecord | undefined) => ProgressRecord): Promise<void> {
    await this.initialize()
    const run = async () => {
      if (this.useOPFS) {
        const current = await opfs.readJSON<ProgressRecord>(['progress'], `${bookId}.json`) ?? undefined
        await opfs.writeJSON(['progress'], `${bookId}.json`, update(current))
      } else {
        await db.transaction('rw', db.progress, async () => {
          await db.progress.put(update(await db.progress.get(bookId)))
        })
      }
    }
    const lockedRun = () => typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request(`qreader-progress:${bookId}`, run) : run()
    const pending = (this.progressWrites.get(bookId) ?? Promise.resolve()).catch(() => {}).then(lockedRun)
    this.progressWrites.set(bookId, pending)
    try { await pending } finally {
      if (this.progressWrites.get(bookId) === pending) this.progressWrites.delete(bookId)
    }
  }

  static async getAnnotationFile(fileId: string, expectedProfileId?: string): Promise<AnnotationData | undefined> {
    if (expectedProfileId && this.profileId !== expectedProfileId) throw new Error('阅读空间已切换')
    await this.initialize()
    if (expectedProfileId && this.profileId !== expectedProfileId) throw new Error('阅读空间已切换')
    if (!this.useOPFS) return await db.pdfAnnotationFiles.get(fileId)
    const value = await opfs.readJSON<AnnotationData | Array<Record<string, any>>>(['pdf-annotations'], `${fileId}.json`)
    if (!value) {
      if (await opfs.fileExists(['pdf-annotations'], `${fileId}.json`)) throw new Error('PDF 标注文件损坏，已保留原文件，请从备份恢复。')
      return undefined
    }
    if (Array.isArray(value)) {
      return {
        fileId,
        fileName: '',
        annotations: value.map(annotation => ({
          ...annotation,
          page: annotation.page ?? annotation.pageNum ?? 1,
        })) as AnnotationData['annotations'],
        lastModified: 0,
      }
    }
    if (!Array.isArray(value.annotations)) throw new Error('PDF 标注格式无效，已保留原文件。')
    return value
  }

  static async saveAnnotationFile(data: AnnotationData, expectedProfileId?: string): Promise<void> {
    if (expectedProfileId && this.profileId !== expectedProfileId) throw new Error('阅读空间已切换')
    await this.initialize()
    if (expectedProfileId && this.profileId !== expectedProfileId) throw new Error('阅读空间已切换')
    if (this.useOPFS) await opfs.writeJSON(['pdf-annotations'], `${data.fileId}.json`, data)
    else await db.pdfAnnotationFiles.put(data)
  }

  static async getProgress(bookId: string): Promise<ProgressRecord | undefined> {
    await this.initialize()
    if (this.useOPFS) {
      return await opfs.readJSON<ProgressRecord>(['progress'], `${bookId}.json`) || undefined
    }
    return await db.progress.get(bookId)
  }

  static async getTotalReadingTime(): Promise<number> {
    await this.initialize()
    let total = 0
    if (this.useOPFS) {
      const allProgress = await opfs.listDirectory(['progress'])
      for (const file of allProgress) {
        if (file.endsWith('.json')) {
          const progress = await opfs.readJSON<ProgressRecord>(['progress'], file)
          if (progress?.readingTime) total += progress.readingTime
        }
      }
    } else {
      const allProgress = await db.progress.toArray()
      for (const p of allProgress) {
        if (p.readingTime) total += p.readingTime
      }
    }
    return total
  }

  static async saveSettings(settings: ReaderSettings): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      await opfs.writeJSON([], 'settings.json', settings)
    } else {
      await db.settings.put({ ...settings, key: 'reader' })
    }
  }

  static async getSettings(): Promise<ReaderSettings | undefined> {
    await this.initialize()
    if (this.useOPFS) {
      return await opfs.readJSON<ReaderSettings>([], 'settings.json') || undefined
    }
    const record = await db.settings.get('reader')
    if (!record) return undefined
    const { key, ...settings } = record
    return settings
  }

  static async deleteAllData(): Promise<void> {
    await this.clearAllData()
  }

  static async clearBooks(): Promise<void> {
    const books = await this.getAllBooks()
    for (const book of books) await this.deleteBook(book.id)
  }

  static async clearBookmarks(): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const files = await opfs.listDirectory(['bookmarks'])
      for (const file of files) await opfs.deleteFile(['bookmarks'], file)
    } else {
      await db.bookmarks.clear()
    }
  }

  static async clearNotes(): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const files = await opfs.listDirectory(['notes'])
      for (const file of files) await opfs.deleteFile(['notes'], file)
    } else {
      await db.notes.clear()
    }
  }

  static async clearProgress(): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const files = await opfs.listDirectory(['progress'])
      for (const file of files) await opfs.deleteFile(['progress'], file)
    } else {
      await db.progress.clear()
    }
  }

  static async clearSettings(): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      await opfs.deleteFile([], 'settings.json')
    } else {
      await db.settings.clear()
    }
  }

  static async getAllAnnotations(bookId: string): Promise<PdfAnnotation[]> {
    await this.initialize()
    if (this.useOPFS) {
      return await opfs.readJSON<PdfAnnotation[]>(['pdf-annotations'], `${bookId}.json`) || []
    }
    if (!db.pdfAnnotations) throw new Error('pdfAnnotations table not available')
    return await db.pdfAnnotations.where('bookId').equals(bookId).sortBy('createdAt')
  }

  static async getPageAnnotations(bookId: string, pageNum: number): Promise<PdfAnnotation[]> {
    await this.initialize()
    if (this.useOPFS) {
      const all = await this.getAllAnnotations(bookId)
      return all.filter(a => a.pageNum === pageNum)
    }
    if (!db.pdfAnnotations) throw new Error('pdfAnnotations table not available')
    return await db.pdfAnnotations.where({ bookId, pageNum }).sortBy('createdAt')
  }

  static async addAnnotation(a: Omit<PdfAnnotation, 'id'>): Promise<PdfAnnotation> {
    await this.initialize()
    const annotation: PdfAnnotation = { ...a, id: String(Date.now()) }
    if (this.useOPFS) {
      const annotations = await this.getAllAnnotations(a.bookId)
      annotations.push(annotation)
      await opfs.writeJSON(['pdf-annotations'], `${a.bookId}.json`, annotations)
      return annotation
    }
    if (!db.pdfAnnotations) throw new Error('pdfAnnotations table not available')
    const id = await db.pdfAnnotations.add(annotation)
    return { ...annotation, id: String(id) }
  }

  static async deleteAnnotation(id: string): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const allFiles = await opfs.listDirectory(['pdf-annotations'])
      for (const file of allFiles) {
        const annotations = await opfs.readJSON<PdfAnnotation[]>(['pdf-annotations'], file) || []
        if (!Array.isArray(annotations)) continue
        const filtered = annotations.filter(a => a.id !== id)
        if (filtered.length !== annotations.length) {
          await opfs.writeJSON(['pdf-annotations'], file, filtered)
        }
      }
    } else {
      if (!db.pdfAnnotations) throw new Error('pdfAnnotations table not available')
      await db.pdfAnnotations.delete(id)
    }
  }

  static async updateAnnotation(a: PdfAnnotation): Promise<void> {
    await this.initialize()
    if (this.useOPFS) {
      const annotations = await this.getAllAnnotations(a.bookId)
      const idx = annotations.findIndex(ann => ann.id === a.id)
      if (idx !== -1) {
        annotations[idx] = a
        await opfs.writeJSON(['pdf-annotations'], `${a.bookId}.json`, annotations)
      }
    } else {
      if (!db.pdfAnnotations) throw new Error('pdfAnnotations table not available')
      await db.pdfAnnotations.put(a)
    }
  }
}
