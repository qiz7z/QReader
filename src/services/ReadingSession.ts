/** Keep unflushed seconds tied to their original book, even during async saves. */
export class ReadingSession {
  private activeId = ''
  private pending = new Map<string, number>()
  private flushing = new Map<string, Promise<void>>()
  private readonly save: (bookId: string, seconds: number) => Promise<void>

  constructor(save: (bookId: string, seconds: number) => Promise<void>) { this.save = save }

  async start(bookId: string): Promise<void> {
    const previous = this.activeId
    this.activeId = bookId
    if (previous && previous !== bookId) await this.flush(previous)
  }

  tick(): void {
    if (!this.activeId) return
    this.pending.set(this.activeId, (this.pending.get(this.activeId) ?? 0) + 1)
  }

  async flush(bookId = this.activeId): Promise<void> {
    const inFlight = this.flushing.get(bookId)
    if (inFlight) { await inFlight; return this.flush(bookId) }
    const seconds = this.pending.get(bookId) ?? 0
    if (!seconds) return
    this.pending.delete(bookId)
    const task = this.save(bookId, seconds).catch(error => {
      this.pending.set(bookId, (this.pending.get(bookId) ?? 0) + seconds)
      throw error
    })
    this.flushing.set(bookId, task)
    try { await task } finally { this.flushing.delete(bookId) }
  }

  async stop(): Promise<void> {
    this.activeId = ''
    await Promise.all([...new Set([...this.pending.keys(), ...this.flushing.keys()])].map(id => this.flush(id)))
  }
}
