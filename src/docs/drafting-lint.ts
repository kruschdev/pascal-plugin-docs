/**
 * Drafting-Layer 2D Sheet Lint (`src/docs/drafting-lint.ts`).
 *
 * Modeled on ArchLang ADR 0032: pure inspection of a rendered `SheetDocument`'s 2D vector
 * `primitives` to catch drafting/layout defects that model-layer readiness (`auditDocumentReadiness`)
 * cannot observe:
 * - `DOC-TTLB-OVERFLOW`: Title-block column overflow or outer sheet neatline clipping.
 * - `DOC-DRAFT-OVERLAP`: Drawing-viewport label-on-label collisions and room/dimension label
 *   collisions against door-swing arcs (`A-DOOR`).
 *
 * Pure framework-free TypeScript (`./docs` purity gate):
 * zero `three`, `react`, `react-dom`, `@pascal-app/*`, `next`, `node:*`, or `bun:*` imports.
 */

import { DXF_CAP_HEIGHT_RATIO } from './export-dxf'
import { isCombiningCodePoint, isWideCodePoint, truncateText } from './titleblock'
import {
  type CadLayerId,
  PRELIMINARY_DISCLAIMER_TEXT,
  type SheetDocument,
  type SheetPrimitive,
} from './types'
import { PAPER_SIZES } from './units'

export type DraftingFindingCode =
  | 'DOC-TTLB-OVERFLOW'
  | 'DOC-DRAFT-OVERLAP'
  | 'DOC-KEYNOTE-ORPHAN'
  | 'DOC-KEYNOTE-UNUSED'

