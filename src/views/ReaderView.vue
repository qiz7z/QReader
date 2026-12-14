<template>
  <div class="reader-view" :class="themeClass">
    <div class="reader-body" ref="bodyRef">
      <!-- 左侧目录（仅展开时显示，作为叠加层） -->
      <aside class="reader-sidebar" v-show="!uiHidden && showTocPanel" :style="{ width: sidebarWidth + 'px' }">
        <div class="sidebar-expanded">
          <div class="sidebar-header">
            <h3>{{ t('目录') }}</h3>
            <button @click="showTocPanel = false" :title="t('收起')" class="collapse-btn side-btn">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="15 18 9 12 15 6"></polyline>
              </svg>
            </button>
          </div>
          <div class="sidebar-content" :style="{ ...getFontWeightStyle(readerStore.fontWeight), fontFamily: fonts[readerStore.fontFamily]?.css || fonts[0].css }">
            <button v-if="book?.content?.length" v-for="(ch, idx) in book.content" :key="ch.id || idx" type="button" class="toc-item" :class="{ active: currentChapter === idx }" :aria-current="currentChapter === idx ? 'location' : undefined" @click="onTocClick(idx)">
              <svg class="toc-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="3" y1="7" x2="18" y2="7"></line>
                <line x1="7" y1="14" x2="18" y2="14"></line>
                <line x1="7" y1="20" x2="12" y2="20"></line>
              </svg>
              <span class="toc-title">{{ ch.title || `第 ${idx + 1} 章` }}</span>
            </button>
            <div v-else class="empty-text">{{ t('暂无目录') }}</div>
          </div>
        </div>
      </aside>

      <!-- 拖拽条 -->
      <div v-if="showTocPanel" class="resize-bar" @mousedown="startResize"></div>

  <!-- 主阅读区 -->
  <main class="reader-main" :class="{ 'page-mode': readerStore.readerMode === 'page' && pageModeAvailable }" ref="mainRef" @click="handleMainClick" @scroll.passive="schedulePositionSave">
    <div v-if="bookLoading || bookError" class="reader-feedback" :aria-busy="bookLoading">
      <p v-if="bookLoading" role="status">{{ t('正在打开书籍…') }}</p>
      <template v-else>
        <p role="alert">{{ t(bookError) }}</p>
        <div class="reader-feedback-actions">
          <button type="button" @click.stop="loadBook(bookId)">{{ t('重试') }}</button>
          <button type="button" @click.stop="goToLibrary">{{ t('返回书架') }}</button>
        </div>
      </template>
    </div>
    <PdfReader
      ref="pdfReaderRef"
      v-if="book && bookFormat === 'pdf' && !bookLoading"
      :raw-file="rawFile"
      :theme="readerStore.theme"
      :scale="pdfScale"
      :current-page="currentChapter"
      :annotation-mode="annotationMode"
      :annotations="pdfAnnotations"
      :pen-color="highlighterMode ? highlighterColor : penColor"
      :pen-width="penWidth"
      :eraser-mode="eraserMode"
      :highlighter-mode="highlighterMode"
      :highlighter-width="highlighterWidth"
      @annotations-change="handlePdfAnnotationsChange"
      @erase-annotations="handleEraseAnnotations"
      @position-change="schedulePositionSave"
      @ready="onPdfReady"
    />
    <div v-if="book && bookFormat === 'pdf' && !bookLoading" class="pdf-controls-bar">
      <div v-if="pdfAnnotationLoadError" class="pdf-annotation-load-error" role="alert">
        <span>{{ t('PDF 标注暂时无法读取，绘制已暂停；原有标注未作修改。') }}</span>
        <button type="button" @click.stop="retryLoadPdfAnnotations" :aria-label="t('重试读取 PDF 标注')">{{ t('重试') }}</button>
      </div>
      <div class="pdf-annotation-toolbar" :class="{ 'annotation-active': annotationMode }">
        <button class="annotation-toggle-btn" :class="{ active: annotationMode }" :disabled="!!pdfAnnotationLoadError" :aria-pressed="annotationMode" :aria-label="t('标注模式')" @click.stop="toggleAnnotationMode" :title="t(pdfAnnotationLoadError ? '标注暂不可用' : '标注模式')">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 19l7-7 3 3-7 7-3-3z"></path>
            <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path>
            <path d="M2 2l7.586 7.586"></path>
            <circle cx="11" cy="11" r="2"></circle>
          </svg>
        </button>
        
        <template v-if="annotationMode">
          <!-- 画笔工具 + 颜色 -->
          <div class="annotation-divider"></div>
          <button class="annotation-action-btn tool-btn" :class="{ active: !eraserMode && !highlighterMode }" :aria-pressed="!eraserMode && !highlighterMode" @click.stop="eraserMode = ''; highlighterMode = false" :title="t('画笔')" :aria-label="t('画笔')">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9"/>
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>
            </svg>
          </button>
          <div class="annotation-colors" v-if="!eraserMode && !highlighterMode">
            <button 
              v-for="color in penColors" 
              :key="color"
              class="annotation-color-btn"
              :class="{ active: penColor === color }"
              :style="{ background: color }"
              :aria-label="t('画笔颜色 {color}', { color })"
              :aria-pressed="penColor === color"
              @click.stop="penColor = color"
            ></button>
          </div>
          
          <!-- 荧光笔工具 + 颜色 -->
          <div class="annotation-divider"></div>
          <button class="annotation-action-btn tool-btn highlighter-btn" :class="{ active: highlighterMode }" :aria-pressed="highlighterMode" @click.stop="highlighterMode = !highlighterMode; eraserMode = ''" :title="t('荧光笔')" :aria-label="t('荧光笔')">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 21l1.5-5.5L17 3l4 4L8.5 19.5z"/>
              <path d="M3 21l2-2"/>
              <path d="M14.5 6.5l3 3" opacity="0.5"/>
            </svg>
          </button>
          <div class="annotation-colors highlighter-colors" v-if="highlighterMode">
            <button 
              v-for="color in highlighterColors" 
              :key="color"
              class="annotation-color-btn highlighter-color-btn"
              :aria-label="t('荧光笔颜色 {color}', { color })"
              :aria-pressed="highlighterColor === color"
              :class="{ active: highlighterColor === color }"
              :style="{ background: color }"
              @click.stop="highlighterColor = color"
            ></button>
          </div>
          
          <!-- 线宽调节 -->
          <div class="annotation-divider"></div>
          <div class="annotation-width">
            <button class="width-btn" :aria-label="t('减小画笔宽度')" @click.stop="adjustPenWidth(-0.5)">−</button>
            <span class="width-value">{{ highlighterMode ? highlighterWidth.toFixed(0) : penWidth.toFixed(1) }}px</span>
            <button class="width-btn" :aria-label="t('增大画笔宽度')" @click.stop="adjustPenWidth(0.5)">+</button>
          </div>
          
          <!-- 橡皮擦工具 -->
          <div class="annotation-divider"></div>
          <button class="annotation-action-btn" :class="{ active: eraserMode === 'line' }" :aria-pressed="eraserMode === 'line'" @click.stop="eraserMode = eraserMode === 'line' ? '' : 'line'; highlighterMode = false" :title="t('线条擦除')" :aria-label="t('线条擦除')">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 20H8.5l-5-5a2 2 0 0 1 0-2.83l9-9a2 2 0 0 1 2.83 0l4.5 4.5"/>
              <path d="M11.5 14.5L16 10"/>
              <path d="M3 17l3 2.5"/>
            </svg>
          </button>
          <button class="annotation-action-btn" :class="{ active: eraserMode === 'lasso' }" :aria-pressed="eraserMode === 'lasso'" @click.stop="eraserMode = eraserMode === 'lasso' ? '' : 'lasso'; highlighterMode = false" :title="t('圈套擦除')" :aria-label="t('圈套擦除')">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3a9 9 0 1 1-7 15"/>
              <path d="M5 18a2 2 0 0 1 2-2"/>
              <circle cx="10" cy="10" r="1.5" fill="currentColor"/>
            </svg>
          </button>
          
          <!-- 清除全部 -->
          <div class="annotation-divider"></div>
          <button class="annotation-action-btn danger-btn" @click.stop="clearAllAnnotations" :title="t('清除全部')" :aria-label="t('清除全部')">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18"/>
              <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
              <path d="M19 6v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>
              <line x1="10" y1="10" x2="10" y2="17"/>
              <line x1="14" y1="10" x2="14" y2="17"/>
            </svg>
          </button>
          <span class="annotation-save-status" :class="{ 'save-error': annotationSaveState === 'error' }" role="status">{{ t(annotationSaveState === 'saving' ? '保存中' : annotationSaveState === 'error' ? '未保存' : '已保存') }}</span>
          <button v-if="annotationSaveState === 'error'" class="annotation-retry" @click.stop="checkAnnotationSave" :aria-label="t('重试保存 PDF 标注')">{{ t('重试') }}</button>
        </template>
        <div v-if="!annotationMode && annotationSaveState === 'error'" class="annotation-save-recovery" role="alert">
          <span>{{ t('标注尚未保存') }}</span>
          <button @click.stop="checkAnnotationSave" :aria-label="t('重试保存 PDF 标注')">{{ t('重试') }}</button>
        </div>
      </div>
      
      <div class="annotation-zoom-divider"></div>
      
      <div class="pdf-zoom-controls">
        <button class="zoom-btn" :aria-label="t('放大 PDF')" @click="adjustZoom(0.25)">+</button>
        <div class="zoom-slider-wrap">
          <input type="range" class="zoom-slider" :aria-label="t('PDF 缩放比例')" :aria-valuetext="`${Math.round(pdfScale * 100)}%`" min="0.5" max="2.7" step="0.05" :value="pdfScale" @input="onZoomInput" />
        </div>
        <button class="zoom-btn" :aria-label="t('缩小 PDF')" @click="adjustZoom(-0.25)">−</button>
        <span class="zoom-label">{{ Math.round(pdfScale * 100) }}%</span>
      </div>
    </div>
    <div v-else-if="book && bookFormat !== 'pdf'" class="reader-content-wrap" :class="{ 'page-mode': readerStore.readerMode === 'page' && pageModeAvailable }">
      <!-- 滚动模式 -->
      <div
        v-if="readerStore.readerMode === 'scroll' || !pageModeAvailable"
        class="reader-content"
        :style="contentStyle"
        @mouseup="handleTextSelection"
      >
        <p
          v-for="(paragraph, idx) in highlightedSentences"
          :key="idx"
          :ref="el => setSentenceRef(el as HTMLElement | null, idx)"
          :class="{ 'read-aloud-active': isReadAloudPlaying && idx === currentSentenceIndex, 'clickable-during-tts': isTtsActive }"
          v-html="paragraph"
          @click="onParagraphClick(idx, $event)"
        />
        <!-- 章节末尾翻章按钮 -->
        <div v-if="book && bookFormat !== 'pdf'" class="chapter-end-nav">
          <button class="chapter-end-btn" @click="prevChapter" :disabled="currentChapter <= 0">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>{{ t('上一章') }}</span>
          </button>
          <span class="chapter-end-divider"></span>
          <button class="chapter-end-btn" @click="nextChapter" :disabled="currentChapter >= (book?.content?.length || 1) - 1">
            <span>{{ t('下一章') }}</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </button>
        </div>
      </div>

      <!-- 翻页模式 -->
      <div v-else-if="readerStore.readerMode === 'page' && pageModeAvailable" class="reader-page-mode">
        <div class="page-viewport" :style="contentStyle" @mouseup="handleTextSelection" @load.capture="onPageMediaSettled" @error.capture="onPageMediaSettled">
          <div class="page-col-left">
            <template v-for="(item, i) in currentPageData?.left || []" :key="'l'+pageNum+'-'+i">
              <div class="page-paragraph" v-html="item.html" :class="{ 'read-aloud-active': isReadAloudPlaying && item.idx === currentSentenceIndex, 'clickable-during-tts': isTtsActive }" @click="onParagraphClick(item.idx, $event)"/>
            </template>
          </div>
          <div class="page-col-right">
            <template v-for="(item, i) in currentPageData?.right || []" :key="'r'+pageNum+'-'+i">
              <div class="page-paragraph" v-html="item.html" :class="{ 'read-aloud-active': isReadAloudPlaying && item.idx === currentSentenceIndex, 'clickable-during-tts': isTtsActive }" @click="onParagraphClick(item.idx, $event)"/>
            </template>
          </div>
        </div>
        <div class="page-nav-left-group">
          <button class="nav-circle nav-chapter" @click.stop="prevChapter" :disabled="currentChapter <= 0" :title="t('上一章')" :aria-label="t('上一章')">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="11 17 6 12 11 7"></polyline>
              <polyline points="18 17 13 12 18 7"></polyline>
            </svg>
          </button>
          <button class="nav-circle nav-page" @click.stop="pagePrev" :disabled="pageNum <= 1 && currentChapter <= 0" :title="t('上一页')" :aria-label="t('上一页')">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
          </button>
        </div>
        <div class="page-nav-right-group">
          <button class="nav-circle nav-page" @click.stop="pageNext" :disabled="pageNum >= totalPageNum && currentChapter >= (book?.content?.length || 1) - 1" :title="t('下一页')" :aria-label="t('下一页')">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </button>
          <button class="nav-circle nav-chapter" @click.stop="nextChapter" :disabled="currentChapter >= (book?.content?.length || 1) - 1" :title="t('下一章')" :aria-label="t('下一章')">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="13 17 18 12 13 7"></polyline>
              <polyline points="6 17 11 12 6 7"></polyline>
            </svg>
          </button>
        </div>
        <div v-if="!isFullscreen" class="page-indicator-bar" :class="{ hidden: uiHidden }">
          <div class="indicator-left">
            <span class="info-time">{{ currentTime }}</span>
            <span class="info-divider">|</span>
            <span class="info-progress">{{ wordsRead }} / {{ totalWords }} {{ t('字') }}</span>
          </div>
          <div class="indicator-center">
            <span class="page-indicator-text">{{ pageNum }} / {{ totalPageNum }}</span>
            <span class="chapter-indicator" v-if="!isJumping" @click.stop="startJump">
              {{ currentChapter + 1 }} / {{ book?.content?.length || 0 }}
            </span>
            <div v-else class="chapter-jump-input-wrapper">
              <input
                type="number"
                v-model.number="jumpInput"
                @keyup.enter="confirmJump"
                @blur="confirmJump"
                ref="jumpInputRef1"
                class="chapter-input"
                min="1"
                :max="book?.content?.length || 1"
              />
            </div>
          </div>
        </div>
      </div>

      <div v-else class="loading">{{ t('加载中...') }}</div>
    </div>

        <!-- 翻页模式右下角翻章按钮已移除，章节跳转统一在底部功能栏 -->

        <!-- 底部阅读信息（滚动模式） -->
        <div v-if="book && bookFormat !== 'pdf' && readerStore.readerMode !== 'page'" class="reader-info-bar" :class="{ hidden: uiHidden }">
          <div class="info-left">
            <span class="info-time">{{ currentTime }}</span>
            <span class="info-divider">|</span>
          <span class="info-progress">{{ wordsRead }} / {{ totalWords }} {{ t('字') }}</span>
          </div>
          <div class="info-right">
            <span class="chapter-indicator" v-if="!isJumping" @click.stop="startJump">
              {{ currentChapter + 1 }} / {{ book?.content?.length || 0 }}
            </span>
            <div v-else class="chapter-jump-input-wrapper">
              <input
                type="number"
                v-model.number="jumpInput"
                @keyup.enter="confirmJump"
                @blur="confirmJump"
                ref="jumpInputRef2"
                class="chapter-input"
                min="1"
                :max="book?.content?.length || 1"
              />
            </div>
          </div>
        </div>
      </main>

      <!-- 划线笔记浮动工具栏 -->
      <div v-if="showHlToolbar" class="hl-toolbar" :style="{ left: hlToolbarPos.x + 'px', top: hlToolbarPos.y + 'px' }">
        <div class="hl-colors">
          <button v-for="c in hlColors" :key="c" class="hl-color-btn" :class="{ active: hlSelectedColor === c }" :style="{ background: c }" @click="hlSelectedColor = c"></button>
        </div>
        <div class="hl-actions">
          <button class="hl-btn hl-btn-note" @click="hlShowNoteInput = !hlShowNoteInput">{{ t(hlShowNoteInput ? '取消' : '笔记') }}</button>
          <button class="hl-btn hl-btn-save" @click="saveHighlight">{{ t('保存') }}</button>
        </div>
        <div v-if="hlShowNoteInput" class="hl-note-input-wrap">
          <textarea v-model="hlNoteInput" class="hl-note-input" :placeholder="t('添加笔记...')" rows="2"></textarea>
        </div>
      </div>
    </div>

    <!-- 底部控制栏 -->
    <div class="bottom-bar" :class="{ hidden: uiHidden }" :inert="uiHidden" role="group" :aria-label="t('阅读控制')" @click.stop>
        <button type="button" class="bot-btn" @click="router.push('/')" :title="t('返回首页')" :aria-label="t('返回首页')">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/></svg>
          <span class="bot-label">{{ t('首页') }}</span>
        </button>
        <div class="bot-divider" aria-hidden="true"></div>
        <button type="button" class="bot-btn" @click="showTocPanel=!showTocPanel" :class="{ active: showTocPanel }" :title="t('目录')" :aria-label="t('目录')" :aria-pressed="showTocPanel">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="5" x2="21" y2="5"/><line x1="3" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="21" y2="14"/><line x1="8" y1="19" x2="14" y2="19"/></svg>
          <span class="bot-label">{{ t('目录') }}</span>
        </button>
        <button type="button" class="bot-btn" @click="toggleRight('annotations')" :class="{ active: rightPanel === 'annotations' }" :title="t('划线笔记')" :aria-label="t('划线笔记')" :aria-pressed="rightPanel === 'annotations'">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          <span class="bot-label">{{ t('笔记') }}</span>
        </button>
        <button type="button" class="bot-btn" @click="toggleRight('bookmarks')" :class="{ active: rightPanel === 'bookmarks' }" :title="t('书签')" :aria-label="t('书签')" :aria-pressed="rightPanel === 'bookmarks'">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
          <span class="bot-label">{{ t('书签') }}</span>
        </button>
        <button type="button" class="bot-btn" @click="toggleRight('readAloud')" :class="{ active: rightPanel === 'readAloud', 'tts-playing': isReadAloudPlaying, 'tts-paused': isTtsActive && !isReadAloudPlaying }" :title="t('朗读')" :aria-label="t('朗读')" :aria-pressed="rightPanel === 'readAloud'">
          <svg v-if="isReadAloudPlaying" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
          <svg v-else viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
          <span class="bot-label">{{ t(isTtsActive && !isReadAloudPlaying ? '暂停' : '朗读') }}</span>
        </button>
        <button type="button" class="bot-btn" @click="toggleRight('shelf')" :class="{ active: rightPanel === 'shelf' }" :title="t('书架')" :aria-label="t('书架')" :aria-pressed="rightPanel === 'shelf'">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
          <span class="bot-label">{{ t('书架') }}</span>
        </button>
        <button type="button" class="bot-btn" @click="toggleRight('settings')" :class="{ active: rightPanel === 'settings' }" :title="t('设置')" :aria-label="t('设置')" :aria-pressed="rightPanel === 'settings'">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          <span class="bot-label">{{ t('设置') }}</span>
        </button>
        <div class="bot-divider" aria-hidden="true"></div>
        <button type="button" class="bot-btn" @click="toggleFullscreen" :title="t(isFullscreen ? '退出全屏' : '全屏阅读')" :aria-label="t(isFullscreen ? '退出全屏' : '全屏阅读')" :aria-pressed="isFullscreen">
          <svg v-if="isFullscreen" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
          <svg v-else viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
          <span class="bot-label">{{ t(isFullscreen ? '退出' : '全屏') }}</span>
        </button>
      </div>

      <!-- 底部弹出面板 -->
      <transition name="panel-slide-up">
        <div v-if="rightPanel" ref="bottomPanelRef" class="bottom-panel" :class="rightPanel" role="region" aria-labelledby="reader-panel-title" @click.stop>
          <div class="bottom-panel-hd">
            <span id="reader-panel-title">{{ t(rightPanel === 'shelf' ? '书架' : rightPanel === 'readAloud' ? '朗读' : rightPanel === 'annotations' ? '划线笔记' : rightPanel === 'bookmarks' ? '书签' : '阅读设置') }}</span>
            <div class="panel-hd-actions">
              <button v-if="rightPanel === 'shelf'" class="shelf-goto-btn" @click="rightPanel=''; goToLibrary()" :title="t('返回书架页面')">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="19" y1="12" x2="5" y2="12"></line>
                  <polyline points="12 19 5 12 12 5"></polyline>
                </svg>
                <span>{{ t('全部') }}</span>
              </button>
              <button class="close-btn" @click="rightPanel = ''" :aria-label="t('关闭面板')">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
          <div class="bottom-panel-bd">
            <!-- 朗读面板 -->
            <ReadAloudPanel
              v-if="rightPanel === 'readAloud'"
              :phase="playbackPhase" :error="playbackError"
              :chapter-title="book?.content?.[currentChapter]?.title || ''"
              :sentence="currentSentenceIndex" :total="sentences.length"
              :voices="voiceCache" :selected="selectedVoiceName"
              :voices-loading="voicesLoading" :voices-error="voicesError"
              :rate="speechRate" :mobile="isMobilePlatform" :buffer="chapterBuffer"
              :next-progress="nextPreloading" :next-ready="nextChapterReady"
              :fallback="forceSpeechFallback || defaultSpeechVoice" :local-status="localTtsStatus"
              :gpu-busy="gpuBusy" :gpu-error="gpuError"
              @gpu-detect="configureGpu()" @gpu-toggle="configureGpu"
              @toggle="toggleReadAloud" @stop="stopReadAloud()"
              @reload="loadAllVoices(true)"
              @voice="id => { selectedVoiceName = id; onVoiceChange() }"
              @rate="value => speechRate = value" @rate-commit="updateSettings"
              @download="downloadLocalModel"
            />

            <!-- 书架 -->
            <div v-if="rightPanel === 'shelf'" class="shelf-panel">
              <p v-if="shelfLoading" role="status">{{ t('正在加载书架…') }}</p>
              <p v-if="shelfError" role="alert">{{ t(shelfError) }} <button @click="loadShelf">{{ t('重试') }}</button></p>
              <div v-if="shelfList.length" class="shelf-grid" :aria-busy="shelfLoading">
                <button v-for="b in shelfList" :key="b.id" class="shelf-card" type="button" :aria-label="t('打开 {title}', { title: b.title })" @click="openBook(b.id)">
                  <div class="shelf-cover-img">
                    <img :src="coverUrl(b.id, b.cover, b.title)" alt="" />
                    <span class="shelf-format-tag">{{ b.format.toUpperCase() }}</span>
                    <div v-if="b.progress && b.progress.percentage > 0" class="shelf-progress-track">
                      <div class="shelf-progress-fill" :style="{ width: b.progress.percentage + '%' }"></div>
                    </div>
                  </div>
                  <div class="shelf-info">
                    <div class="shelf-name">{{ b.title }}</div>
                    <div class="shelf-author" v-if="b.author">{{ b.author }}</div>
                    <div class="shelf-meta">
                      <span v-if="b.progress && b.progress.percentage > 0" class="shelf-pct">{{ Math.round(b.progress.percentage) }}%</span>
                      <span v-if="b.progress?.readingTime" class="shelf-time">{{ formatShelfTime(b.progress.readingTime) }}</span>
                    </div>
                  </div>
                </button>
              </div>
              <p v-if="shelfTotal > 20" class="shelf-limit">{{ t('显示最近更新的 20 本；点击右上方返回书架查看全部 {count} 本。', { count: shelfTotal }) }}</p>
              <div v-if="!shelfList.length && !shelfLoading && !shelfError" class="empty-placeholder">
                <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
                <p>{{ t('暂无书籍') }}</p>
              </div>
          </div>

            <!-- 设置 -->
            <div v-if="rightPanel === 'settings'" class="settings-panel">
              <div class="settings-grid">
                <div class="panel-card">
                  <div class="card-label">{{ t('显示') }}</div>
                  <div class="setting-group">
                    <label class="group-label">{{ t('字体大小') }} <span class="group-value">{{ readerStore.fontSize }}</span></label>
                    <div class="size-control">
                      <button :aria-label="t('减小字体')" :disabled="readerStore.fontSize <= 1" @click="readerStore.setFontSize(Math.max(1, readerStore.fontSize - 1))">−</button>
                      <div class="size-dots"><span v-for="i in 5" :key="i" class="dot" :class="{ active: i <= readerStore.fontSize }"></span></div>
                      <button :aria-label="t('增大字体')" :disabled="readerStore.fontSize >= 5" @click="readerStore.setFontSize(Math.min(5, readerStore.fontSize + 1))">+</button>
                    </div>
                  </div>
                  <div class="setting-group">
                    <label class="group-label">{{ t('字体粗细') }} <span class="group-value">{{ readerStore.fontWeight }}</span></label>
                    <div class="size-control">
                      <button :aria-label="t('减小字重')" :disabled="readerStore.fontWeight <= 1" @click="readerStore.setFontWeight(Math.max(1, readerStore.fontWeight - 1))">−</button>
                      <div class="size-dots"><span v-for="i in 5" :key="i" class="dot" :class="{ active: i <= readerStore.fontWeight }"></span></div>
                      <button :aria-label="t('增大字重')" :disabled="readerStore.fontWeight >= 5" @click="readerStore.setFontWeight(Math.min(5, readerStore.fontWeight + 1))">+</button>
                    </div>
                  </div>
                  <div class="setting-group">
                    <label class="group-label">{{ t('行间距') }} <span class="group-value">{{ readerStore.lineHeight }}</span></label>
                    <div class="size-control">
                      <button :aria-label="t('减小行距')" :disabled="readerStore.lineHeight <= 1" @click="readerStore.setLineHeight(Math.max(1, readerStore.lineHeight - 1))">−</button>
                      <div class="size-dots"><span v-for="i in 5" :key="i" class="dot" :class="{ active: i <= readerStore.lineHeight }"></span></div>
                      <button :aria-label="t('增大行距')" :disabled="readerStore.lineHeight >= 5" @click="readerStore.setLineHeight(Math.min(5, readerStore.lineHeight + 1))">+</button>
                    </div>
                  </div>
                </div>
                <div class="panel-card">
                  <div class="card-label">{{ t('排版') }}</div>
                  <div class="setting-group">
                    <label class="group-label">{{ t('阅读方式') }}</label>
                    <div class="mode-switch">
                      <button class="mode-btn" :class="{ active: readerStore.readerMode === 'scroll' }" @click="readerStore.setReaderMode('scroll')">{{ t('滚动') }}</button>
                      <button class="mode-btn" :class="{ active: readerStore.readerMode === 'page' }" @click="readerStore.setReaderMode('page')" v-if="pageModeAvailable">{{ t('翻页') }}</button>
                    </div>
                  </div>
                  <div class="setting-group">
                    <label class="group-label">{{ t('字体风格') }}</label>
                    <div class="font-family-grid">
                      <button v-for="f in fonts" :key="f.v" class="font-btn" :class="{ active: readerStore.fontFamily === f.v }" @click="readerStore.setFontFamily(f.v)" :style="{ fontFamily: f.css }">{{ f.l }}</button>
                    </div>
                  </div>
                </div>
              </div>
              <div class="panel-card">
                  <div class="card-label">{{ t('外观') }}</div>
                <div class="setting-group">
                  <label class="group-label">{{ t('阅读主题') }}</label>
                  <div class="theme-grid">
                    <button v-for="t in themes" :key="t.v" class="theme-btn" :class="{ active: readerStore.theme === t.v }" @click="readerStore.setTheme(t.v)">{{ t.l }}</button>
                  </div>
                </div>
              </div>
              <div class="panel-card card-danger">
                <div class="card-label">{{ t('数据') }}</div>
                <div class="setting-group data-management">
                  <button class="danger-btn" @click="handleClearAllData">{{ t('清除所有数据') }}</button>
                </div>
              </div>
            </div>

            <!-- 划线笔记 -->
            <div v-if="rightPanel === 'annotations'" class="annotations-panel">
              <div v-if="allHighlights.length" class="annotations-filter">
                <select v-model="annotationFilterChapter" class="annotation-filter-select" :aria-label="t('按章节筛选笔记')">
                  <option value="">{{ t('全部章节 ({count})', { count: allHighlights.length }) }}</option>
                  <option v-for="ch in annotationChapters" :key="ch.id" :value="ch.id">{{ ch.title }} ({{ ch.count }})</option>
                </select>
              </div>
              <div v-if="filteredHighlights.length" class="annotations-list">
                <div v-for="hl in filteredHighlights" :key="hl.id" class="annotation-item">
                  <div class="annotation-hd">
                    <span class="annotation-color" :style="{ background: hl.highlightColor }"></span>
                    <span class="annotation-chapter">{{ getChapterTitle(hl.chapterId) || t('未知章节') }}</span>
                    <button class="annotation-del" :aria-label="t('删除笔记')" @click="deleteHighlight(hl.id)">
                      <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                  </div>
                  <div class="annotation-text">{{ hl.selectedText }}</div>
                  <div v-if="hl.note" class="annotation-note">{{ hl.note }}</div>
                </div>
              </div>
              <div v-else-if="allHighlights.length && !filteredHighlights.length" class="empty-placeholder">
                <p>{{ t('当前章节无笔记') }}</p>
              </div>
              <div v-else class="empty-placeholder">
                <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                <p>{{ t('暂无划线笔记') }}</p>
                <p class="empty-hint">{{ t('选中正文内容即可添加划线') }}</p>
              </div>
            </div>

            <!-- 书签 -->
            <div v-if="rightPanel === 'bookmarks'" class="bookmarks-panel">
              <div class="bookmarks-actions">
                <button class="bm-add-btn" @click="addBookmark">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                  {{ t('添加书签') }}
                </button>
              </div>
              <div v-if="bookmarks.length" class="bookmarks-list">
                <div v-for="bm in bookmarks" :key="bm.id" class="bookmark-item" @click="goToBookmark(bm)">
                  <div class="bookmark-icon">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                    </svg>
                  </div>
                  <div class="bookmark-info">
                    <div class="bookmark-title">{{ bm.title }}</div>
                  </div>
                  <button class="bookmark-del" :aria-label="t('删除书签')" @click.stop="deleteBookmark(bm.id)">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                  </button>
                </div>
              </div>
              <div v-else class="empty-placeholder">
                <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>
                <p>{{ t('暂无书签') }}</p>
                <p class="empty-hint">{{ t('点击上方按钮添加书签') }}</p>
              </div>
            </div>
          </div>
        </div>
      </transition>

    <!-- 全屏导航 - 鼠标靠近底部时显示 -->
    <div v-if="isFullscreen && bookFormat !== 'pdf'" class="fullnav" :class="{ visible: showFullNav }">
      <button class="nav-btn" @click="prevChapter" :disabled="currentChapter <= 0" title="上一章" aria-label="上一章">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="11 17 6 12 11 7"></polyline>
          <polyline points="18 17 13 12 18 7"></polyline>
        </svg>
      </button>

      <div class="full-chapter-wrapper">
        <div class="chapter-indicator full-screen" v-if="!isJumping" @click="startJump">
          {{ currentChapter + 1 }} / {{ book?.content?.length || 0 }}
        </div>
        <div v-else class="chapter-jump-input-wrapper full-screen">
          <input
            type="number"
            v-model.number="jumpInput"
            @keyup.enter="confirmJump"
            @blur="confirmJump"
            class="chapter-input full-screen"
            min="1"
            :max="book?.content?.length || 1"
          />
        </div>
      </div>

      <button class="nav-btn" @click="nextChapter" :disabled="currentChapter >= (book?.content?.length || 1) - 1" title="下一章" aria-label="下一章">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="13 17 18 12 13 7"></polyline>
          <polyline points="6 17 11 12 6 7"></polyline>
        </svg>
      </button>
    </div>

    <div v-if="isFullscreen && showFullToc && book" class="full-toc-overlay" @click="showFullToc = false">
      <div class="full-toc" @click.stop>
        <div class="full-toc-hd"><span>{{ t('目录') }}</span><button @click="showFullToc = false">{{ t('关闭') }}</button></div>
        <div class="full-toc-bd" :style="{ ...getFontWeightStyle(readerStore.fontWeight), fontFamily: fonts[readerStore.fontFamily]?.css || fonts[0].css }">
          <button v-for="(ch, idx) in book.content" :key="ch.id || idx" type="button" class="full-toc-item" :class="{ active: currentChapter === idx }" :aria-current="currentChapter === idx ? 'location' : undefined" @click="onTocClick(idx); showFullToc = false">
            <svg class="toc-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="3" y1="7" x2="18" y2="7"></line>
              <line x1="7" y1="14" x2="18" y2="14"></line>
              <line x1="7" y1="20" x2="12" y2="20"></line>
            </svg>{{ ch.title || `第 ${idx + 1} 章` }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { StorageService } from '@/services/StorageService'
import { useReaderStore } from '@/stores/reader'
import PdfReader from '@/components/PdfReader.vue'
import ReadAloudPanel, { type PlaybackPhase, type AudioBufferProgress } from '@/components/ReadAloudPanel.vue'
import type { NoteRecord, BookmarkRecord, ParsedBook, ProgressRecord } from '@/types'
import {
  getFileIdFromPdf,
  loadAnnotationsAsync,
  addAnnotation,
  deleteAnnotations,
  clearAnnotations,
  flushAnnotationWrites,
  loadAnnotations,
  type PdfAnnotation
} from '@/utils/annotationStorage'
import { sanitizeBookHtml } from '@/utils/sanitize'
import { ttsFetch } from '@/services/ttsClient'
import { playChapter, warmChapterAudioContext } from '@/services/chapterPlayer'
import { useReadingTime } from '@/composables/useReadingTime'
import { useLocalTts } from '@/composables/useLocalTts'
import { profileStorageKey } from '@/services/GuestService'
import { useLocale } from '@/utils/i18n'

const route = useRoute()
const router = useRouter()
const readerStore = useReaderStore()
const { t } = useLocale()

const goToLibrary = () => {
  router.push('/library')
}

const bookId = computed(() => route.params.id as string)
let bookLoadGeneration = 0
let readerDisposed = false

// 按需消毒标记：已消毒的章节 id（换书时重置）
const sanitizedChapterIds = ref<Set<string>>(new Set())
function sanitizeChapterIfNeeded(ch: { id: string; content: string }) {
  if (sanitizedChapterIds.value.has(ch.id)) return
  ch.content = sanitizeBookHtml(ch.content)
  sanitizedChapterIds.value.add(ch.id)
}

const book = ref<ParsedBook | null>(null)
const bookLoading = ref(true)
const bookError = ref('')
const rawFile = ref<ArrayBuffer | null>(null)
const bookFormat = ref('')
const currentChapter = ref(0)
const isFullscreen = ref(false)
const pageModeAvailable = computed(() => bookFormat.value && bookFormat.value !== 'pdf')
const pdfScale = ref(2.0)
let zoomRafId = 0

function onZoomInput(e: Event) {
  const val = Math.max(0.5, Math.min(2.7, +(e.target as HTMLInputElement).value))
  pdfScale.value = val
  // 直接调用 PdfReader 的 resizeCanvases，绕过 Vue 异步调度
  if (zoomRafId) cancelAnimationFrame(zoomRafId)
  zoomRafId = requestAnimationFrame(() => {
    pdfReaderRef.value?.resizeCanvases(val)
  })
}

// 实时时钟
const currentTime = ref('')
let timeTimer: number | undefined
function startClock() {
  const pad = (n: number) => String(n).padStart(2, '0')
  function update() {
    const d = new Date()
    currentTime.value = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }
  update()
  timeTimer = window.setInterval(update, 1000)
}

const readingSession = useReadingTime()
let progressReady = false
let activeProgressBookId = ''
let positionSaveTimer: ReturnType<typeof setTimeout> | undefined
let pdfReady = false
let pendingPdfPosition: { id: string; fraction: number } | null = null
let changingReaderMode = false

function restorePdfPosition() {
  if (!pdfReady || pendingPdfPosition?.id !== bookId.value) return
  pdfReaderRef.value?.restoreProgress(pendingPdfPosition.fraction)
  pendingPdfPosition = null
}

function onPdfReady(data: ArrayBuffer) {
  if (data !== rawFile.value) return
  pdfReady = true
  restorePdfPosition()
}

function schedulePositionSave() {
  if (!progressReady || changingReaderMode) return
  clearTimeout(positionSaveTimer)
  positionSaveTimer = setTimeout(() => { void savePosition() }, 300)
}

async function savePosition() {
  clearTimeout(positionSaveTimer)
  if (!progressReady || !activeProgressBookId || !book.value) return
  const chapterIndex = currentChapter.value
  const mode = bookFormat.value === 'pdf' ? 'pdf' : readerStore.readerMode
  if (mode === 'pdf' && !pdfReady) return
  const el = mainRef.value
  const fraction = mode === 'pdf' ? pdfReaderRef.value?.getProgressFraction() ?? 0
    : el ? Math.max(0, Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight))) : 0
  const withinChapter = mode === 'page' ? (pageNum.value - 1) / Math.max(1, totalPageNum.value) : fraction
  const progress: ProgressRecord = {
    bookId: activeProgressBookId,
    chapterId: book.value.content[chapterIndex]?.id ?? '',
    position: mode === 'page' ? pageNum.value : fraction,
    positionMode: mode,
    ...(mode !== 'pdf' ? { textAnchor: captureTextAnchor(mode) } : {}),
    percentage: mode === 'pdf' ? fraction * 100 : (chapterIndex + withinChapter) / Math.max(1, book.value.content.length) * 100,
    updatedAt: Date.now(),
  }
  try { await StorageService.saveProgress(progress) }
  catch (error) { console.error('[Reader] 阅读位置保存失败:', error) }
}

