<template>
  <div class="pdf-reader" :aria-busy="loading">
    <div v-if="loading" class="loading" role="status" aria-live="polite">
      <span class="loading-spinner" aria-hidden="true"></span>
      <span>{{ t('正在加载 PDF...') }}</span>
    </div>
    <div v-else-if="error" class="error" role="alert">
      <p>{{ error }}</p>
      <button type="button" @click="loadPDF">{{ t('重试') }}</button>
    </div>
    <div v-else class="pdf-document">
      <div ref="pagesWrapperRef" class="pdf-pages-wrapper" @scroll.passive="onScroll">
        <div ref="pagesElRef" class="pdf-pages" :style="{ height: `${layoutHeight}px` }">
          <div
            v-for="pageNum in visiblePages"
            :key="pageNum"
            class="pdf-page-wrapper"
            :data-page="pageNum"
            :style="pageSlotStyle(pageNum)"
          >
            <canvas :ref="(el) => setCanvasRef(pageNum, el)" class="pdf-page"></canvas>
            <!-- 标注叠加层 -->
            <canvas
              :ref="(el) => setAnnotationCanvasRef(pageNum, el)"
              class="annotation-overlay"
              :class="{ 'annotation-eraser': eraserMode, 'annotation-hidden': !annotationMode }"
              :data-page="pageNum"
              @pointerdown="handleAnnotationStart"
              @pointermove="handleAnnotationMove"
              @pointerup="handleAnnotationUp"
              @pointercancel="cancelGesture"
              @lostpointercapture="cancelGesture"
              @click.stop=""
              @contextmenu="handleAnnotationContextMenu"
            ></canvas>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import * as pdfjsLib from 'pdfjs-dist'
import type { PdfAnnotation, Point } from '@/utils/annotationStorage'
import { pageOffsets, pageAtOffset } from '@/utils/pdfPageLayout'
import { strokeHitsSweep, strokeIntersectsPolygon } from '@/utils/pdfAnnotationGeometry'
import { useLocale } from '@/utils/i18n'

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'

const BASE_RENDER_SCALE = 2.0
/** 视口外预渲染缓冲（页数） */
const LAZY_BUFFER = 1

const props = defineProps<{
  rawFile: ArrayBuffer | null
  scale: number
  annotationMode?: boolean
  annotations?: PdfAnnotation[]
  penColor?: string
  penWidth?: number
  eraserMode?: string // '' | 'lasso' | 'line'
  highlighterMode?: boolean // 荧光笔模式
  highlighterWidth?: number // 荧光笔宽度
}>()
const { t } = useLocale()

const emit = defineEmits<{
  (e: 'annotations-change', annotations: PdfAnnotation[]): void
  (e: 'erase-annotations', annotationIds: string[]): void
  (e: 'position-change'): void
  (e: 'ready', data: ArrayBuffer): void
}>()

const loading = ref(true)
const error = ref('')
const totalPages = ref(0)
const pagesWrapperRef = ref<HTMLElement | null>(null)
const pagesElRef = ref<HTMLElement | null>(null)
const canvasRefs = new Map<number, HTMLCanvasElement>()
const annotationCanvasRefs = new Map<number, HTMLCanvasElement>()
const renderTasks = new Map<number, any>()
// Reserve the page before getPage() resolves so scroll and resize cannot
// start overlapping PDF.js renders on the same canvas.
const pendingRenders = new Map<number, object>()
const loadedPages = new Map<number, any>()
/** 已成功渲染过的页（缓存，滚回时跳过重渲） */
const renderedPages = new Set<number>()
/** 每页 CSS 占位高度（BASE_RENDER_SCALE 下，响应式以便模板刷新） */
const pageHeights = ref<Record<number, number>>({})
const pageWidths = ref<Record<number, number>>({})
const layoutScale = ref(props.scale)
const visiblePages = ref<number[]>([])
const ratio = computed(() => layoutScale.value / BASE_RENDER_SCALE)
const offsets = computed(() => pageOffsets(Array.from({ length: totalPages.value }, (_, i) => pageHeights.value[i + 1] || 1600)))
const layoutHeight = computed(() => 80 + (offsets.value[totalPages.value] || 0) * ratio.value)
let pdfDoc: any = null
let scrollRafId = 0

