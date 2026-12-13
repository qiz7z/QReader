<template>
  <div class="settings-view workspace-page">
    <WorkspaceHeader />
    <main class="settings-content workspace-content">
      <header class="settings-heading">
        <p class="workspace-eyebrow">PREFERENCES &amp; DATA</p>
        <h1>{{ t('设置') }}</h1>
        <p>{{ t('让阅读体验贴近你的习惯，并管理本地保存的数据。') }}</p>
      </header>
      <!-- 阅读设置卡片 -->
      <section class="settings-card preferences-card">
        <div class="card-header">
          <svg class="card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path>
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>
          </svg>
          <h2>{{ t('阅读设置') }}</h2>
        </div>
        <div class="card-body">
          <div class="setting-item">
            <label for="default-font-size">{{ t('默认字体大小') }}</label>
            <select id="default-font-size" v-model="settings.fontSize" :disabled="!settingsReady" @change="saveSettings">
              <option v-for="size in 5" :key="size" :value="size">
                {{ t('{count} 档', { count: size }) }}
              </option>
            </select>
          </div>
          <div class="setting-item">
            <label for="default-font-weight">{{ t('默认字体粗细') }}</label>
            <select id="default-font-weight" v-model="settings.fontWeight" :disabled="!settingsReady" @change="saveSettings">
              <option v-for="weight in 5" :key="weight" :value="weight">
                {{ t('{count} 档', { count: weight }) }}
              </option>
            </select>
          </div>
          <p class="settings-feedback" role="status">{{ t(settingsFeedback) }}</p>
          <div class="setting-item">
            <label for="interface-language">{{ t('界面语言') }}</label>
            <select id="interface-language" :value="locale" @change="setLocale(($event.target as HTMLSelectElement).value as 'zh' | 'en')">
              <option value="zh">{{ t('简体中文') }}</option>
              <option value="en">English</option>
            </select>
          </div>
        </div>
      </section>

      <!-- 数据管理卡片 -->
      <section class="settings-card backup-card">
        <div class="card-header">
          <svg class="card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <ellipse cx="12" cy="5" rx="9" ry="3"></ellipse>
            <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"></path>
            <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"></path>
          </svg>
          <h2>{{ t('数据管理') }}</h2>
        </div>
        <div class="card-body">
          <div class="setting-item-vertical">
            <div class="setting-info">
              <label>{{ t('导出所有数据') }}</label>
              <p class="setting-desc">{{ t('将书籍、书签、笔记和进度保存为备份文件，大书库会分批处理') }}</p>
            </div>
            <button class="btn btn-primary" :disabled="backupBusy" @click="handleExportData">
              <svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="7 10 12 15 17 10"></polyline>
                <line x1="12" y1="15" x2="12" y2="3"></line>
              </svg>
              {{ backupBusy && backupProgress?.phase === 'exporting' ? t('正在导出…') : t('导出数据') }}
            </button>
          </div>
          <div class="setting-item-vertical">
            <div class="setting-info">
              <label>{{ t('导入数据') }}</label>
              <p class="setting-desc">{{ t('导入备份文件或旧版 JSON，校验后合并现有数据') }}</p>
            </div>
            <input
              type="file"
              ref="fileInputRef"
              accept=".qreader,.json,application/json,application/x-qreader-backup"
              @change="handleImportData"
              style="display: none"
            />
            <button class="btn btn-secondary" :disabled="backupBusy" @click="triggerFileInput">
              <svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
              {{ backupBusy && backupProgress?.phase !== 'exporting' ? t('正在导入…') : t('导入数据') }}
            </button>
          </div>
          <div v-if="backupProgress" class="backup-feedback" :aria-busy="backupBusy">
            <p role="status">{{ backupLabel }}</p>
            <progress :value="backupProgress.total ? backupProgress.done : undefined" :max="backupProgress.total || 1" :aria-label="t('备份处理进度')"></progress>
          </div>
          <div class="setting-item-vertical">
            <div class="setting-info">
              <label>{{ t('存储方式') }}</label>
              <p class="setting-desc">
                {{ t(isOPFS ? 'OPFS - 更可靠、更安全的本地存储方案' : 'IndexedDB - 浏览器兼容模式') }}
              </p>
            </div>
            <span class="storage-badge" :class="isOPFS ? 'badge-opfs' : 'badge-idb'">
              <svg class="badge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
              {{ isOPFS ? 'OPFS' : 'IndexedDB' }}
            </span>
          </div>
        </div>
      </section>

      <!-- 危险操作卡片 -->
      <section class="settings-card card-danger">
        <div class="card-header">
          <svg class="card-icon icon-danger" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
            <line x1="12" y1="9" x2="12" y2="13"></line>
            <line x1="12" y1="17" x2="12.01" y2="17"></line>
          </svg>
          <h2 class="h2-danger">{{ t('危险操作') }}</h2>
        </div>
        <div class="card-body">
          <div class="setting-item-vertical">
            <div class="setting-info">
              <label>{{ t('清除当前游客数据') }}</label>
              <p class="setting-desc danger-text">{{ t('此操作将删除当前游客的书籍、书签、笔记和进度数据，且不可撤销') }}</p>
            </div>
            <button class="btn btn-danger" :disabled="backupBusy" @click="handleClearAllData">
              <svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              {{ t('清除当前游客数据') }}
            </button>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { StorageService } from '@/services/StorageService'
