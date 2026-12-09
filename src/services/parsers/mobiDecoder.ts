/** Decode PalmDB records. Supports unencrypted MOBI 6/7 with PalmDOC compression. */
export function decodeMobi(arrayBuffer: ArrayBuffer): { text: string; title: string } {
  const bytes = new Uint8Array(arrayBuffer)
  const view = new DataView(arrayBuffer)
  const ascii = (start: number, end: number) => new TextDecoder().decode(bytes.subarray(start, end))
  if (bytes.length < 78 || ascii(60, 68) !== 'BOOKMOBI') throw new Error('无效的 MOBI / PalmDB 文件格式')
  const count = view.getUint16(76)
  if (count < 2 || 78 + count * 8 > bytes.length) throw new Error('MOBI 记录目录损坏')
  const offsets = Array.from({ length: count }, (_, i) => view.getUint32(78 + i * 8))
  offsets.push(bytes.length)
  if (offsets[0] < 78 + count * 8 || offsets.some((offset, i) => offset > bytes.length || (i > 0 && offset <= offsets[i - 1]))) {
    throw new Error('MOBI 记录偏移无效')
  }
  const header = new DataView(arrayBuffer, offsets[0], offsets[1] - offsets[0])
  if (header.byteLength < 40 || ascii(offsets[0] + 16, offsets[0] + 20) !== 'MOBI') throw new Error('MOBI 头部损坏')
  const compression = header.getUint16(0)
  const textLength = header.getUint32(4)
  const textRecords = header.getUint16(8)
  if (header.getUint16(12)) throw new Error('暂不支持加密或 DRM 保护的 MOBI，请先转换为 EPUB')
  if (header.getUint32(36) >= 8) throw new Error('暂不支持 KF8 / AZW3，请转换为 EPUB 后导入')
  if (![1, 2].includes(compression)) throw new Error('暂不支持 Huff/CDIC 压缩的 MOBI，请转换为 EPUB')
  if (!textRecords || textRecords >= count) throw new Error('MOBI 正文记录数量无效')
  const encoding = header.getUint32(28)
  const charset = encoding === 65001 ? 'utf-8' : encoding === 1252 ? 'windows-1252' : encoding === 936 ? 'gb18030' : null
  if (!charset) throw new Error(`暂不支持 MOBI 字符编码: ${encoding}`)
  const decoder = new TextDecoder(charset)
  const extraFlags = header.byteLength >= 244 && header.getUint32(20) >= 228 ? header.getUint16(242) : 0
  const chunks: Uint8Array[] = []
  let length = 0
  for (let i = 1; i <= textRecords; i++) {
    let record = bytes.subarray(offsets[i], offsets[i + 1])
    let end = record.length
    for (let flags = extraFlags >>> 1; flags; flags >>>= 1) {
      if (!(flags & 1)) continue
      let size = 0, shift = 0, cursor = end, terminated = false
      for (let j = 0; j < 4 && cursor > 0; j++) {
        const b = record[--cursor]
        size |= (b & 0x7f) << shift
        shift += 7
        if (b & 0x80) { terminated = true; break }
      }
      if (!terminated || size < end - cursor || size > end) throw new Error('MOBI 尾随记录损坏')
      end -= size
    }
    if (extraFlags & 1) {
      if (!end) throw new Error('MOBI 多字节尾部损坏')
      end -= (record[end - 1] & 3) + 1
      if (end < 0) throw new Error('MOBI 多字节尾部损坏')
    }
    record = record.subarray(0, end)
    const chunk = compression === 1 ? record : decompressPalmDOC(record)
    chunks.push(chunk)
    length += chunk.length
  }
  if (length < textLength) throw new Error('MOBI 正文记录不完整')
  const text = new Uint8Array(textLength)
  let written = 0
  for (const chunk of chunks) {
    const part = chunk.subarray(0, textLength - written)
    text.set(part, written)
    written += part.length
    if (written === textLength) break
  }
  let title = ''
  if (header.byteLength >= 92) {
    const start = header.getUint32(84), size = header.getUint32(88)
    if (start >= 16 && start + size <= header.byteLength) title = decoder.decode(bytes.subarray(offsets[0] + start, offsets[0] + start + size))
  }
  return { text: decoder.decode(text), title }
}

function decompressPalmDOC(input: Uint8Array): Uint8Array {
  const output: number[] = []
  for (let i = 0; i < input.length; i++) {
    const b = input[i]
    if (b >= 1 && b <= 8) {
      if (i + b >= input.length) throw new Error('PalmDOC 字面量损坏')
      for (let j = 0; j < b; j++) output.push(input[++i])
    } else if (b <= 0x7f) output.push(b)
    else if (b >= 0xc0) output.push(0x20, b ^ 0x80)
    else {
      if (++i >= input.length) throw new Error('PalmDOC 回溯引用损坏')
      const pair = (b << 8) | input[i]
      const distance = (pair & 0x3fff) >>> 3
      const length = (pair & 7) + 3
      if (!distance || distance > output.length) throw new Error('PalmDOC 回溯距离无效')
      for (let j = 0; j < length; j++) output.push(output[output.length - distance])
    }
  }
  return new Uint8Array(output)
}