export type DraftingBoundingBox2D = {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export type SheetDraftingFinding = {
  readonly id: string
  readonly sheetId: string
  readonly code: DraftingFindingCode
  readonly severity: 'warning' | 'info'
  readonly layer: CadLayerId
  readonly message: string
  readonly boundsMm: DraftingBoundingBox2D
  readonly recommendation: string
}

export type SheetDraftingAudit = {
  readonly sheetId: string
  readonly ok: boolean
  readonly findingCount: number
  readonly titleOverflowCount: number
  readonly overlapCount: number
  readonly findings: readonly SheetDraftingFinding[]
}

export type DocumentSetDraftingAudit = {
  readonly ok: boolean
  readonly totalFindings: number
  readonly titleOverflowCount: number
  readonly overlapCount: number
  readonly sheets: readonly SheetDraftingAudit[]
}

export type SheetDraftingAuditOptions = {
  readonly hiddenLayers?: ReadonlySet<CadLayerId>
  readonly overlapToleranceMm?: number
}

type TextPrim = Extract<SheetPrimitive, { kind: 'text' }>
type ArcPrim = Extract<SheetPrimitive, { kind: 'arc' }>

const TEXT_OVERLAP_LAYERS: ReadonlySet<CadLayerId> = new Set<CadLayerId>([
  'A-ANNO-TEXT',
  'A-AREA-IDEN',
  'A-ANNO-DIMS',
])

const DOOR_ARC_TEXT_LAYERS: ReadonlySet<CadLayerId> = new Set<CadLayerId>([
  'A-AREA-IDEN',
  'A-ANNO-DIMS',
])

type LocalTextFrame = {
  readonly originX: number
  readonly originY: number
  readonly cos: number
  readonly sin: number
  readonly isRotated: boolean
  readonly dx0: number
  readonly dy0: number
  readonly dx1: number
  readonly dy1: number
  readonly aabb: DraftingBoundingBox2D
}

function projectBoxAabb(
  originX: number,
  originY: number,
  cos: number,
  sin: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): DraftingBoundingBox2D {
  const corners: readonly (readonly [number, number])[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const [lx, ly] of corners) {
    const rx = originX + lx * cos - ly * sin
    const ry = originY + lx * sin + ly * cos
    if (rx < minX) minX = rx
    if (ry < minY) minY = ry
    if (rx > maxX) maxX = rx
    if (ry > maxY) maxY = ry
  }
  return { minX, minY, maxX, maxY }
}

function computeLocalTextFrame(prim: TextPrim): LocalTextFrame | null {
  if (
    !prim ||
    typeof prim !== 'object' ||
    prim.color === 'none' ||
    typeof prim.text !== 'string' ||
    !Number.isFinite(prim.x) ||
    !Number.isFinite(prim.y) ||
    !Number.isFinite(prim.fontSizeMm) ||
    prim.fontSizeMm <= 0
  ) {
    return null
  }
  const normalized = prim.text
    .normalize('NFC')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
  if (!normalized) return null

  const advanceFactor =
    prim.fontFamily === 'mono' ? 0.6 : prim.fontWeight === 'bold' ? 0.58 : 0.53
  let widthMm = 0
  for (const ch of normalized) {
    const cp = ch.codePointAt(0)
    if (cp === undefined || isCombiningCodePoint(cp)) continue
    widthMm += isWideCodePoint(cp) ? 1.0 * prim.fontSizeMm : advanceFactor * prim.fontSizeMm
  }
  if (widthMm <= 0) return null

  const capHeightMm = DXF_CAP_HEIGHT_RATIO * prim.fontSizeMm

  let dx0: number
  let dx1: number
  if (prim.align === 'center') {
    dx0 = -widthMm / 2
    dx1 = widthMm / 2
  } else if (prim.align === 'right') {
    dx0 = -widthMm
    dx1 = 0
  } else {
    dx0 = 0
    dx1 = widthMm
  }

  let dy0: number
  let dy1: number
  if (prim.baseline === 'top') {
    dy0 = 0
    dy1 = capHeightMm
  } else if (prim.baseline === 'bottom') {
    dy0 = -capHeightMm
    dy1 = 0
  } else {
    dy0 = -capHeightMm / 2
    dy1 = capHeightMm / 2
  }

  const isRotated =
    typeof prim.rotationDeg === 'number' &&
    Number.isFinite(prim.rotationDeg) &&
    Math.abs(prim.rotationDeg) > 0.01

  if (!isRotated) {
    return {
      originX: prim.x,
      originY: prim.y,
      cos: 1,
      sin: 0,
      isRotated: false,
      dx0,
      dy0,
      dx1,
      dy1,
      aabb: {
        minX: prim.x + dx0,
        minY: prim.y + dy0,
        maxX: prim.x + dx1,
        maxY: prim.y + dy1,
      },
    }
  }

  // Visual CCW rotation in sheet (+Y down) coordinates rotates by -rotationDeg around (prim.x, prim.y)
  const theta = (-prim.rotationDeg! * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  return {
    originX: prim.x,
    originY: prim.y,
    cos,
    sin,
    isRotated: true,
    dx0,
    dy0,
    dx1,
    dy1,
    aabb: projectBoxAabb(prim.x, prim.y, cos, sin, dx0, dy0, dx1, dy1),
  }
}

/**
 * Estimate the axis-aligned bounding box (in sheet `+Y`-down millimeters) of a 2D `text` primitive,
 * honoring font family/weight glyph advance, East Asian Wide/Fullwidth (`1.0 em`) & combining (`0 em`)
 * code-point widths, cap-height ratio (`0.716`), `align`, `baseline`, and `rotationDeg`.
 */
export function estimateSheetTextBoundsMm(prim: TextPrim): DraftingBoundingBox2D | null {
  return computeLocalTextFrame(prim)?.aabb ?? null
}

type IndexedText = {
  readonly prim: TextPrim
  readonly rawBounds: DraftingBoundingBox2D
  readonly shrunkBounds: DraftingBoundingBox2D
  readonly originX: number
  readonly originY: number
  readonly cos: number
  readonly sin: number
  readonly isRotated: boolean
  readonly lx0: number
  readonly ly0: number
  readonly lx1: number
  readonly ly1: number
}

function buildIndexedText(
  prim: TextPrim,
  frame: LocalTextFrame,
  tolMm: number,
): IndexedText {
  const sx = Math.min(tolMm, (frame.dx1 - frame.dx0) * 0.35)
  const sy = Math.min(tolMm, (frame.dy1 - frame.dy0) * 0.35)
  const lx0 = frame.dx0 + sx
  const lx1 = frame.dx1 - sx
  const ly0 = frame.dy0 + sy
  const ly1 = frame.dy1 - sy
  const shrunkBounds: DraftingBoundingBox2D = frame.isRotated
    ? projectBoxAabb(frame.originX, frame.originY, frame.cos, frame.sin, lx0, ly0, lx1, ly1)
    : {
        minX: frame.originX + lx0,
        minY: frame.originY + ly0,
        maxX: frame.originX + lx1,
        maxY: frame.originY + ly1,
      }
  return {
    prim,
    rawBounds: frame.aabb,
    shrunkBounds,
    originX: frame.originX,
    originY: frame.originY,
    cos: frame.cos,
    sin: frame.sin,
    isRotated: frame.isRotated,
    lx0,
    ly0,
    lx1,
    ly1,
  }
}

function boxesOverlap(a: DraftingBoundingBox2D, b: DraftingBoundingBox2D): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY
}

/**
 * Exact 2D Separating Axis Theorem (SAT) overlap test over the 4 rectangle edge normals of `a` and `b`,
 * fast-pathing to axis-aligned `boxesOverlap` when neither text is rotated.
 */
function obbOverlap(a: IndexedText, b: IndexedText): boolean {
  if (!boxesOverlap(a.shrunkBounds, b.shrunkBounds)) return false
  if (!a.isRotated && !b.isRotated) return true

  const ahx = (a.lx1 - a.lx0) * 0.5
  const ahy = (a.ly1 - a.ly0) * 0.5
  const bhx = (b.lx1 - b.lx0) * 0.5
  const bhy = (b.ly1 - b.ly0) * 0.5
  if (ahx <= 0 || ahy <= 0 || bhx <= 0 || bhy <= 0) return false

  const alcx = (a.lx0 + a.lx1) * 0.5
  const alcy = (a.ly0 + a.ly1) * 0.5
  const blcx = (b.lx0 + b.lx1) * 0.5
  const blcy = (b.ly0 + b.ly1) * 0.5

  const acx = a.originX + alcx * a.cos - alcy * a.sin
  const acy = a.originY + alcx * a.sin + alcy * a.cos
  const bcx = b.originX + blcx * b.cos - blcy * b.sin
  const bcy = b.originY + blcx * b.sin + blcy * b.cos

  const tx = bcx - acx
  const ty = bcy - acy

  const axes: readonly (readonly [number, number])[] = [
    [a.cos, a.sin],
    [-a.sin, a.cos],
    [b.cos, b.sin],
    [-b.sin, b.cos],
  ]

  for (const [ax, ay] of axes) {
    const dist = Math.abs(tx * ax + ty * ay)
    const ra =
      ahx * Math.abs(a.cos * ax + a.sin * ay) +
      ahy * Math.abs(-a.sin * ax + a.cos * ay)
    const rb =
      bhx * Math.abs(b.cos * ax + b.sin * ay) +
      bhy * Math.abs(-b.sin * ax + b.cos * ay)
    if (dist >= ra + rb) return false
  }
  return true
}

function unionBounds(a: DraftingBoundingBox2D, b: DraftingBoundingBox2D): DraftingBoundingBox2D {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  }
}

