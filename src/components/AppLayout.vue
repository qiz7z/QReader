<template>
  <div class="app-layout" :class="themeClass">
    <div v-if="guest && route.name !== 'guest'" class="guest-chip"><span>游客：{{ guest.name }}</span><button type="button" @click="router.push('/guest')">切换</button></div>
    <router-view />
  </div>
</template>

<script setup lang="ts">
import { computed, watch, onMounted, onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useReaderStore } from '@/stores/reader'
import { getActiveGuest, type GuestProfile } from '@/services/GuestService'

const readerStore = useReaderStore()
const route = useRoute()
const router = useRouter()
const guest = ref<GuestProfile | null>(getActiveGuest())
const themeClass = computed(() => `theme-${readerStore.theme}`)

// Synchronize theme class to <body> and <html>
// Global CSS selectors (.theme-dark body, .theme-dark body::before, etc.) target these elements
function syncThemeClass(theme: string) {
  const body = document.body
  const root = document.documentElement
  const cleanClass = (el: HTMLElement) => {
    const classes = Array.from(el.classList)
    classes.forEach(c => {
      if (c.startsWith('theme-')) el.classList.remove(c)
    })
  }
  cleanClass(body)
  cleanClass(root)
  body.classList.add(`theme-${theme}`)
  root.classList.add(`theme-${theme}`)
}

// React to theme changes from store
watch(() => readerStore.theme, syncThemeClass, { immediate: true })

// Apply on mount
onMounted(() => {
  syncThemeClass(readerStore.theme)
})

// Cleanup when component unmounts
onBeforeUnmount(() => {
  const body = document.body
  const root = document.documentElement
  const classes = Array.from(body.classList)
  body.classList.remove(...classes.filter(c => c.startsWith('theme-')))
  const rootClasses = Array.from(root.classList)
  root.classList.remove(...rootClasses.filter(c => c.startsWith('theme-')))
})
</script>

<style scoped>
.app-layout {
  height: 100%;
  max-height: 100%;
  min-height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  transition: background-color 0.3s, color 0.3s;
}
.guest-chip { position: fixed; top: 12px; right: 16px; z-index: 500; display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 11px; color: #d7e7ff; font-size: 12px; border: 1px solid rgba(140,180,240,.25); border-radius: 999px; background: rgba(9,22,44,.72); backdrop-filter: blur(12px); box-shadow: 0 8px 24px rgba(0,0,0,.18); }
.guest-chip button { padding: 4px 8px; color: #102343; font-size: 11px; font-weight: 700; border: 0; border-radius: 999px; background: #9bc7ff; cursor: pointer; }
</style>
