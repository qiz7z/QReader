<template>
  <div class="book-grid">
    <div
      v-for="book in importingBooks"
      :key="book.id"
      class="book-card importing-card"
    >
      <div class="book-cover importing-cover">
        <div class="import-overlay">
          <svg class="import-icon" viewBox="0 0 24 24" fill="none">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M14 2v6h6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
        <div class="import-progress-track">
          <div class="import-progress-fill" :style="{ width: (animatedProgress[book.id] ?? 0) + '%' }">
            <div class="import-progress-shimmer"></div>
          </div>
        </div>
      </div>
      <div class="book-info">
        <h3 class="book-title" :title="book.fileName">{{ book.fileName }}</h3>
        <p class="book-meta">{{ book.format.toUpperCase() }}</p>
        <p class="book-time">{{ t('导入中') }} {{ Math.round(animatedProgress[book.id] ?? 0) }}%</p>
      </div>
    </div>
    <div
      v-for="book in books"
      :key="book.id"
      class="book-card"
    >
      <button class="book-open" type="button" :aria-label="t('打开 {title}', { title: book.title })" @click="$emit('bookClick', book.id)">
      <div class="book-cover">
        <img :src="getCoverUrl(book)" alt="" loading="lazy" />
        <div v-if="book.progress && book.progress.percentage > 0" class="progress-overlay">
          <div class="progress-bar-track">
            <div class="progress-bar-fill" :style="{ width: book.progress.percentage + '%' }"></div>
          </div>
          <span class="progress-text">{{ Math.round(book.progress.percentage) }}%</span>
        </div>
      </div>
      <div class="book-info">
        <h3 class="book-title" :title="book.title">{{ book.title }}</h3>
        <p class="book-author" v-if="book.author">{{ book.author }}</p>
        <p class="book-meta">{{ book.format.toUpperCase() }} · {{ formatFileSize(book.fileSize) }}</p>
        <p class="book-time" v-if="book.progress?.readingTime">{{ formatReadingTime(book.progress.readingTime) }}</p>
        <p class="book-time" v-else-if="book.updatedAt">{{ formatTime(book.updatedAt) }}</p>
      </div>
      </button>
      <button class="delete-btn" :aria-label="t('删除书籍')" :title="t('删除书籍')" @click.stop="confirmDelete(book.id)">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M10 11v6M14 11v6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        </svg>
      </button>
    </div>
    <div
      class="book-card import-card"
      :class="{ 'is-dragging': isDragging }"
      role="button"
      tabindex="0"
      :aria-label="t('导入新书')"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="handleDrop"
      @click="$emit('importClick')"
      @keydown.enter.prevent="$emit('importClick')"
      @keydown.space.prevent="$emit('importClick')"
    >
      <div class="book-cover import-cover">
        <div class="import-icon-wrap">
          <svg class="import-icon" viewBox="0 0 24 24" fill="none">
            <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
          </svg>
        </div>
      </div>
      <div class="book-info import-info">
        <h3 class="book-title">{{ t('导入书籍') }}</h3>
        <p class="book-meta">{{ t('点击或拖拽添加') }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { BookRecord, ProgressRecord } from '@/types'
import { createBookCover } from '@/utils/bookCover'
import type { ImportingBook } from '@/stores/library'
import { useLocale } from '@/utils/i18n'

interface BookWithProgress extends BookRecord {
  progress?: ProgressRecord
}

const props = defineProps<{
  books: BookWithProgress[]
  importingBooks?: ImportingBook[]
}>()

const emit = defineEmits<{
  (e: 'bookClick', bookId: string): void
  (e: 'bookDelete', bookId: string): void
  (e: 'importClick'): void
  (e: 'importDrop', files: FileList): void
}>()

const isDragging = ref(false)
const { t, locale } = useLocale()

const handleDrop = (event: DragEvent) => {
  isDragging.value = false
  if (event.dataTransfer?.files.length) {
    emit('importDrop', event.dataTransfer.files)
  }
}

// 平滑进度动画
const animatedProgress = reactive<Record<string, number>>({})
const rafIds = new Map<string, number>()

function animateToTarget(bookId: string, target: number) {
  if (rafIds.has(bookId)) {
    cancelAnimationFrame(rafIds.get(bookId)!)
  }
  const current = animatedProgress[bookId] ?? 0
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    animatedProgress[bookId] = target
    return
  }
  if (current === target) return

  const startTime = performance.now()
  const duration = Math.min(Math.abs(target - current) * 12, 600)

  function step(now: number) {
    const elapsed = now - startTime
    const t = Math.min(elapsed / duration, 1)
    const eased = 1 - Math.pow(1 - t, 3)
    animatedProgress[bookId] = current + (target - current) * eased
    if (t < 1) {
      rafIds.set(bookId, requestAnimationFrame(step))
    } else {
      animatedProgress[bookId] = target
      rafIds.delete(bookId)
    }
  }
  rafIds.set(bookId, requestAnimationFrame(step))
}

