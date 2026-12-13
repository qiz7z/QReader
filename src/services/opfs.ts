import type { BookRecord, BookmarkRecord, NoteRecord, PdfAnnotation, ProgressRecord, ReaderSettings, ParsedBook } from '@/types'
import { backupBlob, emptyBackup, mergeProgress, mergeRelated, parseBackup } from './backup'
import type { AnnotationData } from '@/utils/annotationStorage'

// The legacy/default profile lives at the origin root, beside other profiles.
const DEFAULT_PROFILE_ENTRIES = new Set(['books', 'bookmarks', 'notes', 'progress', 'pdf-annotations', 'settings.json'])

export class OPFSStorage {
  private root: FileSystemDirectoryHandle | null = null
  private isAvailable = false
  private initialized = false
  private namespace: string[] = []

  setNamespace(profileId: string): void { this.namespace = profileId === 'default' ? [] : ['profiles', profileId] }

  async initialize(): Promise<boolean> {
    if (this.initialized) return this.isAvailable

    try {
      if (!('getDirectory' in navigator.storage)) {
        this.isAvailable = false
        this.initialized = true
        console.warn('[OPFS] File System Access API not supported')
        return false
      }

      this.root = await navigator.storage.getDirectory()
      this.isAvailable = true
      this.initialized = true
      console.log('[OPFS] Storage initialized successfully')
      return true
    } catch (error) {
      console.error('[OPFS] Failed to initialize:', error)
      this.isAvailable = false
      this.initialized = true
      return false
    }
  }

  private async getDirectory(handle: FileSystemDirectoryHandle, path: string[], create = true): Promise<FileSystemDirectoryHandle> {
    let current = handle
    for (const dir of [...this.namespace, ...path]) {
      current = await current.getDirectoryHandle(dir, { create })
    }
    return current
  }

  private async getFile(handle: FileSystemDirectoryHandle, filename: string): Promise<FileSystemFileHandle> {
    return await handle.getFileHandle(filename, { create: true })
  }

