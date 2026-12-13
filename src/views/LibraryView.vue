<template>
  <div class="library-view workspace-page">
    <WorkspaceHeader />
    <section class="library-heading workspace-content" aria-labelledby="library-title">
      <div>
        <p class="workspace-eyebrow">PERSONAL LIBRARY</p>
        <h1 id="library-title">{{ t('我的书库') }}</h1>
        <p class="library-intro">{{ t('好书在此，随时继续。') }}</p>
      </div>
      <div class="header-stats">
        <div class="stat-item"><span class="stat-value">{{ libraryStore.books.length }}</span><span class="stat-label">{{ t('本藏书') }}</span></div>
        <div class="stat-item"><span class="stat-value time-value">{{ formatReadingTime(totalReadingTime) }}</span><span class="stat-label">{{ t('累计阅读') }}</span></div>
      </div>
      <div class="header-actions">
        <button class="workspace-action import-btn" @click="triggerImport" :title="t('导入书籍')">
          <svg viewBox="0 0 24 24" fill="none" width="18" height="18" aria-hidden="true"><path d="M12 4v12m-5-5 5 5 5-5M4 17v3h16v-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          {{ t('导入书籍') }}
        </button>
      </div>
    </section>
    <input
      ref="fileInputRef"
      type="file"
      accept=".txt,.md,.epub,.pdf,.mobi,.docx"
      multiple
      hidden
      @change="handleFileSelect"
    />
    <main class="library-content workspace-content" :aria-busy="isLoading">
      <div class="library-toolbar">
        <div class="library-toolbar-copy">
          <span class="library-section-label">{{ t('全部书籍') }}</span>
          <div class="library-feedback">
            <p v-if="libraryError" role="alert">{{ t(libraryError) }} <button @click="loadBooks()">{{ t('重试') }}</button></p>
            <p v-else role="status">{{ isLoading ? t('正在加载书库…') : searchQuery.trim() ? t('找到 {count} 本书', { count: matchingTotal }) : t('共 {count} 本书', { count: matchingTotal }) }}</p>
          </div>
        </div>
        <SearchBar v-model="searchQuery" @update:modelValue="handleSearch" />
        <button class="clear-all-btn" @click="handleClearAll" :aria-label="t('清除所有数据')" :title="t('清除所有数据')">
          <svg viewBox="0 0 24 24" fill="none" width="18" height="18" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 5v5m4-5v5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
      <div v-if="!isLoading && !libraryError && !matchingTotal" class="empty-library">
        <h2>{{ t(searchQuery.trim() ? '没有找到匹配的书籍' : '书架还空着') }}</h2>
        <p>{{ t(searchQuery.trim() ? '试试其他书名或作者，也可以清除搜索查看全部书籍。' : '点击下方导入书籍，支持 TXT、PDF、EPUB、MOBI、DOCX 和 Markdown。') }}</p>
        <button v-if="searchQuery.trim()" class="empty-reset" @click="searchQuery = ''; handleSearch('')">{{ t('清除搜索') }}</button>
      </div>
      <BookGrid
        v-if="!isLoading || booksWithProgress.length"
        :books="filteredBooksWithProgress"
        :importing-books="importingBooks"
        :class="{ 'has-books': hasBooks }"
        @book-click="handleBookClick"
        @book-delete="handleBookDelete"
        @import-click="triggerImport"
        @import-drop="handleImportDrop"
      />
      <div v-else class="library-skeleton" aria-hidden="true"><span v-for="i in 10" :key="i"></span></div>
      <nav v-if="pageCount > 1" class="library-pagination" :aria-label="t('书库分页')">
        <button :disabled="currentPage <= 1 || isLoading" @click="changePage(currentPage - 1)">{{ t('上一页') }}</button>
        <span role="status">{{ t('第 {current} / {total} 页 · {count} 本', { current: currentPage, total: pageCount, count: matchingTotal }) }}</span>
        <button :disabled="currentPage >= pageCount || isLoading" @click="changePage(currentPage + 1)">{{ t('下一页') }}</button>
      </nav>
    </main>

    <!-- 清除数据弹窗 -->
    <Teleport to="body">
      <dialog v-if="showClearModal" ref="clearDialogRef" class="modal-overlay" aria-labelledby="clear-title" aria-describedby="clear-description" :aria-busy="isClearing" @keydown.tab="trapClearFocus" @cancel.prevent="closeClearModal" @click.self="closeClearModal">
        <div class="modal-box">
          <h3 id="clear-title" class="modal-title">{{ t('清除数据') }}</h3>
          <p id="clear-description" class="modal-desc">{{ t('选择要清除的数据类型，此操作不可撤销。') }}</p>
          <fieldset class="modal-options" :disabled="isClearing" :aria-label="t('要清除的数据类型')">
            <label class="modal-option">
              <input type="checkbox" v-model="clearOptions.books" />
              <div class="option-content">
                <span class="option-label">{{ t('全部书籍') }}</span>
                <span class="option-hint">{{ t('书籍文件及关联的书签、笔记和进度') }}</span>
              </div>
            </label>
            <label class="modal-option">
              <input type="checkbox" v-model="clearOptions.bookmarks" />
              <div class="option-content">
                <span class="option-label">{{ t('书签') }}</span>
                <span class="option-hint">{{ t('仅删除所有书签') }}</span>
              </div>
            </label>
            <label class="modal-option">
              <input type="checkbox" v-model="clearOptions.notes" />
              <div class="option-content">
                <span class="option-label">{{ t('笔记') }}</span>
                <span class="option-hint">{{ t('仅删除所有笔记') }}</span>
              </div>
            </label>
            <label class="modal-option">
              <input type="checkbox" v-model="clearOptions.progress" />
              <div class="option-content">
                <span class="option-label">{{ t('阅读进度') }}</span>
                <span class="option-hint">{{ t('仅清除所有阅读进度') }}</span>
              </div>
            </label>
            <label class="modal-option">
              <input type="checkbox" v-model="clearOptions.settings" />
              <div class="option-content">
                <span class="option-label">{{ t('阅读设置') }}</span>
                <span class="option-hint">{{ t('重置字体、主题等设置') }}</span>
              </div>
            </label>
          </fieldset>
          <p v-if="clearError" class="clear-error" role="alert">{{ t(clearError) }}</p>
          <div class="modal-actions">
            <button class="modal-btn cancel" :disabled="isClearing" @click="closeClearModal">{{ t('取消') }}</button>
            <button class="modal-btn confirm" :disabled="!hasClearSelection || isClearing" @click="executeClear">{{ isClearing ? t('正在清除…') : t('确认清除') }}</button>
          </div>
        </div>
      </dialog>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useLibraryStore } from '@/stores/library'