/**
 * Liang-Barsky 2D line-segment vs AABB `[minX, maxX] x [minY, maxY]` intersection test.
 */
function segmentIntersectsBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  let t0 = 0
  let t1 = 1
  const dx = x1 - x0
  const dy = y1 - y0

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }

  return (
    clip(-dx, x0 - minX) &&
    clip(dx, maxX - x0) &&
    clip(-dy, y0 - minY) &&
    clip(dy, maxY - y0)
  )
}

function arcIntersectsObb(arc: ArcPrim, item: IndexedText): boolean {
  const delta = arc.endRad - arc.startRad
  if (!Number.isFinite(delta) || Math.abs(delta) < 1e-6) return false
  if (item.lx1 <= item.lx0 || item.ly1 <= item.ly0) return false

  // Fast reject via circle outer AABB before chord sampling
  if (
    arc.cx + arc.r < item.shrunkBounds.minX ||
    arc.cx - arc.r > item.shrunkBounds.maxX ||
    arc.cy + arc.r < item.shrunkBounds.minY ||
    arc.cy - arc.r > item.shrunkBounds.maxY
  ) {
    return false
  }

  const clampedDelta =
    Math.abs(delta) >= Math.PI * 2 - 1e-4
      ? Math.sign(delta || 1) * Math.PI * 2
      : delta
  const arcLenMm = arc.r * Math.abs(clampedDelta)
  const steps = Math.max(16, Math.min(256, Math.ceil(arcLenMm / 1.0)))

  const wx0 = arc.cx + Math.cos(arc.startRad) * arc.r
  const wy0 = arc.cy + Math.sin(arc.startRad) * arc.r
  const vx0 = wx0 - item.originX
  const vy0 = wy0 - item.originY
  let prevLx = vx0 * item.cos + vy0 * item.sin
  let prevLy = -vx0 * item.sin + vy0 * item.cos

  for (let i = 1; i <= steps; i++) {
    const angle = arc.startRad + (clampedDelta * i) / steps
    const wx = arc.cx + Math.cos(angle) * arc.r
    const wy = arc.cy + Math.sin(angle) * arc.r
    const vx = wx - item.originX
    const vy = wy - item.originY
    const curLx = vx * item.cos + vy * item.sin
    const curLy = -vx * item.sin + vy * item.cos

    if (
      segmentIntersectsBox(
        prevLx,
        prevLy,
        curLx,
        curLy,
        item.lx0,
        item.ly0,
        item.lx1,
        item.ly1,
      )
    ) {
      return true
    }
    prevLx = curLx
    prevLy = curLy
  }
  return false
}