  async writeJSON<T>(path: string[], filename: string, data: T): Promise<void> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) throw new Error('[OPFS] Not available')

    const dir = await this.getDirectory(this.root, path)
    const file = await this.getFile(dir, filename)
    const writable = await file.createWritable()
    await writable.write(JSON.stringify(data))
    await writable.close()
  }

  async readJSON<T>(path: string[], filename: string): Promise<T | null> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return null

    try {
      const dir = await this.getDirectory(this.root, path, false)
      const file = await dir.getFileHandle(filename, { create: false })
      const fileContent = await file.getFile()
      const text = await fileContent.text()
      try {
        return JSON.parse(text) as T
      } catch (parseError) {
        // 容忍损坏的 JSON（如断电/死机时写了一半的文件）：
        // 当作文件不存在处理，跳过而不是炸掉整条调用链
        const filePath = [...path, filename].join('/')
        console.warn(`[OPFS] 检测到损坏的 JSON 文件，已跳过: ${filePath}`, (parseError as Error).message)
        return null
      }
    } catch (error) {
      if ((error as any).name === 'NotFoundError') return null
      throw error
    }
  }

  async writeBinary(path: string[], filename: string, data: ArrayBuffer | Blob): Promise<void> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) throw new Error('[OPFS] Not available')

    const dir = await this.getDirectory(this.root, path)
    const file = await this.getFile(dir, filename)
    const writable = await file.createWritable()
    await writable.write(data)
    await writable.close()
  }

  async readBinary(path: string[], filename: string): Promise<ArrayBuffer | null> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return null

    try {
      const dir = await this.getDirectory(this.root, path, false)
      const file = await dir.getFileHandle(filename, { create: false })
      const fileContent = await file.getFile()
      return await fileContent.arrayBuffer()
    } catch (error) {
      if ((error as any).name === 'NotFoundError') return null
      throw error
    }
  }

  async readBlob(path: string[], filename: string): Promise<Blob | null> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return null
    try {
      const dir = await this.getDirectory(this.root, path, false)
      const file = await dir.getFileHandle(filename, { create: false })
      return await file.getFile()
    } catch (error) {
      if ((error as Error).name === 'NotFoundError') return null
      throw error
    }
  }

  async deleteFile(path: string[], filename: string): Promise<void> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return

    try {
      const dir = await this.getDirectory(this.root, path, false)
      await dir.removeEntry(filename, { recursive: true })
    } catch (error) {
      if ((error as any).name !== 'NotFoundError') throw error
    }
  }

  async deleteDirectory(path: string[]): Promise<void> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return

    try {
      if (path.length === 0 && this.namespace.length > 0) {
        const dir = await this.getDirectory(this.root, [], false)
        for await (const [entry] of dir) await dir.removeEntry(entry, { recursive: true })
      } else if (path.length === 0) {
        const entries = await this.listDirectory([])
        for (const entry of entries) {
          if (!DEFAULT_PROFILE_ENTRIES.has(entry)) continue
          await this.root!.removeEntry(entry, { recursive: true })
        }
      } else {
        const parentPath = path.slice(0, -1)
        const dirName = path[path.length - 1]
        const parent = await this.getDirectory(this.root, parentPath, false)
        await parent.removeEntry(dirName, { recursive: true })
      }
    } catch (error) {
      if ((error as any).name !== 'NotFoundError') throw error
    }
  }

  async listDirectory(path: string[]): Promise<string[]> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return []

    try {
      const dir = await this.getDirectory(this.root, path, false)
      const entries: string[] = []
      for await (const [name] of dir) {
        entries.push(name)
      }
      return entries
    } catch (error) {
      if ((error as any).name === 'NotFoundError') return []
      throw error
    }
  }

  async fileExists(path: string[], filename: string): Promise<boolean> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) return false

    try {
      const dir = await this.getDirectory(this.root, path, false)
      await dir.getFileHandle(filename, { create: false })
      return true
    } catch (error) {
      if ((error as any).name === 'NotFoundError') return false
      throw error
    }
  }

  async exportAllData(): Promise<Blob> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) throw new Error('[OPFS] Not available')

    const exportData = emptyBackup()

    const books = await this.listDirectory(['books'])
    for (const bookId of books) {
      if (bookId.endsWith('.json') && !bookId.endsWith('_parsed.json')) {
        const id = bookId.replace('.json', '')
        const metadata = await this.readJSON<BookRecord>(['books'], bookId)
        if (!metadata) throw new Error(`书籍元数据损坏，无法完整备份: ${bookId}`)
        exportData.books[id] = metadata

        const parsed = await this.readJSON<ParsedBook>(['books'], `${id}_parsed.json`)
        if (!parsed || !Array.isArray(parsed.content) || !Array.isArray(parsed.toc)) {
          throw new Error(`解析内容缺失，无法完整备份: ${id}`)
        }
        exportData.parsedBooks[id] = parsed

        const rawFile = await this.readBinary(['books'], `${id}_raw`)
        if (!rawFile) throw new Error(`原始书籍文件缺失，无法完整备份: ${id}`)
        exportData.books[id].rawFile = rawFile

        const cover = await this.readBinary(['books'], `${id}_cover`)
        exportData.books[id].cover = cover

        const bookmarks = await this.readJSON<BookmarkRecord[]>(['bookmarks'], `${id}.json`)
        if (bookmarks) exportData.bookmarks[id] = bookmarks

        const notes = await this.readJSON<NoteRecord[]>(['notes'], `${id}.json`)
        if (notes) exportData.notes[id] = notes

        const progress = await this.readJSON<ProgressRecord>(['progress'], `${id}.json`)
        if (progress) exportData.progress[id] = progress

      }
    }

    // Drawing annotations use a PDF hash, not the book UUID. Enumerate them independently.
    for (const filename of await this.listDirectory(['pdf-annotations'])) {
      if (!filename.endsWith('.json')) continue
      const id = filename.slice(0, -5)
      const value = await this.readJSON<AnnotationData | PdfAnnotation[]>(['pdf-annotations'], filename)
      if (!value) throw new Error(`PDF 标注损坏，无法完整备份: ${filename}`)
      if (Array.isArray(value)) exportData.pdfAnnotations[id] = value
      else exportData.pdfAnnotationFiles[id] = value
    }

    const settings = await this.readJSON<ReaderSettings>([], 'settings.json')
    if (settings) exportData.settings = settings

    return backupBlob(exportData)
  }

  async mergeBackupRecord(collection: string, id: string, value: unknown): Promise<void> {
    const dir = collection === 'pdfAnnotations' || collection === 'pdfAnnotationFiles' ? 'pdf-annotations' : collection
    const name = `${id}.json`
    const current = await this.readJSON<unknown>([dir], name)
    if (current == null && await this.fileExists([dir], name)) throw new Error('现有数据损坏，无法安全合并')
    if (collection === 'progress') {
      value = mergeProgress(current as ProgressRecord | undefined, value as ProgressRecord)
    } else if (collection === 'pdfAnnotationFiles') {
      if (current && !Array.isArray((current as AnnotationData).annotations)) throw new Error('PDF 标注格式不匹配')
      if (current && (current as AnnotationData).lastModified >= (value as AnnotationData).lastModified) return
    } else {
      if (!Array.isArray(value) || (current != null && !Array.isArray(current))) throw new Error('备份记录格式不匹配')
      if (!value.length) return
      value = mergeRelated(current ?? [], value)
    }
    await this.writeJSON([dir], name, value)
  }

  async importAllData(data: string): Promise<void> {
    await this.ensureInitialized()
    if (!this.root || !this.isAvailable) throw new Error('[OPFS] Not available')

    const importData = parseBackup(data)

    if (importData.settings) await this.writeJSON([], 'settings.json', importData.settings)

    for (const [bookId, bookData] of Object.entries<any>(importData.books || {})) {
      const metadata = { ...bookData }
      if (metadata.rawFile) {
        await this.writeBinary(['books'], `${bookId}_raw`, metadata.rawFile)
        delete metadata.rawFile
      }
      if (metadata.cover) {
        await this.writeBinary(['books'], `${bookId}_cover`, metadata.cover)
        delete metadata.cover
      }
      await this.writeJSON(['books'], `${bookId}.json`, metadata)
    }

    for (const [bookId, parsedData] of Object.entries<any>(importData.parsedBooks || {})) {
      await this.writeJSON(['books'], `${bookId}_parsed.json`, parsedData)
    }

    for (const collection of ['bookmarks', 'notes', 'progress', 'pdfAnnotations', 'pdfAnnotationFiles'] as const) {
      for (const [id, value] of Object.entries(importData[collection])) await this.mergeBackupRecord(collection, id, value)
    }
  }

  async clearAll(): Promise<void> {
    await this.deleteDirectory([])
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) await this.initialize()
  }
}

export const opfs = new OPFSStorage()
export default opfs
