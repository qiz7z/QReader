/** A restrained typographic cover for books without embedded artwork. */
export function createBookCover(title: string, author = ''): Blob {
  const canvas = document.createElement('canvas')
  canvas.width = 400
  canvas.height = 560
  const ctx = canvas.getContext('2d')!
  const palettes = [
    ['#34494d', '#e6dec8'], ['#45435a', '#e8ddcb'], ['#71494a', '#eee0c8'],
    ['#43544b', '#e9e2cc'], ['#34465c', '#e4dfd2'], ['#876950', '#f2e8d4'],
  ]
  let hash = 0
  for (const char of title) hash = (hash * 31 + char.codePointAt(0)!) | 0
  const [background, ink] = palettes[Math.abs(hash) % palettes.length]
  ctx.fillStyle = background
  ctx.fillRect(0, 0, 400, 560)
  ctx.fillStyle = '#0000001f'
  ctx.fillRect(0, 0, 14, 560)
  ctx.fillStyle = '#ffffff14'
  ctx.fillRect(16, 0, 1, 560)
  ctx.strokeStyle = ink + '60'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(44, 84)
  ctx.lineTo(356, 84)
  ctx.stroke()
  ctx.fillStyle = ink
  ctx.font = '12px "Segoe UI", sans-serif'
  ctx.fillText('Q R E A D E R   /   私 人 藏 书', 44, 62)
  ctx.font = '42px "SimSun", "Songti SC", Georgia, serif'
  ctx.textBaseline = 'top'
  const lines: string[] = []
  let line = ''
  for (const char of Array.from(title).slice(0, 48)) {
    if (ctx.measureText(line + char).width > 300 && line) { lines.push(line); line = char }
    else line += char
  }
  if (line) lines.push(line)
  lines.slice(0, 4).forEach((text, index) => {
    if (index === 3 && lines.length > 4) {
      while (ctx.measureText(text + '…').width > 300) text = text.slice(0, -1)
      text += '…'
    }
    ctx.fillText(text, 44, 136 + index * 60)
  })
  ctx.font = '17px "Segoe UI", "Microsoft YaHei", sans-serif'
  if (author) {
    const label = Array.from(author).slice(0, 16).join('') + (Array.from(author).length > 16 ? '…' : '')
    ctx.fillText(label, 46, 416, 306)
  }
  ctx.beginPath()
  ctx.moveTo(44, 478)
  ctx.lineTo(86, 478)
  ctx.stroke()
  ctx.font = '12px "Segoe UI", sans-serif'
  ctx.fillText('THE PERSONAL LIBRARY', 44, 502)
  const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0))
  return new Blob([bytes], { type: 'image/png' })
}
