<template>
  <div class="search-bar" :class="{ 'is-collapsed': isCollapsed }">
    <button ref="toggleRef" class="search-toggle" @click="toggleSearch" :title="t(isCollapsed ? '展开搜索' : '收起搜索')" :aria-label="t(isCollapsed ? '展开搜索' : '收起搜索')" :aria-expanded="!isCollapsed" :aria-controls="inputId">
      <svg v-if="isCollapsed" class="search-icon-search" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <svg v-else class="search-icon-collapse" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
      <span v-if="isCollapsed" class="search-label">{{ t('搜索书库') }}</span>
    </button>
    <div v-if="!isCollapsed" class="search-input-wrapper">
      <input
        :id="inputId"
        ref="inputRef"
        type="text"
        class="search-input"
        :placeholder="t('搜索书名或作者...')"
        :aria-label="t('搜索书名或作者')"
        :value="modelValue"
        @input="handleInput"
        @keydown.enter="handleEnter"
        @keydown.esc.stop.prevent="closeSearch"
      />
      <button v-if="modelValue" class="search-clear" @click="clearSearch" :title="t('清除搜索')" :aria-label="t('清除搜索')">
        <svg viewBox="0 0 24 24" fill="none">
          <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, useId } from 'vue'
import { useLocale } from '@/utils/i18n'

const props = defineProps<{
  modelValue: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'search'): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const toggleRef = ref<HTMLButtonElement | null>(null)
const inputId = useId()
const { t } = useLocale()
const isCollapsed = ref(true)

const handleInput = (e: Event) => {
  emit('update:modelValue', (e.target as HTMLInputElement).value)
}

const handleEnter = () => {
  emit('search')
}

const clearSearch = () => {
  emit('update:modelValue', '')
  inputRef.value?.focus()
}

const toggleSearch = async () => {
  if (isCollapsed.value) {
    isCollapsed.value = false
    await nextTick()
    inputRef.value?.focus()
  } else {
    isCollapsed.value = true
    emit('update:modelValue', '')
  }
}

const closeSearch = () => {
  isCollapsed.value = true
  emit('update:modelValue', '')
  toggleRef.value?.focus()
}

defineExpose({ focus: () => inputRef.value?.focus() })
</script>

<style scoped>
.search-bar { display: flex; align-items: center; gap: 0; width: 360px; max-width: 46%; min-width: 0; height: 44px; border: 1px solid var(--ws-border); border-radius: 6px; box-sizing: border-box; background: transparent; }
.search-bar.is-collapsed { width: 170px; }
.search-bar:focus-within { border-color: var(--ws-muted); }
.search-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-width: 44px; height: 42px; padding: 0 14px; border: 0; border-radius: 5px; background: transparent; color: var(--ws-muted); font: 13px var(--ui-font); cursor: pointer; }
.is-collapsed .search-toggle { justify-content: flex-start; width: 100%; }
.search-toggle:hover { color: var(--ws-text); }
.search-icon-search, .search-icon-collapse { width: 18px; height: 18px; flex-shrink: 0; }
.search-input-wrapper { display: flex; position: relative; flex: 1; min-width: 0; height: 100%; }
.search-input { box-sizing: border-box; width: 100%; min-width: 0; height: 100%; padding: 0 44px 0 2px; border: 0; background: transparent; color: var(--ws-text); font: 14px var(--ui-font); outline: none; }
.search-input::placeholder { color: var(--ws-muted); }
.search-clear { position: absolute; right: 0; width: 42px; height: 42px; border: 0; padding: 0; display: grid; place-items: center; color: var(--ws-muted); background: transparent; cursor: pointer; }
.search-clear:hover { color: var(--ws-text); }
.search-clear svg { width: 14px; height: 14px; }
.search-bar :is(input, button):focus-visible { outline-offset: 2px; }
@media (max-width: 760px) { .search-bar, .search-bar.is-collapsed { width: 100%; max-width: none; } .search-input { font-size: 16px; } }
</style>