// Old files omitted the surface size. Keep their original interpretation for
// this session; new strokes always store their own coordinate dimensions.
const legacyDpr = Number(window.devicePixelRatio || 1)
type Gesture = {
  pointerId: number
  canvas: HTMLCanvasElement
  page: number
  tool: 'pen' | 'highlighter' | 'line' | 'lasso'
  points: Point[]
  stroke: PdfAnnotation
  snapshot: HTMLCanvasElement
  erasedIds: Set<string>
  candidates: { id: string; points: Point[]; width: number }[]
}
let gesture: Gesture | null = null

watch(() => props.scale, (s) => resizeCanvases(s))

function pageSlotStyle(pageNum: number) {
  return {
    top: `${40 + offsets.value[pageNum - 1] * ratio.value}px`,
    width: `${(pageWidths.value[pageNum] || pageWidths.value[1] || 1200) * ratio.value}px`,
    height: `${(pageHeights.value[pageNum] || 1600) * ratio.value}px`,
  }
}

function setCanvasRef(pageNum: number, el: any) {
  if (!el) {
    const canvas = canvasRefs.get(pageNum)
    if (canvas) { canvas.width = 0; canvas.height = 0 }
    const task = renderTasks.get(pageNum)
    task?.cancel()
    if (!task) loadedPages.get(pageNum)?.cleanup()
    loadedPages.delete(pageNum)
    renderTasks.delete(pageNum)
    pendingRenders.delete(pageNum)
    renderedPages.delete(pageNum)
    canvasRefs.delete(pageNum)
    return
  }
  canvasRefs.set(pageNum, el as HTMLCanvasElement)
}

function setAnnotationCanvasRef(pageNum: number, el: any) {
  if (!el) {
    const canvas = annotationCanvasRefs.get(pageNum)
    if (gesture?.canvas === canvas) finishGesture()
    if (canvas) { canvas.width = 0; canvas.height = 0 }
    annotationCanvasRefs.delete(pageNum)
    return
  }
  annotationCanvasRefs.set(pageNum, el as HTMLCanvasElement)

  const pdfCanvas = canvasRefs.get(pageNum)
  if (pdfCanvas && pdfCanvas.width) {
    sizeAnnotationCanvas(pageNum, el)
  }

  if (pdfDoc && renderedPages.has(pageNum) && props.annotations?.length) {
    renderAnnotations(pageNum)
  }
}

function sizeAnnotationCanvas(pageNum: number, canvas: HTMLCanvasElement) {
  const pageWidth = pageWidths.value[pageNum] || pageWidths.value[1] || 1200
  const pageHeight = pageHeights.value[pageNum] || 1600
  // Stable coordinates, with the same bitmap budget as the PDF page.
  const budget = Math.min(1, Math.sqrt(4000000 / (pageWidth * pageHeight)))
  const width = Math.max(1, Math.floor(pageWidth * budget))
  const height = Math.max(1, Math.floor(pageHeight * budget))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

/** 根据滚动位置算出可见页区间（含缓冲） */
function getVisibleRange(): [number, number] {
  const wrapper = pagesWrapperRef.value
  const pagesEl = pagesElRef.value
  const n = totalPages.value
  if (!wrapper || !pagesEl || n === 0) return [1, Math.min(2, n || 1)]

  const scroller = getProgressScroller() || wrapper
  const wrapRect = scroller.getBoundingClientRect()
  const top = pagesEl.getBoundingClientRect().top + 40
  const first = pageAtOffset(offsets.value, Math.max(0, (wrapRect.top - top - 80) / ratio.value))
  const last = pageAtOffset(offsets.value, Math.max(0, (wrapRect.bottom - top + 80) / ratio.value))

  return [
    Math.max(1, first - LAZY_BUFFER),
    Math.min(n, last + LAZY_BUFFER),
  ]
}

function checkVisiblePages() {
  if (!pdfDoc || loading.value) return
  const [from, to] = getVisibleRange()
  const pages = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
  if (pages.join(',') !== visiblePages.value.join(',')) visiblePages.value = pages
  void nextTick(() => {
    for (const p of visiblePages.value) if (!renderedPages.has(p) && canvasRefs.has(p)) void renderPage(p)
  })
}

function onScroll() {
  finishGesture()
  emit('position-change')
  if (scrollRafId) return
  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = 0
    checkVisiblePages()
  })
}

async function ensurePageMetrics() {
  if (!pdfDoc || totalPages.value === 0) return
  // 用第 1 页量尺寸，未渲染页用同样占位（多数 PDF 页尺寸一致）
  try {
    const page = await pdfDoc.getPage(1)
    const vp = page.getViewport({ scale: BASE_RENDER_SCALE })
    const next: Record<number, number> = { ...pageHeights.value }
    for (let i = 1; i <= totalPages.value; i++) {
      if (next[i] == null) next[i] = vp.height
    }
    pageHeights.value = next
    pageWidths.value = { 1: vp.width }
  } catch {
    /* ignore */
  }
}