// 阅读字数统计
const totalWords = computed(() => {
  if (!book.value?.content?.length) return 0
  let count = 0
  for (const ch of book.value.content) {
    const text = (ch.content || '').replace(/<[^>]*>/g, '')
    count += text.length
  }
  return count
})

const wordsRead = computed(() => {
  if (!book.value?.content?.length) return 0
  let count = 0
  for (let i = 0; i < currentChapter.value; i++) {
    const text = (book.value.content[i]?.content || '').replace(/<[^>]*>/g, '')
    count += text.length
  }
  // 当前章节按一半估算（因为没有精确的 scroll 百分比跟踪）
  if (book.value.content[currentChapter.value]) {
    const text = (book.value.content[currentChapter.value]?.content || '').replace(/<[^>]*>/g, '')
    count += Math.round(text.length * 0.5)
  }
  return count
})

// PDF 标注相关
const annotationMode = ref(false)
const eraserMode = ref('') // '' | 'lasso' | 'line'
const highlighterMode = ref(false) // 荧光笔模式
const pdfAnnotations = ref<PdfAnnotation[]>([])
const penColors = ['#ff0000', '#00aa00', '#0066ff', '#ffaa00', '#9933ff', '#000000']
const highlighterColors = ['#ffff00', '#00ff00', '#ff69b4', '#87ceeb'] // 荧光笔颜色
const penColor = ref(penColors[0])
const highlighterColor = ref(highlighterColors[0])
const penWidth = ref(2.0)
const highlighterWidth = ref(20) // 荧光笔宽度
const currentFileId = ref('')
const pdfAnnotationLoadError = ref(false)
const annotationSaveState = ref<'saved' | 'saving' | 'error'>('saved')
let annotationSaveGeneration = 0