watch(
  () => props.importingBooks?.map(b => ({ id: b.id, progress: b.progress })),
  (books) => {
    const active = new Set(books?.map(book => book.id))
    for (const [id, raf] of rafIds) {
      if (!active.has(id)) { cancelAnimationFrame(raf); rafIds.delete(id) }
    }
    for (const id of Object.keys(animatedProgress)) {
      if (!active.has(id)) delete animatedProgress[id]
    }
    books?.forEach(b => animateToTarget(b.id, b.progress))
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  rafIds.forEach(id => cancelAnimationFrame(id))
  // 释放封面 blob URL，防止内存泄漏
  for (const cached of coverUrls.values()) URL.revokeObjectURL(cached.url)
  coverUrls.clear()
})

const coverUrls = new Map<string, { url: string; cover: BookRecord['cover']; title: string }>()

watch(() => props.books, books => {
  const active = new Set(books.map(book => book.id))
  for (const [id, cached] of coverUrls) {
    if (!active.has(id)) { URL.revokeObjectURL(cached.url); coverUrls.delete(id) }
  }
}, { flush: 'post' })

function getCoverUrl(book: BookRecord): string {
  const cached = coverUrls.get(book.id)
  if (cached && (cached.cover !== book.cover || (!book.cover && cached.title !== book.title))) {
    URL.revokeObjectURL(cached.url)
    coverUrls.delete(book.id)
  }
  let url = coverUrls.get(book.id)?.url
  if (!url) {
    let blob: Blob
    if (book.cover) {
      const mime = detectImageMime(book.cover)
      blob = new Blob([book.cover], { type: mime })
    } else {
      blob = createBookCover(book.title, book.author || '')
    }
    url = URL.createObjectURL(blob)
    coverUrls.set(book.id, { url, cover: book.cover, title: book.title })
  }
  return url
}

// 通过文件魔数检测图片 MIME 类型
function detectImageMime(buffer: ArrayBuffer): string {
  const arr = new Uint8Array(buffer).subarray(0, 4)
  if (arr[0] === 0xFF && arr[1] === 0xD8) return 'image/jpeg'
  if (arr[0] === 0x89 && arr[1] === 0x50 && arr[2] === 0x4E && arr[3] === 0x47) return 'image/png'
  if (arr[0] === 0x47 && arr[1] === 0x49 && arr[2] === 0x46) return 'image/gif'
  if (arr[0] === 0x52 && arr[1] === 0x49 && arr[2] === 0x46 && arr[3] === 0x46) return 'image/webp'
  if (arr[0] === 0x3C) return 'image/svg+xml'
  return 'image/jpeg' // 默认
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  const diff = now.getTime() - date.getTime()

  if (diff < 60 * 1000) return t('刚刚')
  if (diff < 60 * 60 * 1000) return t('{count} 分钟前', { count: Math.floor(diff / (60 * 1000)) })
  if (diff < 24 * 60 * 60 * 1000) return t('{count} 小时前', { count: Math.floor(diff / (60 * 60 * 1000)) })
  return new Intl.DateTimeFormat(locale.value === 'en' ? 'en-US' : 'zh-CN').format(date)
}

function formatReadingTime(seconds: number): string {
  if (seconds <= 0) return t('{minutes} 分钟', { minutes: 0 })
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) return t('{hours}小时{minutes}分钟', { hours, minutes })
  return t('{minutes} 分钟', { minutes })
}