import { DEFAULT_SETTINGS } from '@/utils/settings'
import type { ReaderSettings } from '@/types'
import { flushAnnotationWrites } from '@/utils/annotationStorage'
import type { BackupProgress } from '@/services/backupArchive'
import WorkspaceHeader from '@/components/WorkspaceHeader.vue'
import { useReaderStore } from '@/stores/reader'
import { useLocale } from '@/utils/i18n'

const readerStore = useReaderStore()
const { t, locale, setLocale } = useLocale()
const settings = ref<ReaderSettings>({ ...DEFAULT_SETTINGS })
const settingsReady = ref(false)
const settingsFeedback = ref('正在加载阅读设置…')
const isOPFS = ref(false)
const backupBusy = ref(false)
const backupProgress = ref<BackupProgress | null>(null)
const backupLabel = computed(() => {
  const p = backupProgress.value
  if (!p) return ''
  if (p.phase === 'checking') return t('正在校验备份{percent}', { percent: p.total ? ` · ${Math.floor(p.done / p.total * 100)}%` : '' })
  return t('{phase} · 已处理 {done}{total} 项', { phase: t(p.phase === 'exporting' ? '正在导出' : '正在恢复'), done: p.done, total: p.total ? ` / ${p.total}` : '' })
})
const reportBackup = (progress: BackupProgress) => { backupProgress.value = progress }
const fileInputRef = ref<HTMLInputElement | null>(null)

const triggerFileInput = () => {
  fileInputRef.value?.click()
}

const saveSettings = async () => {
  settingsFeedback.value = '正在保存…'
  try {
    await StorageService.saveSettings(settings.value)
    readerStore.setFontSize(settings.value.fontSize)
    readerStore.setFontWeight(settings.value.fontWeight)
    settingsFeedback.value = '阅读设置已保存'
  } catch { settingsFeedback.value = '保存失败，请重新选择后重试。' }
}

const handleExportData = async () => {
  if (backupBusy.value) return
  backupBusy.value = true
  backupProgress.value = { phase: 'exporting', done: 0, total: 0 }
  try {
    await flushAnnotationWrites()
    const blob = await StorageService.exportBackup(reportBackup)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `qreader-backup-${new Date().toISOString().split('T')[0]}.qreader`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    alert(t('数据导出成功！'))
  } catch (error) {
    console.error('Export failed:', error)
    alert(t('导出失败：{error}', { error: (error as Error).message }))
  } finally { backupBusy.value = false; backupProgress.value = null }
}

const handleImportData = async (event: Event) => {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  if (backupBusy.value) return
  backupBusy.value = true
  backupProgress.value = { phase: 'checking', done: 0, total: file.size }

  try {
    await StorageService.importBackup(file, reportBackup)
    alert(t('数据导入成功！请刷新页面。'))
    window.location.reload()
  } catch (error) {
    console.error('Import failed:', error)
    alert(t('导入失败：{error}', { error: (error as Error).message }))
  } finally { backupBusy.value = false; backupProgress.value = null }
  target.value = ''
}

const handleClearAllData = async () => {
  if (confirm(t('确定要清除当前游客的所有数据吗？此操作不可撤销。'))) {
    await StorageService.clearAllData()
    readerStore.resetSettings()
    settings.value = { ...DEFAULT_SETTINGS }
    alert(t('当前游客的数据已清除'))
    window.location.reload()
  }
}

onMounted(async () => {
  try {
    const saved = await StorageService.getSettings()
    isOPFS.value = StorageService.isOPFS()
    if (saved) settings.value = { ...DEFAULT_SETTINGS, ...saved }
    settings.value.fontSize = readerStore.fontSize
    settings.value.fontWeight = readerStore.fontWeight
    settingsReady.value = true
    settingsFeedback.value = ''
  } catch { settingsFeedback.value = '阅读设置加载失败，请刷新页面重试。' }
})
</script>

