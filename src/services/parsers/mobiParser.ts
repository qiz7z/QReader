import type { ParsedBook } from '@/types'
import { sanitizeBookHtml } from '@/utils/sanitize'
import { decodeMobi } from './mobiDecoder'

export function parseMOBI(_file: File, arrayBuffer: ArrayBuffer): ParsedBook {
  const { text, title } = decodeMobi(arrayBuffer)
  const content = [{ id: 'chapter-0', title: '正文', content: sanitizeBookHtml(text) }]
  const toc = [{ title: '正文', chapterId: 'chapter-0', position: 0 }]

  return {
    id: crypto.randomUUID(),
    title: title || _file.name.replace(/\.[^.]+$/, ''),
    author: '',
    cover: null,
    content,
    toc,
    metadata: { mobiSupport: 'MOBI 6/7, uncompressed or PalmDOC, DRM-free' },
  }
}