function confirmDelete(bookId: string) {
  if (confirm(t('确定要删除这本书吗？相关的书签和笔记也会被删除。'))) {
    emit('bookDelete', bookId)
  }
}
</script>

<style scoped>
.book-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 40px 36px; }
.book-card { position: relative; min-width: 0; border-radius: 6px; }
.book-open { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; color: var(--ws-text); font: inherit; text-align: left; cursor: pointer; }
.book-open:focus-visible, .import-card:focus-visible { outline: 2px solid var(--ws-accent); outline-offset: 6px; }
.book-cover { position: relative; box-sizing: border-box; aspect-ratio: 5 / 7; width: 100%; border-radius: 3px 7px 7px 3px; overflow: hidden; background: #1b2839; box-shadow: 0 8px 20px #00000029, 0 0 0 1px #ffffff0d; transition: transform 200ms, box-shadow 200ms; }
.book-cover::after { content: ''; pointer-events: none; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 4px 0 6px #00000026, inset 1px 0 #ffffff20; }
.book-open:hover .book-cover { transform: translateY(-4px); box-shadow: 0 15px 28px #00000038, 0 0 0 1px #ffffff1a; }
.book-cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
.book-info { padding: 16px 0 0; }
.book-title { font: 500 15px/1.55 var(--ui-font); margin: 0 0 6px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ws-text); }
.book-author { margin: 0 0 7px; font-size: 12px; color: var(--ws-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.book-meta, .book-time { margin: 0; color: var(--ws-muted); font-size: 11px; line-height: 1.9; }
.book-meta { letter-spacing: .035em; }
.progress-overlay { position: absolute; z-index: 1; left: 0; right: 0; bottom: 0; padding: 28px 12px 10px; display: flex; flex-direction: column-reverse; gap: 6px; background: linear-gradient(transparent, #06101ed9); }
.progress-bar-track { height: 2px; background: #ffffff33; border-radius: 2px; overflow: hidden; }
.progress-bar-fill { height: 100%; background: #e2c893; }
.progress-text { color: #f0eadf; font-size: 11px; font-variant-numeric: tabular-nums; }
.delete-btn { position: absolute; top: 8px; right: 8px; z-index: 2; width: 36px; height: 36px; display: grid; place-items: center; padding: 0; border: 1px solid #ffffff30; border-radius: 6px; background: #0f1724e8; color: #edf0f4; opacity: 0; cursor: pointer; transition: opacity 160ms, background 160ms; }
.delete-btn svg { width: 16px; height: 16px; }
.book-card:hover .delete-btn, .book-card:focus-within .delete-btn { opacity: 1; }
.delete-btn:hover { background: #7e363e; }
.import-card { cursor: pointer; outline-offset: 6px; }
.import-cover { display: grid; place-items: center; border: 1px dashed #49596c; background: transparent; box-shadow: none; border-radius: 6px; }
.import-cover::after { display: none; }
.import-icon-wrap { display: grid; place-items: center; width: 48px; height: 48px; color: var(--ws-muted); border: 1px solid var(--ws-border); border-radius: 50%; }
.import-icon { width: 22px; height: 22px; }
.import-info .book-title { color: #c4cedd; }
.import-card:hover .import-cover, .import-card.is-dragging .import-cover { background: var(--ws-panel); border-color: var(--ws-accent); }
.import-card:hover .import-icon-wrap { color: var(--ws-accent); border-color: var(--ws-accent); }
.importing-card { cursor: default; }
.importing-cover { display: grid; place-items: center; background: #1a2b3b; border: 1px solid var(--ws-border); box-shadow: none; }
.import-overlay { color: var(--ws-muted); }
.import-overlay svg { width: 32px; height: 32px; }
.import-progress-track { position: absolute; bottom: 0; left: 0; right: 0; height: 4px; background: #ffffff18; }
.import-progress-fill { height: 100%; background: var(--ws-accent); }
.importing-card .book-time { color: var(--ws-accent); }
@media (max-width: 1100px) { .book-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 32px 28px; } }
@media (max-width: 760px) { .book-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 28px 22px; } }
@media (max-width: 480px) { .book-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px 20px; } .book-title { font-size: 14px; } }
@media (hover: none) { .delete-btn { opacity: 1; } }
</style>
