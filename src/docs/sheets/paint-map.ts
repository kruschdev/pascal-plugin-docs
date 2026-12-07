/**
 * Sheet A9.01 — Contractor Paint & Finish Map (`src/docs/sheets/paint-map.ts`).
 *
 * Compiles room wall/ceiling/trim finish allocations into a color-coded architectural
 * finish plan (`A9.01`), contractor `5-gal` pail + `1-gal` can estimator, and GA-214 drywall prep matrix.
 *
 * Pure framework-free TypeScript (`./docs` purity gate):
 * zero `three`, `react`, `@pascal-app/*`, `next`, `node:*`, or `bun:*` imports.
 */

import type { CanonicalWall } from '@kruschdev/pascal-mep-kernel/anatomy'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawArchitecturalTable,
  drawGraphicScaleBar,
  drawNorthArrow,
  drawViewportTitle,
  truncateText,
} from '../titleblock'
import type {
  ExtractedBuildingModel,
  ExtractedLevel,
  ExtractedRoom,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
  Vec2,
  XzBounds2D,
} from '../types'
import {
  M2_TO_SQFT,
  METERS_TO_FEET,
  normalizeHexColor,
  resolveViewportScale,
  safeFinite,
} from '../units'
import { createPlanTransform } from './floorplan'

export type PaintMapFinishTag = {
  readonly tag: string
  readonly brandCode: string
  readonly colorName: string
  readonly hex: string
  readonly sheen: string
  readonly ga214Level: string
  readonly coats: number
  readonly netSqft: number
  readonly fiveGalPails: number
  readonly oneGalCans: number
  readonly estTotalUsd: number
}

type PaintPreset = {
  readonly brandCode: string
  readonly colorName: string
  readonly hex: string
  readonly sheen: string
  readonly ga214Level: string
  readonly coats: number
  readonly coverageSqftPerGal: number
  readonly fiveGalUsd: number
  readonly oneGalUsd: number
}

const DEFAULT_TRIM_PRESET: PaintPreset = {
  brandCode: 'SW 7006',
  colorName: 'Extra White Trim',
  hex: '#f4f4f0',
  sheen: 'Semi-Gloss',
  ga214Level: 'AWI',
  coats: 2,
  coverageSqftPerGal: 150,
  fiveGalUsd: 299,
  oneGalUsd: 68,
}

const DEFAULT_CEILING_PRESET: PaintPreset = {
  brandCode: 'SW 7757',
  colorName: 'High Refl White',
  hex: '#f7f8f6',
  sheen: 'Flat',
  ga214Level: 'L4',
  coats: 2,
  coverageSqftPerGal: 380,
  fiveGalUsd: 185,
  oneGalUsd: 42,
}

const WET_CEILING_PRESET: PaintPreset = {
  brandCode: 'BM OC-17',
  colorName: 'Bath & Spa White',
  hex: '#f0efea',
  sheen: 'Satin Mildew',
  ga214Level: 'L4',
  coats: 2,
  coverageSqftPerGal: 350,
  fiveGalUsd: 245,
  oneGalUsd: 58,
}

const FIELD_PALETTE: readonly PaintPreset[] = [
  {
    brandCode: 'SW 7008',
    colorName: 'Alabaster',
    hex: '#f2efe9',
    sheen: 'Eggshell',
    ga214Level: 'L4',
    coats: 2,
    coverageSqftPerGal: 375,
    fiveGalUsd: 238,
    oneGalUsd: 54,
  },
  {
    brandCode: 'BM OC-17',
    colorName: 'White Dove',
    hex: '#f0efea',
    sheen: 'Eggshell',
    ga214Level: 'L4',
    coats: 2,
    coverageSqftPerGal: 375,
    fiveGalUsd: 245,
    oneGalUsd: 58,
  },
  {
    brandCode: 'SW 6204',
    colorName: 'Sea Salt Bath',
    hex: '#cdd2ca',
    sheen: 'Satin',
    ga214Level: 'L4',
    coats: 2,
    coverageSqftPerGal: 350,
    fiveGalUsd: 255,
    oneGalUsd: 60,
  },
  {
    brandCode: 'BM HC-172',
    colorName: 'Revere Pewter',
    hex: '#ccc7b9',
    sheen: 'Eggshell',
    ga214Level: 'L4',
    coats: 2,
    coverageSqftPerGal: 375,
    fiveGalUsd: 245,
    oneGalUsd: 58,
  },
  {
    brandCode: 'SW 7029',
    colorName: 'Agreeable Gray',
    hex: '#d1cbc1',
    sheen: 'Matte',
    ga214Level: 'L4',
    coats: 2,
    coverageSqftPerGal: 365,
    fiveGalUsd: 238,
    oneGalUsd: 54,
  },
  {
    brandCode: 'SW 6228',
    colorName: 'Refuge Accent',
    hex: '#5e747f',
    sheen: 'Satin',
    ga214Level: 'L5',
    coats: 2,
    coverageSqftPerGal: 350,
    fiveGalUsd: 265,
    oneGalUsd: 62,
  },
]

