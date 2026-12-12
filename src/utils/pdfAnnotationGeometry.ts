import type { Point } from './annotationStorage'

function pointSegmentDistanceSquared(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
}

function cross(a: Point, b: Point, p: Point): number {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)
    || Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return false
  return cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0
}

export function strokeHitsSweep(points: Point[], start: Point, end: Point, radius: number): boolean {
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i + 1] ?? a
    if (segmentsIntersect(start, end, a, b) || Math.min(
      pointSegmentDistanceSquared(start, a, b), pointSegmentDistanceSquared(end, a, b),
      pointSegmentDistanceSquared(a, start, end), pointSegmentDistanceSquared(b, start, end),
    ) <= radius * radius) return true
  }
  return false
}

function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if (pointSegmentDistanceSquared(point, a, b) < 1e-8) return true
    if ((a.y > point.y) !== (b.y > point.y)
      && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function strokeIntersectsPolygon(points: Point[], polygon: Point[]): boolean {
  if (polygon.length < 3) return false
  if (points.some(point => pointInPolygon(point, polygon))) return true
  for (let i = 1; i < points.length; i++) {
    for (let j = 0; j < polygon.length; j++) {
      if (segmentsIntersect(points[i - 1], points[i], polygon[j], polygon[(j + 1) % polygon.length])) return true
    }
  }
  return false
}