async function prepareToLeavePdf(): Promise<boolean> {
  if (bookFormat.value !== 'pdf') return true
  pdfReaderRef.value?.finishDrawing?.()
  await nextTick()
  try {
    await flushAnnotationWrites()
    annotationSaveState.value = 'saved'
    return true
  } catch {
    annotationSaveState.value = 'error'
    return false
  }
}

onBeforeRouteLeave(prepareToLeavePdf)
onBeforeRouteUpdate((to) => to.params.id === bookId.value ? true : prepareToLeavePdf())

async function checkAnnotationSave() {
  const generation = ++annotationSaveGeneration
  const fileId = currentFileId.value
  annotationSaveState.value = 'saving'
  try {
    await flushAnnotationWrites()
    if (generation === annotationSaveGeneration && fileId === currentFileId.value) annotationSaveState.value = 'saved'
  } catch {
    if (generation === annotationSaveGeneration && fileId === currentFileId.value) annotationSaveState.value = 'error'
  }
}

function adjustZoom(delta: number) {
  const val = Math.max(0.5, Math.min(2.7, +(pdfScale.value + delta).toFixed(2)))
  pdfScale.value = val
}
const pdfReaderRef = ref<InstanceType<typeof PdfReader> | null>(null)
const mainRef = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)

const showTocPanel = ref(false)
const sidebarWidth = ref(200)
const uiHidden = ref(false)  // 全屏沉浸模式：隐藏所有 UI

// 翻页模式
const pageNum = ref(1)
const totalPageNum = ref(1)
type PageParagraph = { html: string; idx: number; offset: number }
type ReaderPage = { left: PageParagraph[]; right: PageParagraph[] }
type TextAnchor = NonNullable<ProgressRecord['textAnchor']>
let restoredScrollAnchor: { anchor: TextAnchor; chapter: string; top: number; height: number; width: number } | null = null
const pages = ref<ReaderPage[]>([])
// 句子索引 -> 所在页码（1-based）。recalcPages 时同步生成，供 TTS/跳转 O(1) 查页
const sentenceToPage = new Map<number, number>()
// recalcPages 的版本号，防止异步重试与新一轮重算冲突
let recalcVersion = 0
let recalcRetries = 0
let paginatedChapter = ''
let chapterEndTarget: number | null = null
const pageImageSizes = new Map<string, { width: number; height: number }>()

const currentPageData = computed(() => {
  if (pages.value.length === 0) return null
  return pages.value[Math.min(pageNum.value, pages.value.length) - 1]
})

function captureTextAnchor(mode: 'scroll' | 'page'): TextAnchor {
  if (mode === 'page') {
    const first = currentPageData.value?.left[0] || currentPageData.value?.right[0]
    return { paragraph: first?.idx ?? 0, offset: first?.offset ?? 0 }
  }
  const main = mainRef.value
  // A restored character can share a line with earlier text, or be clamped by
  // the chapter end. Keep its identity until the reader actually scrolls.
  if (main && restoredScrollAnchor?.chapter === `${bookId.value}:${currentChapter.value}`
    && Math.abs(main.scrollTop - restoredScrollAnchor.top) < 1
    && main.scrollHeight === restoredScrollAnchor.height && main.clientWidth === restoredScrollAnchor.width) {
    return restoredScrollAnchor.anchor
  }
  restoredScrollAnchor = null
  const top = (mainRef.value?.getBoundingClientRect().top ?? 0) + 64
  let paragraph = sentenceRefs.value.findIndex(el => el?.getBoundingClientRect().bottom > top)
  if (paragraph < 0) paragraph = Math.max(0, sentences.value.length - 1)
  const el = sentenceRefs.value[paragraph]
  if (!el) return { paragraph, offset: 0 }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let offset = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (length) {
      const range = document.createRange()
      range.selectNodeContents(node)
      if (range.getBoundingClientRect().bottom > top) {
        let lo = 0, hi = length - 1
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          range.setStart(node, mid)
          range.setEnd(node, mid + 1)
          if (range.getBoundingClientRect().bottom > top) hi = mid
          else lo = mid + 1
        }
        return { paragraph, offset: offset + lo }
      }
    }
    offset += length
  }
  return { paragraph, offset: 0 }
}

function restoreTextAnchor(anchor: TextAnchor, mode: 'scroll' | 'page') {
  if (!Number.isInteger(anchor.paragraph) || !Number.isFinite(anchor.offset)) return
  const paragraph = Math.max(0, Math.min(sentences.value.length - 1, anchor.paragraph))
  const offset = Math.max(0, anchor.offset)
  if (mode === 'page') {
    let targetPage = sentenceToPage.get(paragraph) ?? 1
    pages.value.forEach((page, index) => {
      if ([...page.left, ...page.right].some(item => item.idx === paragraph && item.offset <= offset)) targetPage = index + 1
    })
    pageNum.value = targetPage
    return
  }
  const el = sentenceRefs.value[paragraph]
  const main = mainRef.value
  if (!el || !main) return
  let rect = el.getBoundingClientRect()
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let remaining = offset
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (length && remaining < length) {
      const range = document.createRange()
      range.setStart(node, remaining)
      range.setEnd(node, remaining + 1)
      rect = range.getBoundingClientRect()
      break
    }
    remaining -= length
  }
  main.scrollTop += rect.top - main.getBoundingClientRect().top - 64
  restoredScrollAnchor = { anchor, chapter: `${bookId.value}:${currentChapter.value}`, top: main.scrollTop, height: main.scrollHeight, width: main.clientWidth }
}

function queuePageRecalculation() {
  if (readerDisposed || readerStore.readerMode !== 'page' || !pageModeAvailable.value) return
  clearTimeout(recalcDebounceTimer)
  recalcDebounceTimer = window.setTimeout(recalcPages, 100)
}

function onPageMediaSettled(event: Event) {
  const img = event.target
  if (!(img instanceof HTMLImageElement) || !img.closest('.page-col-left, .page-col-right')) return
  const source = img.currentSrc || img.src
  const previous = pageImageSizes.get(source)
  if (previous?.width === img.naturalWidth && previous?.height === img.naturalHeight) return
  pageImageSizes.set(source, { width: img.naturalWidth, height: img.naturalHeight })
  queuePageRecalculation()
}

// 记录某段首次出现的页，供朗读定位。
function indexPage(idx: number, pageNo: number) {
  // 只记录该 idx 第一次出现的页（首段从上一页延续时，归到起始页）
  if (!sentenceToPage.has(idx)) sentenceToPage.set(idx, pageNo)
}