function isWetRoom(room: ExtractedRoom): boolean {
  const n = `${room.name} ${room.wallFinish}`.toLowerCase()
  return /\b(?:bath\w*|wc|restroom\w*|powder|shower\w*|laundry|utility|mud(?:\s*room)?|wet|kitchen\w*)\b/.test(
    n,
  )
}

function isGarageRoom(room: ExtractedRoom): boolean {
  return /\bgarage\b/i.test(room.name)
}

function computePolygonPerimeterM(polygon: readonly Vec2[]): number {
  if (polygon.length < 2) return 0
  let perim = 0
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!
    const b = polygon[(i + 1) % polygon.length]!
    perim += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return safeFinite(perim, 0)
}

function estimateRoomWallSqft(room: ExtractedRoom): number {
  const areaM2 = Math.max(0, safeFinite(room.areaM2, 0))
  const perimM =
    room.polygon.length >= 3
      ? computePolygonPerimeterM(room.polygon)
      : 4 * Math.sqrt(Math.max(1, areaM2))
  const ceilM = Math.max(2.1, safeFinite(room.ceilingHeightM, 2.74))
  return Math.max(0, perimM * ceilM * 0.88) * M2_TO_SQFT
}

function estimateRoomTrimSqft(room: ExtractedRoom): number {
  const areaM2 = Math.max(0, safeFinite(room.areaM2, 0))
  const perimM =
    room.polygon.length >= 3
      ? computePolygonPerimeterM(room.polygon)
      : 4 * Math.sqrt(Math.max(1, areaM2))
  const perimFt = perimM * METERS_TO_FEET
  return Math.max(12, perimFt * 0.85)
}

function extractHexFromText(raw: string): string | null {
  const match = /#[0-9a-fA-F]{6}\b/.exec(raw)
  return match ? normalizeHexColor(match[0]) : null
}

function isVaultedRoom(room: ExtractedRoom): boolean {
  const rawWall = (room.wallFinish || '').trim()
  const lower = `${room.name} ${rawWall}`.toLowerCase()
  const ceilM = safeFinite(room.ceilingHeightM, 2.74)
  return /vault|cathedral|great\s*room/.test(lower) || ceilM >= 3.4
}

function resolveFieldPresetForRoom(room: ExtractedRoom, paletteIdx: number): PaintPreset {
  const rawWall = (room.wallFinish || '').trim()
  const lower = `${room.name} ${rawWall}`.toLowerCase()
  const embeddedHex = extractHexFromText(rawWall)
  const isVaulted = isVaultedRoom(room)

  if (embeddedHex !== null) {
    const wet = isWetRoom(room)
    const customBase = wet ? FIELD_PALETTE[2]! : FIELD_PALETTE[0]!
    return {
      ...customBase,
      brandCode: embeddedHex.toUpperCase(),
      colorName: 'Custom Finish',
      hex: embeddedHex,
      ga214Level: isVaulted ? 'L5' : customBase.ga214Level,
    }
  }

  const withOverrides = (base: PaintPreset): PaintPreset => ({
    ...base,
    ga214Level: isVaulted ? 'L5' : base.ga214Level,
  })

  if (/\bkitchen\w*\b/.test(lower)) return withOverrides({ ...FIELD_PALETTE[1]!, sheen: 'Satin' })
  if (isWetRoom(room)) return withOverrides(FIELD_PALETTE[2]!)
  if (/\bdining\b/.test(lower)) return withOverrides(FIELD_PALETTE[1]!)
  if (/\b(?:primary|master|suite)\b/.test(lower)) return withOverrides(FIELD_PALETTE[5]!)
  if (/\b(?:bed(?:room)?s?|office|study|den)\b/.test(lower)) return withOverrides(FIELD_PALETTE[3]!)
  return withOverrides(FIELD_PALETTE[paletteIdx % 2 === 0 ? 0 : 4]!)
}