function shortSnippet(text: string): string {
  return truncateText(text, 32)
}

/**
 * Audit a single rendered `SheetDocument` for 2D drafting/layout collisions and neatline/titleblock
 * text overflows.
 */
export function auditSheetDrafting(
  sheet: SheetDocument,
  options?: SheetDraftingAuditOptions,
): SheetDraftingAudit {
  const sheetId = typeof sheet?.sheetId === 'string' && sheet.sheetId ? sheet.sheetId : 'UNKNOWN'
  const hidden = options?.hiddenLayers
  const overlapTolMm =
    typeof options?.overlapToleranceMm === 'number' &&
    Number.isFinite(options.overlapToleranceMm) &&
    options.overlapToleranceMm >= 0
      ? options.overlapToleranceMm
      : 0.35

  const fallbackPaper =
    sheet && Object.hasOwn(PAPER_SIZES, sheet.paperSize)
      ? PAPER_SIZES[sheet.paperSize]
      : PAPER_SIZES.ANSI_B
  const widthMm =
    typeof sheet?.widthMm === 'number' && Number.isFinite(sheet.widthMm) && sheet.widthMm > 0
      ? sheet.widthMm
      : fallbackPaper.widthMm
  const heightMm =
    typeof sheet?.heightMm === 'number' && Number.isFinite(sheet.heightMm) && sheet.heightMm > 0
      ? sheet.heightMm
      : fallbackPaper.heightMm
  const marginMm = fallbackPaper.marginMm
  const titleBlockX = widthMm - marginMm - fallbackPaper.titleBlockWidthMm

  const neatMinX = marginMm - 0.5
  const neatMaxX = widthMm - marginMm + 0.5
  const neatMinY = marginMm - 0.5
  const neatMaxY = heightMm - marginMm + 0.5

  const tbMinX = titleBlockX - 0.5
  const tbMaxX = widthMm - marginMm

  const findings: SheetDraftingFinding[] = []
  let seq = 1
  const pushFinding = (f: Omit<SheetDraftingFinding, 'id' | 'sheetId'>): void => {
    findings.push({
      id: `${sheetId}-DRAFT-${String(seq++).padStart(2, '0')}`,
      sheetId,
      ...f,
    })
  }

  const viewportTexts: IndexedText[] = []
  const doorArcs: ArcPrim[] = []
  const primitives: readonly SheetPrimitive[] = Array.isArray(sheet?.primitives)
    ? sheet.primitives
    : []

  for (const prim of primitives) {
    if (!prim || typeof prim !== 'object' || hidden?.has(prim.layer)) continue

    if (prim.kind === 'arc') {
      if (
        prim.layer === 'A-DOOR' &&
        prim.stroke !== 'none' &&
        Number.isFinite(prim.cx) &&
        Number.isFinite(prim.cy) &&
        Number.isFinite(prim.r) &&
        prim.r > 1e-4 &&
        Number.isFinite(prim.startRad) &&
        Number.isFinite(prim.endRad) &&
        prim.cx - prim.r < titleBlockX
      ) {
        doorArcs.push(prim)
      }
      continue
    }

    if (prim.kind !== 'text') continue
    const frame = computeLocalTextFrame(prim)
    if (!frame) continue
    const bounds = frame.aabb

    // Intentional bottom-margin legal plot ribbon sits between `heightMm - marginMm` and `heightMm`
    const isBottomMarginDisclaimer =
      prim.layer === 'A-ANNO-NOTE' && prim.text === PRELIMINARY_DISCLAIMER_TEXT
    const allowedMaxY = isBottomMarginDisclaimer ? heightMm - 0.5 : neatMaxY

    const isTitleBlockLayer =
      prim.layer === 'A-ANNO-TEXT' || prim.layer === 'A-ANNO-NOTE' || prim.layer === 'A-ANNO-TTLB'
    const inTitleBlockCol = prim.x >= titleBlockX && isTitleBlockLayer
    const overflowsTitleBlock =
      inTitleBlockCol && (bounds.minX < tbMinX || bounds.maxX > tbMaxX)
    const crossesIntoTitleBlock =
      !inTitleBlockCol && !isBottomMarginDisclaimer && bounds.maxX > titleBlockX + 0.5
    const overflowsNeatline =
      bounds.minX < neatMinX ||
      bounds.maxX > neatMaxX ||
      bounds.minY < neatMinY ||
      bounds.maxY > allowedMaxY

    if (overflowsTitleBlock || crossesIntoTitleBlock || overflowsNeatline) {
      pushFinding({
        code: 'DOC-TTLB-OVERFLOW',
        severity: 'warning',
        layer: prim.layer,
        message: overflowsTitleBlock
          ? `Title-block text "${shortSnippet(prim.text)}" overflows title-block column [${tbMinX.toFixed(1)}, ${tbMaxX.toFixed(1)}] mm (x=[${bounds.minX.toFixed(1)}, ${bounds.maxX.toFixed(1)}] mm).`
          : crossesIntoTitleBlock
            ? `Drawing-viewport text "${shortSnippet(prim.text)}" crosses rightward across title-block divider (${titleBlockX.toFixed(1)} mm) into title block (maxX=${bounds.maxX.toFixed(1)} mm).`
            : `Text "${shortSnippet(prim.text)}" overflows outer sheet neatline on ${sheetId} (bounds=[${bounds.minX.toFixed(1)}, ${bounds.minY.toFixed(1)}]..[${bounds.maxX.toFixed(1)}, ${bounds.maxY.toFixed(1)}] mm).`,
        boundsMm: bounds,
        recommendation: overflowsTitleBlock
          ? 'Shorten metadata/title text, reduce font size, or widen the title-block paper format (ARCH_D / ISO_A1).'
          : crossesIntoTitleBlock
            ? 'Shorten or reposition the drawing-viewport annotation/table left of the title-block divider, or choose a wider sheet format.'
            : 'Reposition the annotation inside the printable neatline or select a smaller architectural viewport scale.',
      })
    }

    if (!inTitleBlockCol && TEXT_OVERLAP_LAYERS.has(prim.layer)) {
      viewportTexts.push(buildIndexedText(prim, frame, overlapTolMm))
    }
  }

  // 1. Pairwise drawing-space text-over-text overlap (`A-ANNO-TEXT` | `A-AREA-IDEN` | `A-ANNO-DIMS`)
  for (let i = 0; i < viewportTexts.length; i++) {
    const a = viewportTexts[i]!
    for (let j = i + 1; j < viewportTexts.length; j++) {
      const b = viewportTexts[j]!
      if (obbOverlap(a, b)) {
        pushFinding({
          code: 'DOC-DRAFT-OVERLAP',
          severity: 'warning',
          layer: a.prim.layer,
          message: `Drawing labels "${shortSnippet(a.prim.text)}" (${a.prim.layer}) and "${shortSnippet(b.prim.text)}" (${b.prim.layer}) collide in viewport.`,
          boundsMm: unionBounds(a.rawBounds, b.rawBounds),
          recommendation:
            'Offset overlapping room/dimension/callout labels, adjust zone centroids, or choose a larger sheet format.',
        })
      }
    }
  }

  // 2. Room/dimension label (`A-AREA-IDEN` | `A-ANNO-DIMS`) colliding with `A-DOOR` swing arcs
  if (doorArcs.length > 0) {
    for (const item of viewportTexts) {
      if (!DOOR_ARC_TEXT_LAYERS.has(item.prim.layer)) continue
      for (const arc of doorArcs) {
        if (arcIntersectsObb(arc, item)) {
          pushFinding({
            code: 'DOC-DRAFT-OVERLAP',
            severity: 'warning',
            layer: item.prim.layer,
            message: `Label "${shortSnippet(item.prim.text)}" (${item.prim.layer}) collides with door-swing arc on A-DOOR.`,
            boundsMm: item.rawBounds,
            recommendation:
              'Relocate the room/dimension label clear of the door swing quadrant or flip the door swing direction.',
          })
          break
        }
      }
    }
  }

  const titleOverflowCount = findings.filter((f) => f.code === 'DOC-TTLB-OVERFLOW').length
  const overlapCount = findings.filter((f) => f.code === 'DOC-DRAFT-OVERLAP').length

  return {
    sheetId,
    ok: findings.length === 0,
    findingCount: findings.length,
    titleOverflowCount,
    overlapCount,
    findings,
  }
}

