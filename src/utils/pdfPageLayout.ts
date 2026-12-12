export function pageOffsets(heights: number[], gap = 24): number[] {
  const offsets = [0]
  for (const height of heights) offsets.push(offsets[offsets.length - 1] + height + gap)
  return offsets
}

export function pageAtOffset(offsets: number[], offset: number): number {
  let lo = 0, hi = Math.max(0, offsets.length - 2)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (offsets[mid] <= offset) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}