import { useReaderStore } from '@/stores/reader'
import { StorageService } from '@/services/StorageService'
import { FormatParserService } from '@/services/FormatParserService'
import WorkspaceHeader from '@/components/WorkspaceHeader.vue'
import BookGrid from '@/components/BookGrid.vue'
import SearchBar from '@/components/SearchBar.vue'
import type { BookRecord, ProgressRecord } from '@/types'
import { useLocale } from '@/utils/i18n'

interface BookWithProgress extends BookRecord {
  progress?: ProgressRecord
}

const router = useRouter()
const { t } = useLocale()
const libraryStore = useLibraryStore()
const readerStore = useReaderStore()

const importingBooks = computed(() => libraryStore.importingBooks)
const hasBooks = computed(() => libraryStore.books.length > 0)
const isLoading = ref(true)
const booksWithProgress = ref<BookWithProgress[]>([])
const PAGE_SIZE = 20
const currentPage = ref(1)
const matchingTotal = ref(0)
const pageCount = computed(() => Math.max(1, Math.ceil(matchingTotal.value / PAGE_SIZE)))
const libraryError = ref('')
let pageGeneration = 0
let libraryDisposed = false
let searchTimer: ReturnType<typeof setTimeout> | null = null

const searchQuery = ref('')
const totalReadingTime = ref(0)

async function loadTotalReadingTime() {
  totalReadingTime.value = await StorageService.getTotalReadingTime()
}

const filteredBooksWithProgress = computed(() => booksWithProgress.value)

const fileInputRef = ref<HTMLInputElement | null>(null)

const triggerImport = () => {
  fileInputRef.value?.click()
}

const handleFileSelect = (event: Event) => {
  const target = event.target as HTMLInputElement
  if (target.files) {
    importFiles(Array.from(target.files))
    target.value = ''
  }
}

const handleImportDrop = (files: FileList) => {
  importFiles(Array.from(files))
}