function recalcPages() {
  if (readerDisposed || readerStore.readerMode !== 'page' || !pageModeAvailable.value) return
  const vp = mainRef.value?.querySelector<HTMLElement>('.page-viewport')
  if (!vp) {
    // viewport 尚未挂载（模式切换/全屏切换瞬间），延迟重试一次，最多重试 5 次防止栈溢出
    if (recalcRetries < 5) {
      recalcRetries++
      const v = ++recalcVersion
      nextTick(() => { if (v === recalcVersion) recalcPages() })
    }
    return
  }
  recalcRetries = 0

  const cs = window.getComputedStyle(vp)
  const singleColumn = getComputedStyle(vp.querySelector<HTMLElement>('.page-col-right')!).display === 'none'
  const leftCol = vp.querySelector<HTMLElement>('.page-col-left')!
  const realColWidth = leftCol.getBoundingClientRect().width
  const pageHeight = vp.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
  if (pageHeight <= 0 || realColWidth <= 0) return

  const chapterKey = `${bookId.value}:${currentChapter.value}`
  const anchor = paginatedChapter === chapterKey
    ? currentPageData.value?.left[0] || currentPageData.value?.right[0] : undefined
  vp.style.setProperty('--page-content-height', `${pageHeight}px`)
  // Measure inside the real viewport so inherited fonts, weight and scoped
  // paragraph rules match the visible columns exactly.
  const measurer = leftCol.cloneNode(false) as HTMLElement
  measurer.setAttribute('aria-hidden', 'true')
  measurer.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:${realColWidth}px;height:auto;overflow:visible;`
  const p = document.createElement('div')
  p.className = 'page-paragraph'
  for (const attribute of leftCol.getAttributeNames()) {
    if (attribute.startsWith('data-v-')) p.setAttribute(attribute, '')
  }
  measurer.appendChild(p)
  vp.appendChild(measurer)

  function measure(html: string) {
    p.innerHTML = html
    // A freshly inserted measuring image may not have decoded yet, even when
    // the visible copy has loaded. Reserve its known intrinsic dimensions.
    for (const img of p.querySelectorAll('img')) {
      const size = pageImageSizes.get(img.currentSrc || img.src)
      if (size?.width && !img.hasAttribute('width') && !img.hasAttribute('height') && !img.style.width && !img.style.height) {
        img.width = size.width
        img.height = size.height
      }
    }
    const style = getComputedStyle(p)
    return p.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
  }

  function splitOversized(html: string): Array<{ html: string; offset: number }> {
    const root = document.createElement('div')
    root.innerHTML = html
    let textOffset = 0
    const boundaries: Array<{ node: Node; offset: number; textOffset: number }> = [{ node: root, offset: 0, textOffset: 0 }]
    function visit(node: Node) {
      if (node.nodeType === Node.TEXT_NODE) {
        let offset = 0
        // Keep surrogate pairs together; entities have already been decoded.
        for (const char of node.textContent || '') {
          offset += char.length
          textOffset += char.length
          boundaries.push({ node, offset, textOffset })
        }
      } else if (node.childNodes.length) {
        node.childNodes.forEach(visit)
      } else if (node.parentNode) {
        // Empty inline elements, line breaks and images must survive splitting.
        boundaries.push({ node: node.parentNode, offset: Array.from(node.parentNode.childNodes).indexOf(node as ChildNode) + 1, textOffset })
      }
    }
    root.childNodes.forEach(visit)
    if (boundaries.length === 1) return [{ html, offset: 0 }]
    boundaries[boundaries.length - 1] = { node: root, offset: root.childNodes.length, textOffset }

    function slice(start: number, end: number) {
      const range = document.createRange()
      range.setStart(boundaries[start].node, boundaries[start].offset)
      range.setEnd(boundaries[end].node, boundaries[end].offset)
      let fragment: Node = range.cloneContents()
      let ancestor = range.commonAncestorContainer
      if (ancestor.nodeType === Node.TEXT_NODE) ancestor = ancestor.parentNode!
      // Range.cloneContents omits shared ancestors. Rebuild them so a chunk
      // inside a styled span or link keeps the original markup on every page.
      while (ancestor !== root) {
        const wrapper = ancestor.cloneNode(false)
        wrapper.appendChild(fragment)
        fragment = wrapper
        ancestor = ancestor.parentNode!
      }
      const container = document.createElement('div')
      container.appendChild(fragment)
      return container.innerHTML
    }

    const chunks: Array<{ html: string; offset: number }> = []
    let start = 0
    while (start < boundaries.length - 1) {
      let lo = start + 1, hi = boundaries.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1
        if (measure(slice(start, mid)) <= pageHeight) lo = mid
        else hi = mid - 1
      }
      chunks.push({ html: slice(start, lo), offset: boundaries[start].textOffset })
      start = lo
    }
    return chunks
  }

  const flattedParagraphs: PageParagraph[] = []
  const flattedHeights: number[] = []

  try {
    highlightedSentences.value.forEach((para, idx) => {
      const h = measure(para)
      if (h <= pageHeight) {
        flattedParagraphs.push({ html: para, idx, offset: 0 })
        flattedHeights.push(h)
      } else {
        for (const chunk of splitOversized(para)) {
          flattedParagraphs.push({ ...chunk, idx })
          flattedHeights.push(measure(chunk.html))
        }
      }
    })
  } finally {
    measurer.remove()
  }

  const newPages: ReaderPage[] = []
  sentenceToPage.clear()
  let i = 0

  while (i < flattedParagraphs.length) {
    const pageNo = newPages.length + 1
    let leftH = 0
    const left: PageParagraph[] = []
    while (i < flattedParagraphs.length) {
      const h = flattedHeights[i]
      if (left.length > 0 && leftH + h > pageHeight) break
      left.push(flattedParagraphs[i])
      indexPage(flattedParagraphs[i].idx, pageNo)
      leftH += h
      i++
    }

    let rightH = 0
    const right: PageParagraph[] = []
    while (!singleColumn && i < flattedParagraphs.length) {
      const h = flattedHeights[i]
      if (right.length > 0 && rightH + h > pageHeight) break
      right.push(flattedParagraphs[i])
      indexPage(flattedParagraphs[i].idx, pageNo)
      rightH += h
      i++
    }

    newPages.push({ left, right })
  }

  pages.value = newPages
  totalPageNum.value = Math.max(1, newPages.length)
  if (paginatedChapter !== chapterKey) pageNum.value = 1
  if (anchor) {
    newPages.forEach((page, index) => {
      if ([...page.left, ...page.right].some(item => item.idx === anchor.idx && item.offset <= anchor.offset)) {
        pageNum.value = index + 1
      }
    })
  }
  paginatedChapter = chapterKey
  pageNum.value = Math.min(pageNum.value, totalPageNum.value)
  schedulePositionSave()
}

function pagePrev() {
  if (pageNum.value > 1) {
    pageNum.value--
  } else if (currentChapter.value > 0) {
    // 跳到上一章的最后一页
    cancelPendingChapterAdvance()
    chapterEndTarget = currentChapter.value - 1
    currentChapter.value--
  }
}

function pageNext() {
  if (pageNum.value < totalPageNum.value) {
    pageNum.value++
  } else if (book.value && currentChapter.value < book.value.content.length - 1) {
    // 跳到下一章的第一页
    cancelPendingChapterAdvance()
    currentChapter.value++
    pageNum.value = 1
    scrollToChapterStart()
  }
}

function prevChapter() {
  if (currentChapter.value > 0) {
    cancelPendingChapterAdvance()
    currentChapter.value--
    pageNum.value = 1
    scrollToChapterStart()
  }
}

function nextChapter() {
  if (book.value && currentChapter.value < book.value.content.length - 1) {
    cancelPendingChapterAdvance()
    currentChapter.value++
    pageNum.value = 1
    scrollToChapterStart()
  }
}

function handlePageKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && rightPanel.value) {
    e.preventDefault()
    rightPanel.value = ''
    return
  }
  if (e.key === 'Escape' && showTocPanel.value) {
    showTocPanel.value = false
    document.querySelector<HTMLButtonElement>('.bot-btn[aria-label="目录"]')?.focus()
    return
  }
  if (readerStore.readerMode !== 'page' || !pageModeAvailable.value) return
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, button, [contenteditable="true"], .bottom-panel, .reader-sidebar')) return
  // 朗读中禁用键盘翻页，避免与 TTS 自动翻页冲突
  if (isReadAloudPlaying.value) return
  if (e.key === 'ArrowLeft') { e.preventDefault(); pagePrev() }
  else if (e.key === 'ArrowRight') { e.preventDefault(); pageNext() }
}
const minW = 120
const maxW = 400

const rightPanel = ref('')
const shelfLoading = ref(false)
const shelfError = ref('')
const shelfTotal = ref(0)
const bottomPanelRef = ref<HTMLElement | null>(null)
let panelTrigger: HTMLElement | null = null
watch(rightPanel, async (panel, previous) => {
  if (panel) {
    if (!previous) panelTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    bottomPanelRef.value?.querySelector<HTMLButtonElement>('.close-btn')?.focus()
  } else if (bottomPanelRef.value?.contains(document.activeElement)) {
    await nextTick()
    panelTrigger?.focus()
  }
})
const shelfList = ref<Array<{ id: string; title: string; cover: ArrayBuffer | null; format: string; author: string; progress?: { percentage: number; updatedAt: number; readingTime?: number } }>>([])
const showFullToc = ref(false)
const showFullNav = ref(false) // 全屏导航显示状态
let fullNavTimer: ReturnType<typeof setTimeout> | null = null
const jumpInput = ref(1)
const isJumping = ref(false)
const jumpInputRef1 = ref<HTMLInputElement | null>(null) // 底部功能栏
const jumpInputRef2 = ref<HTMLInputElement | null>(null) // 右侧章节导航

// 划线笔记
const highlights = ref<NoteRecord[]>([])
const showHlToolbar = ref(false)
const hlToolbarPos = ref({ x: 0, y: 0 })
const hlSelectedText = ref('')
const hlColors = ['#ffeb3b', '#4caf50', '#42a5f5', '#ef5350', '#ab47bc']
const hlSelectedColor = ref(hlColors[0])
const hlNoteInput = ref('')
const hlShowNoteInput = ref(false)

// 书签
const bookmarks = ref<BookmarkRecord[]>([])

// 朗读功能
const isReadAloudPlaying = ref(false)
const speechRate = ref(1)
const selectedVoiceName = ref('')
const currentSentenceIndex = ref(0)
let isAutoAdvancingChapter = false // 朗读自动跳章标记

// TTS 是否处于活跃状态（播放中或暂停中）
const isTtsActive = computed(() => ['playing', 'paused', 'buffering', 'retrying'].includes(playbackPhase.value))

// TTS 代理服务器配置（用于非 Edge 浏览器）
const isProxyAvailable = ref<boolean | null>(null)
const themes = [
  { l: '白天', v: 'light' as const },
  { l: '星空', v: 'dark' as const },
  { l: '护眼', v: 'green' as const },
  { l: '羊皮卷', v: 'parchment' as const },
]
const fonts = [
  { l: '默认', v: 0, css: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif' },
  { l: '宋体', v: 1, css: '"Songti SC", "SimSun", "STSong", Georgia, serif' },
  { l: '楷体', v: 2, css: '"Kaiti SC", "STKaiti", "KaiTi", "AR PL UKai CN", serif' },
  { l: '黑体', v: 3, css: '"HeiTi SC", "SimHei", sans-serif' },
  { l: '等宽', v: 4, css: 'Menlo, Monaco, Consolas, "Courier New", monospace' },
  { l: '仿宋', v: 5, css: '"FangSong", "STFangsong", "AR PL FangSong", serif' },
  { l: '魏碑', v: 6, css: '"STWeiti", "WeiBei", "AR PL UKai CN", serif' },
  { l: '行楷', v: 7, css: '"STXingkai", "XingKai", "AR PL UKai CN", serif' },
  { l: '隶书', v: 8, css: '"SimLi", "LiSu", "STLiti", serif' },
  { l: '幼圆', v: 9, css: '"STYouyuan", "YouYuan", serif' },
  { l: '琥珀', v: 10, css: '"STHupo", "HuPo", serif' },
  { l: '新宋', v: 11, css: '"NSongTi", "Songti SC", "SimSun", serif' },
]

const themeClass = computed(() => `theme-${readerStore.theme}`)
const currentContent = computed(() => (book.value?.content?.[currentChapter.value]?.content || ''))

// 将内容按段落分割（当前章 sentences 与"下一章预载"共用的切分逻辑）
function extractParagraphs(content: string): string[] {
  if (!content) return []
  // 按块级 HTML 标签（<p><div><h1-6><blockquote> 等）分割
  // 保留完整标签结构，不再按标点拆分（避免破坏 HTML 标签内的代码）
  // 这能让 EPUB 中的内部链接 <a>、图片等元素被完整保留
  const blockRegex = /<(p|div|h[1-6]|blockquote|li|section|article)\b[^>]*>[\s\S]*?<\/(?:p|div|h[1-6]|blockquote|li|section|article)>/gi
  const matches = content.match(blockRegex)
  if (matches && matches.length > 0) {
    return matches
  }
  // 如果没有块级标签，按 <br> 或换行分割
  return content.split(/\n\s*\n|<br\s*\/?>/gi).filter(s => s.trim().length > 0)
}

const sentences = computed(() => extractParagraphs(currentContent.value))

const sentenceRefs = ref<HTMLElement[]>([])
function setSentenceRef(el: HTMLElement | Element | null, idx: number) {
  if (el && el instanceof HTMLElement) {
    sentenceRefs.value[idx] = el
  }
}

function getFontWeightStyle(fw: number) {
  // 5 档字体粗细：font-weight 真实递进 + -webkit-text-stroke 辅助加粗
  // 避免使用 text-shadow 堆叠，消除边缘重影和模糊
  const map: Record<number, { fontWeight: number; textShadow: string; webkitTextStroke: string; fontSynthesis: string }> = {
    1: { fontWeight: 400, textShadow: 'none', webkitTextStroke: '0px', fontSynthesis: 'none' },
    2: { fontWeight: 500, textShadow: 'none', webkitTextStroke: '0.2px', fontSynthesis: 'none' },
    3: { fontWeight: 600, textShadow: 'none', webkitTextStroke: '0.3px', fontSynthesis: 'none' },
    4: { fontWeight: 700, textShadow: 'none', webkitTextStroke: '0.5px', fontSynthesis: 'none' },
    5: { fontWeight: 800, textShadow: 'none', webkitTextStroke: '0.7px', fontSynthesis: 'none' },
  }
  return map[fw] || map[3]
}

const contentStyle = computed(() => ({
  fontSize: `${14 + readerStore.fontSize * 2}px`,
  fontFamily: fonts[readerStore.fontFamily]?.css || fonts[0].css,
  lineHeight: readerStore.getLineHeight(),
  ...getFontWeightStyle(readerStore.fontWeight),
}))

async function loadBook(id: string, generation = ++bookLoadGeneration) {
  const isCurrentLoad = () => generation === bookLoadGeneration
  bookLoading.value = true
  bookError.value = ''
  try {
  const previousPosition = savePosition()
  progressReady = false
  pdfReady = false
  pendingPdfPosition = null
  void readingSession.start('').catch(error => console.error('[Reader] 保存上一书籍时长失败:', error))
  await previousPosition
  if (!isCurrentLoad()) return
  book.value = null
  restoredScrollAnchor = null
  pageImageSizes.clear()
  rawFile.value = null
  currentFileId.value = ''
  pdfAnnotationLoadError.value = false
  annotationSaveGeneration++
  annotationSaveState.value = 'saved'
  pdfAnnotations.value = []
  annotationMode.value = false
  bookFormat.value = ''
  currentChapter.value = 0
  pageNum.value = 1

  const rec = await StorageService.getBook(id)
  if (!isCurrentLoad()) return
  if (!rec) throw new Error('这本书已不存在，请返回书架重新导入。')
  if (rec) { bookFormat.value = rec.format; rawFile.value = rec.rawFile }
  const loaded = await StorageService.getParsedBook(id)
  if (!isCurrentLoad()) return
  if (!loaded) throw new Error('书籍内容无法读取，请返回书架重新导入。')
  if (loaded) {
    // 防御性消毒：旧书（消毒上线前导入）可能存有未消毒内容。
    // 大书（数千章）全量消毒会让每次打开都卡顿数秒 → 改为按需：
    // 只消毒即将渲染的当前章，其余章节在章节切换时逐章补消毒
    sanitizedChapterIds.value = new Set()
    const firstCh = loaded.content[0]
    if (firstCh) {
      firstCh.content = sanitizeBookHtml(firstCh.content)
      sanitizedChapterIds.value.add(firstCh.id)
    }
    book.value = loaded
  }
  
  // 加载上次阅读进度 - 从 chapterId 转换为 chapterIndex
  const progress = await StorageService.getProgress(id)
  if (!isCurrentLoad()) return
  if (progress?.positionMode === 'pdf') {
    pendingPdfPosition = { id, fraction: progress.position }
    restorePdfPosition()
  }
  if (progress && progress.chapterId && book.value?.content) {
    const idx = book.value.content.findIndex(ch => ch.id === progress.chapterId)
    if (idx >= 0) {
      currentChapter.value = idx
    }
  }
  
  // 加载 PDF 标注
  if (rec?.format === 'pdf' && rec.rawFile) {
    const fileId = getFileIdFromPdf(rec.rawFile)
    currentFileId.value = fileId
    try {
      pdfAnnotations.value = await loadAnnotationsAsync(fileId)
    } catch {
      if (!isCurrentLoad()) return
      // Keep the PDF readable, but prevent a new drawing from replacing an
      // annotation file that could not be read safely.
      pdfAnnotationLoadError.value = true
      pdfAnnotations.value = []
      annotationMode.value = false
    }
  }
  
  await loadHighlights()
  if (!isCurrentLoad()) return
  await loadBookmarks()
  if (!isCurrentLoad()) return
  await nextTick()
  if (!isCurrentLoad()) return
  if (readerStore.readerMode === 'page' && pageModeAvailable.value) {
    recalcPages()
    if (progress?.textAnchor) restoreTextAnchor(progress.textAnchor, 'page')
    else if (progress?.positionMode === 'page') pageNum.value = Math.max(1, Math.min(totalPageNum.value, progress.position))
  } else if (pageModeAvailable.value && progress?.textAnchor) {
    restoreTextAnchor(progress.textAnchor, 'scroll')
  } else if (mainRef.value && progress?.positionMode === 'scroll') {
    mainRef.value.scrollTop = progress.position * Math.max(0, mainRef.value.scrollHeight - mainRef.value.clientHeight)
  }
  activeProgressBookId = id
  progressReady = true
  void readingSession.start(id).catch(error => console.error('[Reader] 保存上一书籍时长失败:', error))
  } catch (error) {
    if (isCurrentLoad()) {
      book.value = null
      bookError.value = error instanceof Error ? error.message : '书籍打开失败，请重试。'
    }
  } finally { if (isCurrentLoad()) bookLoading.value = false }
}

// 监听路由参数变化，支持在书架中切换书籍
watch(bookId, (newId) => {
  const generation = ++bookLoadGeneration
  if (newId) {
    // 换书时无条件停止旧书朗读，避免相同章节下标绕过章节 watcher
    stopReadAloud()
    loadBook(newId, generation)
  }
})

let resizing = false
function startResize() {
  if (!showTocPanel.value) return
  resizing = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  function move(ev: MouseEvent) {
    if (!resizing) return
    const w = ev.clientX
    if (w >= minW && w <= maxW) sidebarWidth.value = w
  }
  function up() {
    if (!resizing) return
    resizing = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    try { localStorage.setItem(profileStorageKey('reader-sidebar-width'), String(sidebarWidth.value)) } catch {}
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

function scrollToChapterStart() {
  if (mainRef.value) mainRef.value.scrollTop = 0
}

async function loadShelf() {
  if (shelfLoading.value) return
  shelfLoading.value = true
  shelfError.value = ''
  try {
    const { books, total } = await StorageService.getBooksPage(0, 20)
    const items = await Promise.all(books.map(async b => {
      const progress = await StorageService.getProgress(b.id)
      return {
        id: b.id, title: b.title, cover: b.cover,
        format: b.format, author: b.author || '',
        progress: progress ? { percentage: progress.percentage, updatedAt: progress.updatedAt, readingTime: progress.readingTime } : undefined
      }
    }))
    if (readerDisposed) return
    for (const url of coverUrlCache.values()) URL.revokeObjectURL(url)
    coverUrlCache.clear()
    shelfTotal.value = total
    // 按最近阅读时间排序，未读的排后面
    shelfList.value = items.sort((a, b) => (b.progress?.updatedAt || 0) - (a.progress?.updatedAt || 0))
  } catch {
    if (!readerDisposed) shelfError.value = t('书架加载失败，请重试。')
  } finally { shelfLoading.value = false }
}
async function openBook(id: string) {
  if (id === bookId.value) return
  rightPanel.value = ''
  await router.push(`/book/${id}`)
}
function toggleRight(p: 'shelf' | 'settings' | 'readAloud' | 'annotations' | 'bookmarks') {
  rightPanel.value = rightPanel.value === p ? '' : p
  if (rightPanel.value === 'shelf') void loadShelf()
}

// 点击主阅读区：切换 UI 显示/隐藏
function handleMainClick(e: Event) {
  // 点击交互元素时不触发
  const target = e.target as HTMLElement
  if (target.closest('a, button, input, select, textarea, .hl-toolbar, .nav-circle, .bottom-bar, .reader-sidebar, .reader-feedback, .right-panel, .annotation-action-btn, .annotation-overlay')) return
  
  if (rightPanel.value) {
    rightPanel.value = ''
  } else {
    uiHidden.value = !uiHidden.value
  }
}

// 划线笔记
async function loadHighlights() {
  if (!bookId.value || !book.value) return
  const id = bookId.value
  const chapterId = book.value.content?.[currentChapter.value]?.id
  const allNotes = await StorageService.getNotes(id)
  if (bookId.value !== id || book.value?.content?.[currentChapter.value]?.id !== chapterId) return
  highlights.value = allNotes.filter(n => n.chapterId === chapterId)
}

function handleTextSelection() {
  const sel = window.getSelection()
  if (!sel || !sel.toString().trim() || sel.isCollapsed) {
    showHlToolbar.value = false
    return
  }
  const text = sel.toString().trim()
  if (text.length > 500) return

  const range = sel.getRangeAt(0)
  const rect = range.getBoundingClientRect()
  const bodyRect = bodyRef.value?.getBoundingClientRect()
  if (!bodyRect) return

  hlToolbarPos.value = {
    x: rect.left - bodyRect.left + rect.width / 2,
    y: rect.top - bodyRect.top - 8,
  }
  hlSelectedText.value = text
  // 保留用户上次选择的颜色，不重置为默认黄色
  hlNoteInput.value = ''
  hlShowNoteInput.value = false
  showHlToolbar.value = true
}


async function saveHighlight() {
  if (!hlSelectedText.value || !bookId.value || !book.value) return
  const chapter = book.value.content?.[currentChapter.value]
  if (!chapter) return

  const note = await StorageService.addNote({
    bookId: bookId.value,
    chapterId: chapter.id || '',
    position: currentChapter.value,
    selectedText: hlSelectedText.value,
    note: hlNoteInput.value,
    highlightColor: hlSelectedColor.value,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })

  highlights.value.push(note)
  showHlToolbar.value = false
  window.getSelection()?.removeAllRanges()
  if (readerStore.readerMode === 'page') { const v = ++recalcVersion; nextTick(() => { if (v === recalcVersion) recalcPages() }) }
}

async function deleteHighlight(id: string) {
  await StorageService.deleteNote(id)
  highlights.value = highlights.value.filter(h => h.id !== id)
  if (readerStore.readerMode === 'page') { const v = ++recalcVersion; nextTick(() => { if (v === recalcVersion) recalcPages() }) }
}

function getChapterTitle(chapterId: string) {
  return book.value?.content?.find(c => c.id === chapterId)?.title || ''
}

// 书签
async function loadBookmarks() {
  if (!bookId.value) return
  const id = bookId.value
  const loaded = await StorageService.getBookmarks(id)
  if (bookId.value === id) bookmarks.value = loaded
}

async function addBookmark() {
  if (!bookId.value || !book.value) return
  const chapter = book.value.content?.[currentChapter.value]
  if (!chapter) return
  const exists = bookmarks.value.some(b => b.chapterId === (chapter.id || '') && b.position === currentChapter.value)
  if (exists) return
  const bm = await StorageService.addBookmark({
    bookId: bookId.value,
    chapterId: chapter.id || '',
    position: currentChapter.value,
    title: chapter.title || `第 ${currentChapter.value + 1} 章`,
    createdAt: Date.now(),
  })
  bookmarks.value.push(bm)
}

async function deleteBookmark(id: string) {
  await StorageService.deleteBookmark(id)
  bookmarks.value = bookmarks.value.filter(b => b.id !== id)
}

function goToBookmark(bm: BookmarkRecord) {
  const idx = book.value?.content?.findIndex(c => c.id === bm.chapterId) ?? -1
  if (idx >= 0) {
    cancelPendingChapterAdvance()
    currentChapter.value = idx
    scrollToChapterStart()
  }
}

// 高亮渲染：在段落文本中搜索并包裹高亮标记
const highlightedSentences = computed(() => {
  const hls = highlights.value
  if (!hls.length) return sentences.value
  return sentences.value.map(html => {
    let result = html
    for (const hl of hls) {
      const escaped = hl.selectedText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      result = result.replace(
        new RegExp(escaped, 'g'),
        m => `<mark class="hl" style="--hl-color:${hl.highlightColor}; background-color: ${hl.highlightColor}">${m}</mark>`
      )
    }
    return result
  })
})

const allHighlights = computed(() => highlights.value)

// 笔记章节筛选
const annotationFilterChapter = ref('')
const annotationChapters = computed(() => {
  const map = new Map<string, { id: string; title: string; count: number }>()
  for (const hl of allHighlights.value) {
    const existing = map.get(hl.chapterId)
    if (existing) { existing.count++ } else {
      map.set(hl.chapterId, { id: hl.chapterId, title: getChapterTitle(hl.chapterId) || '未知章节', count: 1 })
    }
  }
  return Array.from(map.values())
})
const filteredHighlights = computed(() => {
  if (!annotationFilterChapter.value) return allHighlights.value
  return allHighlights.value.filter(h => h.chapterId === annotationFilterChapter.value)
})

// =============================================================================
// =============================================================================
// 朗读功能 — Edge TTS（通过本地代理服务器）
// =============================================================================
// 设计原则：
//   1. 通过本地代理服务器 (localhost:3004) 调用 Edge TTS
//   2. Vite 启动时自动启动代理服务器
//   3. 移动端使用 Web Speech API

// ---- Platform detection ----
// 移动端（Android / iOS / Capacitor）使用 Web Speech API
const isMobilePlatform = computed(() => {
  if (typeof navigator === 'undefined') return true
  const ua = navigator.userAgent.toLowerCase()
  return /android|iphone|ipad|ipod/.test(ua) || /capacitor/.test(ua)
})
const ttsEngine = computed(() => {
  // 第 3 层兜底：Edge 与本地都不可用 → 本次会话强制走系统语音
  if (forceSpeechFallback.value) return 'speech'
  // 用户显式选了系统语音，或移动平台 → 系统语音
  if (selectedVoiceName.value.startsWith('speech:')) return 'speech'
  return isMobilePlatform.value ? 'speech' : 'edge'
})

// ---- Web Speech API (Mobile) 状态 ----

// ---- 状态 ----
const isSpeechError = ref(false)
const playbackPhase = ref<PlaybackPhase>('idle')
const playbackError = ref('')
const voiceCache = ref<Array<{ id: string; name: string; gender: string; style: string; group?: string }>>([])
const isVoicesLoaded = ref(false)
const voicesLoading = ref(false)
const voicesError = ref('')
let voiceLoadTask: Promise<void> | null = null
let ttsAbort: AbortController | null = null

// ---- Edge TTS 配置 ----
const TTS_PROXY_URL = 'http://localhost:3004/api/tts'
let proxyCheckTimer: number | null = null

// ---- Edge TTS 缓冲池参数 ----
const TTS_FETCH_TIMEOUT = 15000      // 单句合成 fetch 超时 15s（首次冷启动可能较慢）
const TTS_RETRY_BEFORE_SKIP = 1      // 单句合成失败重试次数，仍失败则跳到下一句
// 已合成音频缓存：整章音频全部就绪后才开始播放。
const audioCache = new Map<number, { blob: Blob; url: string }>()
const chapterAudioRequests = new Map<number, Promise<Blob>>()

// Edge 增强音色（仅代理可用时展示）
const EDGE_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', gender: '女', style: '温暖' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓依', gender: '女', style: '活泼' },
  { id: 'zh-CN-YunjianNeural', name: '云健', gender: '男', style: '激情' },
  { id: 'zh-CN-YunxiNeural', name: '云希', gender: '男', style: '阳光' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏', gender: '男', style: '可爱' },
  { id: 'zh-CN-YunyangNeural', name: '云扬', gender: '男', style: '专业' },
]

// ---- Toast 提示 ----
let ttsToastTimer: number | null = null
function showTtsToast(msg: string, duration = 3000) {
  const existing = document.getElementById('tts-toast')
  if (existing) existing.remove()
  if (ttsToastTimer) { clearTimeout(ttsToastTimer); ttsToastTimer = null }
  const el = document.createElement('div')
  el.id = 'tts-toast'
  el.textContent = msg
  Object.assign(el.style, {
    position: 'fixed', bottom: '80px', left: '50%', transform: 'translateX(-50%)',
    padding: '8px 20px', borderRadius: '20px', fontSize: '13px', color: '#fff',
    background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)', zIndex: '9999',
    transition: 'opacity 0.3s', opacity: '1', pointerEvents: 'none'
  })
  document.body.appendChild(el)
  ttsToastTimer = window.setTimeout(() => {
    el.style.opacity = '0'
    setTimeout(() => el.remove(), 300)
  }, duration)
}

// ---- 健康检查（仅用于本地代理回退检测） ----
async function quickHealthCheck(): Promise<boolean> {
  try {
    const healthUrl = TTS_PROXY_URL.replace('/api/tts', '/api/health')
    const resp = await fetch(healthUrl, { signal: AbortSignal.timeout(2000) })
    return resp.ok
  } catch { return false }
}

function startProxyHealthCheck() {
  stopProxyHealthCheck()
  // 启动时立即检测一次
  quickHealthCheck().then(available => {
    isProxyAvailable.value = available
  })
  
  proxyCheckTimer = window.setInterval(async () => {
    const available = await quickHealthCheck()
    if (isProxyAvailable.value !== available) {
      isProxyAvailable.value = available
      if (available) {
        showTtsToast(t('TTS 代理已就绪'), 2000)
      } else {
        showTtsToast(t('TTS 代理不可用'), 3000)
      }
    }
  }, 30000)
}

function stopProxyHealthCheck() {
  if (proxyCheckTimer !== null) {
    clearInterval(proxyCheckTimer)
    proxyCheckTimer = null
  }
}

// Local device operations own their polling and cleanup outside the reader view.
const { localTtsStatus, gpuBusy, gpuError, configureGpu, refreshLocalTtsStatus, downloadLocalModel } = useLocalTts({
  mobile: isMobilePlatform, playbackPhase, voicesError,
  notify: showTtsToast, translate: t, onInstalled: () => loadAllVoices(true),
})
// 第 3 层兜底：Edge 与本地都不可用时，本次朗读会话强制切换系统语音
const forceSpeechFallback = ref(false)
const defaultSpeechVoice = ref(false)

// 系统语音友好名：提取人名并映射中文（如 "Microsoft Huihui - Chinese (Simplified, PRC)" → 慧慧）
const SYSTEM_VOICE_NAME_MAP: Record<string, { cn: string; gender: string }> = {
  Huihui: { cn: '慧慧', gender: '女' },
  Kangkang: { cn: '康康', gender: '男' },
  Yaoyao: { cn: '瑶瑶', gender: '女' },
  Xiaoxiao: { cn: '晓晓', gender: '女' },
  Xiaoyi: { cn: '晓依', gender: '女' },
  Yunxi: { cn: '云希', gender: '男' },
  Yunjian: { cn: '云健', gender: '男' },
  Yunyang: { cn: '云扬', gender: '男' },
  Yunxia: { cn: '云夏', gender: '男' },
  Zira: { cn: 'Zira', gender: '女' },
  David: { cn: 'David', gender: '男' },
}
function friendlyVoiceName(rawName: string): { name: string; gender: string } {
  // 去掉厂商前缀和地区后缀，提取核心人名
  const core = rawName
    .replace(/^Microsoft\s*/i, '')
    .replace(/^Google\s*/i, '')
    .replace(/\s*-\s*(Chinese|English).*$/i, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/\s*(Online|Natural|Desktop).*$/i, '')
    .trim()
  const known = SYSTEM_VOICE_NAME_MAP[core]
  if (known) return { name: known.cn, gender: known.gender }
  return { name: core || rawName, gender: '' }
}

function publishVoices(voices: typeof voiceCache.value, restoreSaved = false) {
  voiceCache.value = voices
  let saved = ''
  try { saved = localStorage.getItem(profileStorageKey('reader-voice')) || '' } catch {}
  const preferred = restoreSaved ? saved || selectedVoiceName.value : selectedVoiceName.value || saved
  if (voices.some(voice => voice.id === preferred)) selectedVoiceName.value = preferred
  else if (!voices.some(voice => voice.id === selectedVoiceName.value)) selectedVoiceName.value = voices[0]?.id || ''
}

function loadAllVoices(refresh = false): Promise<void> {
  if (voiceLoadTask) return voiceLoadTask
  if (isVoicesLoaded.value && !refresh) return Promise.resolve()
  voicesLoading.value = true
  voicesError.value = ''
  // Online voices are known up front. A slow device voice list or offline
  // package check must not keep every voice behind a loading screen.
  if (!isMobilePlatform.value) {
    const existing = voiceCache.value.filter(voice => voice.group !== 'edge')
    publishVoices([...EDGE_VOICES.map(voice => ({ ...voice, id: 'edge:' + voice.id, group: 'edge' })), ...existing], true)
  }
  const initialSelection = selectedVoiceName.value
  voiceLoadTask = (async () => {
    const systemTask = new Promise<SpeechSynthesisVoice[]>(resolve => {
      const synth = window.speechSynthesis
      if (!synth) { resolve([]); return }
      const immediate = synth.getVoices()
      if (immediate.length) { resolve(immediate); return }
      const finish = () => {
        clearTimeout(timer)
        synth.removeEventListener('voiceschanged', finish)
        resolve(synth.getVoices())
      }
      const timer = window.setTimeout(finish, 2000)
      synth.addEventListener('voiceschanged', finish, { once: true })
    }).then(all => {
      if (readerDisposed) return
      const zh = all.filter(voice => voice.lang.startsWith('zh'))
      const seen = new Set<string>()
      const voices = (zh.length ? zh : all).filter(voice => {
        if (seen.has(voice.name)) return false
        seen.add(voice.name)
        return true
      }).map(voice => ({
        id: 'speech:' + voice.name, ...friendlyVoiceName(voice.name), style: '设备语音', group: 'speech',
      }))
      if (!voices.length && window.speechSynthesis) voices.push({ id: 'speech:default', name: '默认语音', gender: '', style: '设备语音', group: 'speech' })
      publishVoices([...voiceCache.value.filter(voice => voice.group !== 'speech'), ...voices], selectedVoiceName.value === initialSelection)
    })
    const localTask = isMobilePlatform.value ? Promise.resolve() : refreshLocalTtsStatus().then(() => {
      if (readerDisposed) return
      const localVoices: typeof voiceCache.value = []
      if (localTtsStatus.value?.melo) localVoices.push({ id: 'local:melo', name: 'MeloTTS', gender: '女', style: '离线', group: 'local' })
      if (localTtsStatus.value?.kokoro) {
        for (const sid of [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]) {
          localVoices.push({ id: `local:kokoro:${sid}`, name: `Kokoro #${sid}`, gender: sid < 50 ? '女' : '男', style: '离线', group: 'local' })
        }
      }
      publishVoices([...voiceCache.value.filter(voice => voice.group !== 'local'), ...localVoices], selectedVoiceName.value === initialSelection)
    }).catch(error => { if (!readerDisposed) voicesError.value = error.message })
    await Promise.allSettled([systemTask, localTask])
    if (!readerDisposed) {
      isVoicesLoaded.value = true
      if (!voiceCache.value.length) voicesError.value = t('暂未发现可用音色，请检查设备语音后重试。')
    }
  })().finally(() => {
    voicesLoading.value = false
    voiceLoadTask = null
  })
  return voiceLoadTask
}

