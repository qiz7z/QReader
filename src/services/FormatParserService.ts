import type { ParsedBook } from '@/types'

const SUPPORTED_FORMATS = ['txt', 'md', 'epub', 'pdf', 'mobi', 'docx']

export class FormatParserService {
  static async parse(file: File, source?: ArrayBuffer): Promise<ParsedBook> {
    const format = this.getFormat(file.name)

    if (!this.supportsFormat(format)) {
      throw new Error(`不支持的文件格式: ${format}。支持的格式: ${SUPPORTED_FORMATS.join(', ')}`)
    }

    const arrayBuffer = source ?? await file.arrayBuffer()

    switch (format) {
      case 'txt':
        return (await import('./parsers/txtParser')).parseTXT(file, arrayBuffer)
      case 'md':
        return (await import('./parsers/markdownParser')).parseMarkdown(file, arrayBuffer)
      case 'epub':
        return (await import('./parsers/epubParser')).parseEPUB(file, arrayBuffer)
      case 'pdf':
        return (await import('./parsers/pdfParser')).parsePDF(file, arrayBuffer)
      case 'docx':
        return (await import('./parsers/docxParser')).parseDOCX(file, arrayBuffer)
      case 'mobi':
        return (await import('./parsers/mobiParser')).parseMOBI(file, arrayBuffer)
      default:
        throw new Error(`无法解析格式: ${format}`)
    }
  }

  static supportsFormat(format: string): boolean {
    return SUPPORTED_FORMATS.includes(format.toLowerCase())
  }

  static getFormat(filename: string): string {
    const parts = filename.split('.')
    if (parts.length < 2) return ''
    return parts.pop()!.toLowerCase()
  }
}
