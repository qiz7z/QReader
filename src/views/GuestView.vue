<template>
  <main class="guest-view">
    <section class="guest-card">
      <img src="/qreader-icon-transparent.png" alt="QReader" class="guest-logo" />
      <p class="guest-eyebrow">QREADER · 本地工作区</p>
      <h1>选择一个游客</h1>
      <p class="guest-intro">每个游客拥有独立的书库、进度、笔记和阅读设置。</p>
      <div v-if="profiles.length" class="guest-list" role="list">
        <button v-for="profile in profiles" :key="profile.id" class="guest-option" :class="{ active: active?.id === profile.id }" type="button" @click="switchGuest(profile.id)">
          <span class="guest-avatar">{{ profile.name.slice(0, 1) }}</span>
          <span class="guest-option-copy"><strong>{{ profile.name }}</strong><small>{{ active?.id === profile.id ? '当前工作区' : '进入此工作区' }}</small></span>
          <span class="guest-arrow">›</span>
        </button>
      </div>
      <form class="guest-create" @submit.prevent="createNewGuest">
        <label for="guest-name">新游客名称</label>
        <div class="guest-create-row"><input id="guest-name" v-model="name" maxlength="24" placeholder="例如：我的工作区" /><button type="submit">创建并进入</button></div>
      </form>
    </section>
  </main>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { activateGuest, createGuest, getActiveGuest, getGuestProfiles, type GuestProfile } from '@/services/GuestService'

const router = useRouter()
const profiles = ref<GuestProfile[]>([])
const active = ref<GuestProfile | null>(null)
const name = ref('')
const reloadProfiles = () => { profiles.value = getGuestProfiles(); active.value = getActiveGuest() }
// The new document binds its storage to the selected guest during startup.
// Keep any outstanding writes in this document attached to its old workspace.
function enter(_profile: GuestProfile) { window.location.assign('/') }
async function switchGuest(id: string) { const profile = activateGuest(id); if (profile) await enter(profile) }
async function createNewGuest() { await enter(createGuest(name.value)) }
onMounted(() => { reloadProfiles(); if (active.value && !profiles.value.length) router.replace('/') })
</script>

<style scoped>
.guest-view { min-height: 100vh; display: grid; place-items: center; padding: 28px; color: #d9e5fa; background: radial-gradient(circle at 50% 0%, rgba(85, 130, 220, .2), transparent 42%), linear-gradient(180deg, #07101f, #101c34); }
.guest-card { width: min(520px, 100%); padding: 36px; border: 1px solid rgba(150, 185, 240, .2); border-radius: 28px; background: rgba(12, 25, 49, .84); box-shadow: 0 26px 80px rgba(0, 0, .35); backdrop-filter: blur(18px); }
.guest-logo { display: block; width: 58px; height: 58px; margin-bottom: 18px; }
.guest-eyebrow { margin: 0 0 8px; color: #86b5f5; font-size: 11px; letter-spacing: .18em; }
h1 { margin: 0; font-size: 30px; } .guest-intro { margin: 10px 0 24px; color: #9eb2d2; line-height: 1.7; }
.guest-list { display: grid; gap: 10px; margin-bottom: 28px; } .guest-option { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 14px; color: inherit; text-align: left; border: 1px solid rgba(150, 185, 240, .14); border-radius: 15px; background: rgba(255,255,255,.04); cursor: pointer; transition: .2s ease; }
.guest-option:hover, .guest-option.active { border-color: rgba(125,178,246,.55); background: rgba(74,131,222,.18); transform: translateY(-1px); } .guest-avatar { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 12px; color: #102343; font-weight: 800; background: linear-gradient(135deg,#a8d0ff,#5d9bf2); }
.guest-option-copy { display: grid; gap: 2px; flex: 1; } .guest-option-copy small { color: #91a9cc; } .guest-arrow { font-size: 26px; color: #8db6ef; }
.guest-create { display: grid; gap: 9px; } .guest-create label { color: #a8bddd; font-size: 13px; } .guest-create-row { display: flex; gap: 8px; }
.guest-create input { min-width: 0; flex: 1; padding: 11px 13px; color: #e7f0ff; border: 1px solid rgba(150,185,240,.2); border-radius: 12px; outline: none; background: rgba(0,0,0,.18); }
.guest-create button { padding: 0 16px; color: #102343; font-weight: 700; border: 0; border-radius: 12px; background: #8fc1ff; cursor: pointer; }
@media (max-width: 520px) { .guest-card { padding: 26px 20px; } .guest-create-row { flex-direction: column; } .guest-create button { min-height: 42px; } }
</style>