async function renderPage(pageNum: number) {
  const canvas = canvasRefs.get(pageNum)
  if (!canvas || !pdfDoc) return
  if (renderedPages.has(pageNum) && canvas.width > 0) return
  if (pendingRenders.has(pageNum)) return
  const doc = pdfDoc
  const request = {}
  pendingRenders.set(pageNum, request)
  const isCurrent = () => pdfDoc === doc && canvasRefs.get(pageNum) === canvas
    && pendingRenders.get(pageNum) === request
  let task: any = null
  let page: any = null

  try {
    page = await doc.getPage(pageNum)
    if (!isCurrent()) return
    loadedPages.set(pageNum, page)
    const renderViewport = page.getViewport({ scale: BASE_RENDER_SCALE })
    // Bound the bitmap budget even on high-DPI displays and oversized pages.
    const dpr = Math.min(Number(window.devicePixelRatio || 1), 2, Math.sqrt(4000000 / (renderViewport.width * renderViewport.height)))

    if (pageHeights.value[pageNum] !== renderViewport.height) {
      const scroller = getProgressScroller()
      const aboveViewport = scroller && canvas.parentElement!.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top
      const delta = (renderViewport.height - (pageHeights.value[pageNum] || 1600)) * ratio.value
      pageHeights.value = { ...pageHeights.value, [pageNum]: renderViewport.height }
      if (aboveViewport) void nextTick(() => { if (pdfDoc === doc) scroller.scrollTop += delta })
    }
    if (pageWidths.value[pageNum] !== renderViewport.width) pageWidths.value = { ...pageWidths.value, [pageNum]: renderViewport.width }

    canvas.width = Math.floor(renderViewport.width * dpr)
    canvas.height = Math.floor(renderViewport.height * dpr)

    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    task = page.render({ canvasContext: ctx, viewport: renderViewport })
    renderTasks.set(pageNum, task)
    await task.promise
    if (!isCurrent()) return
    renderedPages.add(pageNum)

    const annotationCanvas = annotationCanvasRefs.get(pageNum)
    if (annotationCanvas) {
      sizeAnnotationCanvas(pageNum, annotationCanvas)
    }

    if (props.annotations?.length) {
      renderAnnotations(pageNum)
    }

  } catch (e: any) {
    if (isCurrent() && e?.name !== 'RenderingCancelledException') {
      console.warn('Render error:', e?.message || e)
    }
  } finally {
    if (!isCurrent()) page?.cleanup()
    if (pendingRenders.get(pageNum) === request) pendingRenders.delete(pageNum)
    if (task && renderTasks.get(pageNum) === task) renderTasks.delete(pageNum)
  }
}

// Scale layout without allocating new bitmaps; coordinates follow canvas bounds.
let resizeRafId = 0
let pendingScale = 0

function resizeCanvases(scale: number) {
  finishGesture()
  pendingScale = scale
  if (resizeRafId) return
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0
    const scroller = getProgressScroller()
    const position = scroller ? scroller.scrollTop / ratio.value : 0
    layoutScale.value = pendingScale
    void nextTick(() => {
      if (scroller) scroller.scrollTop = position * ratio.value
      checkVisiblePages()
    })
  })
}

function cancelAllRenders() {
  for (const task of renderTasks.values()) {
    try { task.cancel() } catch { /* ignore */ }
  }
  renderTasks.clear()
  pendingRenders.clear()
  if (resizeRafId) {
    cancelAnimationFrame(resizeRafId)
    resizeRafId = 0
  }
  if (scrollRafId) {
    cancelAnimationFrame(scrollRafId)
    scrollRafId = 0
  }
}

function destroyPdf() {
  cancelGesture()
  cancelAllRenders()
  if (pdfDoc) {
    try { pdfDoc.destroy() } catch { /* ignore */ }
    pdfDoc = null
  }
  canvasRefs.clear()
  annotationCanvasRefs.clear()
  renderedPages.clear()
  loadedPages.clear()
  pageHeights.value = {}
  pageWidths.value = {}
  visiblePages.value = []
}

