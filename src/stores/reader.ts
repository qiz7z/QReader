import { defineStore } from 'pinia'
import { profileStorageKey } from '@/services/GuestService'

const LINE_HEIGHTS = [1.2, 1.4, 1.6, 1.8, 2.0]
export const DEFAULT_READER_SETTINGS = {
  fontSize: 3,
  theme: 'parchment' as const,
  fontWeight: 3,
  fontFamily: 2,
  lineHeight: 3,
  readerMode: 'scroll' as const,
}

export const useReaderStore = defineStore('reader', {
  state: () => ({
    fontSize: 3,
    theme: 'parchment' as 'light' | 'dark' | 'green' | 'parchment',
    fontWeight: 3,
    fontFamily: 2, // 默认楷体
    lineHeight: 3, // index into LINE_HEIGHTS (1‑based, stored as 1‑5)
    readerMode: 'scroll' as 'scroll' | 'page',
    locale: 'zh' as 'zh' | 'en',
  }),
  actions: {
    setFontSize(v: number) {
      this.fontSize = v
      try { localStorage.setItem(profileStorageKey('reader-fontSize'), String(v)) } catch {}
    },
    setFontWeight(v: number) {
      this.fontWeight = v
      try { localStorage.setItem(profileStorageKey('reader-fontWeight'), String(v)) } catch {}
    },
    setTheme(v: 'light' | 'dark' | 'green' | 'parchment') {
      this.theme = v
      try { localStorage.setItem(profileStorageKey('reader-theme'), v) } catch {}
    },
    setFontFamily(v: number) {
      this.fontFamily = v
      try { localStorage.setItem(profileStorageKey('reader-fontFamily'), String(v)) } catch {}
    },
    setLineHeight(v: number) {
      this.lineHeight = v
      try { localStorage.setItem(profileStorageKey('reader-lineHeight'), String(v)) } catch {}
    },
    getLineHeight(): number {
      const idx = Math.max(0, Math.min(LINE_HEIGHTS.length - 1, (this.lineHeight || 3) - 1))
      return LINE_HEIGHTS[idx]
    },
    setReaderMode(v: 'scroll' | 'page') {
      this.readerMode = v
      try { localStorage.setItem(profileStorageKey('reader-readerMode'), v) } catch {}
    },
    setLocale(v: 'zh' | 'en') {
      this.locale = v
      try { localStorage.setItem('qreader-language', v) } catch {}
    },
    resetSettings() {
      this.fontSize = DEFAULT_READER_SETTINGS.fontSize
      this.theme = DEFAULT_READER_SETTINGS.theme
      this.fontWeight = DEFAULT_READER_SETTINGS.fontWeight
      this.fontFamily = DEFAULT_READER_SETTINGS.fontFamily
      this.lineHeight = DEFAULT_READER_SETTINGS.lineHeight
      this.readerMode = DEFAULT_READER_SETTINGS.readerMode
      for (const key of ['reader-fontSize', 'reader-fontWeight', 'reader-theme', 'reader-fontFamily', 'reader-lineHeight', 'reader-readerMode', 'reader-voice', 'reader-speech-rate', 'reader-sidebar-width']) {
        try { localStorage.removeItem(profileStorageKey(key)) } catch {}
      }
    },
    initFromStorage() {
      try {
        const fs = localStorage.getItem(profileStorageKey('reader-fontSize'))
        if (fs) { const n = parseInt(fs, 10); if (!Number.isNaN(n)) this.fontSize = Math.max(1, Math.min(5, n)) }
      } catch {}
      try {
        const fw = localStorage.getItem(profileStorageKey('reader-fontWeight'))
        if (fw) { const n = parseInt(fw, 10); if (!Number.isNaN(n)) this.fontWeight = Math.max(1, Math.min(5, n)) }
      } catch {}
      try {
        const t = localStorage.getItem(profileStorageKey('reader-theme'))
        if (t === 'light' || t === 'dark' || t === 'green' || t === 'parchment') this.theme = t
      } catch {}
      try {
        const ff = localStorage.getItem(profileStorageKey('reader-fontFamily'))
        if (ff) {
          const n = parseInt(ff, 10)
          if (!Number.isNaN(n)) this.fontFamily = n
        }
      } catch {}
      try {
        const lh = localStorage.getItem(profileStorageKey('reader-lineHeight'))
        if (lh) { const n = parseInt(lh, 10); if (!Number.isNaN(n)) this.lineHeight = Math.max(1, Math.min(5, n)) }
      } catch {}
      try {
        const rm = localStorage.getItem(profileStorageKey('reader-readerMode'))
        if (rm === 'scroll' || rm === 'page') this.readerMode = rm
      } catch {}
      try {
        const locale = localStorage.getItem('qreader-language')
        if (locale === 'zh' || locale === 'en') this.locale = locale
      } catch {}
    }
  }
})