// ---- 判断当前语音属于哪个引擎 ----
// ---- Edge TTS 引擎 ----
let ttsState: 'idle' | 'playing' | 'paused' = 'idle'
let ttsGeneration = 0  // 每 start/stop 递增，用于打断幽灵链
let pendingReadAloudGeneration: number | null = null

// ---- Edge TTS 引擎 ----

let chapterPlayer: ReturnType<typeof playChapter> | null = null
let useMediaElement = false
let currentAudio: HTMLAudioElement | null = null

function releaseCurrentAudio() {
  chapterPlayer?.stop()
  chapterPlayer = null
  if (currentAudio) {
    currentAudio.onplay = null
    currentAudio.onended = null
    currentAudio.onerror = null
    currentAudio.pause()
    if (currentAudio.src?.startsWith('blob:') && !Array.from(audioCache.values()).some(item => item.url === currentAudio?.src)) {
      URL.revokeObjectURL(currentAudio.src)
    }
    currentAudio.src = ''
    currentAudio = null
  }
}
// 清空整个音频缓存（停止/换音色/换语速时调用）
function clearAudioCache() {
  for (const item of audioCache.values()) URL.revokeObjectURL(item.url)
  audioCache.clear()
}
// 丢弃已离开播放窗口的旧缓存，控制内存占用
function trimAudioCache(keepFrom: number) {
  // 整章缓存要保留到停止或换章，段落跳转才不会重新合成。
  if (chapterBuffer.value?.phase === 'complete') return
  for (const idx of Array.from(audioCache.keys())) {
    if (idx < keepFrom) {
      URL.revokeObjectURL(audioCache.get(idx)!.url)
      audioCache.delete(idx)
    }
  }
}

