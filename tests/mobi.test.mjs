import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeMobi } from '../src/services/parsers/mobiDecoder.ts'

function fixture(text, { compressed = false, encryption = 0, version = 6, payload } = {}) {
  const plain = new TextEncoder().encode(text)
  // PalmDOC literal runs preserve all UTF-8 bytes, including bytes >= 0x80.
  const encoded = payload ?? (compressed ? Uint8Array.from([...plain].flatMap(b => [1, b])) : plain)
  const title = new TextEncoder().encode('测试书名')
  const start = 94, recordSize = 260 + title.length
  const bytes = new Uint8Array(start + recordSize + encoded.length)
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode('BOOKMOBI'), 60)
  view.setUint16(76, 2); view.setUint32(78, start); view.setUint32(86, start + recordSize)
  view.setUint16(start, compressed ? 2 : 1); view.setUint32(start + 4, plain.length)
  view.setUint16(start + 8, 1); view.setUint16(start + 12, encryption)
  bytes.set(new TextEncoder().encode('MOBI'), start + 16)
  view.setUint32(start + 20, 232); view.setUint32(start + 28, 65001); view.setUint32(start + 36, version)
  view.setUint32(start + 84, 260); view.setUint32(start + 88, title.length)
  bytes.set(title, start + 260); bytes.set(encoded, start + recordSize)
  return bytes.buffer
}

for (const compressed of [false, true]) {
  test(`MOBI PalmDB decodes Chinese HTML and title, compressed=${compressed}`, () => {
    assert.deepEqual(decodeMobi(fixture('<p>你好，世界</p>', { compressed })), { text: '<p>你好，世界</p>', title: '测试书名' })
  })
}
test('PalmDOC handles overlapping backreferences and space shortcuts', () => {
  assert.equal(decodeMobi(fixture('abcabcabc X', { compressed: true, payload: Uint8Array.from([97, 98, 99, 0x80, 0x1b, 0xd8]) })).text, 'abcabcabc X')
})
test('DRM, KF8 and malformed records fail explicitly', () => {
  assert.throws(() => decodeMobi(fixture('text', { encryption: 1 })), /DRM/)
  assert.throws(() => decodeMobi(fixture('text', { version: 8 })), /KF8/)
  assert.throws(() => decodeMobi(new ArrayBuffer(16)), /无效/)
  assert.throws(() => decodeMobi(fixture('text', { compressed: true, payload: Uint8Array.from([0x80, 0x08]) })), /回溯/)
})
