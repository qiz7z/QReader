const MAGIC = 'QREADER-BACKUP-3\n'
const encoder = new TextEncoder()
const allowed = new Set(['books', 'raw', 'covers', 'parsedBooks', 'bookmarks', 'notes', 'progress', 'pdfAnnotations', 'pdfAnnotationFiles', 'settings', 'end'])
export interface ArchiveEntry { collection: string; id: string; value: unknown | Blob }
export interface ArchiveFrame { collection: string; id: string; type: 'json' | 'binary'; payload: Blob }
export interface BackupProgress { phase: 'exporting' | 'checking' | 'importing'; done: number; total: number }
export type ReportBackup = (progress: BackupProgress) => void

function validId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !id || /[\\/\0]/.test(id) || ['.', '..', '__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('备份包含无效的数据标识')
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n & 1) ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})

async function checksum(blob: Blob): Promise<number> {
  let crc = 0xffffffff
  // Bound temporary memory independently of book size.
  for (let offset = 0; offset < blob.size; offset += 1024 * 1024) {
    for (const byte of new Uint8Array(await blob.slice(offset, offset + 1024 * 1024).arrayBuffer())) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
    if (offset % (4 * 1024 * 1024) === 0) await new Promise(resolve => setTimeout(resolve, 0))
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Blobs retain binary file slices; the whole library is never converted to JSON/Base64. */
export async function createBackupArchive(entries: AsyncIterable<ArchiveEntry>, report?: ReportBackup): Promise<Blob> {
  const parts: BlobPart[] = [MAGIC]
  let count = 0
  const append = async (entry: ArchiveEntry) => {
    validId(entry.id)
    const binary = entry.value instanceof Blob
    const payload = binary ? entry.value as Blob : new Blob([JSON.stringify(entry.value)])
    const header = { collection: entry.collection, id: entry.id, type: binary ? 'binary' : 'json', size: payload.size, crc: await checksum(payload) }
    const encoded = JSON.stringify(header)
    if (encoder.encode(encoded).length > 4095) throw new Error('备份数据标识过长')
    parts.push(encoded + '\n', payload, '\n')
  }
  for await (const entry of entries) {
    if (!allowed.has(entry.collection) || entry.collection === 'end') throw new Error('备份记录类型无效')
    await append(entry)
    count++
    report?.({ phase: 'exporting', done: count, total: 0 })
  }
  await append({ collection: 'end', id: 'end', value: { count } })
  report?.({ phase: 'exporting', done: count, total: count })
  return new Blob(parts, { type: 'application/x-qreader-backup' })
}

export async function isBackupArchive(blob: Blob): Promise<boolean> {
  return await blob.slice(0, encoder.encode(MAGIC).length).text() === MAGIC
}

/** Validate framing and checksums before any storage writes. Keep only file slices. */
export async function openBackupArchive(blob: Blob, report?: ReportBackup): Promise<ArchiveFrame[]> {
  if (!await isBackupArchive(blob)) throw new Error('不支持的备份文件')
  let cursor = encoder.encode(MAGIC).length
  const frames: ArchiveFrame[] = []
  const seen = new Set<string>()
  while (cursor < blob.size) {
    const prefix = new Uint8Array(await blob.slice(cursor, cursor + 4096).arrayBuffer())
    const newline = prefix.indexOf(10)
    if (newline < 0) throw new Error('备份记录头损坏')
    let header: any
    try { header = JSON.parse(new TextDecoder().decode(prefix.subarray(0, newline))) } catch { throw new Error('备份记录头损坏') }
    validId(header.id)
    if (!allowed.has(header.collection) || !['json', 'binary'].includes(header.type) || !Number.isSafeInteger(header.size) || header.size < 0) throw new Error('备份记录格式无效')
    if ((['raw', 'covers'].includes(header.collection)) !== (header.type === 'binary')) throw new Error('备份记录类型不匹配')
    cursor += newline + 1
    if (header.size > blob.size - cursor - 1) throw new Error('备份文件不完整')
    const payload = blob.slice(cursor, cursor + header.size)
    cursor += header.size
    if (await blob.slice(cursor, cursor + 1).text() !== '\n') throw new Error('备份记录边界损坏')
    cursor++
    if (await checksum(payload) !== header.crc) throw new Error('备份内容校验失败')
    if (header.collection === 'end') {
      const footer = JSON.parse(await payload.text())
      if (cursor !== blob.size || footer.count !== frames.length) throw new Error('备份文件不完整')
      report?.({ phase: 'checking', done: blob.size, total: blob.size })
      return frames
    }
    const key = `${header.collection}:${header.id}`
    if (seen.has(key)) throw new Error('备份包含重复记录')
    seen.add(key)
    frames.push({ collection: header.collection, id: header.id, type: header.type, payload })
    report?.({ phase: 'checking', done: cursor, total: blob.size })
  }
  throw new Error('备份文件缺少完成标记')
}
