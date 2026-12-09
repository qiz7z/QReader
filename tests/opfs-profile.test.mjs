import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OPFSStorage } from '../src/services/opfs.ts'

class Directory {
  entries = new Map()
  constructor(entries = {}) { this.entries = new Map(Object.entries(entries)) }
  async getDirectoryHandle(name) {
    const dir = this.entries.get(name)
    if (!(dir instanceof Directory)) throw new Error(`Missing directory: ${name}`)
    return dir
  }
  async *[Symbol.asyncIterator]() { yield* this.entries }
  async removeEntry(name) { this.entries.delete(name) }
}

test('clearing the default profile preserves every other profile and unrelated root entries', async () => {
  const guest = new Directory({ books: new Directory({ 'kept.json': 'guest book' }), 'settings.json': 'guest settings' })
  const profiles = new Directory({ 'guest-b': guest })
  const root = new Directory({ books: new Directory(), notes: new Directory(), bookmarks: new Directory(), progress: new Directory(), 'pdf-annotations': new Directory(), 'settings.json': 'default settings', profiles, unrelated: 'keep' })
  const storage = new OPFSStorage()
  Object.assign(storage, { root, initialized: true, isAvailable: true })
  storage.setNamespace('default')
  await storage.clearAll()
  assert.deepEqual([...root.entries.keys()], ['profiles', 'unrelated'])
  assert.equal(guest.entries.get('settings.json'), 'guest settings')
  assert.equal(guest.entries.get('books').entries.get('kept.json'), 'guest book')
})

test('clearing a named guest preserves the default and sibling profiles', async () => {
  const guest = new Directory({ books: new Directory(), 'settings.json': 'delete' })
  const sibling = new Directory({ books: new Directory({ 'kept.json': 'keep' }) })
  const root = new Directory({ books: new Directory({ 'default.json': 'keep' }), profiles: new Directory({ 'guest-b': guest, 'guest-c': sibling }) })
  const storage = new OPFSStorage()
  Object.assign(storage, { root, initialized: true, isAvailable: true })
  storage.setNamespace('guest-b')
  await storage.clearAll()
  assert.equal(guest.entries.size, 0)
  assert.equal(root.entries.get('books').entries.size, 1)
  assert.equal(sibling.entries.get('books').entries.size, 1)
})
