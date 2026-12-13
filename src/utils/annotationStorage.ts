/**
 * PDF 标注数据存储工具
 *
 * 存储策略（v1.2.4+）：
 *   主存储: OPFS，自动降级 IndexedDB；两种后端均纳入备份
 *   迁移:   首次加载时自动从旧版 localStorage 迁移到 OPFS
 *   API:    保持同步签名 — 内部用内存缓存，写入内存后异步落盘
 *
 * 旧版 localStorage 仅作为迁移来源，不再作为主存储。
 */

import { StorageService } from '@/services/StorageService'
import { getPdfFileId } from '@/utils/pdfFileId'
import { getActiveGuest } from '@/services/GuestService'

export interface Point {
  x: number
  y: number
}

export interface PdfAnnotation {
  id: string
  page: number
  type: 'pen' | 'highlight' | 'underline' | 'highlighter'
  color: string
  width: number
  // Record the drawing surface, so points survive zoom and screen DPI changes.
  coordinateWidth?: number
  coordinateHeight?: number
  points?: Point[]
  opacity?: number
  createdAt: number
}

export interface AnnotationData {
  fileId: string
  fileName: string
  annotations: PdfAnnotation[]
  lastModified: number
}

const LEGACY_PREFIX = 'qreader_pdf_annotations_'
// fileId -> annotations 内存缓存（同步读的来源）
const memoryCache = new Map<string, PdfAnnotation[]>()
// fileId -> fileName（落盘时需要）
const fileNameCache = new Map<string, string>()
// Share in-flight reads and serialize writes for each PDF.
const loading = new Map<string, Promise<PdfAnnotation[]>>()
const writes = new Map<string, Promise<boolean>>()
const failedWrites = new Set<string>()

function getScope(fileId: string) {
  const profileId = getActiveGuest()?.id || 'default'
  return { profileId, key: `${profileId}\0${fileId}` }
}

/** Forget a removed PDF only once the last reference in this profile is gone. */
export function forgetAnnotations(fileId: string, profileId: string) {
  const key = `${profileId}\0${fileId}`
  memoryCache.delete(key)
  fileNameCache.delete(key)
  failedWrites.delete(key)
  const legacy = LEGACY_PREFIX + fileId
  try { localStorage.removeItem(profileId === 'default' ? legacy : `${profileId}:${legacy}`) } catch {}
}