<style scoped>
.settings-view { --workspace-gutter: clamp(22px, 6vw, 84px); }
.settings-content { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); align-content: start; gap: 24px; padding-block: 64px 72px; }
.settings-heading { grid-column: 1 / -1; padding-bottom: 14px; }
.settings-heading .workspace-eyebrow { margin-bottom: 14px; }
.settings-heading h1 { margin: 0; font: 500 42px/1.2 var(--ui-font); letter-spacing: -.04em; color: var(--ws-text); }
.settings-heading > p:last-child { margin: 14px 0 0; font-size: 14px; line-height: 1.7; color: var(--ws-muted); }
.settings-card { min-width: 0; align-self: start; overflow: hidden; border: 1px solid var(--ws-border); border-radius: 9px; background: var(--ws-panel); color: var(--ws-text); }
.card-header { display: flex; align-items: center; gap: 12px; min-height: 66px; padding: 0 24px; border-bottom: 1px solid var(--ws-border); }
.card-icon { width: 19px; height: 19px; flex-shrink: 0; color: var(--ws-accent); }
.icon-danger, .h2-danger { color: #f1aaaa !important; }
.card-header h2 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: .01em; color: var(--ws-text); }
.card-body { padding: 8px 24px 20px; }
.setting-item { display: flex; align-items: center; justify-content: space-between; gap: 18px; min-height: 76px; padding: 14px 0; border-bottom: 1px solid var(--ws-border); }
.setting-item:last-child { border-bottom: 0; }
.setting-item label, .setting-info label { color: var(--ws-text); font-size: 13px; font-weight: 500; }
.setting-item select { min-width: 110px; min-height: 44px; padding: 8px 34px 8px 12px; border: 1px solid #425065; border-radius: 6px; background: #101a28; color: var(--ws-text); font: 13px var(--ui-font); cursor: pointer; }
.setting-item select:hover { border-color: #718096; }
.setting-info { flex: 1; min-width: 0; }
.setting-info label { display: block; margin-bottom: 7px; }
.setting-desc { margin: 0; color: #b3bdca; font-size: 12px; line-height: 1.7; }
.danger-text { color: #e1aaaa; }
.setting-item-vertical { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 20px 0; border-bottom: 1px solid var(--ws-border); }
.setting-item-vertical:last-of-type { border-bottom: 0; }
.btn { box-sizing: border-box; min-height: 44px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; gap: 9px; padding: 10px 16px; border: 1px solid transparent; border-radius: 6px; font: 500 12px var(--ui-font); cursor: pointer; transition: background 150ms, border-color 150ms; }
.btn-icon { width: 16px; height: 16px; flex-shrink: 0; }
.btn-primary { color: #101927; background: #e3e9ef; }
.btn-primary:hover:not(:disabled) { background: white; }
.btn-secondary { color: #e2eaf3; background: #293a4e; border-color: #3b4b60; }
.btn-secondary:hover:not(:disabled) { background: #344860; }
.btn-danger { color: #f0bcbc; background: transparent; border-color: #74464e; }
.btn-danger:hover:not(:disabled) { background: #382a32; border-color: #bc6868; color: #ffd5d5; }
button:disabled { opacity: .42; cursor: default; }
.backup-feedback { width: 100%; padding: 14px 16px; border: 1px solid var(--ws-border); border-radius: 6px; color: var(--ws-muted); font-size: 12px; background: #111b29; }
.backup-feedback p { margin: 0 0 10px; line-height: 1.6; }
.backup-feedback progress { width: 100%; height: 6px; accent-color: var(--ws-accent); }
.storage-badge { box-sizing: border-box; display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 7px 10px; border: 1px solid #3e4a57; border-radius: 6px; color: #dce5ef; background: #1b2938; font-size: 11px; white-space: nowrap; }
.badge-icon { width: 14px; height: 14px; color: #bacdaf; }
.badge-opfs, .badge-idb { color: #dce5ef; border-color: #3e4a57; background: #1b2938; }
.settings-feedback { grid-column: 1 / -1; min-height: 18px; margin: -8px 0 0; color: var(--ws-muted); font-size: 12px; }
.settings-card.card-danger { grid-column: 1 / -1; background: #211f27; border-color: #51404a; }
.card-danger .card-body { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
@media (max-width: 760px) { .settings-content { grid-template-columns: 1fr; gap: 18px; padding-block: 42px 52px; } .settings-heading { grid-column: 1; } .settings-heading h1 { font-size: 36px; } .settings-card.card-danger { grid-column: 1; } }
@media (max-width: 520px) { .settings-content { gap: 16px; } .settings-heading { padding-bottom: 8px; } .card-header { min-height: 60px; padding-inline: 18px; } .card-body { padding: 4px 18px 16px; } .setting-item-vertical { align-items: flex-start; flex-direction: column; gap: 12px; } .setting-item-vertical .btn { width: 100%; } .card-danger .card-body { align-items: stretch; flex-direction: column; gap: 18px; } .setting-item { gap: 10px; } }
</style>