/**
 * Audit all sheets in a compiled architectural document set for 2D drafting/layout defects.
 */
export function auditDocumentSetDrafting(
  sheets: readonly SheetDocument[],
  options?: SheetDraftingAuditOptions,
): DocumentSetDraftingAudit {
  const safeSheets: readonly SheetDocument[] = Array.isArray(sheets) ? sheets : []
  const sheetAudits = safeSheets
    .filter((s): s is SheetDocument => Boolean(s && typeof s === 'object'))
    .map((sheet) => auditSheetDrafting(sheet, options))
  let totalFindings = 0
  let titleOverflowCount = 0
  let overlapCount = 0
  for (const s of sheetAudits) {
    totalFindings += s.findingCount
    titleOverflowCount += s.titleOverflowCount
    overlapCount += s.overlapCount
  }
  return {
    ok: totalFindings === 0,
    totalFindings,
    titleOverflowCount,
    overlapCount,
    sheets: sheetAudits,
  }
}

export type KeynoteBijectionAudit = {
  readonly sheetId: string
  readonly ok: boolean
  readonly matchedCount: number
  readonly orphanKeys: readonly string[]
  readonly unusedKeys: readonly string[]
  readonly findings: readonly SheetDraftingFinding[]
}

function normalizeKeynoteList(keys: readonly string[] | undefined): string[] {
  if (!Array.isArray(keys)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of keys) {
    if (typeof raw !== 'string') continue
    const norm = raw.trim().toUpperCase()
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    out.push(norm)
  }
  return out
}

