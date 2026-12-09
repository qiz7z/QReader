import { onMounted, onBeforeUnmount } from 'vue'
import { ReadingSession } from '@/services/ReadingSession'
import { StorageService } from '@/services/StorageService'

export function useReadingTime() {
  const session = new ReadingSession((id, seconds) => StorageService.addReadingTime(id, seconds))
  let timer: ReturnType<typeof setInterval> | undefined
  let ticks = 0
  const report = (error: unknown) => console.error('[Reader] 阅读时长保存失败:', error)
  onMounted(() => {
    timer = setInterval(() => {
      session.tick()
      if (++ticks % 5 === 0) void session.flush().catch(report)
    }, 1000)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    void session.stop().catch(report)
  })
  return session
}