/** Render a stroke with its original surface coordinates. */
function renderAnnotation(ctx: CanvasRenderingContext2D, annotation: PdfAnnotation) {
  const points = annotation.points
  if (!points?.length) return
  const { scaleX, scaleY } = annotationScale(annotation, ctx.canvas)
  ctx.save()
  ctx.scale(scaleX, scaleY)
  ctx.strokeStyle = annotation.color
  ctx.fillStyle = annotation.color
  ctx.lineWidth = annotation.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = annotation.opacity ?? (annotation.type === 'highlighter' ? 0.3 : 1)
  ctx.beginPath()
  if (points.length === 1) {
    ctx.arc(points[0].x, points[0].y, annotation.width / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.moveTo(points[0].x, points[0].y)
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
    ctx.stroke()
  }
  ctx.restore()
}

function annotationScale(annotation: PdfAnnotation, canvas: HTMLCanvasElement) {
  return {
    scaleX: canvas.width / (annotation.coordinateWidth || (pageWidths.value[annotation.page] || 1200) * legacyDpr),
    scaleY: canvas.height / (annotation.coordinateHeight || (pageHeights.value[annotation.page] || 1600) * legacyDpr),
  }
}

function renderAnnotations(pageNum: number, excludeIds?: Set<string>) {
  const canvas = annotationCanvasRefs.get(pageNum)
  if (!canvas || !pdfDoc) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  for (const annotation of props.annotations || []) {
    if (annotation.page === pageNum && !excludeIds?.has(annotation.id)) renderAnnotation(ctx, annotation)
  }
}

function getCanvasPoint(canvas: HTMLCanvasElement, event: PointerEvent): Point {
  // Scrolling and layout changes can move a canvas during a gesture.
  const rect = canvas.getBoundingClientRect()
  return {
    x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
    y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height)),
  }
}

function eraseSweep(g: Gesture, start: Point, end: Point) {
  // A 20 CSS px diameter keeps the hit area aligned with the visible eraser.
  const radius = 10 * g.canvas.width / g.canvas.getBoundingClientRect().width
  for (const annotation of g.candidates) {
    if (!g.erasedIds.has(annotation.id) && strokeHitsSweep(annotation.points, start, end, radius + annotation.width / 2)) {
      g.erasedIds.add(annotation.id)
    }
  }
}