function getRateStr(): string {
  const pct = Math.round((speechRate.value - 1) * 100)
  return (pct >= 0 ? '+' : '') + pct + '%'
}

// ---- TTS 合成（通过本地代理服务器，服务端内部 Edge→本地降级） ----
// 带独立的超时控制，超时即视为失败，避免干等
let lastEngineNotified = '' // 记录上次提示过的引擎，避免每句都弹 toast
async function synthesizeViaEdge(text: string, voice: string, timeoutMs = TTS_FETCH_TIMEOUT, externalSignal?: AbortSignal): Promise<Blob> {
  const timeoutCtrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; timeoutCtrl.abort() }, timeoutMs)
  // 任一信号触发都终止请求。外部信号（下一章预载通道）提供时只用它——
  // 跨章切换的 ttsAbort.abort() 不能误杀需要跨章存活的预载请求
  const signals: AbortSignal[] = []
  if (externalSignal) signals.push(externalSignal)
  else if (ttsAbort?.signal) signals.push(ttsAbort.signal)
  const onAbort = () => timeoutCtrl.abort()
  if (signals.some(s => s.aborted)) {
    clearTimeout(timer)
    const e = new Error('aborted')
    e.name = 'AbortError'
    throw e
  }
  signals.forEach(s => s.addEventListener('abort', onAbort))
  try {
    const resp = await ttsFetch(TTS_PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, rate: getRateStr(), volume: '+0%', pitch: '+0Hz' }),
      signal: timeoutCtrl.signal
    })
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '')
      let code = ''
      try { code = JSON.parse(errBody)?.code || '' } catch {}
      const e = new Error(`TTS 代理返回 ${resp.status}: ${errBody}`) as Error & { code?: string }
      e.code = code
      throw e
    }
    // 服务端降级提示：Edge 挂了走本地离线时，轻提示一次
    const engine = resp.headers.get('X-TTS-Engine') || 'edge'
    if (engine === 'local' && !voice.startsWith('local:') && lastEngineNotified !== 'local') {
      lastEngineNotified = 'local'
      showTtsToast(t('在线朗读不可用，已切换本地离线语音'), 3500)
    } else if (engine === 'edge' && lastEngineNotified === 'local') {
      lastEngineNotified = 'edge'
      showTtsToast(t('在线朗读已恢复'), 2500)
    }
    const ab = await resp.arrayBuffer()
    const ct = resp.headers.get('Content-Type') || 'audio/mpeg'
    return new Blob([ab], { type: ct })
  } catch (err: any) {
    // 区分"超时"和"被 abort（停止朗读 / 外部通道取消）"
    if (!timedOut && signals.some(s => s.aborted)) {
      const e = new Error('aborted')
      e.name = 'AbortError'
      throw e
    }
    if (timedOut) throw new Error('TTS 合成超时')
    throw err
  } finally {
    clearTimeout(timer)
    signals.forEach(s => s.removeEventListener('abort', onAbort))
  }
}

// ---- 本章音频加载：整章全部就绪后才开始播放 ----
const chapterBuffer = ref<AudioBufferProgress | null>(null)
const chapterLoading = computed(() => chapterBuffer.value?.phase === 'loading' ? chapterBuffer.value : null)
let chapterLoadInFlight = false
let chapterLoadGeneration = 0
let chapterLoadAbort: AbortController | null = null
let chapterNeedsSystemVoice = false

function cancelChapterLoad() {
  chapterNeedsSystemVoice = false
  chapterLoadGeneration++
  chapterLoadAbort?.abort()
  chapterLoadAbort = null
  chapterLoadInFlight = false
  chapterBuffer.value = null
  chapterAudioRequests.clear()
}

/** 合成全章音频入缓存；返回 false 表示被取消。
 *  Edge 在线引擎 4 路并发；本地引擎 CPU 推理
 *  受物理核心限制，保持串行由服务端 FIFO 调度。 */
async function loadChapterAudio(): Promise<boolean> {
  const gen = ++chapterLoadGeneration
  const chapter = currentChapter.value
  chapterLoadAbort = new AbortController()
  const chapterSignal = chapterLoadAbort.signal
  chapterLoadInFlight = true
  const total = sentences.value.length
  chapterBuffer.value = { total, done: 0, failed: 0, chapter, phase: 'loading' }

  const isLocal = selectedVoiceName.value.startsWith('local:')
  const voice = selectedVoiceName.value.replace('edge:', '')
  const timeout = isLocal ? 30000 : TTS_FETCH_TIMEOUT

  // 构建全章任务；已缓存和空段跳过，重试时只补未成功的段落。
  const tasks: Array<{ index: number; text: string }> = []
  let skipped = 0
  for (let i = 0; i < total; i++) {
    if (audioCache.has(i)) { skipped++; continue }
    const text = sentences.value[i].replace(/<[^>]*>/g, ' ').trim()
    if (!text) { skipped++; continue }
    tasks.push({ index: i, text })
  }

  if (tasks.length === 0) {
    chapterLoadInFlight = false
    chapterBuffer.value = { total, done: total, failed: 0, chapter, phase: 'complete' }
    return true
  }

  chapterBuffer.value = { total, done: skipped, failed: 0, chapter, phase: 'loading' }

  const stillValid = () => gen === chapterLoadGeneration
    && currentChapter.value === chapter
    && !!chapterLoadAbort
    && !chapterLoadAbort.signal.aborted
  let unavailable = 0
  const workerOptions = (batch: Array<{ index: number; text: string }>) => runSynthWorkers(batch, {
    voice, timeoutMs: timeout, signal: chapterSignal,
    inFlight: chapterAudioRequests,
    concurrency: isLocal ? 1 : 4,
    stillValid,
    onDone: () => {
      if (gen !== chapterLoadGeneration || chapterBuffer.value?.chapter !== chapter) return
      chapterBuffer.value.done++
    },
    onFail: error => {
      if (error?.code === 'NO_LOCAL') unavailable++
      if (gen === chapterLoadGeneration && chapterBuffer.value?.chapter === chapter) chapterBuffer.value.failed++
    },
    onStore: (i, blob) => {
      if (!audioCache.has(i) && stillValid()) audioCache.set(i, { blob, url: URL.createObjectURL(blob) })
    },
  })

  // 等待全章所有合成任务结束后再交给播放端。
  const ok = await workerOptions(tasks)
  if (!ok || gen !== chapterLoadGeneration || currentChapter.value !== chapter) {
    if (gen === chapterLoadGeneration) chapterLoadInFlight = false
    if (gen === chapterLoadGeneration && chapterBuffer.value?.chapter === chapter) chapterBuffer.value = null
    return false
  }

  chapterLoadInFlight = false
  const failed = chapterBuffer.value?.chapter === chapter ? chapterBuffer.value.failed : 0
  chapterNeedsSystemVoice = unavailable === tasks.length && !audioCache.size
  if (chapterBuffer.value?.chapter === chapter) chapterBuffer.value.phase = failed ? 'error' : 'complete'
  if (!failed) maybePreloadNextChapter()
  return true
}

// ---- 并发合成工作池 ----
async function runSynthWorkers(
  tasks: Array<{ index: number; text: string }>,
  opts: {
    voice: string
    timeoutMs: number
    signal: AbortSignal
    concurrency: number
    stillValid: () => boolean
    onDone: () => void
    onFail: (error: { code?: string }) => void
    onStore: (index: number, blob: Blob) => void
    inFlight?: Map<number, Promise<Blob>>
  }
): Promise<boolean> {
  let aborted = false
  let cursor = 0
  const worker = async () => {
    while (!aborted && opts.stillValid()) {
      if (cursor >= tasks.length) return
      const task = tasks[cursor++]
      const request = synthesizeViaEdge(task.text, opts.voice, opts.timeoutMs, opts.signal)
      opts.inFlight?.set(task.index, request)
      try {
        const blob = await request
        if (aborted || !opts.stillValid()) return
        opts.onStore(task.index, blob)
        opts.onDone()
      } catch (err: any) {
        if (aborted || err.name === 'AbortError' || !opts.stillValid()) { aborted = true; return }
        opts.onFail(err)
        console.warn(`[TTS] 批量合成第${task.index + 1}段失败:`, err.message)
      } finally {
        if (opts.inFlight?.get(task.index) === request) opts.inFlight.delete(task.index)
      }
    }
  }
  const n = Math.max(1, Math.min(opts.concurrency, tasks.length))
  await Promise.all(Array.from({ length: n }, worker))
  return !aborted
}

// 单句重试计数（per-index），用于"重试1次后跳过"
const retryMap = new Map<number, number>()

// ---- 自动预载下一章 ----
// 独立的章缓存 + 独立的中止通道：跨章切换（stopReadAloud + ttsAbort.abort）不会误杀它；
// 仅在换音色/换语速/手动跳章/组件卸载时作废。
const nextChapterCache = ref<{
  chapter: number
  entries: Map<number, { blob: Blob; url: string }>
  complete: boolean
} | null>(null)
const nextPreloading = ref<{ total: number; done: number } | null>(null)
let nextPreloadGeneration = 0
let nextPreloadAbort: AbortController | null = null
let nextPreloadTask: Promise<void> | null = null

function cancelNextPreload() {
  nextPreloadGeneration++
  nextPreloadAbort?.abort()
  nextPreloadAbort = null
  nextPreloadTask = null
  nextPreloading.value = null
  if (nextChapterCache.value) {
    for (const e of nextChapterCache.value.entries.values()) URL.revokeObjectURL(e.url)
    nextChapterCache.value = null
  }
}

const nextChapterReady = computed(() => nextChapterCache.value?.chapter === currentChapter.value + 1 && nextChapterCache.value.complete)

// 章节切换时提升：若预载的正是新当前章，把缓存整体并入 audioCache（零合成等待开播）
function promoteNextChapterCache() {
  const nc = nextChapterCache.value
  if (!nc || nc.chapter !== currentChapter.value) return
  for (const [i, e] of nc.entries) {
    if (!audioCache.has(i)) audioCache.set(i, e)
    else URL.revokeObjectURL(e.url)
  }
  nextPreloadTask = null
  nextChapterCache.value = null
}

// 本章一开始朗读就预载下一章（新模型唯一触发点，无需等待本章临近结尾）
function maybePreloadNextChapter() {
  if (isMobilePlatform.value) return
  if (selectedVoiceName.value.startsWith('speech:')) return   // 系统语音无合成概念
  if (chapterLoadInFlight || nextPreloading.value) return     // 已有加载/预载任务
  if (nextChapterCache.value) return                          // 已预载过下一章
  if (!book.value) return
  const next = currentChapter.value + 1
  if (next >= book.value.content.length) return               // 已是最后一章
  nextPreloadTask = startNextChapterPreload(next)
}

async function startNextChapterPreload(chapter: number) {
  const gen = ++nextPreloadGeneration
  const abort = new AbortController()
  nextPreloadAbort = abort
  const chapterData = book.value?.content?.[chapter]
  if (!chapterData) return
  sanitizeChapterIfNeeded(chapterData)
  const paragraphs = extractParagraphs(chapterData.content)
  const tasks = paragraphs.flatMap((html, index) => {
    const text = html.replace(/<[^>]*>/g, ' ').trim()
    return text ? [{ index, text }] : []
  })
  if (tasks.length === 0) {
    if (gen === nextPreloadGeneration) nextPreloadAbort = null
    return
  }

  const entries = new Map<number, { blob: Blob; url: string }>()
  nextChapterCache.value = { chapter, entries, complete: false }
  nextPreloading.value = { total: tasks.length, done: 0 }

  const isLocal = selectedVoiceName.value.startsWith('local:')
  const voice = selectedVoiceName.value.replace('edge:', '')
  const timeout = isLocal ? 30000 : TTS_FETCH_TIMEOUT

  await runSynthWorkers(tasks, {
    voice,
    timeoutMs: timeout,
    signal: abort.signal,
    concurrency: isLocal ? 1 : 4,
    stillValid: () => gen === nextPreloadGeneration && !abort.signal.aborted,
    onDone: () => {
      if (nextPreloading.value) nextPreloading.value.done++
      if (chapterBuffer.value?.chapter === chapter && chapterBuffer.value.phase === 'loading') chapterBuffer.value.done++
    },
    onFail: () => { console.warn(`[TTS] 下一章预载部分段落失败，保留已缓存部分`) },
    onStore: (i, blob) => {
      if (!entries.has(i)) entries.set(i, { blob, url: URL.createObjectURL(blob) })
    },
  })

  if (gen !== nextPreloadGeneration) return
  nextPreloading.value = null
  nextPreloadAbort = null
  const complete = entries.size === tasks.length
  if (nextChapterCache.value?.chapter === chapter) nextChapterCache.value.complete = complete
  if (currentChapter.value === chapter) return
  const title = book.value?.content?.[chapter]?.title || `第 ${chapter + 1} 章`
  showTtsToast(t(complete ? '下一章「{title}」音频已就绪' : '下一章「{title}」已准备部分音频', { title }), 3000)
}

function markPlaying(index: number) {
  isReadAloudPlaying.value = true
  playbackPhase.value = 'playing'
  playbackError.value = ''
  ttsState = 'playing'
  currentSentenceIndex.value = index
  scrollToSentence(index)
}

