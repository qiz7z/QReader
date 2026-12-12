<template>
  <div class="home-view workspace-page">
    <WorkspaceHeader />
    <main class="workspace-content">
      <section class="home-hero" aria-labelledby="home-title">
        <div class="hero-copy">
          <p class="workspace-eyebrow">YOUR PERSONAL READING SPACE</p>
          <h1 v-if="locale === 'zh'" id="home-title">把时间，<br />留给<span>阅读。</span></h1>
          <h1 v-else id="home-title">Make time<br />for <span>reading.</span></h1>
          <p class="hero-description">{{ t('收藏值得读的书，留住值得记的句子。') }}<br class="desktop-break" />{{ t('在自己的节奏里，读完下一页。') }}</p>
          <div class="hero-actions">
            <button class="cta-button workspace-action" :aria-label="t('进入我的书架')" @click="router.push('/library')">
              {{ t('进入我的书库') }}
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6" /></svg>
            </button>
            <span class="local-note"><i aria-hidden="true"></i>{{ t('本地存储，自在阅读') }}</span>
          </div>
        </div>
        <div class="reading-composition" aria-hidden="true">
          <div class="composition-orbit"></div>
          <div class="composition-rule"><span>{{ t('慢下来，读进去。') }}</span><i></i></div>
          <div class="art-book art-book-back"><span>QREADER</span></div>
          <div class="art-book art-book-front">
            <div class="book-edition">THE READING COLLECTION</div>
            <div v-if="locale === 'zh'" class="book-art-title">阅读<br />自有<br />回响。</div>
            <div v-else class="book-art-title book-art-title-en">Read<br />at your<br />own pace.</div>
            <div class="book-art-rule"></div>
          <div class="book-art-imprint">QReader <span>{{ t('私人阅读空间') }}</span></div>
          </div>
          <div class="composition-caption"><span>{{ t('一方书库，一段自己的时间。') }}</span><span>01 — ∞</span></div>
        </div>
      </section>
      <section class="home-features" :aria-label="t('阅读体验')">
        <article class="feature">
          <span class="feature-number">01</span>
          <div><h2>{{ t('好书，各有其形。') }}</h2><p>{{ t('TXT、EPUB、PDF、MOBI、DOCX、Markdown，收进同一座书库。') }}</p></div>
        </article>
        <article class="feature">
          <span class="feature-number">02</span>
          <div><h2>{{ t('读过的，都有迹可循。') }}</h2><p>{{ t('从上次停下的地方继续，用书签和笔记留下自己的思考。') }}</p></div>
        </article>
        <article class="feature">
          <span class="feature-number">03</span>
          <div><h2>{{ t('换个方式，继续阅读。') }}</h2><p>{{ t('滚动、翻页，或是听一段文字。让阅读适应当下的你。') }}</p></div>
        </article>
      </section>
      <footer class="home-footer"><span>{{ t('QReader · 为专注而设计') }}</span><span>{{ t('书籍与阅读记录，保存在你的设备上') }}</span></footer>
    </main>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import WorkspaceHeader from '@/components/WorkspaceHeader.vue'
import { useLocale } from '@/utils/i18n'
const router = useRouter()
const { t, locale } = useLocale()
</script>