let drawingRafId = 0
function renderGesture() {
  const g = gesture
  if (!g) return
  const ctx = g.canvas.getContext('2d')
  if (!ctx) return
  if (g.tool === 'line') {
    renderAnnotations(g.page, g.erasedIds)
    return
  }
  ctx.clearRect(0, 0, g.canvas.width, g.canvas.height)
  ctx.drawImage(g.snapshot, 0, 0)
  if (g.tool !== 'lasso') {
    // One translucent path avoids dark seams between highlighter segments.
    renderAnnotation(ctx, { ...g.stroke, points: g.points })
    return
  }
  ctx.save()
  ctx.beginPath()
  ctx.fillStyle = 'rgba(255, 100, 100, 0.15)'
  ctx.strokeStyle = 'rgba(255, 50, 50, 0.8)'
  ctx.lineWidth = 2
  ctx.setLineDash([8, 4])
  ctx.moveTo(g.points[0].x, g.points[0].y)
  for (const point of g.points.slice(1)) ctx.lineTo(point.x, point.y)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

function scheduleGestureRender() {
  if (drawingRafId) return
  drawingRafId = requestAnimationFrame(() => {
    drawingRafId = 0
    renderGesture()
  })
}

function handleAnnotationStart(event: PointerEvent) {
  if (!props.annotationMode || gesture || event.button !== 0 || event.isPrimary === false) return
  const canvas = event.currentTarget as HTMLCanvasElement
  const page = Number(canvas.dataset.page)
  if (!renderedPages.has(page) || !canvas.width || !canvas.height) return
  event.preventDefault()
  const point = getCanvasPoint(canvas, event)
  const tool = props.eraserMode === 'line' || props.eraserMode === 'lasso'
    ? props.eraserMode : props.highlighterMode ? 'highlighter' : 'pen'
  const snapshot = document.createElement('canvas')
  snapshot.width = canvas.width
  snapshot.height = canvas.height
  snapshot.getContext('2d')!.drawImage(canvas, 0, 0)
  const coordinateScale = canvas.width / (pageWidths.value[page] || 1200)
  gesture = {
    pointerId: event.pointerId, canvas, page, tool, points: [point], snapshot, erasedIds: new Set(),
    stroke: {
      id: '', page, type: tool === 'highlighter' ? 'highlighter' : 'pen',
      color: props.penColor || '#ff0000',
      width: (tool === 'highlighter' ? props.highlighterWidth || 20 : props.penWidth || 2) * coordinateScale,
      coordinateWidth: canvas.width, coordinateHeight: canvas.height, createdAt: Date.now(),
    },
    candidates: (tool === 'line' || tool === 'lasso' ? props.annotations || [] : []).filter(a => a.page === page).map(a => {
      const { scaleX, scaleY } = annotationScale(a, canvas)
      return { id: a.id, points: (a.points || []).map(p => ({ x: p.x * scaleX, y: p.y * scaleY })), width: a.width * scaleX }
    }),
  }
  // Capture also routes release events that happen outside the page.
  try { canvas.setPointerCapture(event.pointerId) } catch { /* Synthetic events have no active pointer. */ }
  if (tool === 'line') eraseSweep(gesture, point, point)
  renderGesture()
}

function appendGesturePoint(event: PointerEvent) {
  const g = gesture
  if (!g) return
  const point = getCanvasPoint(g.canvas, event)
  const previous = g.points[g.points.length - 1]
  if (point.x === previous.x && point.y === previous.y) return
  if (g.tool === 'line') eraseSweep(g, previous, point)
  g.points.push(point)
}

function handleAnnotationMove(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  let samples: PointerEvent[] = []
  try { samples = event.getCoalescedEvents?.() || [] } catch { /* Some browsers and input devices do not support coalesced events. */ }
  const matching = samples.filter(sample => sample.pointerId === gesture?.pointerId)
  for (const sample of matching) appendGesturePoint(sample)
  if (!matching.length || matching.at(-1)?.clientX !== event.clientX || matching.at(-1)?.clientY !== event.clientY) {
    appendGesturePoint(event)
  }
  scheduleGestureRender()
}

function handleAnnotationContextMenu(event: MouseEvent) {
  if (props.annotationMode) event.preventDefault()
}

function handleAnnotationUp(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  appendGesturePoint(event)
  finishGesture()
}

function finishGesture(commit = true) {
  const g = gesture
  if (!g) return
  gesture = null
  if (drawingRafId) { cancelAnimationFrame(drawingRafId); drawingRafId = 0 }
  try {
    if (g.canvas.hasPointerCapture(g.pointerId)) g.canvas.releasePointerCapture(g.pointerId)
  } catch { /* Page may have been disposed. */ }
  // Restore persisted ink before emitting the final change.
  renderAnnotations(g.page)
  if (commit) {
    if (g.tool === 'lasso') {
      for (const annotation of g.candidates) {
        if (strokeIntersectsPolygon(annotation.points, g.points)) g.erasedIds.add(annotation.id)
      }
    }
    if (g.tool === 'line' || g.tool === 'lasso') {
      if (g.erasedIds.size) emit('erase-annotations', [...g.erasedIds])
    } else {
      renderAnnotation(g.canvas.getContext('2d')!, { ...g.stroke, points: g.points })
      emit('annotations-change', [{ ...g.stroke, points: g.points }])
    }
  }
  g.snapshot.width = 0
  g.snapshot.height = 0
}

function cancelGesture(event?: Event) {
  if (event instanceof PointerEvent && event.pointerId !== gesture?.pointerId) return
  finishGesture(false)
}
watch(() => [props.annotationMode, props.eraserMode, props.highlighterMode, props.penColor, props.penWidth, props.highlighterWidth], () => finishGesture())

let pdfLoadGeneration = 0
async function loadPDF() {
  if (!props.rawFile) return
  const generation = ++pdfLoadGeneration
  const input = props.rawFile

  loading.value = true
  error.value = ''
  totalPages.value = 0
  destroyPdf()

  try {
    // 拷贝一份，避免上层 ArrayBuffer 被 transfer 后失效
    const data = input.slice(0)
    const doc = await pdfjsLib.getDocument({ data }).promise
    if (generation !== pdfLoadGeneration) { await doc.destroy(); return }
    pdfDoc = doc
    totalPages.value = doc.numPages
    loading.value = false

    await ensurePageMetrics()
    await nextTick()
    if (generation !== pdfLoadGeneration) return
    // 首屏只渲可见区
    checkVisiblePages()
    resizeCanvases(props.scale)
    emit('ready', input)
  } catch (err: any) {
    if (generation !== pdfLoadGeneration) return
    error.value = t('加载失败：{error}', { error: err?.message || String(err) })
    loading.value = false
  }
}

watch(() => props.rawFile, loadPDF, { immediate: true })
watch(() => props.annotations, (newAnnots) => {
  if (!newAnnots) return
  // 只重绘已缓存页，避免未渲染页空转
  for (const pageNum of renderedPages) {
    renderAnnotations(pageNum)
  }
  if (gesture) {
    const ctx = gesture.snapshot.getContext('2d')!
    ctx.clearRect(0, 0, gesture.snapshot.width, gesture.snapshot.height)
    ctx.drawImage(gesture.canvas, 0, 0)
    renderGesture()
  }
}, { deep: true })

window.addEventListener('blur', cancelGesture)

function scrollToPage(pageNum: number) {
  const scroller = getProgressScroller()
  const pages = pagesElRef.value
  if (!scroller || !pages) return
  const page = Math.max(1, Math.min(totalPages.value, pageNum))
  scroller.scrollTop += pages.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 40 + offsets.value[page - 1] * ratio.value
  checkVisiblePages()
}

let outerScroller: HTMLElement | null = null
let sizeObserver: ResizeObserver | null = null
watch(pagesWrapperRef, wrapper => {
  outerScroller?.removeEventListener('scroll', onScroll)
  sizeObserver?.disconnect()
  outerScroller = wrapper?.closest<HTMLElement>('.reader-main') ?? null
  outerScroller?.addEventListener('scroll', onScroll, { passive: true })
  if (wrapper) {
    sizeObserver = new ResizeObserver(() => checkVisiblePages())
    sizeObserver.observe(wrapper)
  }
  if (!wrapper) sizeObserver = null
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', cancelGesture)
  finishGesture()
  outerScroller?.removeEventListener('scroll', onScroll)
  sizeObserver?.disconnect()
  pdfLoadGeneration++
  destroyPdf()
})

function getProgressScroller(): HTMLElement | null {
  const wrapper = pagesWrapperRef.value
  if (!wrapper) return null
  // Some layouts let the reader's outer main element own the scrollbar.
  return wrapper.scrollHeight > wrapper.clientHeight + 1 ? wrapper : wrapper.closest<HTMLElement>('.reader-main') ?? wrapper
}

function getProgressFraction(): number {
  const el = getProgressScroller()
  return el ? Math.max(0, Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight))) : 0
}