// 在线与离线音频都从整章缓存播放。兼容模式沿用逐段播放、失败重试和降级。
async function playEdgeSentence(index: number) {
  const gen = ttsGeneration
  if (ttsAbort?.signal.aborted) return
  const paragraphs = sentences.value
  while (index < paragraphs.length && !paragraphs[index].replace(/<[^>]*>/g, ' ').trim()) index++
  if (index >= sentences.value.length) { tryNextChapter(); return }

  const text = sentences.value[index].replace(/<[^>]*>/g, ' ').trim()
  releaseCurrentAudio()
  ttsState = 'playing'
  playbackPhase.value = 'buffering'
  isReadAloudPlaying.value = false
  currentSentenceIndex.value = index

  if (!useMediaElement && chapterBuffer.value?.phase === 'complete' && typeof AudioContext !== 'undefined') {
    try {
      chapterPlayer = playChapter({
        start: index, count: paragraphs.length, rate: speechRate.value,
        segment: i => {
          const blob = audioCache.get(i)?.blob
          if (blob) return { blob, text: paragraphs[i].replace(/<[^>]*>/g, ' ').trim() }
        },
        onPlaying: i => { if (gen === ttsGeneration) markPlaying(i) },
        onEnd: () => {
          if (gen !== ttsGeneration) return
          chapterPlayer = null
          tryNextChapter()
        },
        onFallback: i => {
          if (gen !== ttsGeneration) return
          useMediaElement = true
          void playEdgeSentence(i)
        },
      })
      return
    } catch {
      // 浏览器可能拒绝创建 AudioContext，保留原有播放路径。
      useMediaElement = true
    }
  }

  // 优先用缓存命中；否则现场合成
  let url: string
  let chapterCachedUrl = false
  const cached = audioCache.get(index)
  if (cached) {
    url = cached.url
    chapterCachedUrl = true
  } else {
    try {
      const voice = selectedVoiceName.value.replace('edge:', '')
      // Playback can catch up with preloading, especially with a serial local
      // engine. Wait for that paragraph's existing job instead of queuing it twice.
      const blob = await (chapterAudioRequests.get(index) || synthesizeViaEdge(text, voice))
      if (gen !== ttsGeneration) return
      const prepared = audioCache.get(index)
      if (prepared) {
        url = prepared.url
        chapterCachedUrl = true
      } else {
        url = URL.createObjectURL(blob)
      }
    } catch (err: any) {
      if (err.name === 'AbortError') return
      if (gen !== ttsGeneration) return
      lastServerErrorCode = err.code || ''
      console.warn(`[TTS] 第${index}句合成失败:`, err.message)
      handleEdgeError(index)
      return
    }
  }

  if (gen !== ttsGeneration) {
    if (!chapterCachedUrl) URL.revokeObjectURL(url)
    return
  }

  // 当前段开始前，回收已经离开的播放窗口。
  trimAudioCache(index)

  const audio = new Audio(url)
  currentAudio = audio

  audio.onplay = () => {
    if (gen === ttsGeneration && currentAudio === audio) markPlaying(index)
  }
  audio.onended = () => {
    if (gen !== ttsGeneration || currentAudio !== audio) return
    if (!chapterCachedUrl) URL.revokeObjectURL(url)
    currentAudio = null
    advanceToNext(index)
  }
  audio.onerror = () => {
    if (gen !== ttsGeneration || currentAudio !== audio) return
    if (!chapterCachedUrl) URL.revokeObjectURL(url)
    currentAudio = null
    console.warn(`[TTS] 第${index}句音频播放失败`)
    handleEdgeError(index)
  }

  audio.play().catch(() => {
    if (gen !== ttsGeneration || currentAudio !== audio) return
    if (!chapterCachedUrl) URL.revokeObjectURL(url)
    currentAudio = null
    handleEdgeError(index)
  })
}

// ---- Edge/本地 TTS 错误处理：重试 1 次 → 第 3 层兜底（系统语音）或跳过 ----
function handleEdgeError(index: number) {
  isSpeechError.value = true
  playbackPhase.value = 'retrying'
  isReadAloudPlaying.value = false
  const tries = (retryMap.get(index) || 0) + 1
  retryMap.set(index, tries)

  if (tries <= TTS_RETRY_BEFORE_SKIP) {
    const delay = Math.min(500 * Math.pow(2, tries - 1), 2000)
    const gen = ttsGeneration
    setTimeout(() => {
      if (gen !== ttsGeneration) return
      isSpeechError.value = false
      playEdgeSentence(index)
    }, delay)
  } else {
    retryMap.delete(index)
    // 重试已达上限：
    // - 若错误码为 NO_LOCAL（服务端 Edge 与本地都失败）→ 启用第 3 层兜底，本会话改用系统语音
    // - 否则跳过该句继续
    if (forceSpeechFallback.value || lastServerErrorCode === 'NO_LOCAL') {
      if (!forceSpeechFallback.value) {
        forceSpeechFallback.value = true
        showTtsToast(t('在线与离线语音均不可用，已切换系统语音朗读'), 4000)
        retryCount2.value = 0
      }
      isSpeechError.value = false
      // 清空在飞的 Edge 预取，转用系统语音继续当前句
      clearAudioCache()
      cancelChapterLoad()
      cancelNextPreload()
      ttsGeneration++
      ttsAbort?.abort()
      ttsAbort = null
      releaseCurrentAudio()
      playSpeechSentence(index)
      return
    }
    showTtsToast(t('第 {count} 句朗读失败，已跳过', { count: index + 1 }), 2500)
    isSpeechError.value = false
    advanceToNext(index)
  }
}

// 最近一次服务端返回的错误码（用于识别 NO_LOCAL）
let lastServerErrorCode = ''
// 系统语音兜底的重试计数（独立于 retryMap，避免污染正常流）
const retryCount2 = ref(0)

// ---- Web Speech API (Mobile) 引擎 ----
function stopSpeechSynthesis() {
  window.speechSynthesis?.cancel()
}


async function playSpeechSentence(index: number, useDefaultVoice = defaultSpeechVoice.value) {
  const gen = ttsGeneration
  if (gen !== ttsGeneration) return
  if (index >= sentences.value.length) { tryNextChapter(); return }

  const text = sentences.value[index].replace(/<[^>]*>/g, ' ').trim()
  if (!text) { advanceToNext(index); return }
  playbackPhase.value = 'buffering'
  currentSentenceIndex.value = index
  if (!window.speechSynthesis) {
    stopReadAloud()
    playbackPhase.value = 'error'
    playbackError.value = t('当前设备没有可用的系统语音，请选择其他音色。')
    return
  }

  // 取消正在播放的语音
  window.speechSynthesis.cancel()
  defaultSpeechVoice.value = useDefaultVoice

  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'zh-CN'
  utterance.rate = speechRate.value

  // 选择语音；useDefaultVoice=true 时跳过指定音色（幽灵音色降级：换浏览器默认引擎）
  const voiceId = selectedVoiceName.value
  if (!useDefaultVoice && voiceId && voiceId.startsWith('speech:')) {
    const voiceName = voiceId.replace('speech:', '')
    if (voiceName !== 'default') {
      const voices = window.speechSynthesis.getVoices()
      const matched = voices.find(v => v.name === voiceName)
      if (matched) utterance.voice = matched
    }
  } else if (!useDefaultVoice) {
    // 自动选择中文语音
    const voices = window.speechSynthesis.getVoices()
    const zhVoice = voices.find(v => v.lang.startsWith('zh'))
    if (zhVoice) utterance.voice = zhVoice
  }

  utterance.onstart = () => {
    if (gen !== ttsGeneration) return
    isReadAloudPlaying.value = true
    playbackPhase.value = 'playing'
    playbackError.value = ''
    ttsState = 'playing'
    currentSentenceIndex.value = index
    scrollToSentence(index)
  }

  utterance.onend = () => {
    if (gen !== ttsGeneration) return
    advanceToNext(index)
  }

  utterance.onerror = (e) => {
    if (gen !== ttsGeneration) return
    console.warn('[TTS][Speech] 播放出错:', e.error)
    handleSpeechError(index)
  }

  window.speechSynthesis.speak(utterance)
}

// ---- SpeechSynthesis 错误处理（per-index，与 Edge 引擎一致） ----
function handleSpeechError(index: number) {
  isSpeechError.value = true
  playbackPhase.value = 'retrying'
  isReadAloudPlaying.value = false
  const tries = (retryMap.get(index) || 0) + 1
  retryMap.set(index, tries)

  if (tries <= TTS_RETRY_BEFORE_SKIP) {
    const delay = Math.min(500 * Math.pow(2, tries - 1), 2000)
    const gen = ttsGeneration
    // 唯一一次重试就换默认语音，并在本次会话中继续使用它。
    setTimeout(() => {
      if (gen !== ttsGeneration) return
      isSpeechError.value = false
      playSpeechSentence(index, true)
    }, delay)
  } else {
    retryMap.delete(index)
    stopReadAloud()
    playbackPhase.value = 'error'
    playbackError.value = t('这个声音暂时无法播放，请重新尝试或换一个音色。')
  }
}

// ---- 统一推进 ----
function advanceToNext(currentIdx: number) {
  if (currentIdx < sentences.value.length - 1) {
    const next = currentIdx + 1
    if (ttsEngine.value === 'edge') {
      // 优先播放缓存，尚未就绪的段落现场准备。
      playEdgeSentence(next)
    } else {
      playSpeechSentence(next)
    }
  } else {
    tryNextChapter()
  }
}

// ---- 自动跳章 ----
let nextChapterTimer: number | null = null
function cancelPendingChapterAdvance() {
  if (!nextChapterTimer) {
    isAutoAdvancingChapter = false
    return
  }
  clearTimeout(nextChapterTimer)
  nextChapterTimer = null
  isAutoAdvancingChapter = false
  // 自动跳章已推进章节但尚未开播：手动导航打断后旧音频已结束、新章不会开播，
  // 直接停止以免停在"播放中"却没有声音（跳到同一章时章节 watcher 不会触发）
  stopReadAloud()
}

function tryNextChapter() {
  if (isAutoAdvancingChapter) return
  if (currentChapter.value < (book.value?.content?.length || 1) - 1) {
    isAutoAdvancingChapter = true
    currentChapter.value++
    if (nextChapterTimer) clearTimeout(nextChapterTimer)
    const gen = ttsGeneration
    nextChapterTimer = window.setTimeout(() => {
      nextChapterTimer = null
      if (gen !== ttsGeneration) {
        isAutoAdvancingChapter = false
        return
      }
      isAutoAdvancingChapter = false
      // keepNextCache=true：下一章预载缓存穿越跳章，由 startReadAloud 里的 promote 并入
      stopReadAloud(true)
      startReadAloud(0, true) // skipVoiceLoad；startReadAloud 内部会 promote
    }, 300)
  } else {
    stopReadAloud()
  }
}

// ---- 生命周期 ----
function stopReadAloud(keepNextCache = false, keepAudioCache = false) {
  ttsGeneration++
  ttsAbort?.abort()
  ttsAbort = null
  releaseCurrentAudio()
  if (!keepAudioCache) clearAudioCache()
  retryMap.clear()
  cancelChapterLoad()
  if (!keepNextCache) {
    useMediaElement = false
    cancelNextPreload()
    forceSpeechFallback.value = false
    lastServerErrorCode = ''
  }
  cancelPendingChapterAdvance()
  stopProxyHealthCheck()
  stopSpeechSynthesis()
  defaultSpeechVoice.value = false
  isReadAloudPlaying.value = false
  isSpeechError.value = false
  playbackPhase.value = 'idle'
  playbackError.value = ''
  ttsState = 'idle'
  pendingReadAloudGeneration = null
}

async function startReadAloud(startIndex: number, skipVoiceLoad = false) {
  const retryingChapter = chapterBuffer.value?.phase === 'error'
  // keepNextCache=true：下一章预载缓存需要存活，紧随其后的 promote 会并入新章
  stopReadAloud(true, retryingChapter)
  if (ttsEngine.value === 'edge' && !useMediaElement) warmChapterAudioContext()
  const gen = ttsGeneration
  pendingReadAloudGeneration = gen
  playbackPhase.value = 'starting'
  currentSentenceIndex.value = startIndex
  // Only one worker pool may own the chapter. Join a slow preload before
  // promoting its cache, then synthesize just the missing segments.
  if (nextChapterCache.value?.chapter === currentChapter.value && nextPreloadTask && nextPreloading.value) {
    const { total, done } = nextPreloading.value
    chapterBuffer.value = { chapter: currentChapter.value, total, done, failed: 0, phase: 'loading' }
    await nextPreloadTask
    if (gen !== ttsGeneration) return
  }
  promoteNextChapterCache()

  if (!skipVoiceLoad && !voiceCache.value.length) {
    await loadAllVoices()
    if (gen !== ttsGeneration) return
    if (voiceCache.value.length === 0) {
      pendingReadAloudGeneration = null
      playbackPhase.value = 'error'
      playbackError.value = t('未找到可用音色，请刷新音色后重试。')
      showTtsToast(t('未找到可用音色'))
      return
    }
  }

  if (gen !== ttsGeneration) return
  // 系统语音（移动端/用户直选）：无合成概念，直接播放
  if (ttsEngine.value === 'speech') {
    pendingReadAloudGeneration = null
    playSpeechSentence(startIndex)
    return
  }

  // 在线/本地引擎：先加载本章音频（有下一章预载缓存则直接提升命中），完成后自动开始
  const total = sentences.value.length
  const fullyCached = total > 0 && sentences.value.every((text, i) => !text.replace(/<[^>]*>/g, ' ').trim() || audioCache.has(i))
  if (fullyCached) chapterBuffer.value = { total, done: total, failed: 0, chapter: currentChapter.value, phase: 'complete' }
  if (!fullyCached) {
    const ok = await loadChapterAudio()
    if (gen !== ttsGeneration) return
    if (!ok) { pendingReadAloudGeneration = null; return } // 用户取消或已切换
    const failed = chapterBuffer.value?.failed || 0
    if (failed && chapterNeedsSystemVoice && window.speechSynthesis) {
      pendingReadAloudGeneration = null
      cancelChapterLoad()
      cancelNextPreload()
      forceSpeechFallback.value = true
      showTtsToast(t('在线与离线语音均不可用，已切换系统语音朗读'), 4000)
      playSpeechSentence(startIndex, true)
      return
    }
    if (failed) {
      pendingReadAloudGeneration = null
      playbackPhase.value = 'error'
      playbackError.value = t('本章有 {count} 段音频未能加载，已就绪部分已保留；点击“重试”补齐后再播放。', { count: failed })
      ttsState = 'idle'
      return
    }
  }

  if (gen !== ttsGeneration) return
  pendingReadAloudGeneration = null
  ttsAbort = new AbortController()
  startProxyHealthCheck()
  playEdgeSentence(startIndex)
  // 本章一开始朗读，立刻预载下一章（面板可见进度）
  maybePreloadNextChapter()
}

function pauseReadAloud() {
  ttsState = 'paused'
  playbackPhase.value = 'paused'
  isReadAloudPlaying.value = false
  if (ttsEngine.value === 'edge') {
    if (chapterPlayer) chapterPlayer.pause()
    else if (currentAudio && !currentAudio.paused) currentAudio.pause()
  } else {
    window.speechSynthesis?.pause()
  }
}

function resumeReadAloud() {
  const idx = currentSentenceIndex.value
  playbackPhase.value = 'buffering'
  if (ttsEngine.value === 'edge') {
    if (chapterPlayer) {
      void chapterPlayer.resume()
    } else if (currentAudio && currentAudio.paused) {
      const audio = currentAudio
      audio.play().catch(() => { if (currentAudio === audio) void playEdgeSentence(idx) })
    } else {
      playEdgeSentence(idx)
    }
  } else {
    window.speechSynthesis?.resume()
    if (window.speechSynthesis?.speaking) {
      ttsState = 'playing'
      playbackPhase.value = 'playing'
      isReadAloudPlaying.value = true
    }
    // 如果 resume 不生效（部分浏览器），重新播放
    if (!window.speechSynthesis?.speaking) {
      playSpeechSentence(idx)
    }
  }
}

function toggleReadAloud() {
  if (ttsState === 'playing') {
    pauseReadAloud()
  } else if (ttsState === 'paused') {
    resumeReadAloud()
  } else {
    startReadAloud(currentSentenceIndex.value)
  }
}