async function importFiles(files: File[]) {
  for (const file of files) {
    const format = FormatParserService.getFormat(file.name)

    if (!FormatParserService.supportsFormat(format)) {
      alert(t('不支持的文件格式：{name}', { name: file.name }))
      continue
    }

    const importId = libraryStore.addImportingBook(file.name)
    await nextTick()

    try {
      libraryStore.updateImportProgress(importId, 5)

      const arrayBuffer = await file.arrayBuffer()
      libraryStore.updateImportProgress(importId, 30)
      await nextTick()

      const parsedBook = await FormatParserService.parse(file, arrayBuffer)
      libraryStore.updateImportProgress(importId, 65)
      await nextTick()

      libraryStore.updateImportProgress(importId, 80)
      await nextTick()

      const bookRecord: BookRecord = {
        id: parsedBook.id,
        title: parsedBook.title,
        author: parsedBook.author,
        format,
        fileSize: file.size,
        cover: parsedBook.cover,
        rawFile: arrayBuffer,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      await StorageService.saveBook(bookRecord)
      await StorageService.saveParsedBook(parsedBook.id, parsedBook)
      libraryStore.updateImportProgress(importId, 95)
      await nextTick()

      libraryStore.removeImportingBook(importId)
      await handleBookImported(bookRecord)
    } catch (error) {
      libraryStore.removeImportingBook(importId)
      console.error('[Upload] Error importing file:', error)
      alert(t('解析文件失败：{name}\n{error}', { name: file.name, error: (error as Error).message }))
    }
  }
}

const handleBookImported = async (book: BookRecord) => {
  libraryStore.addBook(book)
  await loadPage(1)
}

const handleBookClick = (bookId: string) => {
  router.push({ name: 'reader', params: { id: bookId } })
}

const handleBookDelete = async (bookId: string) => {
  try {
    await libraryStore.removeBook(bookId)
    await loadPage()
  } catch { libraryError.value = '删除失败，请重试。' }
}

const handleSearch = (query: string) => {
  libraryStore.setSearchQuery(query)
  if (searchTimer) clearTimeout(searchTimer)
  pageGeneration++
  searchTimer = setTimeout(() => { void loadPage(1) }, 180)
}

const handleClearAll = () => {
  clearError.value = ''
  showClearModal.value = true
}

const showClearModal = ref(false)
const clearDialogRef = ref<HTMLDialogElement | null>(null)
const isClearing = ref(false)
const clearError = ref('')
let clearTrigger: HTMLElement | null = null
watch(showClearModal, async open => {
  if (open) {
    clearTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    if (showClearModal.value) clearDialogRef.value?.showModal()
  } else {
    await nextTick()
    clearTrigger?.focus()
  }
})
function closeClearModal() {
  if (!isClearing.value) showClearModal.value = false
}
function trapClearFocus(event: KeyboardEvent) {
  const controls = Array.from(clearDialogRef.value?.querySelectorAll<HTMLElement>('button:enabled, input:enabled') ?? [])
    .filter(control => !control.matches(':disabled'))
  const first = controls[0], last = controls.at(-1)
  if (!first || !last) { event.preventDefault(); return }
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
}
const clearOptions = reactive({
  books: false,
  bookmarks: false,
  notes: false,
  progress: false,
  settings: false,
})

const hasClearSelection = computed(() =>
  clearOptions.books || clearOptions.bookmarks || clearOptions.notes || clearOptions.progress || clearOptions.settings
)

async function executeClear() {
  if (isClearing.value || !hasClearSelection.value) return
  isClearing.value = true
  clearError.value = ''
  try {
    if (clearOptions.books) {
      await StorageService.clearBooks()
      libraryStore.resetBooks()
      booksWithProgress.value = []
    }
    if (clearOptions.bookmarks) await StorageService.clearBookmarks()
    if (clearOptions.notes) await StorageService.clearNotes()
    if (clearOptions.progress) await StorageService.clearProgress()
    if (clearOptions.settings) {
      await StorageService.clearSettings()
      readerStore.resetSettings()
    }

    await Promise.all([loadBooks(), loadTotalReadingTime()])
    showClearModal.value = false
    Object.assign(clearOptions, { books: false, bookmarks: false, notes: false, progress: false, settings: false })

  } catch {
    clearError.value = '清除未完成，请重试。已清除的项目不会恢复。'
  } finally { isClearing.value = false }
}

onMounted(() => {
  loadBooks()
  // 延迟加载，确保 ReaderView 的异步保存已完成
  setTimeout(() => loadTotalReadingTime(), 50)
  // 监听窗口焦点变化，确保返回书库时阅读时长数据最新
  window.addEventListener('focus', handleWindowFocus)
})

onBeforeUnmount(() => {
  libraryDisposed = true
  pageGeneration++
  if (searchTimer) clearTimeout(searchTimer)
  window.removeEventListener('focus', handleWindowFocus)
})

async function handleWindowFocus() {
  await loadTotalReadingTime()
}

async function loadBooks() {
  isLoading.value = true
  try {
    await libraryStore.loadBooks()
    if (libraryDisposed) return
    await loadPage()
  } catch { libraryError.value = '书库暂时无法加载，请重试。'; isLoading.value = false }
}

async function loadPage(requestedPage = currentPage.value) {
  if (libraryDisposed) return
  const generation = ++pageGeneration
  isLoading.value = true
  libraryError.value = ''
  try {
    const query = searchQuery.value
    let result = await StorageService.getBooksPage((requestedPage - 1) * PAGE_SIZE, PAGE_SIZE, query, libraryStore.books)
    if (generation !== pageGeneration) return
    const last = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
    const resolvedPage = Math.min(requestedPage, last)
    if (requestedPage > last) {
      result = await StorageService.getBooksPage((last - 1) * PAGE_SIZE, PAGE_SIZE, query, libraryStore.books)
    }
    const books = await Promise.all(result.books.map(async book => ({ ...book, progress: await StorageService.getProgress(book.id) })))
    if (generation !== pageGeneration) return
    currentPage.value = resolvedPage
    booksWithProgress.value = books
    matchingTotal.value = result.total
  } catch { if (generation === pageGeneration) libraryError.value = '书库暂时无法加载，请重试。' }
  finally { if (generation === pageGeneration) isLoading.value = false }
}

function changePage(page: number) {
  void loadPage(page)
  document.querySelector('.library-content')?.scrollIntoView({ block: 'start' })
}

function formatReadingTime(seconds: number): string {
  if (seconds <= 0) return '0 分钟'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) return `${hours}小时${minutes}分钟`
  return `${minutes}分钟`
}
</script>

