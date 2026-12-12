import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { BookRecord } from '@/types'
import { StorageService } from '@/services/StorageService'

export interface ImportingBook {
  id: string
  title: string
  format: string
  progress: number
  fileName: string
}

export const useLibraryStore = defineStore('library', () => {
  const books = ref<BookRecord[]>([])
  const searchQuery = ref('')
  const isLoading = ref(false)
  const loadProgress = ref(0)

  const filteredBooks = ref<BookRecord[]>([])

  const importingBooks = ref<ImportingBook[]>([])

  function applyFilter() {
    const query = searchQuery.value.toLowerCase()
    if (!query) {
      filteredBooks.value = books.value
    } else {
      filteredBooks.value = books.value.filter(
        (b) => b.title.toLowerCase().includes(query) || b.author.toLowerCase().includes(query)
      )
    }
  }

  async function loadBooks() {
    isLoading.value = true
    loadProgress.value = 0
    try {
      books.value = await StorageService.getBookIndex()
      applyFilter()
    } finally {
      loadProgress.value = 100
      isLoading.value = false
    }
  }

  function addImportingBook(fileName: string): string {
    const id = `importing-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const format = fileName.split('.').pop()?.toLowerCase() || ''
    importingBooks.value.push({ id, title: fileName, format, progress: 0, fileName })
    return id
  }

  function updateImportProgress(bookId: string, progress: number) {
    const book = importingBooks.value.find((b) => b.id === bookId)
    if (book) book.progress = Math.min(progress, 100)
  }

  function removeImportingBook(bookId: string) {
    importingBooks.value = importingBooks.value.filter((b) => b.id !== bookId)
  }

  function addBook(book: BookRecord) {
    const { rawFile: _raw, cover: _cover, ...metadata } = book
    books.value.unshift({ ...metadata, cover: null } as BookRecord)
    applyFilter()
  }

  async function removeBook(bookId: string) {
    await StorageService.deleteBook(bookId)
    books.value = books.value.filter((b) => b.id !== bookId)
    applyFilter()
  }

  function setSearchQuery(query: string) {
    searchQuery.value = query
    applyFilter()
  }

  async function clearAllData() {
    await StorageService.deleteAllData()
    books.value = []
    importingBooks.value = []
    applyFilter()
  }

  function resetBooks() {
    books.value = []
    importingBooks.value = []
    applyFilter()
  }

  return {
    books,
    searchQuery,
    isLoading,
    loadProgress,
    filteredBooks,
    importingBooks,
    loadBooks,
    addImportingBook,
    updateImportProgress,
    removeImportingBook,
    addBook,
    removeBook,
    setSearchQuery,
    clearAllData,
    resetBooks,
  }
})
