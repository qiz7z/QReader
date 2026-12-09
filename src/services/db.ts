import Dexie, { type Table } from 'dexie'
import type { BookRecord, BookmarkRecord, NoteRecord, ProgressRecord, SettingsRecord, PdfAnnotation } from '@/types'
import type { AnnotationData } from '@/utils/annotationStorage'

interface ParsedBookRecord {
  bookId: string
  title: string
  author: string
  cover: ArrayBuffer | null
  content: Array<{ id: string; title: string; content: string }>
  toc: Array<{ title: string; chapterId: string; position: number }>
  metadata: Record<string, string>
}

class EbookReaderDB extends Dexie {
  books!: Table<BookRecord>
  parsedBooks!: Table<ParsedBookRecord>
  bookmarks!: Table<BookmarkRecord>
  notes!: Table<NoteRecord>
  progress!: Table<ProgressRecord>
  settings!: Table<SettingsRecord, string>
  pdfAnnotations!: Table<PdfAnnotation>
  pdfAnnotationFiles!: Table<AnnotationData, string>

  constructor(name = 'EbookReaderDB') {
    super(name)
    this.version(1).stores({
      books: 'id, title, format, updatedAt',
      parsedBooks: 'bookId',
      bookmarks: '++id, bookId, chapterId, createdAt',
      notes: '++id, bookId, chapterId, selectedText, createdAt',
      progress: 'bookId',
      settings: 'key',
    })
    this.version(2).stores({
      books: 'id, title, format, updatedAt',
      parsedBooks: 'bookId',
      bookmarks: '++id, bookId, chapterId, createdAt',
      notes: '++id, bookId, chapterId, selectedText, createdAt',
      progress: 'bookId',
      settings: 'key',
      pdfAnnotations: '++id, bookId, pageNum, createdAt',
    })
    this.version(3).stores({ pdfAnnotationFiles: 'fileId' })
  }

  async deleteAllData(): Promise<void> {
    await Promise.all(this.tables.map((table) => table.clear()))
  }
}

const databases = new Map<string, EbookReaderDB>()
let activeDatabase = new EbookReaderDB()
databases.set('default', activeDatabase)

export function setActiveDatabase(profileId: string): void {
  const key = profileId === 'default' ? 'default' : `profile:${profileId}`
  activeDatabase = databases.get(key) ?? new EbookReaderDB(profileId === 'default' ? 'EbookReaderDB' : `EbookReaderDB:${profileId}`)
  databases.set(key, activeDatabase)
}

export const db = new Proxy({} as EbookReaderDB, {
  get(_target, property) {
    const value = (activeDatabase as any)[property]
    return typeof value === 'function' ? value.bind(activeDatabase) : value
  },
})
export type { ParsedBookRecord }
