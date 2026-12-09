import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ReadingSession } from '../src/services/ReadingSession.ts'

test('switching books during an in-flight save never attributes seconds to the new book', async () => {
  let complete
  const saved = []
  const session = new ReadingSession(async (id, seconds) => {
    saved.push([id, seconds])
    if (saved.length === 1) await new Promise(resolve => { complete = resolve })
  })
  await session.start('A')
  session.tick(); session.tick()
  const flush = session.flush()
  session.tick()
  const switching = session.start('B')
  session.tick()
  complete()
  await Promise.all([flush, switching])
  await session.stop()
  assert.deepEqual(saved, [['A', 2], ['A', 1], ['B', 1]])
})

test('failed saves retain seconds and a retry does not count them twice', async () => {
  let failing = true
  const saved = []
  const session = new ReadingSession(async (id, seconds) => {
    if (failing) throw new Error('disk full')
    saved.push([id, seconds])
  })
  await session.start('A'); session.tick()
  await assert.rejects(session.flush(), /disk full/)
  failing = false
  session.tick()
  await session.stop()
  assert.deepEqual(saved, [['A', 2]])
})
