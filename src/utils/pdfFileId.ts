/** Stable, local-only identifier for PDF annotation files. */
export function getPdfFileId(arrayBuffer: ArrayBuffer): string {
  const bytes = new Uint8Array(arrayBuffer)
  let hash = 0
  const len = Math.min(bytes.length, 1024 * 1024)
  for (let i = 0; i < len; i++) {
    hash = ((hash << 5) - hash) + bytes[i]
    hash |= 0
  }
  return Math.abs(hash).toString(36)
}