<style scoped>
.library-heading { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 48px; padding-block: 60px 48px; }
.library-heading h1 { font-size: 42px; line-height: 1.2; font-weight: 550; letter-spacing: -.035em; margin: 0; }
.library-heading .workspace-eyebrow { margin-bottom: 14px; }
.library-intro { margin: 16px 0 0; font-size: 14px; color: var(--ws-muted); }
.header-stats { display: flex; align-items: center; gap: 40px; }
.stat-item { display: flex; flex-direction: column; gap: 8px; }
.stat-value { font-family: var(--ui-font); font-size: 32px; font-weight: 400; font-variant-numeric: tabular-nums; line-height: 1.2; letter-spacing: -.04em; }
.time-value { font-size: 24px; line-height: 1.6; }
.stat-label { color: var(--ws-muted); font-size: 12px; }
.header-actions { display: flex; align-items: center; gap: 12px; }
.library-content { padding-bottom: 64px; }
.library-toolbar { display: flex; align-items: center; gap: 20px; border-bottom: 1px solid var(--ws-border); margin-bottom: 32px; min-height: 76px; }
.library-toolbar-copy { display: flex; align-items: center; flex-wrap: wrap; gap: 20px; margin-right: auto; }
.library-section-label { font-size: 14px; font-weight: 600; white-space: nowrap; }
.library-feedback { color: var(--ws-muted); font-size: 12px; }
.library-feedback p { margin: 0; }
.library-feedback button, .empty-reset { min-height: 44px; padding: 8px 16px; color: var(--ws-text); background: var(--ws-panel); border: 1px solid var(--ws-border); border-radius: 6px; cursor: pointer; }
.clear-all-btn { display: grid; place-items: center; width: 44px; height: 44px; flex-shrink: 0; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--ws-muted); cursor: pointer; }
.clear-all-btn:hover { color: #f4aaaa; border-color: #6d444b; background: #36232c; }
.library-pagination { display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 24px; padding-top: 32px; margin-top: 32px; border-top: 1px solid var(--ws-border); color: var(--ws-muted); font-size: 13px; }
.library-pagination button { min-height: 44px; padding: 8px 20px; border: 1px solid var(--ws-border); border-radius: 6px; background: transparent; color: var(--ws-text); cursor: pointer; }
.library-pagination button:hover:not(:disabled) { border-color: var(--ws-muted); background: var(--ws-panel); }
.library-pagination button:disabled { opacity: .4; cursor: default; }
.library-skeleton { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 36px; }
.library-skeleton span { aspect-ratio: 2 / 3; background: #1b2737; border: 1px solid var(--ws-border); border-radius: 4px; }
.empty-library { padding: 48px 32px; margin-bottom: 32px; border: 1px solid var(--ws-border); border-radius: 8px; text-align: center; background: var(--ws-panel); }
.empty-library h2 { margin: 0 0 16px; font: 400 28px/1.4 var(--editorial-font); }
.empty-library p { margin: 0; color: var(--ws-muted); line-height: 1.8; font-size: 14px; }
.empty-reset { margin-top: 20px; }
.modal-overlay { box-sizing: border-box; position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 24px; border: 0; background: transparent; font-family: var(--ui-font); color: #e9edf3; }
.modal-overlay[open] { display: flex; align-items: center; justify-content: center; }
.modal-overlay::backdrop { background: #050b14b8; backdrop-filter: blur(5px); }
.modal-box { box-sizing: border-box; width: 520px; max-width: 100%; max-height: 100%; overflow-y: auto; padding: 32px; border: 1px solid #394657; border-radius: 12px; background: #172231; box-shadow: 0 24px 80px #00000040; }
.modal-title { margin: 0 0 12px; font-size: 24px; font-weight: 550; }
.modal-desc { margin: 0 0 24px; font-size: 14px; color: #b0bac8; line-height: 1.7; }
.modal-options { display: flex; flex-direction: column; gap: 6px; padding: 0; margin: 0 0 28px; border: 0; }
.modal-option { display: flex; align-items: flex-start; gap: 14px; padding: 12px 10px; cursor: pointer; border-radius: 6px; }
.modal-option:hover { background: #223144; }
.modal-option input { margin-top: 3px; width: 18px; height: 18px; flex-shrink: 0; accent-color: #aacbed; }
.option-content { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.option-label { font-size: 15px; font-weight: 500; }
.option-hint { font-size: 12px; color: #a4afc0; line-height: 1.6; }
.modal-actions { display: flex; justify-content: flex-end; gap: 12px; }
.modal-btn { min-height: 44px; padding: 10px 22px; font: 500 14px var(--ui-font); border: 1px solid #47566c; border-radius: 6px; cursor: pointer; }
.modal-btn.cancel { background: transparent; color: #e9edf3; }
.modal-btn.confirm { background: #b63737; color: white; border-color: #b63737; }
.modal-btn:disabled { opacity: .4; cursor: default; }
.clear-error { font-size: 13px; color: #ffb2b2; }
@media (max-width: 1100px) { .library-heading { gap: 28px; } .header-stats { gap: 28px; } .library-skeleton { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 28px; } }
@media (max-width: 760px) { .library-heading { padding-block: 40px 32px; grid-template-columns: 1fr auto; gap: 24px; } .library-heading h1 { font-size: 36px; } .header-stats { grid-row: 2; grid-column: 1 / -1; gap: 40px; } .stat-item { flex-direction: row; align-items: baseline; gap: 10px; } .stat-value { font-size: 24px; } .time-value { font-size: 20px; } .header-actions { grid-row: 1; grid-column: 2; } .library-toolbar { gap: 12px; flex-wrap: wrap; padding-block: 12px; min-height: 56px; margin-bottom: 24px; } .library-toolbar-copy { flex: 1 0 calc(100% - 60px); } .library-toolbar :deep(.search-bar) { order: 3; flex: 1 1 100%; max-width: none; } .clear-all-btn { order: 2; } .library-skeleton { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px; } }
@media (max-width: 480px) { .library-heading { gap: 24px 12px; } .library-heading h1 { font-size: 32px; } .import-btn { padding: 10px 14px; gap: 7px; font-size: 13px; } .library-intro { font-size: 13px; } .library-skeleton { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; } .empty-library { padding: 32px 20px; } .empty-library h2 { font-size: 24px; } .modal-overlay { padding: 16px; } .modal-box { padding: 24px; } }
</style>
