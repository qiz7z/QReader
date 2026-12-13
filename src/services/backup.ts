import type { BookRecord, ParsedBook, BookmarkRecord, NoteRecord, ProgressRecord, ReaderSettings, PdfAnnotation } from '@/types'
import type { AnnotationData } from '@/utils/annotationStorage'

type RelatedRecord = BookmarkRecord | NoteRecord | PdfAnnotation

/** A backup is merged into the current library. On equal timestamps keep local edits. */
export function mergeRelated<T extends RelatedRecord>(existing: T[], incoming: T[]): T[] {
  const result = new Map(existing.map(item => [String(item.id), item]))
  for (const item of incoming) {
    const key = String(item.id)
    const previous = result.get(key)
    if (previous && previous.bookId !== item.bookId) throw new Error('备份记录与其他书籍的标识冲突')
    if (!previous || recordTime(item) > recordTime(previous)) result.set(key, item)
  }
  return [...result.values()]
}

function recordTime(record: RelatedRecord) {
  return ('updatedAt' in record ? record.updatedAt : undefined) ?? record.createdAt ?? 0
}

export function mergeProgress(current: ProgressRecord | undefined, incoming: ProgressRecord): ProgressRecord {
  if (!current) return incoming
  const latest = (incoming.updatedAt ?? 0) > (current.updatedAt ?? 0) ? incoming : current
  return { ...latest, readingTime: Math.max(current.readingTime ?? 0, incoming.readingTime ?? 0) }
}

/** One wire format for both OPFS and IndexedDB. Version 1 backups remain readable. */
export interface BackupData {
  version: number
  exportDate: string
  books: Record<string, BookRecord>
  parsedBooks: Record<string, ParsedBook>
  bookmarks: Record<string, BookmarkRecord[]>
  notes: Record<string, NoteRecord[]>
  progress: Record<string, ProgressRecord>
  settings: ReaderSettings | null
  pdfAnnotations: Record<string, PdfAnnotation[]>
  pdfAnnotationFiles: Record<string, AnnotationData>
}

export function emptyBackup(): BackupData {
  return { version: 2, exportDate: new Date().toISOString(), books: {}, parsedBooks: {}, bookmarks: {}, notes: {}, progress: {}, settings: null, pdfAnnotations: {}, pdfAnnotationFiles: {} }
}

export function backupBlob(data: BackupData): Blob {
  return new Blob([JSON.stringify(data, (_key, value) => {
    if (!(value instanceof ArrayBuffer)) return value
    const bytes = new Uint8Array(value)
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    return { encoding: 'base64', data: btoa(binary) }
  })], { type: 'application/json' })
}

function object(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value || /[\\/\0]/.test(value) || ['.', '..', '__proto__', 'constructor', 'prototype'].includes(value)) {
    throw new Error('备份包含无效的数据标识')
  }
}

function binary(value: any, name: string, required = false): ArrayBuffer | null {
  if (value == null && !required) return null
  if (Array.isArray(value) && value.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) return new Uint8Array(value).buffer
  if (object(value) && value.encoding === 'base64' && typeof value.data === 'string') {
    return Uint8Array.from(atob(value.data), c => c.charCodeAt(0)).buffer
  }
  throw new Error(`备份中的${name}缺少有效二进制数据；旧版导出丢失的文件需要重新导入原书`)
}

function entries(value: any): Array<[string, any]> {
  if (value == null) return []
  if (!object(value) && !Array.isArray(value)) throw new Error('备份的数据集合格式无效')
  return Object.entries(value)
}

function grouped<T extends { bookId: string }>(value: any): Record<string, T[]> {
  const result: Record<string, T[]> = {}
  for (const [key, item] of entries(value)) {
    const records = Array.isArray(item) ? item : [item]
    for (const record of records) {
      if (!object(record)) throw new Error('备份中的记录格式无效')
      const id = record.bookId ?? key
      validId(id)
      ;(result[id] ??= []).push({ ...record, bookId: id } as T)
    }
  }
  return result
}

/** Validate and decode the entire file before either backend starts writing. */
export function parseBackup(text: string): BackupData {
  const input = JSON.parse(text)
  if (!object(input) || ![1, 2].includes(input.version) || !input.books) throw new Error('不支持的备份文件或版本')
  const data = emptyBackup()
  for (const [key, book] of entries(input.books)) {
    // Early OPFS exports accidentally included *_parsed.json as books.
    if (key.endsWith('_parsed') && object(book) && Array.isArray(book.content)) continue
    if (!object(book)) throw new Error('备份中的书籍格式无效')
    const id = book.id ?? key
    validId(id)
    if (typeof book.title !== 'string' || typeof book.format !== 'string') throw new Error('备份缺少书籍标题或格式')
    data.books[id] = { ...book, id, rawFile: binary(book.rawFile, '原始书籍', true)!, cover: binary(book.cover, '封面') } as BookRecord
  }
  for (const [key, parsed] of entries(input.parsedBooks)) {
    const id = parsed?.id ?? parsed?.bookId ?? key
    validId(id)
    if (!object(parsed) || !Array.isArray(parsed.content) || !Array.isArray(parsed.toc)) throw new Error('备份中的解析内容格式无效')
    data.parsedBooks[id] = { ...parsed, id, cover: data.books[id]?.cover ?? null } as ParsedBook
  }
  data.bookmarks = grouped(input.bookmarks)
  data.notes = grouped(input.notes)
  for (const [key, progress] of entries(input.progress)) {
    const id = progress?.bookId ?? key
    validId(id)
    if (!object(progress)) throw new Error('备份中的阅读进度格式无效')
    data.progress[id] = { ...progress, bookId: id } as ProgressRecord
  }
  for (const [key, value] of entries(input.pdfAnnotations)) {
    if (object(value) && Array.isArray(value.annotations)) {
      const id = value.fileId ?? key
      validId(id)
      data.pdfAnnotationFiles[id] = { ...value, fileId: id } as AnnotationData
    } else {
      const group = grouped<PdfAnnotation>(Array.isArray(value) ? { [key]: value } : [value])
      for (const [id, records] of Object.entries(group)) (data.pdfAnnotations[id] ??= []).push(...records)
    }
  }
  for (const [key, value] of entries(input.pdfAnnotationFiles)) {
    const id = value?.fileId ?? key
    validId(id)
    if (!object(value) || !Array.isArray(value.annotations)) throw new Error('备份中的 PDF 标注格式无效')
    data.pdfAnnotationFiles[id] = { ...value, fileId: id } as AnnotationData
  }
  if (input.settings != null && !object(input.settings)) throw new Error('备份中的设置格式无效')
  data.settings = input.settings ?? null
  return data
}
