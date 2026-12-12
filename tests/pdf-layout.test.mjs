import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageOffsets, pageAtOffset } from '../src/utils/pdfPageLayout.ts'

test('virtual PDF offsets support mixed page sizes and jumps to unmounted pages', () => {
  const offsets = pageOffsets([800, 1200, 600])
  assert.deepEqual(offsets, [0, 824, 2048, 2672])
  assert.equal(pageAtOffset(offsets, -1), 1)
  assert.equal(pageAtOffset(offsets, 823), 1)
  assert.equal(pageAtOffset(offsets, 824), 2)
  assert.equal(pageAtOffset(offsets, 2048), 3)
  assert.equal(pageAtOffset(offsets, 99999), 3)
})
