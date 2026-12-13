<template>
  <main class="guest-view workspace-page">
    <header class="guest-masthead">
      <div class="guest-brand"><img src="/qreader-icon-transparent.png" alt="" />QReader</div>
      <div class="guest-masthead-actions"><span>{{ t('PERSONAL READING SPACE') }}</span><button class="language-toggle" type="button" @click="toggleLocale" :aria-label="t(locale === 'zh' ? '切换为 English' : '切换为简体中文')">{{ locale === 'zh' ? 'EN' : '中文' }}</button></div>
    </header>
    <section class="guest-card workspace-content">
      <div class="guest-card-inner">
        <p class="workspace-eyebrow">LOCAL PROFILES</p>
        <h1>{{ t('选择你的阅读空间') }}</h1>
        <p class="guest-intro">{{ t('每个空间分别保存书库、阅读进度、笔记与偏好设置。') }}</p>
        <div v-if="profiles.length" class="guest-list" role="list">
          <button v-for="profile in profiles" :key="profile.id" class="guest-option" :class="{ active: active?.id === profile.id }" :disabled="switching" type="button" @click="switchGuest(profile.id)">
            <span class="guest-avatar">{{ profile.name.slice(0, 1) }}</span>
            <span class="guest-option-copy"><strong>{{ profile.name }}</strong><small>{{ t(active?.id === profile.id ? '当前工作区' : '进入此工作区') }}</small></span>
            <span class="guest-arrow">{{ t('进入') }} <span aria-hidden="true">→</span></span>
          </button>
        </div>
        <form class="guest-create" @submit.prevent="createNewGuest">
          <label for="guest-name">{{ t('新建阅读空间') }}</label>
          <div class="guest-create-row"><input id="guest-name" v-model="name" maxlength="24" :placeholder="t('输入一个容易辨认的名称')" /><button type="submit" :disabled="switching" :aria-label="t('创建并进入')">{{ switching ? t('正在保存…') : t('创建空间') }} <span aria-hidden="true">→</span></button></div>
          <p v-if="switchError" class="guest-switch-error" role="alert">{{ switchError }}</p>
        </form>
      </div>
    </section>
    <footer class="guest-footer workspace-content">{{ t('书籍与阅读记录只保存在当前设备上。') }}</footer>
  </main>
</template>>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { activateGuest, createGuest, getActiveGuest, getGuestProfiles, type GuestProfile } from '@/services/GuestService'
import { flushAnnotationWrites } from '@/utils/annotationStorage'
import { useLocale } from '@/utils/i18n'

const router = useRouter()
const profiles = ref<GuestProfile[]>([])
const active = ref<GuestProfile | null>(null)
const name = ref('')
const switching = ref(false)
const switchError = ref('')
const { t, locale, toggleLocale } = useLocale()
const annotationSwitchError = () => t('PDF 标注还没有保存成功。请先回到原阅读空间重试保存，再切换。')
const reloadProfiles = () => { profiles.value = getGuestProfiles(); active.value = getActiveGuest() }
// The new document binds its storage to the selected guest during startup.
// Keep any outstanding writes in this document attached to its old workspace.
async function enter(_profile: GuestProfile) {
  switching.value = true
  switchError.value = ''
  try {
    await flushAnnotationWrites()
    window.location.assign('/')
  } catch {
    switching.value = false
    switchError.value = annotationSwitchError()
  }
}
async function switchGuest(id: string) {
  if (switching.value) return
  try { await flushAnnotationWrites() }
  catch { switchError.value = annotationSwitchError(); return }
  const profile = activateGuest(id)
  if (profile) await enter(profile)
}
async function createNewGuest() {
  if (switching.value) return
  try { await flushAnnotationWrites() }
  catch { switchError.value = annotationSwitchError(); return }
  await enter(createGuest(name.value))
}
onMounted(() => { reloadProfiles(); if (active.value && !profiles.value.length) router.replace('/') })
</script>

