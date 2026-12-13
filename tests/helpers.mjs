import { OPFSStorage } from '../src/services/opfs.ts'

/** Filesystem test double; JSON is serialized just as it is by the browser backend. */
export class MemoryOPFS extends OPFSStorage {
  files = new Map()
  failOn = ''
  corruptOn = ''
  constructor() {
    super()
    Object.assign(this, { initialized: true, isAvailable: true, root: {} })
  }
  async initialize() { return true }
  key(path, name) { return [...path, name].join('/') }
  async writeJSON(path, name, value) {
    const key = this.key(path, name)
    if (key === this.failOn) { this.failOn = ''; throw new Error('Simulated disk failure') }
    this.files.set(key, JSON.stringify(key === this.corruptOn ? null : value))
  }
  async readJSON(path, name) { return JSON.parse(this.files.get(this.key(path, name)) ?? 'null') }
  async writeBinary(path, name, value) {
    this.files.set(this.key(path, name), value instanceof Blob ? await value.arrayBuffer() : value.slice(0))
  }
  async readBinary(path, name) { return this.files.get(this.key(path, name))?.slice(0) ?? null }
  async deleteFile(path, name) { this.files.delete(this.key(path, name)) }
  async listDirectory(path) {
    const prefix = path.join('/') + '/'
    return [...this.files.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
  }
  async fileExists(path, name) { return this.files.has(this.key(path, name)) }
  async clearAll() { this.files.clear() }
}

export const raw = () => new Uint8Array([0, 37, 80, 68, 70, 128, 255]).buffer
export const book = (id = 'book-1') => ({ id, title: '测试书籍', author: '', format: 'pdf', fileSize: 7, rawFile: raw(), cover: raw(), createdAt: 1, updatedAt: 2 })
export const parsed = () => ({ bookId: 'book-1', title: '测试书籍', author: '', cover: null, content: [{ id: 'c1', title: '正文', content: '<p>你好</p>' }], toc: [{ title: '正文', chapterId: 'c1', position: 0 }], metadata: {} })
export const drawing = (fileId = 'pdf-hash') => ({ fileId, fileName: 'sample.pdf', annotations: [{ id: 'stroke-1', page: 1, type: 'pen', color: '#f00', width: 2, points: [{ x: 5, y: 8 }], createdAt: 1 }], lastModified: 2 })