/**
 * Enforces 1:1 bijection between keynote bubbles placed on a plan/detail sheet and entries
 * defined in the sheet's Construction Notes / Keynote Legend table:
 * - `DOC-KEYNOTE-ORPHAN` (warning): Bubble appears on the plan with no matching table note.
 * - `DOC-KEYNOTE-UNUSED` (info): Table note is defined but never referenced on the plan.
 */
export function auditKeynoteBijection(
  sheetId: string,
  planKeynotes: readonly string[],
  tableKeynotes: readonly string[],
): KeynoteBijectionAudit {
  const safeSheetId = typeof sheetId === 'string' && sheetId.trim() ? sheetId.trim() : 'SHEET'
  const planList = normalizeKeynoteList(planKeynotes)
  const tableList = normalizeKeynoteList(tableKeynotes)
  const planSet = new Set(planList)
  const tableSet = new Set(tableList)

  const orphanKeys = planList.filter((k) => !tableSet.has(k))
  const unusedKeys = tableList.filter((k) => !planSet.has(k))
  const matchedCount = planList.length - orphanKeys.length

  const findings: SheetDraftingFinding[] = []
  const zeroBounds: DraftingBoundingBox2D = { minX: 0, minY: 0, maxX: 0, maxY: 0 }

  for (const key of orphanKeys) {
    findings.push({
      id: `${safeSheetId}-keynote-orphan-${key}`,
      sheetId: safeSheetId,
      code: 'DOC-KEYNOTE-ORPHAN',
      severity: 'warning',
      layer: 'A-ANNO-NOTE',
      message: `Plan keynote bubble "${key}" has no matching entry in the Construction Notes table.`,
      boundsMm: zeroBounds,
      recommendation: `Add keynote "${key}" to the sheet Construction Notes table or remove the orphaned callout bubble.`,
    })
  }
  for (const key of unusedKeys) {
    findings.push({
      id: `${safeSheetId}-keynote-unused-${key}`,
      sheetId: safeSheetId,
      code: 'DOC-KEYNOTE-UNUSED',
      severity: 'info',
      layer: 'A-ANNO-NOTE',
      message: `Construction Note "${key}" is listed in the sheet table but never referenced by a plan bubble.`,
      boundsMm: zeroBounds,
      recommendation: `Place a matching "${key}" keynote bubble on the plan or prune unused Construction Note "${key}".`,
    })
  }

  return {
    sheetId: safeSheetId,
    ok: orphanKeys.length === 0 && unusedKeys.length === 0,
    matchedCount,
    orphanKeys,
    unusedKeys,
    findings,
  }
}