<style scoped>
.home-hero { display: grid; grid-template-columns: 1.15fr 1fr; align-items: center; gap: 48px; min-height: 580px; padding-block: 52px 64px; }
.hero-copy { padding-block: 24px; }
.hero-copy h1 { font-family: var(--editorial-font); font-size: clamp(48px, 5.3vw, 76px); line-height: 1.28; font-weight: 500; letter-spacing: -.045em; margin: 26px 0; }
.hero-copy h1 span { color: var(--ws-accent); }
.hero-description { color: var(--ws-muted); font-size: 16px; line-height: 2; margin: 0; }
.hero-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 24px; margin-top: 36px; }
.cta-button { min-height: 52px; padding-inline: 26px; font-size: 15px; }
.cta-button svg { margin-left: 20px; }
.local-note { color: var(--ws-muted); font-size: 12px; display: inline-flex; align-items: center; gap: 8px; }
.local-note i { width: 5px; height: 5px; background: #a4bcb0; border-radius: 50%; }
.reading-composition { position: relative; height: 464px; min-width: 0; }
.composition-orbit { position: absolute; width: 360px; height: 360px; border: 1px solid #293543; border-radius: 50%; top: 48px; left: calc(50% - 180px); }
.composition-orbit::after { content: ''; position: absolute; inset: -36px; border: 1px solid #202d3d; border-radius: 50%; }
.art-book { position: absolute; box-sizing: border-box; width: 250px; height: 348px; border-radius: 2px 9px 9px 2px; box-shadow: 12px 24px 48px #03091266, inset 7px 0 9px #ffffff0a; }
.art-book::before { content: ''; position: absolute; top: 0; bottom: 0; left: 12px; width: 2px; background: #00000020; box-shadow: 2px 0 2px #ffffff0b; }
.art-book-back { background: #314a51; transform: rotate(-13deg); left: calc(50% - 136px); top: 70px; }
.art-book-back span { position: absolute; bottom: 27px; left: 30px; color: #bcc7bb; font-size: 10px; letter-spacing: .2em; }
.art-book-front { background: #d8c7a6; color: #293b3c; transform: rotate(8deg); left: calc(50% - 102px); top: 52px; padding: 32px 30px 24px 36px; }
.book-edition { font-size: 8px; letter-spacing: .13em; color: #495953; }
.book-art-title { font: 500 45px/1.28 var(--editorial-font); letter-spacing: .08em; margin-top: 28px; }
.book-art-rule { height: 1px; width: 38px; background: #6d7b66; margin-top: 24px; }
.book-art-imprint { display: flex; align-items: center; justify-content: space-between; margin-top: 20px; font-size: 12px; font-family: Georgia, serif; }
.book-art-imprint span { font-size: 8px; font-family: var(--ui-font); letter-spacing: .05em; }
.composition-rule { position: absolute; top: 8px; right: 0; display: flex; align-items: center; gap: 12px; color: var(--ws-muted); font-size: 10px; letter-spacing: .16em; }
.composition-rule i { width: 40px; height: 1px; background: var(--ws-border); }
.composition-caption { position: absolute; bottom: 0; left: 30px; right: 0; display: flex; justify-content: space-between; gap: 16px; color: var(--ws-muted); font-size: 11px; letter-spacing: .06em; }
.home-features { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-top: 1px solid var(--ws-border); border-bottom: 1px solid var(--ws-border); padding-block: 32px; gap: 40px; }
.feature { display: flex; align-items: baseline; gap: 18px; }
.feature-number { font-size: 11px; color: var(--ws-accent); font-variant-numeric: tabular-nums; }
.feature h2 { margin: 0 0 10px; font-size: 16px; font-weight: 500; }
.feature p { margin: 0; color: var(--ws-muted); font-size: 13px; line-height: 1.9; max-width: 280px; }
.home-footer { display: flex; justify-content: space-between; gap: 20px; padding-block: 24px 32px; color: var(--ws-muted); font-size: 11px; }
@media (min-width: 1600px) { .home-hero { min-height: 640px; } }
@media (max-width: 1000px) { .home-hero { gap: 20px; min-height: 520px; } .hero-actions { gap: 16px; } .art-book { width: 210px; height: 310px; } .book-art-title { font-size: 38px; } .reading-composition { height: 430px; } .book-art-rule { margin-top: 18px; } .book-art-imprint { gap: 8px; } .home-features { gap: 24px; } }
@media (max-width: 760px) { .home-hero { grid-template-columns: 1fr; gap: 0; padding-block: 36px; min-height: 0; } .hero-copy h1 { font-size: clamp(46px, 9vw, 64px); } .hero-description { font-size: 15px; } .reading-composition { height: 370px; width: min(430px, 100%); margin: 32px auto 0; } .art-book-front { top: 26px; } .art-book-back { top: 40px; } .composition-orbit { width: 280px; height: 280px; left: calc(50% - 140px); top: 30px; } .composition-orbit::after { inset: -20px; } .composition-rule { display: none; } .composition-caption { left: 0; font-size: 10px; } .home-features { grid-template-columns: 1fr; gap: 28px; padding-block: 28px; } .feature p { max-width: none; } .home-footer { flex-direction: column; gap: 8px; } }
@media (max-width: 380px) { .hero-copy h1 { font-size: 46px; } .desktop-break { display: none; } .hero-actions { gap: 18px; } .art-book-front { left: calc(50% - 90px); } .art-book-back { left: calc(50% - 112px); } .reading-composition { margin-top: 24px; } }
</style>
