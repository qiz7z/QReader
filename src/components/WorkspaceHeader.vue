<template>
  <header class="workspace-header">
      <RouterLink to="/" class="workspace-brand brand-identity" :aria-label="t('QReader 首页')">
      <img src="/qreader-icon-transparent.png" alt="" width="34" height="34" />
      <span>QReader</span>
    </RouterLink>
    <nav class="workspace-nav" :aria-label="t('主导航')">
      <RouterLink to="/library" :aria-current="route.name === 'library' ? 'page' : undefined">{{ t('书库') }}</RouterLink>
      <RouterLink to="/settings" :aria-current="route.name === 'settings' ? 'page' : undefined">{{ t('设置') }}</RouterLink>
    </nav>
    <button class="language-toggle" type="button" @click="toggleLocale" :aria-label="t(locale === 'zh' ? '切换为 English' : '切换为简体中文')">{{ locale === 'zh' ? 'EN' : '中文' }}</button>
    <div v-if="guest" class="workspace-profile guest-chip">
      <span class="profile-avatar" aria-hidden="true">{{ guest.name.slice(0, 1) }}</span>
      <span class="profile-name" :title="guest.name">{{ guest.name }}</span>
      <RouterLink to="/guest" :aria-label="t('切换游客')" :title="t('切换游客')">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m8 10 4 4 4-4" /></svg>
      </RouterLink>
    </div>
  </header>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router'
import { getActiveGuest } from '@/services/GuestService'
import { useLocale } from '@/utils/i18n'
const route = useRoute()
const guest = getActiveGuest()
const { t, locale, toggleLocale } = useLocale()
</script>

<style scoped>
.workspace-header { box-sizing: border-box; width: 100%; max-width: 1440px; margin: 0 auto; padding: 0 var(--workspace-gutter); min-height: 88px; display: flex; align-items: center; gap: 52px; border-bottom: 1px solid var(--ws-border, var(--qr-border)); font-family: var(--ui-font); color: var(--ws-text, var(--qr-text-primary)); }
.workspace-brand { display: inline-flex; align-items: center; gap: 11px; color: inherit; text-decoration: none; flex-shrink: 0; }
.workspace-brand span { font-size: 22px; font-weight: 650; letter-spacing: -.7px; }
.workspace-brand img { object-fit: contain; }
.workspace-nav { align-self: stretch; display: flex; gap: 32px; align-items: stretch; }
.workspace-nav a { display: inline-flex; align-items: center; min-height: 44px; border-bottom: 2px solid transparent; margin-bottom: -1px; color: var(--ws-muted, var(--qr-text-secondary)); text-decoration: none; font-size: 14px; }
.workspace-nav a:hover, .workspace-nav a[aria-current] { color: var(--ws-text, var(--qr-text-primary)); }
.workspace-nav a[aria-current] { border-color: var(--ws-accent, var(--qr-primary)); }
.workspace-profile { display: flex; align-items: center; gap: 10px; margin-left: auto; min-width: 0; }
.profile-avatar { display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border: 1px solid var(--ws-border, var(--qr-border)); border-radius: 50%; color: var(--ws-accent, var(--qr-text-primary)); font-size: 12px; background: var(--ws-panel, var(--qr-surface-muted)); }
.profile-name { max-width: 170px; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13px; color: var(--ws-muted, var(--qr-text-secondary)); }
.workspace-profile a { display: grid; place-items: center; min-width: 32px; min-height: 44px; color: inherit; border-radius: 6px; }
.workspace-profile a:hover { background: var(--ws-panel, var(--qr-surface-muted)); }
.language-toggle { min-width: 44px; min-height: 36px; padding: 0 9px; border: 1px solid var(--ws-border); border-radius: 5px; background: transparent; color: var(--ws-text); font: 12px var(--ui-font); cursor: pointer; }
.language-toggle:hover { border-color: var(--ws-accent); color: var(--ws-accent); }
@media (max-width: 700px) { .workspace-header { min-height: 76px; gap: 24px; } .workspace-nav { gap: 20px; } .profile-name { display: none; } }
@media (max-width: 380px) { .workspace-header { gap: 18px; } .workspace-brand { gap: 5px; } .workspace-brand span { font-size: 19px; } .workspace-brand img { width: 28px; height: 28px; } .workspace-nav { gap: 18px; } .workspace-profile { gap: 0; } .profile-avatar { display: none; } }
</style>