function packContainers(
  netSqft: number,
  coats: number,
  coverageSqftPerGal: number,
  fiveGalUsd: number,
  oneGalUsd: number,
): { fiveGalPails: number; oneGalCans: number; estTotalUsd: number } {
  if (!(netSqft > 0)) {
    return { fiveGalPails: 0, oneGalCans: 0, estTotalUsd: 0 }
  }
  const totalGallonsRaw = (netSqft * Math.max(1, coats) * 1.08) / Math.max(100, coverageSqftPerGal)
  const totalGallons = Math.max(1, Math.ceil(totalGallonsRaw - 1e-9))
  const fiveGalPails = Math.floor(totalGallons / 5)
  const rem = totalGallons - fiveGalPails * 5
  if (rem > 0 && rem * oneGalUsd > fiveGalUsd) {
    const upgradedFive = fiveGalPails + 1
    return {
      fiveGalPails: upgradedFive,
      oneGalCans: 0,
      estTotalUsd: Math.round(upgradedFive * fiveGalUsd),
    }
  }
  return {
    fiveGalPails,
    oneGalCans: rem,
    estTotalUsd: Math.round(fiveGalPails * fiveGalUsd + rem * oneGalUsd),
  }
}

export function compileDocsPaintSummary(
  model: ExtractedBuildingModel,
  targetLevel?: ExtractedLevel,
): {
  readonly tags: readonly PaintMapFinishTag[]
  readonly roomTags: ReadonlyMap<
    string,
    { readonly fieldTag: string; readonly ceilingTag: string; readonly trimTag: string; readonly hex: string }
  >
} {
  type Bucket = {
    readonly tag: string
    readonly preset: PaintPreset
    netSqft: number
  }

  const bucketsByKey = new Map<string, Bucket>()
  const orderedBuckets: Bucket[] = []
  let fieldCounter = 1
  let ceilCounter = 1
  let trimCounter = 1

  const getOrCreateBucket = (kind: 'PT' | 'CL' | 'TR', preset: PaintPreset): Bucket => {
    const key = `${kind}|${preset.brandCode}|${preset.colorName}|${preset.sheen}|${preset.hex}|${preset.ga214Level}`
    const existing = bucketsByKey.get(key)
    if (existing) return existing
    const idx = kind === 'PT' ? fieldCounter++ : kind === 'CL' ? ceilCounter++ : trimCounter++
    const tag = `${kind}-${String(idx).padStart(2, '0')}`
    const created: Bucket = { tag, preset, netSqft: 0 }
    bucketsByKey.set(key, created)
    orderedBuckets.push(created)
    return created
  }

  const roomTags = new Map<
    string,
    { readonly fieldTag: string; readonly ceilingTag: string; readonly trimTag: string; readonly hex: string }
  >()

  const levelsToScan = targetLevel ? [targetLevel] : model.levels
  let totalRoomsPresent = 0
  for (const lvl of levelsToScan) totalRoomsPresent += lvl.rooms.length
  let roomSeq = 0
  for (const lvl of levelsToScan) {
    for (const room of lvl.rooms) {
      if (room.isOutdoor || isGarageRoom(room)) continue
      const fieldPreset = resolveFieldPresetForRoom(room, roomSeq)
      const ceilPreset = isWetRoom(room) ? WET_CEILING_PRESET : DEFAULT_CEILING_PRESET
      const trimPreset = DEFAULT_TRIM_PRESET

      const fieldBucket = getOrCreateBucket('PT', fieldPreset)
      const ceilBucket = getOrCreateBucket('CL', ceilPreset)
      const trimBucket = getOrCreateBucket('TR', trimPreset)

      const isVaulted = isVaultedRoom(room)
      const wallSf = estimateRoomWallSqft(room)
      const ceilSf = Math.max(0, safeFinite(room.areaM2, 0)) * M2_TO_SQFT * (isVaulted ? 1.35 : 1)
      const trimSf = estimateRoomTrimSqft(room)

      fieldBucket.netSqft += wallSf
      ceilBucket.netSqft += ceilSf
      trimBucket.netSqft += trimSf

      roomTags.set(room.id, {
        fieldTag: fieldBucket.tag,
        ceilingTag: ceilBucket.tag,
        trimTag: trimBucket.tag,
        hex: normalizeHexColor(fieldPreset.hex),
      })
      roomSeq += 1
    }
  }

  if (orderedBuckets.length === 0 && totalRoomsPresent === 0) {
    let fallbackWallM2 = 0
    for (const lvl of levelsToScan) {
      for (const w of lvl.walls) {
        fallbackWallM2 += Math.max(0, safeFinite(w.lengthM, 0) * safeFinite(w.heightM, 2.74) * 0.88)
      }
    }
    const wallSf = Math.max(200, fallbackWallM2 * M2_TO_SQFT)
    const pt = getOrCreateBucket('PT', FIELD_PALETTE[0]!)
    const cl = getOrCreateBucket('CL', DEFAULT_CEILING_PRESET)
    const tr = getOrCreateBucket('TR', DEFAULT_TRIM_PRESET)
    pt.netSqft = wallSf
    cl.netSqft = Math.max(120, wallSf * 0.35)
    tr.netSqft = Math.max(40, wallSf * 0.12)
  }

  const tags: PaintMapFinishTag[] = orderedBuckets.map((b) => {
    const roundedSqft = Math.max(1, Math.round(b.netSqft))
    const packed = packContainers(
      roundedSqft,
      b.preset.coats,
      b.preset.coverageSqftPerGal,
      b.preset.fiveGalUsd,
      b.preset.oneGalUsd,
    )
    return {
      tag: b.tag,
      brandCode: b.preset.brandCode,
      colorName: b.preset.colorName,
      hex: normalizeHexColor(b.preset.hex),
      sheen: b.preset.sheen,
      ga214Level: b.preset.ga214Level,
      coats: b.preset.coats,
      netSqft: roundedSqft,
      fiveGalPails: packed.fiveGalPails,
      oneGalCans: packed.oneGalCans,
      estTotalUsd: packed.estTotalUsd,
    }
  })

  return { tags, roomTags }
}