<style scoped>
.guest-view { box-sizing: border-box; min-height: 100dvh; display: flex; flex-direction: column; padding-inline: var(--workspace-gutter); color: var(--ws-text); }
.guest-masthead { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 20px; width: 100%; max-width: 1440px; min-height: 88px; margin: 0 auto; border-bottom: 1px solid var(--ws-border); color: var(--ws-muted); font-size: 11px; letter-spacing: .14em; }
.guest-masthead-actions { display: flex; align-items: center; gap: 14px; }
.language-toggle { min-width: 44px; min-height: 36px; padding: 0 9px; border: 1px solid var(--ws-border); border-radius: 5px; background: transparent; color: var(--ws-text); font: 12px var(--ui-font); cursor: pointer; }
.guest-brand { display: inline-flex; align-items: center; gap: 10px; color: var(--ws-text); text-decoration: none; font-size: 21px; font-weight: 650; letter-spacing: -.04em; }
.guest-brand img { width: 34px; height: 34px; object-fit: contain; }
.guest-card { display: flex; flex: 1; align-items: center; justify-content: center; padding-block: 64px; }
.guest-card-inner { width: min(620px, 100%); padding: clamp(24px, 5vw, 48px); border: 1px solid var(--ws-border); border-radius: 9px; background: var(--ws-panel); }
.guest-card h1 { margin: 0; font-size: clamp(30px, 5vw, 40px); font-weight: 500; letter-spacing: -.04em; }
.guest-intro { margin: 14px 0 32px; color: var(--ws-muted); font-size: 14px; line-height: 1.8; }
.guest-switch-error { margin: 12px 0 0; color: #ffaaa5; font-size: 13px; line-height: 1.6; }
.guest-list { display: grid; gap: 10px; margin-bottom: 32px; }
.guest-option { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 72px; padding: 12px 16px; border: 1px solid var(--ws-border); border-radius: 7px; background: #111b29; color: var(--ws-text); text-align: left; cursor: pointer; transition: border-color 160ms, background 160ms; }
.guest-option:hover, .guest-option.active { border-color: #738296; background: #1d2b3b; }
.guest-avatar { display: grid; place-items: center; width: 38px; height: 38px; flex-shrink: 0; border: 1px solid #435267; border-radius: 50%; color: var(--ws-accent); font-size: 14px; }
.guest-option-copy { display: grid; gap: 4px; flex: 1; min-width: 0; }
.guest-option-copy strong { font-size: 14px; font-weight: 550; }
.guest-option-copy small { color: var(--ws-muted); font-size: 12px; }
.guest-arrow { color: var(--ws-muted); font-size: 12px; }
.guest-arrow span { margin-left: 8px; color: var(--ws-accent); }
.guest-create { display: grid; gap: 12px; }
.guest-create label { color: var(--ws-text); font-size: 13px; font-weight: 550; }
.guest-create-row { display: flex; gap: 10px; }
.guest-create input { box-sizing: border-box; min-width: 0; min-height: 48px; flex: 1; padding: 12px 14px; border: 1px solid #405064; border-radius: 6px; outline: none; background: #101a28; color: var(--ws-text); font: 14px var(--ui-font); }
.guest-create input::placeholder { color: #9eabba; }
.guest-create button { min-height: 48px; padding: 10px 18px; border: 1px solid transparent; border-radius: 6px; background: #e4eaf2; color: #122033; font: 500 13px var(--ui-font); cursor: pointer; }
.guest-create button:hover { background: #fff; }
.guest-footer { width: 100%; min-height: 56px; display: flex; align-items: center; border-top: 1px solid var(--ws-border); color: var(--ws-muted); font-size: 11px; }
@media (max-width: 520px) { .guest-masthead { min-height: 72px; } .guest-masthead > span { font-size: 9px; } .guest-card { padding-block: 32px; } .guest-card-inner { padding: 24px 20px; } .guest-create-row { flex-direction: column; } .guest-create button { width: 100%; } }
</style>