// 点击段落：仅在朗读激活时生效（暂停/跳转/恢复），空闲时不响应
function onParagraphClick(idx: number, e: MouseEvent) {
  if (ttsState === 'idle') return  // 未在朗读时不响应，事件正常冒泡

  // 朗读激活时阻止冒泡，防止 handleMainClick 关闭面板
  e.stopPropagation()

  // 正在朗读且点击的是当前段落：停止朗读（用户不想继续了）
  if (ttsState === 'playing' && currentSentenceIndex.value === idx) {
    stopReadAloud()
    return
  }

  // 暂停状态且点击的是当前段落：恢复
  if (ttsState === 'paused' && currentSentenceIndex.value === idx) {
    resumeReadAloud()
    return
  }

  // 朗读中/暂停中点击不同段落：跳转到该段继续朗读
  ttsGeneration++
  ttsAbort?.abort()
  ttsAbort = null
  releaseCurrentAudio()
  retryMap.clear()
  trimAudioCache(idx)

  currentSentenceIndex.value = idx
  scrollToSentence(idx)
  if (ttsEngine.value === 'edge') {
    ttsAbort = new AbortController()
    ttsState = 'playing'
    isReadAloudPlaying.value = true
    playEdgeSentence(idx)
  } else {
    stopSpeechSynthesis()
    ttsState = 'playing'
    isReadAloudPlaying.value = true
    playSpeechSentence(idx)
  }
}

// 音色切换
function onVoiceChange() {
  try { localStorage.setItem(profileStorageKey('reader-voice'), selectedVoiceName.value) } catch {}
  forceSpeechFallback.value = false // 用户主动换音色 = 想重试在线链路
  lastEngineNotified = ''
  const pendingStart = pendingReadAloudGeneration === ttsGeneration
    || !!chapterLoading.value
    || chapterBuffer.value?.phase === 'error'
  const active = ttsState !== 'idle'
  if (active || pendingStart) {
    const idx = currentSentenceIndex.value
    stopReadAloud()
    startReadAloud(idx, true) // 跳过 loadAllVoices，直接用当前列表+新音色
  } else if (nextPreloading.value) {
    stopReadAloud()
  }
}

// 测试当前音色
// 语速调整
function updateSettings() {
  try { localStorage.setItem(profileStorageKey('reader-speech-rate'), String(speechRate.value)) } catch {}
  const pendingStart = pendingReadAloudGeneration === ttsGeneration
    || !!chapterLoading.value
    || chapterBuffer.value?.phase === 'error'
  const active = ttsState !== 'idle'
  if (active || pendingStart) {
    const idx = currentSentenceIndex.value
    stopReadAloud()
    startReadAloud(idx, true)
  } else if (nextPreloading.value) {
    stopReadAloud()
  }
}

// 滚动到高亮句子（滚动模式），或在翻页模式下自动翻到包含该句的页
function scrollToSentence(index: number) {
  // 翻页模式：根据 recalcPages 生成的映射，自动翻到目标句所在页
  if (readerStore.readerMode === 'page' && pageModeAvailable.value) {
    const targetPage = sentenceToPage.get(index)
    if (targetPage && targetPage !== pageNum.value) {
      pageNum.value = targetPage
    }
    return
  }

  // 滚动模式：DOM 滚动追踪
  const el = sentenceRefs.value[index]
  const container = mainRef.value
  if (!el || !container) return

  const containerRect = container.getBoundingClientRect()
  const elRect = el.getBoundingClientRect()

  const topGap = elRect.top - containerRect.top
  const bottomGap = elRect.bottom - containerRect.bottom

  if (topGap < 80 || bottomGap > -80) {
    const scrollTarget = container.scrollTop + (elRect.top - containerRect.top) - containerRect.height / 3
    container.scrollTo({ top: scrollTarget, behavior: 'smooth' })
  }
}

// 生成文件名封面（已移除，使用公共函数）

// 书架阅读时长格式化（秒 → "Xh Xm" / "Xm"）
function formatShelfTime(seconds: number): string {
  if (!seconds || seconds < 60) return '<1m'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h > 0) return `${h}h${m > 0 ? m + 'm' : ''}`
  return `${m}m`
}

// 将 ArrayBuffer 封面转为 blob URL，无封面时动态生成文件名封面
const coverUrlCache = new Map<string, string>()
function coverUrl(bookId: string, data: ArrayBuffer | null, title: string): string {
  let url = coverUrlCache.get(bookId)
  if (!url) {
    let blob: Blob
    if (data) {
      blob = new Blob([data])
    } else {
      const canvas = document.createElement('canvas')
      const w = 300, h = 420
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')!
      
      let hash = 0
      for (let i = 0; i < title.length; i++) {
        hash = title.charCodeAt(i) + ((hash << 5) - hash)
      }
      const h1 = Math.abs(hash) % 360
      const h2 = (h1 + 40) % 360
      
      const gradient = ctx.createLinearGradient(0, 0, w, h)
      gradient.addColorStop(0, `hsl(${h1}, 60%, 45%)`)
      gradient.addColorStop(1, `hsl(${h2}, 50%, 35%)`)
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, w, h)
      
      ctx.globalAlpha = 0.08
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(w * 0.8, h * 0.2, 120, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(w * 0.15, h * 0.85, 80, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
      
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      
      const maxChars = 12
      const displayTitle = title.length > maxChars ? title.slice(0, maxChars) + '...' : title
      
      let fontSize = 28
      ctx.font = `bold ${fontSize}px sans-serif`
      while (ctx.measureText(displayTitle).width > w - 40 && fontSize > 16) {
        fontSize -= 2
        ctx.font = `bold ${fontSize}px sans-serif`
      }
      
      const chars = displayTitle.split('')
      const lines: string[] = []
      let line = ''
      for (const ch of chars) {
        const test = line + ch
        if (ctx.measureText(test).width > w - 40) {
          lines.push(line)
          line = ch
        } else {
          line = test
        }
      }
      if (line) lines.push(line)
      
      const lineHeight = fontSize * 1.4
      const startY = h / 2 - (lines.length - 1) * lineHeight / 2
      
      ctx.shadowColor = 'rgba(0,0,0,0.3)'
      ctx.shadowBlur = 6
      ctx.shadowOffsetY = 2
      
      lines.forEach((l, i) => {
        ctx.fillText(l, w / 2, startY + i * lineHeight)
      })
      
      blob = canvasToBlob(canvas)
    }
    url = URL.createObjectURL(blob)
    coverUrlCache.set(bookId, url)
  }
  return url
}

function canvasToBlob(canvas: HTMLCanvasElement): Blob {
  const dataUrl = canvas.toDataURL('image/png')
  const base64 = dataUrl.split(',')[1]
  const binaryString = atob(base64)
  const bytes = new Uint8Array(binaryString.length)
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i)
  }
  return new Blob([bytes], { type: 'image/png' })
}

function startJump() {
  jumpInput.value = currentChapter.value + 1
  isJumping.value = true
  setTimeout(() => {
    // 尝试聚焦当前可见的输入框
    jumpInputRef1.value?.focus() || jumpInputRef2.value?.focus()
    jumpInputRef1.value?.select() || jumpInputRef2.value?.select()
  }, 50)
}

function confirmJump() {
  const max = book.value?.content?.length || 1
  const target = Number(jumpInput.value)
  if (!isNaN(target) && target >= 1 && target <= max) {
    cancelPendingChapterAdvance()
    currentChapter.value = target - 1
    scrollToChapterStart()
  }
  isJumping.value = false
}

// 数据管理
async function handleClearAllData() {
  if (confirm(t('确定要清除所有数据吗？此操作不可撤销。'))) {
    await StorageService.deleteAllData()
    readerStore.resetSettings()
    alert(t('所有数据已清除'))
    window.location.reload()
  }
}

// PDF 标注管理
function toggleAnnotationMode() {
  if (pdfAnnotationLoadError.value) return
  annotationMode.value = !annotationMode.value
}

async function retryLoadPdfAnnotations() {
  const fileId = currentFileId.value
  if (!fileId) return
  try {
    const annotations = await loadAnnotationsAsync(fileId)
    if (currentFileId.value !== fileId) return
    pdfAnnotations.value = annotations
    pdfAnnotationLoadError.value = false
  } catch {
    pdfAnnotationLoadError.value = true
  }
}

function adjustPenWidth(delta: number) {
  if (highlighterMode.value) {
    highlighterWidth.value = Math.max(10, Math.min(40, highlighterWidth.value + delta))
  } else {
    penWidth.value = Math.max(0.5, Math.min(10, penWidth.value + delta))
  }
}

function handlePdfAnnotationsChange(newAnnotations: PdfAnnotation[]) {
  if (!currentFileId.value || !book.value) return
  
  // 合并新标注
  newAnnotations.forEach(newAnnot => {
    const fullAnnot = addAnnotation(
      currentFileId.value,
      book.value!.title,
      {
        page: newAnnot.page,
        type: newAnnot.type,
        color: newAnnot.color,
        width: newAnnot.width,
        coordinateWidth: newAnnot.coordinateWidth,
        coordinateHeight: newAnnot.coordinateHeight,
        points: newAnnot.points
      }
    )
    pdfAnnotations.value.push(fullAnnot)
  })
  
  // Refresh from the canonical merged cache, not a potentially stale UI snapshot.
  pdfAnnotations.value = loadAnnotations(currentFileId.value)
  void checkAnnotationSave()
}

function handleEraseAnnotations(annotationIds: string[]) {
  if (!currentFileId.value) return
  
  deleteAnnotations(currentFileId.value, annotationIds)
  pdfAnnotations.value = loadAnnotations(currentFileId.value)
  void checkAnnotationSave()
}

function clearAllAnnotations() {
  if (!currentFileId.value || !confirm(t('确定要清除当前 PDF 的所有标注吗？'))) return
  
  clearAnnotations(currentFileId.value)
  pdfAnnotations.value = []
  void checkAnnotationSave()
}

function toggleFullscreen() {
  if (!document.fullscreenElement) { document.documentElement.requestFullscreen().catch(() => {}) ; isFullscreen.value = true }
  else { document.exitFullscreen(); isFullscreen.value = false }
}
function onFs() { isFullscreen.value = !!document.fullscreenElement }

// 全屏模式下，鼠标靠近底部显示导航栏
function handleMouseMove(e: MouseEvent) {
  if (!isFullscreen.value) return
  const threshold = 100 // 距离底部 100px 内显示
  const nearBottom = e.clientY > window.innerHeight - threshold
  if (nearBottom) {
    showFullNav.value = true
    if (fullNavTimer) { clearTimeout(fullNavTimer); fullNavTimer = null }
  } else {
    if (!fullNavTimer) {
      fullNavTimer = setTimeout(() => { showFullNav.value = false }, 800)
    }
  }
}

onMounted(async () => {
  startClock()
  document.addEventListener('mousemove', handleMouseMove)
  try { const s = localStorage.getItem(profileStorageKey('reader-sidebar-width')); if (s) { const n = parseInt(s, 10); if (!Number.isNaN(n)) sidebarWidth.value = Math.max(minW, Math.min(maxW, n)) } } catch {}
  
  // 加载语音设置
  try {
    const rate = localStorage.getItem(profileStorageKey('reader-speech-rate'))
    if (rate) speechRate.value = parseFloat(rate)
  } catch {}
  
  loadAllVoices()
  await loadBook(bookId.value)
  if (readerDisposed) return
  document.addEventListener('fullscreenchange', onFs)
  document.addEventListener('keydown', handlePageKeydown)
})

// 章节变化时重置段落索引并加载划线
watch(currentChapter, async () => {
  const autoAdvancing = isAutoAdvancingChapter
  // 手动切章必须在第一次 await 前失效旧播放/合成任务；自动跳章保留 next-cache
  if (!autoAdvancing) stopReadAloud()

  currentSentenceIndex.value = 0
  sentenceRefs.value = []
  // 按需消毒：切换到的章节若未消毒（旧书），先消毒再渲染
  if (book.value?.content?.[currentChapter.value]) {
    sanitizeChapterIfNeeded(book.value.content[currentChapter.value])
  }
  // 非自动跳章的章节切换（手动点目录/上下章/书签）使下一章预载失效；
  // 自动跳章场景的缓存由 startReadAloud 里的 promoteNextChapterCache 提升并入
  if (!autoAdvancing) cancelNextPreload()

  schedulePositionSave()

  // 自动跳章时不停止朗读（由 utterance.onend 继续下一章）
  if (!autoAdvancing && isReadAloudPlaying.value) {
    stopReadAloud()
  }
  loadHighlights()
})

// 目录点击处理
function onTocClick(idx: number) {
  cancelPendingChapterAdvance()
  currentChapter.value = idx
  if (bookFormat.value === 'pdf' && book.value?.toc?.[idx]) {
    // PDF: 从 toc 中读取起始页码
    const tocEntry = book.value.toc[idx]
    const pageNum = tocEntry.position
    nextTick(() => {
      setTimeout(() => {
        pdfReaderRef.value?.scrollToPage?.(pageNum)
      }, 100)
    })
  } else {
    // EPUB/TXT: 滚动到章节开头
    scrollToChapterStart()
  }
}

watch(() => readerStore.readerMode, async (mode, previousMode) => {
  if (!book.value || !pageModeAvailable.value) return
  // Capture before Vue removes the previous mode's DOM.
  const anchor = captureTextAnchor(previousMode)
  const generation = bookLoadGeneration
  const chapter = currentChapter.value
  changingReaderMode = true
  clearTimeout(positionSaveTimer)
  await nextTick()
  if (readerDisposed || generation !== bookLoadGeneration || chapter !== currentChapter.value || mode !== readerStore.readerMode) {
    changingReaderMode = false
    return
  }
  if (mode === 'page') recalcPages()
  restoreTextAnchor(anchor, mode)
  await nextTick()
  changingReaderMode = false
  schedulePositionSave()
}, { flush: 'pre' })

watch([
  () => readerStore.fontSize,
  () => readerStore.fontFamily,
  () => readerStore.fontWeight,
  () => readerStore.lineHeight,
  () => currentChapter.value,
], () => {
  if (readerStore.readerMode === 'page' && pageModeAvailable.value) {
    const v = ++recalcVersion
    const openAtEnd = chapterEndTarget === currentChapter.value
    chapterEndTarget = null
    nextTick(() => {
      if (v !== recalcVersion) return
      recalcPages()
      if (openAtEnd) pageNum.value = totalPageNum.value
      // 仅在朗读时跟随朗读位置，避免旧句子索引覆盖手动阅读位置。
      else if (isTtsActive.value && sentenceToPage.has(currentSentenceIndex.value)) {
        pageNum.value = sentenceToPage.get(currentSentenceIndex.value)!
      }
    })
  }
})

watch(() => bookFormat.value, (fmt) => {
  if (fmt && !pageModeAvailable.value && readerStore.readerMode === 'page') {
    readerStore.setReaderMode('scroll')
  }
  if (fmt && pageModeAvailable.value && readerStore.readerMode === 'page') {
    const v = ++recalcVersion
    nextTick(() => { if (v === recalcVersion) recalcPages() })
  }
})

watch(pageNum, schedulePositionSave)

let resizeObserver: ResizeObserver | null = null
let recalcDebounceTimer: number | undefined
onMounted(() => {
  resizeObserver = new ResizeObserver(queuePageRecalculation)
  // The main region also exists in scroll mode, before the page viewport mounts.
  if (mainRef.value) resizeObserver.observe(mainRef.value)
  // 初始进入翻页模式时重算分页
  if (readerStore.readerMode === 'page' && pageModeAvailable.value) {
    const v = ++recalcVersion
    nextTick(() => { if (v === recalcVersion) recalcPages() })
  }
})
onBeforeUnmount(() => {
  readerDisposed = true
  recalcVersion++
  resizeObserver?.disconnect()
  if (recalcDebounceTimer) clearTimeout(recalcDebounceTimer)
  if (timeTimer) clearInterval(timeTimer)
  if (fullNavTimer) clearTimeout(fullNavTimer)
  if (nextChapterTimer) { clearTimeout(nextChapterTimer); nextChapterTimer = null }
  if (ttsToastTimer) { clearTimeout(ttsToastTimer); ttsToastTimer = null }
  document.removeEventListener('mousemove', handleMouseMove)
  document.removeEventListener('fullscreenchange', onFs)
  document.removeEventListener('keydown', handlePageKeydown)
  stopReadAloud()
  void savePosition()
  progressReady = false
  bookLoadGeneration++
  // 释放封面 blob URL，防止内存泄漏
  for (const url of coverUrlCache.values()) {
    URL.revokeObjectURL(url)
  }
  coverUrlCache.clear()
})
</script>

<style scoped src="./reader.css"></style>