function copyAnnotations(annotations: PdfAnnotation[]): PdfAnnotation[] {
  return annotations.map(annotation => ({ ...annotation, points: annotation.points?.map(point => ({ ...point })) }))
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).substr(2, 9)}`
}

/** 从旧版 localStorage 读取（仅迁移用） */
function readLegacy(fileId: string, profileId = getActiveGuest()?.id || 'default'): PdfAnnotation[] {
  try {
    const key = `${LEGACY_PREFIX}${fileId}`
    const scopedKey = profileId === 'default' ? key : `${profileId}:${key}`
    const raw = localStorage.getItem(scopedKey)
    if (!raw) return []
    const parsed: AnnotationData = JSON.parse(raw)
    return parsed.annotations || []
  } catch {
    return []
  }
}

/** 初始化某个 fileId：OPFS 优先，localStorage 兜底迁移 */
async function ensureLoaded(fileId: string): Promise<PdfAnnotation[]> {
  const { profileId, key } = getScope(fileId)
  if (memoryCache.has(key)) return memoryCache.get(key)!
  const pending = loading.get(key)
  if (pending) return pending
  const task = readAnnotations(fileId, profileId, key).finally(() => { loading.delete(key) })
  loading.set(key, task)
  return task
}

async function readAnnotations(fileId: string, profileId: string, key: string): Promise<PdfAnnotation[]> {

  // 1. 尝试 OPFS
  try {
    const data = await StorageService.getAnnotationFile(fileId, profileId)
    if (memoryCache.has(key)) return memoryCache.get(key)!
    if (data && !Array.isArray(data.annotations)) throw new Error('PDF 标注格式无效，已保留原文件。')
    if (data && Array.isArray(data.annotations)) {
      memoryCache.set(key, data.annotations)
      fileNameCache.set(key, data.fileName || '')
      return data.annotations
    }
  } catch (e) {
    // A failed read is not an empty document: do not let new ink overwrite it.
    if (e instanceof Error && e.message.includes('PDF 标注')) throw e
    if (!readLegacy(fileId, profileId).length) throw e
  }

  // 2. 旧版 localStorage 数据迁移
  const legacy = readLegacy(fileId, profileId)
  if (legacy.length > 0) {
    memoryCache.set(key, legacy)
    // 异步写入 OPFS，成功后清除旧 localStorage 条目
    void persist(fileId, legacy, profileId).then(ok => {
      if (ok) {
        const legacyKey = `${LEGACY_PREFIX}${fileId}`
        try { localStorage.removeItem(profileId === 'default' ? legacyKey : `${profileId}:${legacyKey}`) } catch {}
      }
    })
    return legacy
  }

  memoryCache.set(key, [])
  return []
}

/** 异步落盘到 OPFS */
async function persist(fileId: string, annotations: PdfAnnotation[], profileId = getActiveGuest()?.id || 'default'): Promise<boolean> {
  const snapshot: PdfAnnotation[] = JSON.parse(JSON.stringify(annotations))
  const key = `${profileId}\0${fileId}`
  const task = (writes.get(key) ?? Promise.resolve(true)).then(async () => {
    try {
      // The active backend/OPFS namespace is mutable; never send an old
      // workspace's queued drawings through a newer workspace binding.
      if ((getActiveGuest()?.id || 'default') !== profileId) throw new Error('阅读空间已切换，请返回原空间保存 PDF 标注。')
      const data: AnnotationData = {
        fileId,
        fileName: fileNameCache.get(key) || '',
        annotations: snapshot,
        lastModified: Date.now()
      }
      await StorageService.saveAnnotationFile(data, profileId)
      failedWrites.delete(key)
      return true
    } catch (e) {
      failedWrites.add(key)
      console.error('[AnnotationStorage] 保存标注失败:', e)
      return false
    }
  })
  writes.set(key, task)
  try { return await task } finally { if (writes.get(key) === task) writes.delete(key) }
}

/** Wait for queued drawing writes before creating a backup. */
export async function flushAnnotationWrites(): Promise<void> {
  const profileId = getActiveGuest()?.id || 'default'
  while (true) {
    // Writes for one PDF are serialized, but a newer gesture can enqueue a
    // replacement promise while this flush is awaiting the previous one.
    // Drain until the queue is truly empty before reporting the file saved.
    const pending = [...writes.values()]
    if (pending.length) await Promise.all(pending)
    if (writes.size) continue

    const failed = [...failedWrites].filter(key => key.startsWith(`${profileId}\0`))
    if (!failed.length) return
    const results = await Promise.all(failed.map(key => {
      const fileId = key.slice(profileId.length + 1)
      return persist(fileId, memoryCache.get(key) ?? [], profileId)
    }))
    if (results.some(ok => !ok)) throw new Error('PDF 标注尚未保存成功，请重试')
  }
}

/**
 * 保存标注数据（同步更新内存 + 异步落盘）
 */
export function saveAnnotations(fileId: string, fileName: string, annotations: PdfAnnotation[]): void {
  const { profileId, key } = getScope(fileId)
  if (fileName) fileNameCache.set(key, fileName)
  memoryCache.set(key, copyAnnotations(annotations))
  void persist(fileId, annotations, profileId)
}

/**
 * 加载标注数据（同步接口：内存缓存命中立即返回；未命中返回空并在后台装载）
 * 注意：首次访问返回 []，OPFS 数据装载后需再调一次。loadBook 流程中
 * currentFileId 计算后即调用本函数，随后 pdfAnnotations 赋值发生在 await 之后，
 * 因此用 ensureLoaded 版本保证时序。
 */
export function loadAnnotations(fileId: string): PdfAnnotation[] {
  const { key } = getScope(fileId)
  if (memoryCache.has(key)) return copyAnnotations(memoryCache.get(key)!)
  void ensureLoaded(fileId).catch(error => console.error('[AnnotationStorage] 读取标注失败:', error))
  return []
}

/** 异步版本：确保 OPFS/localStorage 数据已装载后再返回 */
export async function loadAnnotationsAsync(fileId: string): Promise<PdfAnnotation[]> {
  return copyAnnotations(await ensureLoaded(fileId))
}

/**
 * 清除标注数据
 */
export function clearAnnotations(fileId: string): void {
  const { profileId, key } = getScope(fileId)
  memoryCache.set(key, [])
  void persist(fileId, [], profileId)
}

/**
 * 添加单个标注
 */
export function addAnnotation(
  fileId: string,
  fileName: string,
  annotation: Omit<PdfAnnotation, 'id' | 'createdAt'>
): PdfAnnotation {
  const annotations = loadAnnotations(fileId)

  const newAnnotation: PdfAnnotation = {
    ...annotation,
    id: generateId(),
    createdAt: Date.now()
  }

  annotations.push(newAnnotation)
  saveAnnotations(fileId, fileName, annotations)

  return newAnnotation
}

/**
 * 删除标注
 */
export function deleteAnnotation(fileId: string, annotationId: string): void {
  deleteAnnotations(fileId, [annotationId])
}

/** Erasing one gesture is one disk write, even when it removes many strokes. */
export function deleteAnnotations(fileId: string, annotationIds: string[]): void {
  const annotations = loadAnnotations(fileId)
  const ids = new Set(annotationIds)
  const filtered = annotations.filter(a => !ids.has(a.id))

  if (filtered.length !== annotations.length) {
    saveAnnotations(fileId, '', filtered)
  }
}

/**
 * 从 PDF 文件计算 ID
 */
export function getFileIdFromPdf(rawFile: ArrayBuffer): string {
  return getPdfFileId(rawFile)
}