function pointInPolygon2D(pt: Vec2, poly: readonly Vec2[]): boolean {
  if (poly.length < 3) return false
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0]
    const zi = poly[i]![1]
    const xj = poly[j]![0]
    const zj = poly[j]![1]
    const intersect =
      zi > pt[1] !== zj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - zi)) / (zj - zi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function findRoomAtPoint(rooms: readonly ExtractedRoom[], pt: Vec2): ExtractedRoom | null {
  for (const rm of rooms) {
    if (rm.isOutdoor || isGarageRoom(rm)) continue
    if (rm.polygon.length >= 3 && pointInPolygon2D(pt, rm.polygon)) {
      return rm
    }
  }
  return null
}

function resolveLevelBounds(level: ExtractedLevel | undefined, fallback: XzBounds2D): XzBounds2D {
  if (level) {
    const b = level.footprint?.bounds
    if (b) {
      const w = safeFinite(b.maxX - b.minX, 0)
      const h = safeFinite(b.maxZ - b.minZ, 0)
      if (w > 0.2 && h > 0.2) return b
    }
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (const wall of level.walls) {
      minX = Math.min(minX, wall.start[0], wall.end[0])
      maxX = Math.max(maxX, wall.start[0], wall.end[0])
      minZ = Math.min(minZ, wall.start[1], wall.end[1])
      maxZ = Math.max(maxZ, wall.start[1], wall.end[1])
    }
    for (const rm of level.rooms) {
      for (const p of rm.polygon) {
        minX = Math.min(minX, p[0])
        maxX = Math.max(maxX, p[0])
        minZ = Math.min(minZ, p[1])
        maxZ = Math.max(maxZ, p[1])
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX) && maxX > minX && maxZ > minZ) {
      return { minX, maxX, minZ, maxZ }
    }
  }
  return fallback ?? { minX: -5, maxX: 5, minZ: -5, maxZ: 5 }
}

function drawWallAndPaintAccents(params: {
  primitives: SheetPrimitive[]
  wall: CanonicalWall
  rooms: readonly ExtractedRoom[]
  roomTags: ReadonlyMap<
    string,
    { readonly fieldTag: string; readonly ceilingTag: string; readonly trimTag: string; readonly hex: string }
  >
  fallbackHex: string
  isExterior: boolean
  toSheetX: (wx: number) => number
  toSheetY: (wz: number) => number
}): void {
  const { primitives, wall, rooms, roomTags, fallbackHex, isExterior, toSheetX, toSheetY } = params
  const halfT = Math.max(0.05, safeFinite(wall.thicknessM, 0.15) * 0.5)
  const nx = safeFinite(wall.nx, 0)
  const nz = safeFinite(wall.nz, 1)
  const ux = safeFinite(wall.ux, 1)
  const uz = safeFinite(wall.uz, 0)

  const quad: [number, number][] = [
    [toSheetX(wall.start[0] + nx * halfT), toSheetY(wall.start[1] + nz * halfT)],
    [toSheetX(wall.end[0] + nx * halfT), toSheetY(wall.end[1] + nz * halfT)],
    [toSheetX(wall.end[0] - nx * halfT), toSheetY(wall.end[1] - nz * halfT)],
    [toSheetX(wall.start[0] - nx * halfT), toSheetY(wall.start[1] - nz * halfT)],
  ]

  primitives.push({
    kind: 'polyline',
    layer: 'A-WALL',
    points: quad,
    closed: true,
    fill: '#cbd5e1',
    fillOpacity: 0.45,
    strokeWidthMm: 0.35,
  })

  if (!(wall.lengthM > 0.2)) return

  const midX = (wall.start[0] + wall.end[0]) * 0.5
  const midZ = (wall.start[1] + wall.end[1]) * 0.5
  const probeDist = halfT + 0.28
  const trimInsetM = Math.min(0.08, wall.lengthM * 0.1)

  let drewAccent = false
  for (const sign of [1, -1] as const) {
    const probePt: Vec2 = [midX + nx * probeDist * sign, midZ + nz * probeDist * sign]
    const hitRoom = findRoomAtPoint(rooms, probePt)
    if (!hitRoom) continue
    const tagInfo = roomTags.get(hitRoom.id)
    const accentHex = tagInfo?.hex ?? fallbackHex
    const insetDistM = halfT + 0.06
    primitives.push({
      kind: 'line',
      layer: 'A-WALL-PATT',
      x1: toSheetX(wall.start[0] + ux * trimInsetM + nx * insetDistM * sign),
      y1: toSheetY(wall.start[1] + uz * trimInsetM + nz * insetDistM * sign),
      x2: toSheetX(wall.end[0] - ux * trimInsetM + nx * insetDistM * sign),
      y2: toSheetY(wall.end[1] - uz * trimInsetM + nz * insetDistM * sign),
      stroke: accentHex,
      strokeWidthMm: 0.85,
    })
    drewAccent = true
  }

  if (!drewAccent && rooms.length === 0 && !isExterior && wall.lengthM > 0.35) {
    const insetDistM = halfT + 0.06
    primitives.push({
      kind: 'line',
      layer: 'A-WALL-PATT',
      x1: toSheetX(wall.start[0] + ux * trimInsetM + nx * insetDistM),
      y1: toSheetY(wall.start[1] + uz * trimInsetM + nz * insetDistM),
      x2: toSheetX(wall.end[0] - ux * trimInsetM + nx * insetDistM),
      y2: toSheetY(wall.end[1] - uz * trimInsetM + nz * insetDistM),
      stroke: fallbackHex,
      strokeWidthMm: 0.75,
    })
  }
}

export function buildPaintMapSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly level?: ExtractedLevel
  readonly sheetId?: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, sheetIndexPos, sheetCount } = params
  const sheetId = params.sheetId ?? 'A9.01'
  const level = params.level ?? model.levels.find((l) => l.walls.length > 0) ?? model.levels[0]

  const paintSummary = compileDocsPaintSummary(model, level)
  const fallbackHex = paintSummary.tags[0]?.hex ?? '#f2efe9'

  const bounds = resolveLevelBounds(level, model.overallBounds)
  const worldW = Math.max(1, safeFinite(bounds.maxX - bounds.minX, 10))
  const worldH = Math.max(1, safeFinite(bounds.maxZ - bounds.minZ, 10))

  const subtitle = level
    ? `${level.name.toUpperCase()} - COLOR-CODED FINISH & PAIL SCHEDULE`
    : 'CONTRACTOR FINISH & PAIL SCHEDULE'

  const initialFrame = buildSheetFrameAndTitleBlock({
    config: model.config,
    sheetId,
    title: 'CONTRACTOR PAINT & FINISH MAP',
    subtitle,
    scaleLabel: 'AS NOTED',
    sheetIndexPos,
    sheetCount,
  })

  const drawArea = initialFrame.layout.drawArea
  const planVpWidth = Math.max(80, drawArea.width * 0.52)
  const reserveBottomBandMm = 20
  const planDrawRect: SheetViewportRect = {
    x: drawArea.x,
    y: drawArea.y + 4,
    width: planVpWidth,
    height: Math.max(60, drawArea.height - reserveBottomBandMm - 4),
  }

  const resolvedScale = resolveViewportScale({
    worldWidthM: worldW,
    worldHeightM: worldH,
    viewportWidthMm: planDrawRect.width - 16,
    viewportHeightMm: planDrawRect.height - 16,
    preset: model.config.scalePreset,
    unitSystem: model.config.unitSystem,
    fillFraction: 0.8,
  })

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config: model.config,
    sheetId,
    title: 'CONTRACTOR PAINT & FINISH MAP',
    subtitle,
    scaleLabel: resolvedScale.label,
    sheetIndexPos,
    sheetCount,
  })

  const transform = createPlanTransform(bounds, planDrawRect, resolvedScale.mmPerM)

  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: planDrawRect.x,
    y: planDrawRect.y,
    width: planDrawRect.width,
    height: planDrawRect.height,
    fill: 'none',
    strokeWidthMm: 0.25,
  })

  if (level) {
    for (const rm of level.rooms) {
      if (rm.isOutdoor || isGarageRoom(rm) || rm.polygon.length < 3) continue
      const tagInfo = paintSummary.roomTags.get(rm.id)
      if (!tagInfo) continue
      const pts: [number, number][] = rm.polygon.map((p) => [
        transform.toSheetX(p[0]),
        transform.toSheetY(p[1]),
      ])
      primitives.push({
        kind: 'polyline',
        layer: 'A-WALL-PATT',
        points: pts,
        closed: true,
        fill: tagInfo.hex,
        fillOpacity: 0.18,
        stroke: 'none',
      })
    }

    for (const wall of level.walls) {
      drawWallAndPaintAccents({
        primitives,
        wall,
        rooms: level.rooms,
        roomTags: paintSummary.roomTags,
        fallbackHex,
        isExterior: Boolean((wall as { readonly isExterior?: boolean }).isExterior),
        toSheetX: transform.toSheetX,
        toSheetY: transform.toSheetY,
      })
    }

    // Non-overlapping room callout pills (>= 22 mm center separation & 12 mm viewport margin)
    const placedCenters: Array<{ x: number; y: number }> = []
    const marginMm = 12
    const minX = planDrawRect.x + marginMm
    const maxX = planDrawRect.x + planDrawRect.width - marginMm
    const minY = planDrawRect.y + marginMm
    const maxY = planDrawRect.y + planDrawRect.height - marginMm

    const sortedRooms = [...level.rooms]
      .filter((r) => !r.isOutdoor && !isGarageRoom(r))
      .sort((a, b) => b.areaM2 - a.areaM2)

    const candidateOffsets: readonly [number, number][] = [
      [0, 0],
      [0, -8],
      [0, 8],
      [-12, 0],
      [12, 0],
    ]

    for (const rm of sortedRooms) {
      const tagInfo = paintSummary.roomTags.get(rm.id)
      if (!tagInfo) continue

      const baseX = transform.toSheetX(rm.centroid[0])
      const baseY = transform.toSheetY(rm.centroid[1])

      let chosen: { x: number; y: number } | null = null
      for (const [dx, dy] of candidateOffsets) {
        const cx = baseX + dx
        const cy = baseY + dy
        if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue
        const tooClose = placedCenters.some(
          (p) => Math.abs(p.x - cx) < 28 && Math.abs(p.y - cy) < 7,
        )
        if (!tooClose) {
          chosen = { x: cx, y: cy }
          break
        }
      }

      if (!chosen) continue
      placedCenters.push(chosen)

      const labelText = truncateText(`${rm.roomNumber || 'RM'} ${tagInfo.fieldTag}/${tagInfo.ceilingTag}`, 16)
      const pillW = Math.max(15, Math.min(26, labelText.length * 1.48 + 3.2))
      const pillH = 4.4

      primitives.push({
        kind: 'rect',
        layer: 'A-WALL-PATT',
        x: chosen.x - pillW * 0.5,
        y: chosen.y - pillH * 0.5,
        width: pillW,
        height: pillH,
        fill: tagInfo.hex,
        fillOpacity: 0.45,
        strokeWidthMm: 0.16,
      })

      primitives.push({
        kind: 'text',
        layer: 'A-AREA-IDEN',
        x: chosen.x,
        y: chosen.y,
        text: labelText,
        fontSizeMm: 2.0,
        align: 'center',
        baseline: 'middle',
      })
    }
  }

  const bottomBandY = planDrawRect.y + planDrawRect.height + 8
  const titleWidthMm = Math.min(105, planVpWidth * 0.48)
  drawViewportTitle(
    primitives,
    planDrawRect.x + 2,
    bottomBandY,
    '1',
    level ? `${level.name.toUpperCase()} PAINT MAP` : 'FLOOR PAINT MAP',
    resolvedScale.label,
    titleWidthMm,
  )

  const scaleBarX = planDrawRect.x + titleWidthMm + 14
  if (scaleBarX + 52 < planDrawRect.x + planVpWidth - 20) {
    drawGraphicScaleBar(
      primitives,
      scaleBarX,
      bottomBandY + 1,
      resolvedScale.mmPerM,
      model.config.unitSystem,
    )
  }

  drawNorthArrow(
    primitives,
    planDrawRect.x + planVpWidth - 9,
    bottomBandY,
    4.2,
    model.config.northAngleDeg,
  )

  // Right Schedule & Swatch Column
  const schedX = planDrawRect.x + planVpWidth + 8
  const schedW = Math.max(90, layout.drawArea.x + layout.drawArea.width - schedX - 2)
  let cursorY = layout.drawArea.y + 4

  const maxSwatches = Math.min(paintSummary.tags.length, 5)
  if (maxSwatches > 0) {
    const slotW = Math.floor((schedW - 2) / maxSwatches)
    const swatchBoxW = Math.min(6.5, Math.max(4, slotW * 0.22))
    const swatchBoxH = 4.2
    for (let i = 0; i < maxSwatches; i++) {
      const t = paintSummary.tags[i]!
      const sx = schedX + i * slotW
      primitives.push({
        kind: 'rect',
        layer: 'A-WALL-PATT',
        x: sx,
        y: cursorY,
        width: swatchBoxW,
        height: swatchBoxH,
        fill: t.hex,
        fillOpacity: 0.9,
        strokeWidthMm: 0.18,
      })
      const maxChars = Math.max(4, Math.floor((slotW - swatchBoxW - 2.5) / 1.45))
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-NOTE',
        x: sx + swatchBoxW + 1.4,
        y: cursorY + swatchBoxH * 0.5,
        text: truncateText(`${t.tag} ${t.brandCode}`, maxChars),
        fontSizeMm: 1.85,
        align: 'left',
        baseline: 'middle',
      })
    }
    cursorY += swatchBoxH + 5
  }

  const tableAvailW = schedW - 2
  const colWeights1 = [0.11, 0.29, 0.15, 0.09, 0.12, 0.12, 0.12] as const
  const cols1 = [
    { label: 'TAG', widthMm: Math.floor(tableAvailW * colWeights1[0]), align: 'center' as const },
    { label: 'BRAND / COLOR', widthMm: Math.floor(tableAvailW * colWeights1[1]), align: 'left' as const },
    { label: 'SHEEN', widthMm: Math.floor(tableAvailW * colWeights1[2]), align: 'left' as const },
    { label: 'PREP', widthMm: Math.floor(tableAvailW * colWeights1[3]), align: 'center' as const },
    { label: 'NET SF', widthMm: Math.floor(tableAvailW * colWeights1[4]), align: 'right' as const },
    { label: '5G/1G', widthMm: Math.floor(tableAvailW * colWeights1[5]), align: 'center' as const },
    { label: 'EST USD', widthMm: Math.floor(tableAvailW * colWeights1[6]), align: 'right' as const },
  ]

  let grandTotalUsd = 0
  let grandTotalSqft = 0
  const paintRows: string[][] = paintSummary.tags.map((t) => {
    grandTotalUsd += t.estTotalUsd
    grandTotalSqft += t.netSqft
    return [
      t.tag,
      truncateText(`${t.brandCode} ${t.colorName}`, 22),
      truncateText(t.sheen, 12),
      t.ga214Level,
      String(t.netSqft),
      `${t.fiveGalPails}P/${t.oneGalCans}G`,
      `$${t.estTotalUsd}`,
    ]
  })
  paintRows.push([
    'TOT',
    'EST. MATERIAL + 8% WASTE',
    '2 COATS',
    'GA-214',
    String(grandTotalSqft),
    '-',
    `$${grandTotalUsd}`,
  ])

  const maxH1 = Math.max(36, (layout.drawArea.y + layout.drawArea.height - cursorY) * 0.5)
  const h1 = drawArchitecturalTable({
    primitives,
    x: schedX,
    y: cursorY,
    title: 'CONTRACTOR PAINT & PRIMER SCHEDULE',
    columns: cols1,
    rows: paintRows,
    rowHeightMm: 4.8,
    fontSizeMm: 1.95,
    maxHeightMm: maxH1,
  })

  cursorY += h1 + 8

  const remainingHeight = layout.drawArea.y + layout.drawArea.height - cursorY - 2
  if (remainingHeight >= 24) {
    const colWeights2 = [0.11, 0.31, 0.14, 0.14, 0.14, 0.16] as const
    const cols2 = [
      { label: 'RM', widthMm: Math.floor(tableAvailW * colWeights2[0]), align: 'center' as const },
      { label: 'ROOM NAME', widthMm: Math.floor(tableAvailW * colWeights2[1]), align: 'left' as const },
      { label: 'WALL', widthMm: Math.floor(tableAvailW * colWeights2[2]), align: 'center' as const },
      { label: 'CEIL', widthMm: Math.floor(tableAvailW * colWeights2[3]), align: 'center' as const },
      { label: 'TRIM', widthMm: Math.floor(tableAvailW * colWeights2[4]), align: 'center' as const },
      { label: 'WALL SF', widthMm: Math.floor(tableAvailW * colWeights2[5]), align: 'right' as const },
    ]

    const targetRooms = (level
      ? level.rooms
      : model.levels.flatMap((l) => l.rooms)
    ).filter((r) => !r.isOutdoor && !isGarageRoom(r))

    const roomRows: string[][] =
      targetRooms.length > 0
        ? targetRooms.map((rm) => {
            const info = paintSummary.roomTags.get(rm.id)
            const wallSf = Math.round(estimateRoomWallSqft(rm))
            return [
              truncateText(rm.roomNumber || '-', 6),
              truncateText(rm.name || 'Room', 18),
              info?.fieldTag ?? 'PT-01',
              info?.ceilingTag ?? 'CL-01',
              info?.trimTag ?? 'TR-01',
              String(wallSf),
            ]
          })
        : [
            [
              '100',
              'GENERAL INTERIOR',
              'PT-01',
              'CL-01',
              'TR-01',
              String(paintSummary.tags.find((t) => t.tag.startsWith('PT-'))?.netSqft ?? grandTotalSqft),
            ],
          ]

    drawArchitecturalTable({
      primitives,
      x: schedX,
      y: cursorY,
      title: 'ROOM FINISH & PAINT CALLOUT MATRIX',
      columns: cols2,
      rows: roomRows,
      rowHeightMm: 4.8,
      fontSizeMm: 1.95,
      maxHeightMm: remainingHeight,
    })
  }

  return {
    sheetId,
    discipline: 'A',
    title: 'CONTRACTOR PAINT & FINISH MAP',
    subtitle,
    scaleLabel: resolvedScale.label,
    scaleRatio: resolvedScale.ratio,
    paperSize: model.config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: model.config.unitSystem,
    levelId: level?.id,
    levelName: level?.name,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: [
      '1. ALL NEW GYPSUM BOARD SURFACES RECEIVE 1 COAT MPI INT 9.2A PVA DRYWALL SEALER PRIMER PRIOR TO FINISH COATS.',
      '2. WET AREAS (BATHROOMS, LAUNDRY) RECEIVE STAIN-BLOCKING PRIMER + MILDEW-RESISTANT SATIN ENAMEL.',
      '3. VAULTED / CRITICAL-LIGHT SURFACES REQUIRE GA-214 LEVEL 5 SKIM COAT PRIOR TO PRIMING.',
    ],
  }
}