function restoreProgress(fraction: number) {
  const el = getProgressScroller()
  if (el) el.scrollTop = Math.max(0, Math.min(1, fraction)) * Math.max(0, el.scrollHeight - el.clientHeight)
  checkVisiblePages()
}

defineExpose({
  scrollToPage,
  resizeCanvases,
  getProgressFraction,
  restoreProgress,
  finishDrawing: () => finishGesture(),
})
</script>

<style scoped>
.pdf-reader {
  width: 100%;
  height: 100%;
  position: relative;
}
.pdf-document { height: 100%; }

.loading, .error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  height: 200px;
  color: #8b5a2b;
}

.loading-spinner {
  width: 20px;
  height: 20px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: pdf-loading-spin 700ms linear infinite;
}

.error p { margin: 0; text-align: center; }
.error button { min-height: 40px; padding: 0 16px; border: 1px solid currentColor; border-radius: 6px; color: inherit; background: transparent; cursor: pointer; }
.error button:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
@keyframes pdf-loading-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .loading-spinner { animation: none; } }

.error {
  color: #c62828;
}

.pdf-pages-wrapper {
  padding: 20px;
  background: #f5f5f5;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden auto;
  overflow-anchor: none;
}

.pdf-pages-wrapper::-webkit-scrollbar {
  width: 6px;
}
.pdf-pages-wrapper::-webkit-scrollbar-track {
  background: transparent;
}
.pdf-pages-wrapper::-webkit-scrollbar-thumb {
  background: rgba(0,0,0,0.15);
  border-radius: 3px;
}

.pdf-pages {
  position: relative;
  width: 100%;
}

.pdf-page-wrapper {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  box-shadow: 0 3px 12px rgba(0, 0, 0, 0.12);
  background: white;
  border-radius: 4px;
  flex-shrink: 0;
}

.pdf-page {
  display: block;
  width: 100%;
  height: 100%;
}

.annotation-overlay {
  touch-action: none;
  user-select: none;
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: auto;
  z-index: 10;
  cursor: crosshair;
}

.annotation-hidden {
  pointer-events: none;
}

.annotation-eraser {
  cursor: cell;
}
</style>
