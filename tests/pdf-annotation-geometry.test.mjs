import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strokeHitsSweep, strokeIntersectsPolygon } from '../src/utils/pdfAnnotationGeometry.ts'

test('fast eraser movements catch crossings and dots without removing distant strokes', () => {
  const line = [{ x: 0, y: 50 }, { x: 100, y: 50 }]
  assert.equal(strokeHitsSweep(line, { x: 50, y: 0 }, { x: 50, y: 100 }, 5), true)
  assert.equal(strokeHitsSweep(line, { x: 50, y: 0 }, { x: 50, y: 40 }, 5), false)
  assert.equal(strokeHitsSweep([{ x: 50, y: 50 }], { x: 50, y: 0 }, { x: 50, y: 100 }, 5), true)
})

test('lasso catches sparse crossing segments, enclosed dots and boundary points', () => {
  const polygon = [{ x: 40, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 60 }, { x: 40, y: 60 }]
  assert.equal(strokeIntersectsPolygon([{ x: 0, y: 50 }, { x: 100, y: 50 }], polygon), true)
  assert.equal(strokeIntersectsPolygon([{ x: 50, y: 50 }], polygon), true)
  assert.equal(strokeIntersectsPolygon([{ x: 40, y: 50 }], polygon), true)
  assert.equal(strokeIntersectsPolygon([{ x: 0, y: 20 }, { x: 100, y: 20 }], polygon), false)
  assert.equal(strokeIntersectsPolygon([{ x: 50, y: 50 }], polygon.slice(0, 2)), false)
})
