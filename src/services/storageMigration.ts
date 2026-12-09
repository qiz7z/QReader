import type { db as database } from './db'
import type { OPFSStorage } from './opfs'
import type { BookRecord, ParsedBook, ProgressRecord } from '@/types'

/** Resume incomplete copies. Never treat the metadata file as a completion marker. */
export async function migrateIndexedDBToOPFS(db: typeof database, opfs: OPFSStorage): Promise<void> {
  const books = await db.books.toArray()
  const annotationFiles = await db.pdfAnnotationFiles.toArray()
  const settings = await db.settings.get('reader')
  if (!books.length && !annotationFiles.length && !settings) return
  const verifiedJSON = async (path: string[], name: string, value: unknown) => {
    await opfs.writeJSON(path, name, value)
    if (JSON.stringify(await opfs.readJSON(path, name)) !== JSON.stringify(value)) throw new Error(`迁移校验失败: ${name}`)
  }
  const copyBinary = async (id: string, suffix: string, source: ArrayBuffer | null) => {
    if (!source) return
    let actual = await opfs.readBinary(['books'], `${id}_${suffix}`)
    const expected = new Uint8Array(source)
    const matches = (value: ArrayBuffer | null) => !!value && value.byteLength === source.byteLength && new Uint8Array(value).every((v, i) => v === expected[i])
    if (!matches(actual)) {
      await opfs.writeBinary(['books'], `${id}_${suffix}`, source)
      actual = await opfs.readBinary(['books'], `${id}_${suffix}`)
    }
    if (!matches(actual)) {
      throw new Error(`迁移二进制校验失败: ${id}_${suffix}`)
    }
  }
  const mergeRecords = async (directory: string, id: string, records: Array<{ id: string; updatedAt?: number; createdAt?: number }>) => {
    if (!records.length) return
    const existing = await opfs.readJSON<typeof records>([directory], `${id}.json`) ?? []
    const merged = new Map(records.map(record => [String(record.id), record]))
    for (const record of existing) {
      const source = merged.get(String(record.id))
      if (!source || (record.updatedAt ?? record.createdAt ?? 0) >= (source.updatedAt ?? source.createdAt ?? 0)) merged.set(String(record.id), record)
    }
    await verifiedJSON([directory], `${id}.json`, [...merged.values()])
  }
  const readRelated = async (id: string) => {
    const [parsed, bookmarks, notes, annotations, progress] = await Promise.all([
      db.parsedBooks.get(id), db.bookmarks.where('bookId').equals(id).toArray(),
      db.notes.where('bookId').equals(id).toArray(), db.pdfAnnotations.where('bookId').equals(id).toArray(), db.progress.get(id),
    ])
    return { parsed, bookmarks, notes, annotations, progress }
  }
  const snapshots = new Map<string, string>()

  for (const book of books) {
    const id = book.id
    if (!(book.rawFile instanceof ArrayBuffer)) throw new Error(`迁移缺少原始文件: ${id}`)
    await copyBinary(id, 'raw', book.rawFile)
    await copyBinary(id, 'cover', book.cover)
    const related = await readRelated(id)
    snapshots.set(id, JSON.stringify(related))
    const { parsed, progress } = related
    if (parsed) {
      const existing = await opfs.readJSON<ParsedBook>(['books'], `${id}_parsed.json`)
      if (!existing || existing.id !== id || !Array.isArray(existing.content) || !Array.isArray(existing.toc) || (!existing.content.length && parsed.content.length)) {
        const { bookId, ...value } = parsed
        await verifiedJSON(['books'], `${id}_parsed.json`, { ...value, id: bookId, cover: null })
      }
    }
    await mergeRecords('bookmarks', id, related.bookmarks)
    await mergeRecords('notes', id, related.notes)
    await mergeRecords('pdf-annotations', id, related.annotations)
    const current = await opfs.readJSON<ProgressRecord>(['progress'], `${id}.json`)
    if (progress && (!current || progress.updatedAt > current.updatedAt)) await verifiedJSON(['progress'], `${id}.json`, progress)
    const existing = await opfs.readJSON<BookRecord>(['books'], `${id}.json`)
    const { rawFile: _raw, cover: _cover, ...metadata } = book
    const metadataNeedsWrite = !existing || existing.id !== id || typeof existing.format !== 'string' || typeof existing.title !== 'string'
      || (book.updatedAt ?? 0) > (existing.updatedAt ?? 0)
    if (metadataNeedsWrite) await verifiedJSON(['books'], `${id}.json`, metadata)
  }
  for (const file of annotationFiles) {
    const existing = await opfs.readJSON<typeof file>(['pdf-annotations'], `${file.fileId}.json`)
    if (!existing || !Array.isArray(existing.annotations) || existing.lastModified < file.lastModified) await verifiedJSON(['pdf-annotations'], `${file.fileId}.json`, file)
  }
  if (settings) await verifiedJSON([], 'settings.json', { ...settings, ...await opfs.readJSON<Record<string, unknown>>([], 'settings.json') })

  // Cleanup is one transaction, only after every copy and read-back succeeded.
  // Delete only the snapshot that was migrated; never clear unrelated/new records.
  await db.transaction('rw', db.tables, async () => {
    for (const book of books) {
      const current = await db.books.get(book.id)
      if (current?.updatedAt !== book.updatedAt) throw new Error('迁移期间书库发生变化，请重试')
      if (JSON.stringify(await readRelated(book.id)) !== snapshots.get(book.id)) throw new Error('迁移期间笔记或进度发生变化，请重试')
      await db.books.delete(book.id)
      await db.parsedBooks.delete(book.id)
      await db.bookmarks.where('bookId').equals(book.id).delete()
      await db.notes.where('bookId').equals(book.id).delete()
      await db.progress.delete(book.id)
      await db.pdfAnnotations.where('bookId').equals(book.id).delete()
    }
    for (const file of annotationFiles) {
      const current = await db.pdfAnnotationFiles.get(file.fileId)
      if (JSON.stringify(current) !== JSON.stringify(file)) throw new Error('迁移期间 PDF 标注发生变化，请重试')
      await db.pdfAnnotationFiles.delete(file.fileId)
    }
    if (settings) {
      const current = await db.settings.get('reader')
      if (JSON.stringify(current) !== JSON.stringify(settings)) throw new Error('迁移期间设置发生变化，请重试')
      await db.settings.delete('reader')
    }
  })
}
