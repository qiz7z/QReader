import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FormatParserService } from '../src/services/FormatParserService.ts'

test('import reuses its original buffer and standalone parsing reads the file only once', async () => {
  let reads = 0
  const bytes = new TextEncoder().encode('第1章 测试\n这是一次读取的正文。').buffer
  const file = { name: 'chapter.txt', arrayBuffer: async () => { reads++; return bytes } }
  const reused = await FormatParserService.parse(file, bytes)
  assert.equal(reads, 0)
  assert.ok(reused.content[0].content.includes('这是一次读取的正文'))
  const standalone = await FormatParserService.parse(file)
  assert.equal(reads, 1)
  assert.equal(standalone.content[0].content, reused.content[0].content)
  assert.ok(bytes.byteLength > 0)
})
