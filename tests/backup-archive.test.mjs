import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBackupArchive, openBackupArchive } from '../src/services/backupArchive.ts'

test('archive retains binary bytes without Base64 and validates before reading records', async () => {
  const bytes = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251)
  const blob = await createBackupArchive((async function* () {
    yield { collection: 'raw', id: 'large', value: new Blob([bytes]) }
    yield { collection: 'settings', id: 'reader', value: { theme: 'dark' } }
  })())
  assert.ok(blob.size < bytes.length + 1000, 'binary backup avoids Base64 expansion')
  const progress = []
  const frames = await openBackupArchive(blob, value => progress.push(value))
  assert.deepEqual(new Uint8Array(await frames[0].payload.arrayBuffer()), bytes)
  assert.deepEqual(JSON.parse(await frames[1].payload.text()), { theme: 'dark' })
  assert.equal(progress.at(-1).done, blob.size)
  await assert.rejects(openBackupArchive(blob.slice(0, blob.size - 3)), /不完整|损坏/)
  const changed = new Uint8Array(await blob.arrayBuffer())
  changed[1000] ^= 1
  await assert.rejects(openBackupArchive(new Blob([changed])), /校验失败/)
})

test('archive rejects duplicate records and path identifiers', async () => {
  const duplicate = await createBackupArchive((async function* () {
    yield { collection: 'settings', id: 'reader', value: {} }
    yield { collection: 'settings', id: 'reader', value: {} }
  })())
  await assert.rejects(openBackupArchive(duplicate), /重复/)
  await assert.rejects(createBackupArchive((async function* () { yield { collection: 'raw', id: '../other', value: new Blob() } })()), /标识/)
})
