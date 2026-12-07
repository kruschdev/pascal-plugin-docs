/**
 * Sheet A9.02 — Contractor Masonry & Veneer Map (`src/docs/sheets/masonry-map.ts`).
 *
 * Compiles exterior/interior adhered stone & brick veneer allocations, foundation skirts,
 * fireplace surrounds, raised hearths, and porch piers into a color-coded & hatched architectural
 * masonry plan (`A9.02`), flat/corner box + mortar + 2.5 lb metal lath estimator, and
 * IRC R703.8 / R1001.11 / R1003.10 substrate & clearance specification matrix.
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

export type MasonryZoneKind =
  | 'exterior-wall'
  | 'foundation-skirt'
  | 'fireplace-surround'
  | 'raised-hearth'
  | 'porch-pier'
  | 'accent-wall'

export type MasonryMapZoneSpec = {
  readonly id: string
  readonly label: string
  readonly kind: MasonryZoneKind
  readonly presetKey?: string
  readonly veneerName?: string
  readonly pattern?: string
  readonly jointSpec?: string
  readonly depthIn?: number
  readonly weightPsf?: number
  readonly hex?: string
  /** Optional closed polygon in world XZ meters (hearth slab, pier wrap, or area overlay). */
  readonly polygon?: readonly Vec2[]
  /** Optional wall/skirt run start in world XZ meters. */
  readonly start?: Vec2
  /** Optional wall/skirt run end in world XZ meters. */
  readonly end?: Vec2
  /** Optional outward normal unit vector `[nx, nz]` for linear veneer bands. */
  readonly normal?: Vec2
  /** Vertical veneer height in meters when computing area from linear segment. */
  readonly heightM?: number
  /** Explicit net surface area in square feet (overrides geometric derivation if > 0). */
  readonly netSqft?: number
  /** Explicit vertical outside-corner linear footage. */
  readonly cornersLf?: number
}

export type MasonryMapVeneerTag = {
  readonly tag: string
  readonly veneerName: string
  readonly pattern: string
  readonly jointAndDepth: string
  readonly hex: string
  readonly weightPsf: number
  readonly ircAdheredCompliant: boolean
  readonly netSqft: number
  readonly cornersLf: number
  readonly flatBoxes: number
  readonly cornerBoxes: number
  readonly mortarBags80Lb: number
  readonly lathSheets: number
  readonly packsMortarLathSummary: string
  readonly estTotalUsd: number
}

type MasonryPreset = {
  readonly key: string
  readonly veneerName: string
  readonly pattern: string
  readonly jointSpec: string
  readonly depthIn: number
  readonly weightPsf: number
  readonly hex: string
  readonly isHorizontalSlab: boolean
  readonly flatSqftPerPack: number
  readonly cornerLfPerPack: number
  readonly flatPackUsd: number
  readonly cornerPackUsd: number
  readonly mortarBagUsd: number
  readonly lathSheetUsd: number
}

const MAX_MASONRY_TAGS = 8

const MASONRY_PRESETS: Readonly<Record<string, MasonryPreset>> = {
  ledgestone: {
    key: 'ledgestone',
    veneerName: 'Stacked Ledgestone',
    pattern: 'Dry-Stack Ashlar',
    jointSpec: 'Tight Dry',
    depthIn: 1.75,
    weightPsf: 12.8,
    hex: '#8b7355',
    isHorizontalSlab: false,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 118,
    cornerPackUsd: 136,
    mortarBagUsd: 24,
    lathSheetUsd: 19,
  },
  skirtAshlar: {
    key: 'skirtAshlar',
    veneerName: 'Fond du Lac Skirt',
    pattern: 'Coursed Ashlar',
    jointSpec: '3/8" Raked',
    depthIn: 1.5,
    weightPsf: 13.6,
    hex: '#64748b',
    isHorizontalSlab: false,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 112,
    cornerPackUsd: 128,
    mortarBagUsd: 24,
    lathSheetUsd: 19,
  },
  thinBrick: {
    key: 'thinBrick',
    veneerName: 'Modular Thin Brick',
    pattern: 'Running Bond',
    jointSpec: '3/8" Concave',
    depthIn: 0.75,
    weightPsf: 9.4,
    hex: '#9a4b3a',
    isHorizontalSlab: false,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 96,
    cornerPackUsd: 114,
    mortarBagUsd: 24,
    lathSheetUsd: 19,
  },
  anchoredBrick: {
    key: 'anchoredBrick',
    veneerName: 'Full Modular Brick',
    pattern: 'Running Bond',
    jointSpec: '3/8" Concave',
    depthIn: 3.63,
    weightPsf: 38.0,
    hex: '#8c3b2b',
    isHorizontalSlab: false,
    flatSqftPerPack: 12,
    cornerLfPerPack: 10,
    flatPackUsd: 108,
    cornerPackUsd: 120,
    mortarBagUsd: 21,
    lathSheetUsd: 0,
  },
  fireplaceStone: {
    key: 'fireplaceStone',
    veneerName: 'Cut Indiana Limestone',
    pattern: 'Random Ashlar',
    jointSpec: '3/8" Flush',
    depthIn: 1.63,
    weightPsf: 14.2,
    hex: '#a89f91',
    isHorizontalSlab: false,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 134,
    cornerPackUsd: 152,
    mortarBagUsd: 26,
    lathSheetUsd: 19,
  },
  hearthBluestone: {
    key: 'hearthBluestone',
    veneerName: 'Honed Bluestone Cap',
    pattern: '2" Thermal Slab',
    jointSpec: '1/4" Full Bed',
    depthIn: 2.0,
    weightPsf: 24.5,
    hex: '#475569',
    isHorizontalSlab: true,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 215,
    cornerPackUsd: 0,
    mortarBagUsd: 26,
    lathSheetUsd: 0,
  },
  pierCobble: {
    key: 'pierCobble',
    veneerName: 'Tapered Pier Cobble',
    pattern: 'Fieldstone Wrap',
    jointSpec: '1/2" Overgrout',
    depthIn: 1.75,
    weightPsf: 13.4,
    hex: '#78716c',
    isHorizontalSlab: false,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 124,
    cornerPackUsd: 142,
    mortarBagUsd: 24,
    lathSheetUsd: 19,
  },
  accentBrick: {
    key: 'accentBrick',
    veneerName: 'Old Chicago Thin Brick',
    pattern: '1/3 Running Bond',
    jointSpec: '3/8" Brushed',
    depthIn: 0.63,
    weightPsf: 7.8,
    hex: '#b45309',
    isHorizontalSlab: false,
    flatSqftPerPack: 10,
    cornerLfPerPack: 8,
    flatPackUsd: 98,
    cornerPackUsd: 116,
    mortarBagUsd: 24,
    lathSheetUsd: 19,
  },
}

type ResolvedZoneOverlay = {
  readonly id: string
  readonly tag: string
  readonly label: string
  readonly kind: MasonryZoneKind
  readonly hex: string
  readonly quadOrPoly: readonly Vec2[]
  readonly anchor: Vec2
  readonly netSqft: number
  readonly cornersLf: number
}

function defaultPresetForKind(kind: MasonryZoneKind, exteriorSiding: string): MasonryPreset {
  const sidingLower = exteriorSiding.toLowerCase()
  switch (kind) {
    case 'exterior-wall':
      if (/\bfull\s*brick|anchored\s*brick\b/.test(sidingLower)) {
        return MASONRY_PRESETS.anchoredBrick!
      }
      if (/\bbrick\b/.test(sidingLower)) {
        return MASONRY_PRESETS.thinBrick!
      }
      return MASONRY_PRESETS.ledgestone!
    case 'foundation-skirt':
      return MASONRY_PRESETS.skirtAshlar!
    case 'fireplace-surround':
      return MASONRY_PRESETS.fireplaceStone!
    case 'raised-hearth':
      return MASONRY_PRESETS.hearthBluestone!
    case 'porch-pier':
      return MASONRY_PRESETS.pierCobble!
    case 'accent-wall':
      return MASONRY_PRESETS.accentBrick!
  }
}

function computePolygonAreaM2(poly: readonly Vec2[]): number {
  if (poly.length < 3) return 0
  let sum = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return safeFinite(Math.abs(sum) * 0.5, 0)
}

function computePolygonCentroid(poly: readonly Vec2[]): Vec2 {
  if (poly.length === 0) return [0, 0]
  let sx = 0
  let sz = 0
  for (const p of poly) {
    sx += p[0]
    sz += p[1]
  }
  return [safeFinite(sx / poly.length, 0), safeFinite(sz / poly.length, 0)]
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

function buildBoxPolygon(cx: number, cz: number, halfW: number, halfD: number, rotRad = 0): Vec2[] {
  const c = Math.cos(rotRad)
  const s = Math.sin(rotRad)
  const corners: readonly [number, number][] = [
    [-halfW, -halfD],
    [halfW, -halfD],
    [halfW, halfD],
    [-halfW, halfD],
  ]
  return corners.map(([lx, lz]): Vec2 => [cx + lx * c - lz * s, cz + lx * s + lz * c])
}

function buildLinearBandQuad(start: Vec2, end: Vec2, normal: Vec2, offsetM: number, bandM: number): Vec2[] {
  const nLen = Math.hypot(normal[0], normal[1])
  const nx = nLen > 1e-6 ? normal[0] / nLen : 0
  const nz = nLen > 1e-6 ? normal[1] / nLen : 1
  const inner = offsetM
  const outer = offsetM + bandM
  return [
    [start[0] + nx * inner, start[1] + nz * inner],
    [end[0] + nx * inner, end[1] + nz * inner],
    [end[0] + nx * outer, end[1] + nz * outer],
    [start[0] + nx * outer, start[1] + nz * outer],
  ]
}

function resolveWallOutwardNormal(
  wall: CanonicalWall,
  rooms: readonly ExtractedRoom[],
  levelCentroid: Vec2,
): { readonly isExterior: boolean; readonly outwardNormal: Vec2 } {
  const nx = safeFinite(wall.nx, 0)
  const nz = safeFinite(wall.nz, 1)
  const midX = (wall.start[0] + wall.end[0]) * 0.5
  const midZ = (wall.start[1] + wall.end[1]) * 0.5
  const probeDist = Math.max(0.08, safeFinite(wall.thicknessM, 0.15) * 0.5) + 0.3

  const indoorRooms = rooms.filter((r) => !r.isOutdoor && r.polygon.length >= 3)
  let posIndoor = false
  let negIndoor = false
  for (const rm of indoorRooms) {
    if (!posIndoor && pointInPolygon2D([midX + nx * probeDist, midZ + nz * probeDist], rm.polygon)) {
      posIndoor = true
    }
    if (!negIndoor && pointInPolygon2D([midX - nx * probeDist, midZ - nz * probeDist], rm.polygon)) {
      negIndoor = true
    }
  }

  const explicitExt = Boolean((wall as { readonly isExterior?: boolean }).isExterior)
  if (posIndoor && !negIndoor) {
    return { isExterior: true, outwardNormal: [-nx, -nz] }
  }
  if (negIndoor && !posIndoor) {
    return { isExterior: true, outwardNormal: [nx, nz] }
  }

  const toOutX = midX - levelCentroid[0]
  const toOutZ = midZ - levelCentroid[1]
  const sign = toOutX * nx + toOutZ * nz >= 0 ? 1 : -1
  const inferredExt = explicitExt || (indoorRooms.length === 0 && wall.lengthM >= 2.0)
  return {
    isExterior: inferredExt,
    outwardNormal: [nx * sign, nz * sign],
  }
}

function computeLevelCentroid(level: ExtractedLevel | undefined, bounds: XzBounds2D): Vec2 {
  if (level && level.walls.length > 0) {
    let sx = 0
    let sz = 0
    for (const w of level.walls) {
      sx += (w.start[0] + w.end[0]) * 0.5
      sz += (w.start[1] + w.end[1]) * 0.5
    }
    return [
      safeFinite(sx / level.walls.length, 0),
      safeFinite(sz / level.walls.length, 0),
    ]
  }
  return [
    safeFinite((bounds.minX + bounds.maxX) * 0.5, 0),
    safeFinite((bounds.minZ + bounds.maxZ) * 0.5, 0),
  ]
}

function autoDeriveMasonryZones(
  model: ExtractedBuildingModel,
  level: ExtractedLevel | undefined,
  bounds: XzBounds2D,
): MasonryMapZoneSpec[] {
  if (!level) return []

  const zones: MasonryMapZoneSpec[] = []
  const exteriorSiding = model.trades.surfaces.envelope?.exteriorSiding ?? ''
  const hasFullMasonrySiding = /\b(?:stone|brick|masonry|veneer)\b/i.test(exteriorSiding)
  const centroid = computeLevelCentroid(level, bounds)

  // Opening area lookup per wall for accurate net masonry area deduction
  const openingAreaByWallM2 = new Map<string, number>()
  for (const op of [...level.doors, ...level.windows]) {
    const area = Math.max(0, safeFinite(op.widthM, 0) * safeFinite(op.heightM, 0))
    openingAreaByWallM2.set(op.wallId, (openingAreaByWallM2.get(op.wallId) ?? 0) + area)
  }

  const exteriorWalls: Array<{
    readonly wall: CanonicalWall
    readonly outwardNormal: Vec2
  }> = []

  for (const wall of level.walls) {
    if (!(wall.lengthM > 0.35)) continue
    const info = resolveWallOutwardNormal(wall, level.rooms, centroid)
    if (info.isExterior) {
      exteriorWalls.push({ wall, outwardNormal: info.outwardNormal })
    }
  }

  // Sort exterior walls so front / longest primary elevation walls receive primary stone/brick veneer
  const sortedExt = [...exteriorWalls].sort((a, b) => {
    const midZa = (a.wall.start[1] + a.wall.end[1]) * 0.5
    const midZb = (b.wall.start[1] + b.wall.end[1]) * 0.5
    return midZb - midZa || b.wall.lengthM - a.wall.lengthM
  })

  const primaryVeneerCount = hasFullMasonrySiding
    ? Math.max(1, Math.ceil(sortedExt.length * 0.65))
    : Math.min(2, Math.max(1, Math.floor(sortedExt.length * 0.35)))

  sortedExt.forEach((entry, idx) => {
    const { wall, outwardNormal } = entry
    const wallH = Math.max(2.4, safeFinite(wall.heightM, 2.74))
    const openM2 = openingAreaByWallM2.get(wall.id) ?? 0

    if (idx < primaryVeneerCount) {
      const veneerH = hasFullMasonrySiding ? wallH : Math.min(wallH, 1.07) // Full wall or 3'-6" wainscot
      const openFactor = hasFullMasonrySiding ? 1.0 : 0.35
      const netM2 = Math.max(0.6, wall.lengthM * veneerH - openM2 * openFactor)
      zones.push({
        id: `ext-veneer-${wall.id}`,
        label: hasFullMasonrySiding ? 'Exterior Masonry Wall' : 'Front Stone Wainscot',
        kind: 'exterior-wall',
        start: wall.start,
        end: wall.end,
        normal: outwardNormal,
        heightM: veneerH,
        netSqft: netM2 * M2_TO_SQFT,
        cornersLf: veneerH * METERS_TO_FEET * (idx === 0 ? 2 : 1),
      })
    } else {
      const skirtH = 0.61 // 24" exposed stem-wall / foundation skirt
      const netM2 = Math.max(0.4, wall.lengthM * skirtH)
      zones.push({
        id: `fndn-skirt-${wall.id}`,
        label: 'Foundation Stone Skirt',
        kind: 'foundation-skirt',
        start: wall.start,
        end: wall.end,
        normal: outwardNormal,
        heightM: skirtH,
        netSqft: netM2 * M2_TO_SQFT,
        cornersLf: skirtH * METERS_TO_FEET,
      })
    }
  })

  // Ensure a foundation skirt zone exists when all exterior walls were full-height veneer
  if (sortedExt.length > 0 && !zones.some((z) => z.kind === 'foundation-skirt')) {
    const rear = sortedExt[sortedExt.length - 1]!
    const skirtH = 0.55
    zones.push({
      id: `fndn-skirt-perimeter`,
      label: 'Foundation Water-Table Skirt',
      kind: 'foundation-skirt',
      start: rear.wall.start,
      end: rear.wall.end,
      normal: rear.outwardNormal,
      heightM: skirtH,
      netSqft: Math.max(12, rear.wall.lengthM * skirtH * M2_TO_SQFT),
      cornersLf: Math.round(skirtH * METERS_TO_FEET * 2),
    })
  }

  // Fireplace Surround + IRC R1001.10 Raised Hearth (Great Room / Living / Hearth SKU)
  const fireplaceSku = model.trades.catalogAndFurnishings.find(
    (item) =>
      (item.levelId === null || item.levelId === level.id) &&
      /\b(?:fireplace|hearth|wood\s*stove|firebox)\b/i.test(`${item.label} ${item.sku}`),
  )

  const livingRoom =
    level.rooms.find(
      (r) => !r.isOutdoor && /\b(?:great|living|family|hearth|lounge|den)\b/i.test(r.name),
    ) ??
    [...level.rooms]
      .filter((r) => !r.isOutdoor && !/\b(?:bath|wc|closet|pantry|laundry|garage)\b/i.test(r.name))
      .sort((a, b) => b.areaM2 - a.areaM2)[0]

  if (fireplaceSku) {
    const fx = safeFinite(fireplaceSku.position[0], centroid[0])
    const fz = safeFinite(fireplaceSku.position[2], centroid[1])
    const rot = safeFinite(fireplaceSku.rotation, 0)
    const ux = Math.cos(rot)
    const uz = Math.sin(rot)
    const nx = -Math.sin(rot)
    const nz = Math.cos(rot)
    const halfSpan = Math.max(0.85, safeFinite(fireplaceSku.widthM, 1.83) * 0.5)
    const ceilH = Math.max(2.74, level.heightM || 2.74)

    zones.push({
      id: `fp-surround-${fireplaceSku.id}`,
      label: 'Fireplace Masonry Surround',
      kind: 'fireplace-surround',
      start: [fx - ux * halfSpan, fz - uz * halfSpan],
      end: [fx + ux * halfSpan, fz + uz * halfSpan],
      normal: [nx, nz],
      heightM: ceilH,
      netSqft: Math.max(42, (halfSpan * 2 * ceilH - 1.1) * M2_TO_SQFT),
      cornersLf: ceilH * METERS_TO_FEET * 2,
    })

    const hearthDepthM = 0.56 // 22" (>= 20" IRC R1001.10 requirement for large openings)
    const hearthCenter: Vec2 = [fx + nx * (hearthDepthM * 0.5 + 0.18), fz + nz * (hearthDepthM * 0.5 + 0.18)]
    zones.push({
      id: `fp-hearth-${fireplaceSku.id}`,
      label: 'IRC R1001.10 Raised Hearth',
      kind: 'raised-hearth',
      polygon: buildBoxPolygon(hearthCenter[0], hearthCenter[1], halfSpan + 0.3, hearthDepthM * 0.5, rot),
      netSqft: (halfSpan * 2 + 0.6) * hearthDepthM * M2_TO_SQFT,
      cornersLf: 0,
    })
  } else if (livingRoom || level.walls.length > 0) {
    const anchorTarget: Vec2 = livingRoom ? livingRoom.centroid : centroid
    let hostWall: CanonicalWall | undefined
    let bestDist = Infinity
    for (const w of level.walls) {
      if (w.lengthM < 1.8) continue
      const mx = (w.start[0] + w.end[0]) * 0.5
      const mz = (w.start[1] + w.end[1]) * 0.5
      const d = Math.hypot(mx - anchorTarget[0], mz - anchorTarget[1])
      if (d < bestDist) {
        bestDist = d
        hostWall = w
      }
    }

    if (hostWall) {
      const mx = (hostWall.start[0] + hostWall.end[0]) * 0.5
      const mz = (hostWall.start[1] + hostWall.end[1]) * 0.5
      const ux = safeFinite(hostWall.ux, 1)
      const uz = safeFinite(hostWall.uz, 0)
      const rawNx = safeFinite(hostWall.nx, 0)
      const rawNz = safeFinite(hostWall.nz, 1)
      const towardRoom =
        (anchorTarget[0] - mx) * rawNx + (anchorTarget[1] - mz) * rawNz >= 0 ? 1 : -1
      const inNx = rawNx * towardRoom
      const inNz = rawNz * towardRoom
      const halfSpan = Math.min(0.92, hostWall.lengthM * 0.32)
      const ceilH = Math.max(2.74, safeFinite(livingRoom?.ceilingHeightM, hostWall.heightM || 2.74))

      zones.push({
        id: 'fp-surround-main',
        label: 'Fireplace Stone Surround',
        kind: 'fireplace-surround',
        start: [mx - ux * halfSpan, mz - uz * halfSpan],
        end: [mx + ux * halfSpan, mz + uz * halfSpan],
        normal: [inNx, inNz],
        heightM: ceilH,
        netSqft: Math.max(40, (halfSpan * 2 * ceilH - 1.05) * M2_TO_SQFT),
        cornersLf: ceilH * METERS_TO_FEET * 2,
      })

      const hearthDepthM = 0.54 // 21.25" raised hearth extension
      const wallHalfT = Math.max(0.08, safeFinite(hostWall.thicknessM, 0.15) * 0.5)
      const hcX = mx + inNx * (wallHalfT + 0.24 + hearthDepthM * 0.5)
      const hcZ = mz + inNz * (wallHalfT + 0.24 + hearthDepthM * 0.5)
      const wallAngle = Math.atan2(uz, ux)
      zones.push({
        id: 'fp-hearth-main',
        label: 'Raised Bluestone Hearth',
        kind: 'raised-hearth',
        polygon: buildBoxPolygon(hcX, hcZ, halfSpan + 0.25, hearthDepthM * 0.5, wallAngle),
        netSqft: (halfSpan * 2 + 0.5) * hearthDepthM * M2_TO_SQFT,
        cornersLf: 0,
      })
    }
  }

  // Porch Piers (architectural columns, structural posts, or flanked exterior entry piers)
  const pierPositions: Array<{ id: string; x: number; z: number; halfW: number; halfD: number; rot: number }> = []
  for (const col of level.columns.slice(0, 6)) {
    pierPositions.push({
      id: col.id,
      x: safeFinite(col.position[0], 0),
      z: safeFinite(col.position[2], 0),
      halfW: Math.max(0.28, safeFinite(col.widthM, 0.5) * 0.5 + 0.08),
      halfD: Math.max(0.28, safeFinite(col.depthM, 0.5) * 0.5 + 0.08),
      rot: safeFinite(col.rotation, 0),
    })
  }
  if (pierPositions.length === 0) {
    const structCols = model.trades.structural.columns.filter(
      (c) => c.levelId === null || c.levelId === level.id,
    )
    for (const sc of structCols.slice(0, 4)) {
      pierPositions.push({
        id: sc.id,
        x: safeFinite(sc.position[0], 0),
        z: safeFinite(sc.position[2], 0),
        halfW: 0.3,
        halfD: 0.3,
        rot: safeFinite(sc.rotation, 0),
      })
    }
  }
  if (pierPositions.length === 0 && sortedExt.length > 0) {
    const frontEntry = sortedExt[0]!
    const fw = frontEntry.wall
    const mx = (fw.start[0] + fw.end[0]) * 0.5
    const mz = (fw.start[1] + fw.end[1]) * 0.5
    const ux = safeFinite(fw.ux, 1)
    const uz = safeFinite(fw.uz, 0)
    const spread = Math.min(1.35, Math.max(0.75, fw.lengthM * 0.24))
    const outDist = 1.15
    const rot = Math.atan2(uz, ux)
    for (const side of [-1, 1] as const) {
      pierPositions.push({
        id: `entry-pier-${side > 0 ? 'R' : 'L'}`,
        x: mx + ux * spread * side + frontEntry.outwardNormal[0] * outDist,
        z: mz + uz * spread * side + frontEntry.outwardNormal[1] * outDist,
        halfW: 0.3,
        halfD: 0.3,
        rot,
      })
    }
  }

  for (const pier of pierPositions) {
    const pierHeightM = 1.07 // 42" stone pier pedestal wrap
    const perimM = 4 * (pier.halfW + pier.halfD)
    zones.push({
      id: `porch-pier-${pier.id}`,
      label: 'Tapered Stone Porch Pier',
      kind: 'porch-pier',
      polygon: buildBoxPolygon(pier.x, pier.z, pier.halfW, pier.halfD, pier.rot),
      heightM: pierHeightM,
      netSqft: perimM * pierHeightM * M2_TO_SQFT,
      cornersLf: 4 * pierHeightM * METERS_TO_FEET,
    })
  }

  // Interior masonry / brick accent rooms if specified in room wallFinish
  for (const rm of level.rooms) {
    if (rm.isOutdoor) continue
    if (!/\b(?:brick|stone|masonry|veneer)\b/i.test(rm.wallFinish)) continue
    const approxSpanM = Math.max(2.0, Math.sqrt(Math.max(4, safeFinite(rm.areaM2, 9))))
    const ceilH = Math.max(2.4, safeFinite(rm.ceilingHeightM, 2.74))
    zones.push({
      id: `accent-rm-${rm.id}`,
      label: `${rm.name || 'Interior'} Masonry Accent`,
      kind: 'accent-wall',
      start: [rm.centroid[0] - approxSpanM * 0.35, rm.centroid[1]],
      end: [rm.centroid[0] + approxSpanM * 0.35, rm.centroid[1]],
      normal: [0, 1],
      heightM: ceilH,
      netSqft: approxSpanM * 0.7 * ceilH * M2_TO_SQFT,
      cornersLf: 0,
    })
  }

  return zones
}

function estimateMasonryMaterials(params: {
  readonly netSqft: number
  readonly cornersLf: number
  readonly preset: MasonryPreset
  readonly weightPsf: number
}): {
  readonly flatBoxes: number
  readonly cornerBoxes: number
  readonly mortarBags80Lb: number
  readonly lathSheets: number
  readonly packsMortarLathSummary: string
  readonly estTotalUsd: number
} {
  const { netSqft, cornersLf, preset, weightPsf } = params
  if (!(netSqft > 0)) {
    return {
      flatBoxes: 0,
      cornerBoxes: 0,
      mortarBags80Lb: 0,
      lathSheets: 0,
      packsMortarLathSummary: '0BX / 0BG / 0SH',
      estTotalUsd: 0,
    }
  }

  // 10% masonry cutting/breakage waste on flats; 8% on corner returns
  const flatBoxes = Math.max(1, Math.ceil((netSqft * 1.1) / Math.max(5, preset.flatSqftPerPack)))
  const cornerBoxes =
    cornersLf > 0 && !preset.isHorizontalSlab
      ? Math.max(1, Math.ceil((cornersLf * 1.08) / Math.max(4, preset.cornerLfPerPack)))
      : 0

  // 80-lb Type S / ANSI A118.4 polymer-modified mortar (~16 SF per bag incl. scratch + bond + joint)
  const effectiveAreaForMortar = netSqft + cornersLf * 1.25
  const mortarBags80Lb = Math.max(1, Math.ceil((effectiveAreaForMortar * 1.1) / 16))

  // 2.5 lb/yd² galvanized diamond metal lath (27" x 96" = 18 SF gross, 16 SF net w/ ASTM C1063 laps)
  const requiresMetalLath = !preset.isHorizontalSlab && weightPsf <= 15.0
  const lathSheets = requiresMetalLath ? Math.max(1, Math.ceil((netSqft * 1.12) / 16)) : 0

  const estTotalUsd = Math.round(
    flatBoxes * preset.flatPackUsd +
      cornerBoxes * preset.cornerPackUsd +
      mortarBags80Lb * preset.mortarBagUsd +
      lathSheets * preset.lathSheetUsd,
  )

  const boxLabel = cornerBoxes > 0 ? `${flatBoxes}BX+${cornerBoxes}CB` : `${flatBoxes}BX`
  const lathLabel = lathSheets > 0 ? `${lathSheets}SH` : 'TIES'
  const packsMortarLathSummary = `${boxLabel}/${mortarBags80Lb}BG/${lathLabel}`

  return {
    flatBoxes,
    cornerBoxes,
    mortarBags80Lb,
    lathSheets,
    packsMortarLathSummary,
    estTotalUsd,
  }
}

export function compileDocsMasonrySummary(
  model: ExtractedBuildingModel,
  targetLevel?: ExtractedLevel,
  explicitZones?: readonly MasonryMapZoneSpec[],
): {
  readonly tags: readonly MasonryMapVeneerTag[]
  readonly overlays: readonly ResolvedZoneOverlay[]
} {
  const bounds = resolveLevelBounds(targetLevel, model.overallBounds)
  const exteriorSiding = model.trades.surfaces.envelope?.exteriorSiding ?? ''
  const sourceZones =
    explicitZones && explicitZones.length > 0
      ? explicitZones
      : autoDeriveMasonryZones(model, targetLevel, bounds)

  type Bucket = {
    readonly tag: string
    readonly preset: MasonryPreset
    readonly veneerName: string
    readonly pattern: string
    readonly jointSpec: string
    readonly depthIn: number
    readonly weightPsf: number
    readonly hex: string
    netSqft: number
    cornersLf: number
  }

  const bucketsByKey = new Map<string, Bucket>()
  const orderedBuckets: Bucket[] = []

  const getOrCreateBucket = (zone: MasonryMapZoneSpec): Bucket => {
    const basePreset =
      (zone.presetKey && Object.hasOwn(MASONRY_PRESETS, zone.presetKey)
        ? MASONRY_PRESETS[zone.presetKey]
        : undefined) ?? defaultPresetForKind(zone.kind, exteriorSiding)

    const veneerName = (zone.veneerName ?? basePreset.veneerName).trim() || basePreset.veneerName
    const pattern = (zone.pattern ?? basePreset.pattern).trim() || basePreset.pattern
    const jointSpec = (zone.jointSpec ?? basePreset.jointSpec).trim() || basePreset.jointSpec
    const depthIn = Math.max(0.38, safeFinite(zone.depthIn ?? basePreset.depthIn, basePreset.depthIn))
    const weightPsf = Math.max(4.0, safeFinite(zone.weightPsf ?? basePreset.weightPsf, basePreset.weightPsf))
    const hex = normalizeHexColor(zone.hex ?? basePreset.hex)

    const key = `${veneerName}|${pattern}|${jointSpec}|${depthIn.toFixed(2)}|${weightPsf.toFixed(1)}|${hex}`
    const existing = bucketsByKey.get(key)
    if (existing) return existing

    // Cap strictly at MS-01..MS-08, matching horizontal slab vs vertical veneer class first
    if (orderedBuckets.length >= MAX_MASONRY_TAGS) {
      const sameClass = [...orderedBuckets]
        .reverse()
        .find((b) => b.preset.isHorizontalSlab === basePreset.isHorizontalSlab)
      return sameClass ?? orderedBuckets[orderedBuckets.length - 1]!
    }

    const tag = `MS-${String(orderedBuckets.length + 1).padStart(2, '0')}`
    const created: Bucket = {
      tag,
      preset: basePreset,
      veneerName,
      pattern,
      jointSpec,
      depthIn,
      weightPsf,
      hex,
      netSqft: 0,
      cornersLf: 0,
    }
    bucketsByKey.set(key, created)
    orderedBuckets.push(created)
    return created
  }

  const overlays: ResolvedZoneOverlay[] = []

  for (const zone of sourceZones) {
    const bucket = getOrCreateBucket(zone)
    let quadOrPoly: Vec2[] = []
    let anchor: Vec2 = [0, 0]
    let derivedSqft = 0

    if (zone.polygon && zone.polygon.length >= 3) {
      quadOrPoly = zone.polygon.map((p): Vec2 => [safeFinite(p[0], 0), safeFinite(p[1], 0)])
      anchor = computePolygonCentroid(quadOrPoly)
      const polyAreaM2 = computePolygonAreaM2(quadOrPoly)
      derivedSqft =
        zone.kind === 'porch-pier'
          ? Math.sqrt(Math.max(0.09, polyAreaM2)) * 4 * safeFinite(zone.heightM ?? 1.07, 1.07) * M2_TO_SQFT
          : polyAreaM2 * M2_TO_SQFT
    } else if (zone.start && zone.end) {
      const s: Vec2 = [safeFinite(zone.start[0], 0), safeFinite(zone.start[1], 0)]
      const e: Vec2 = [safeFinite(zone.end[0], 0), safeFinite(zone.end[1], 0)]
      const dx = e[0] - s[0]
      const dz = e[1] - s[1]
      const segLenM = Math.hypot(dx, dz)
      const defaultNormal: Vec2 = segLenM > 1e-6 ? [-dz / segLenM, dx / segLenM] : [0, 1]
      const n = zone.normal ?? defaultNormal
      const bandM = zone.kind === 'fireplace-surround' ? 0.34 : zone.kind === 'foundation-skirt' ? 0.22 : 0.28
      const offsetM = 0.09
      quadOrPoly = buildLinearBandQuad(s, e, n, offsetM, bandM)
      anchor = computePolygonCentroid(quadOrPoly)
      const hM = Math.max(0.4, safeFinite(zone.heightM ?? 1.07, 1.07))
      derivedSqft = segLenM * hM * M2_TO_SQFT
    }

    const netSqft = Math.max(
      1,
      safeFinite(zone.netSqft && zone.netSqft > 0 ? zone.netSqft : derivedSqft, 18),
    )
    const cornersLf = Math.max(0, safeFinite(zone.cornersLf ?? 0, 0))

    bucket.netSqft += netSqft
    bucket.cornersLf += cornersLf

    if (quadOrPoly.length >= 3) {
      overlays.push({
        id: zone.id,
        tag: bucket.tag,
        label: zone.label,
        kind: zone.kind,
        hex: bucket.hex,
        quadOrPoly,
        anchor,
        netSqft,
        cornersLf,
      })
    }
  }

  // Deterministic fallback when empty scene has zero walls, rooms, or explicit zones
  if (orderedBuckets.length === 0) {
    const fallbackSpecs: readonly MasonryMapZoneSpec[] = [
      {
        id: 'fallback-skirt',
        label: 'Perimeter Foundation Skirt',
        kind: 'foundation-skirt',
        netSqft: 165,
        cornersLf: 16,
      },
      {
        id: 'fallback-fp',
        label: 'Fireplace Stone Surround',
        kind: 'fireplace-surround',
        netSqft: 54,
        cornersLf: 18,
      },
      {
        id: 'fallback-hearth',
        label: 'IRC R1001.10 Raised Hearth',
        kind: 'raised-hearth',
        netSqft: 14,
        cornersLf: 0,
      },
    ]
    for (const fz of fallbackSpecs) {
      const b = getOrCreateBucket(fz)
      b.netSqft += fz.netSqft ?? 20
      b.cornersLf += fz.cornersLf ?? 0
    }
  }

  const tags: MasonryMapVeneerTag[] = orderedBuckets.map((b) => {
    const roundedSqft = Math.max(1, Math.round(b.netSqft))
    const roundedCornersLf = Math.max(0, Math.round(b.cornersLf))
    const est = estimateMasonryMaterials({
      netSqft: roundedSqft,
      cornersLf: roundedCornersLf,
      preset: b.preset,
      weightPsf: b.weightPsf,
    })
    const ircAdheredCompliant = b.preset.isHorizontalSlab || b.weightPsf <= 15.0
    const depthLabel = `${Number(b.depthIn.toFixed(2))}"`
    return {
      tag: b.tag,
      veneerName: b.veneerName,
      pattern: b.pattern,
      jointAndDepth: `${b.jointSpec} / ${depthLabel}`,
      hex: b.hex,
      weightPsf: Number(b.weightPsf.toFixed(1)),
      ircAdheredCompliant,
      netSqft: roundedSqft,
      cornersLf: roundedCornersLf,
      flatBoxes: est.flatBoxes,
      cornerBoxes: est.cornerBoxes,
      mortarBags80Lb: est.mortarBags80Lb,
      lathSheets: est.lathSheets,
      packsMortarLathSummary: est.packsMortarLathSummary,
      estTotalUsd: est.estTotalUsd,
    }
  })

  return { tags, overlays }
}

function resolveLevelBounds(
  level: ExtractedLevel | undefined,
  fallback: XzBounds2D,
  overlays: readonly ResolvedZoneOverlay[] = [],
): XzBounds2D {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  const includePt = (x: number, z: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }

  if (level) {
    const b = level.footprint?.bounds
    if (b && safeFinite(b.maxX - b.minX, 0) > 0.2 && safeFinite(b.maxZ - b.minZ, 0) > 0.2) {
      includePt(b.minX, b.minZ)
      includePt(b.maxX, b.maxZ)
    }
    for (const wall of level.walls) {
      includePt(wall.start[0], wall.start[1])
      includePt(wall.end[0], wall.end[1])
    }
    for (const rm of level.rooms) {
      for (const p of rm.polygon) includePt(p[0], p[1])
    }
    for (const slab of level.slabs) {
      for (const p of slab.polygon) includePt(p[0], p[1])
    }
  }

  for (const ov of overlays) {
    for (const p of ov.quadOrPoly) includePt(p[0], p[1])
  }

  if (Number.isFinite(minX) && Number.isFinite(maxX) && maxX - minX > 0.2 && maxZ - minZ > 0.2) {
    return { minX: minX - 0.4, maxX: maxX + 0.4, minZ: minZ - 0.4, maxZ: maxZ + 0.4 }
  }

  return fallback ?? { minX: -5, maxX: 5, minZ: -5, maxZ: 5 }
}

function drawQuadHatchLines(params: {
  readonly primitives: SheetPrimitive[]
  readonly sheetPts: readonly [number, number][]
  readonly stroke: string
  readonly stepMm?: number
}): void {
  const { primitives, sheetPts, stroke } = params
  if (sheetPts.length !== 4) return
  const p0 = sheetPts[0]!
  const p1 = sheetPts[1]!
  const p2 = sheetPts[2]!
  const p3 = sheetPts[3]!

  const edgeA = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
  const edgeB = Math.hypot(p3[0] - p0[0], p3[1] - p0[1])
  const stepMm = Math.max(1.8, params.stepMm ?? 2.4)

  if (edgeA >= edgeB && edgeA > stepMm * 1.2) {
    const count = Math.min(48, Math.floor(edgeA / stepMm))
    for (let i = 1; i < count; i++) {
      const t0 = i / count
      const t1 = Math.min(1, (i + 0.45) / count)
      const x1 = p0[0] + (p1[0] - p0[0]) * t0
      const y1 = p0[1] + (p1[1] - p0[1]) * t0
      const x2 = p3[0] + (p2[0] - p3[0]) * t1
      const y2 = p3[1] + (p2[1] - p3[1]) * t1
      primitives.push({
        kind: 'line',
        layer: 'A-WALL-PATT',
        x1,
        y1,
        x2,
        y2,
        stroke,
        strokeWidthMm: 0.14,
        opacity: 0.75,
      })
    }
  } else if (edgeB > stepMm * 1.2) {
    const count = Math.min(48, Math.floor(edgeB / stepMm))
    for (let i = 1; i < count; i++) {
      const t0 = i / count
      const t1 = Math.min(1, (i + 0.45) / count)
      const x1 = p0[0] + (p3[0] - p0[0]) * t0
      const y1 = p0[1] + (p3[1] - p0[1]) * t0
      const x2 = p1[0] + (p2[0] - p1[0]) * t1
      const y2 = p1[1] + (p2[1] - p1[1]) * t1
      primitives.push({
        kind: 'line',
        layer: 'A-WALL-PATT',
        x1,
        y1,
        x2,
        y2,
        stroke,
        strokeWidthMm: 0.14,
        opacity: 0.75,
      })
    }
  }
}

function drawMasonryClearanceNotesBox(params: {
  readonly primitives: SheetPrimitive[]
  readonly x: number
  readonly y: number
  readonly widthMm: number
  readonly maxHeightMm: number
}): void {
  const { primitives, x, y, widthMm, maxHeightMm } = params
  if (maxHeightMm < 20 || widthMm < 50) return

  const headerH = 5.6
  const linePitchMm = 4.1
  const maxChars = Math.max(24, Math.floor((widthMm - 6) / 1.18))

  const noteItems: readonly string[] = [
    '1. IRC R703.8.2 ADHERED VENEER (<= 15 PSF): INSTALL OVER 2 LAYERS GRADE-D 60-MIN WRB, 2.5 LB/YD2 SELF-FURRED GALV. METAL LATH (ASTM C847) @ 6" OC VERT. INTO STUDS + 1/2" TYPE S SCRATCH & ANSI A118.4 BOND COAT.',
    '2. WEEP SCREED & VENTS (IRC R703.7.2.1 / R703.8): MIN. 3.5" FLANGE FOUNDATION WEEP SCREED SET >= 4" ABOVE EARTH / >= 2" ABOVE PAVING. ANCHORED VENEER (> 15 PSF) REQ. 1" AIRSPACE, 22-GA TIES & WEEPS @ 24" OC.',
    '3. IRC R1001.11 FIREPLACE CLEARANCES: MAINTAIN >= 2" AIRSPACE FROM FIREBOX / SMOKE CHAMBER TO FRAMING (4" AT BACK WALL); COMBUSTIBLE TRIM >= 6" FROM OPENING (12" WHERE PROJECTING > 1.5").',
    '4. IRC R1001.10 & R1003.10 HEARTH & CHIMNEY: REINFORCED NONCOMBUSTIBLE HEARTH SLAB >= 16" FRONT x 8" SIDES (20" x 12" IF OPENING >= 6 SF); CHIMNEY MASONRY >= 2" CLEAR TO FRAMING W/ NONCOMBUSTIBLE FIREBLOCKING.',
  ]

  // Wrap lines cleanly to fit box width & vertical height budget
  const wrappedLines: string[] = []
  for (const item of noteItems) {
    const words = item.split(/\s+/)
    let current = ''
    for (const word of words) {
      const next = current.length === 0 ? word : `${current} ${word}`
      if (next.length <= maxChars) {
        current = next
      } else {
        if (current.length > 0) wrappedLines.push(current)
        current = `   ${word}`
      }
    }
    if (current.length > 0) wrappedLines.push(current)
  }

  const maxLinesFit = Math.max(1, Math.floor((maxHeightMm - headerH - 3.5) / linePitchMm))
  const visibleLines = wrappedLines.slice(0, maxLinesFit)
  const boxHeightMm = Math.min(maxHeightMm, headerH + visibleLines.length * linePitchMm + 3.2)

  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x,
    y,
    width: widthMm,
    height: boxHeightMm,
    fill: 'none',
    strokeWidthMm: 0.28,
  })

  primitives.push({
    kind: 'rect',
    layer: 'A-WALL-PATT',
    x,
    y,
    width: widthMm,
    height: headerH,
    fill: '#e2e8f0',
    fillOpacity: 0.55,
    strokeWidthMm: 0.22,
  })

  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: x + 2.4,
    y: y + headerH * 0.5,
    text: truncateText(
      'FIREPLACE & HEARTH IRC R1001.11 / R1003.10 CLEARANCE & MASONRY SUBSTRATE NOTES',
      Math.max(18, Math.floor((widthMm - 4.8) / 1.32)),
    ),
    fontSizeMm: 2.0,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })

  for (let i = 0; i < visibleLines.length; i++) {
    const line = visibleLines[i]!
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: x + 2.4,
      y: y + headerH + 2.4 + i * linePitchMm,
      text: truncateText(line, maxChars + 2),
      fontSizeMm: 1.75,
      align: 'left',
      baseline: 'middle',
    })
  }
}

export function buildMasonryMapSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly level?: ExtractedLevel
  readonly sheetId?: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
  readonly explicitZones?: readonly MasonryMapZoneSpec[]
}): SheetDocument {
  const { model, sheetIndexPos, sheetCount, explicitZones } = params
  const sheetId = params.sheetId ?? 'A9.02'
  const level = params.level ?? model.levels.find((l) => l.walls.length > 0) ?? model.levels[0]

  const masonrySummary = compileDocsMasonrySummary(model, level, explicitZones)
  const bounds = resolveLevelBounds(level, model.overallBounds, masonrySummary.overlays)
  const worldW = Math.max(1, safeFinite(bounds.maxX - bounds.minX, 10))
  const worldH = Math.max(1, safeFinite(bounds.maxZ - bounds.minZ, 10))

  const subtitle = level
    ? `${level.name.toUpperCase()} - STONE / BRICK VENEER, HEARTH & LATH SCHEDULE`
    : 'CONTRACTOR MASONRY, VENEER & HEARTH SCHEDULE'

  const initialFrame = buildSheetFrameAndTitleBlock({
    config: model.config,
    sheetId,
    title: 'CONTRACTOR MASONRY & VENEER MAP',
    subtitle,
    scaleLabel: 'AS NOTED',
    sheetIndexPos,
    sheetCount,
  })

  const drawArea = initialFrame.layout.drawArea
  const planVpWidth = Math.max(80, drawArea.width * 0.49)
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
    title: 'CONTRACTOR MASONRY & VENEER MAP',
    subtitle,
    scaleLabel: resolvedScale.label,
    sheetIndexPos,
    sheetCount,
  })

  const transform = createPlanTransform(bounds, planDrawRect, resolvedScale.mmPerM)

  // Left Plan Viewport Frame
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
    // 1. Slabs / Building Footprint Underlay
    for (const slab of level.slabs) {
      if (slab.polygon.length < 3) continue
      const pts: [number, number][] = slab.polygon.map((p) => [
        transform.toSheetX(p[0]),
        transform.toSheetY(p[1]),
      ])
      primitives.push({
        kind: 'polyline',
        layer: 'A-FLOR-SLAB',
        points: pts,
        closed: true,
        fill: slab.isOutdoor ? '#e2e8f0' : 'none',
        fillOpacity: slab.isOutdoor ? 0.25 : 0,
        lineStyle: slab.isOutdoor ? 'dashed' : 'solid',
        strokeWidthMm: 0.18,
      })
    }

    // 2. Room Polygons Underlay
    for (const rm of level.rooms) {
      if (rm.polygon.length < 3) continue
      const pts: [number, number][] = rm.polygon.map((p) => [
        transform.toSheetX(p[0]),
        transform.toSheetY(p[1]),
      ])
      primitives.push({
        kind: 'polyline',
        layer: 'A-FLOR-SLAB',
        points: pts,
        closed: true,
        fill: rm.isOutdoor ? '#e2e8f0' : '#f8fafc',
        fillOpacity: 0.22,
        strokeWidthMm: 0.15,
      })
    }

    // 3. Architectural Cut Walls
    for (const wall of level.walls) {
      const halfT = Math.max(0.05, safeFinite(wall.thicknessM, 0.15) * 0.5)
      const nx = safeFinite(wall.nx, 0)
      const nz = safeFinite(wall.nz, 1)
      const quad: [number, number][] = [
        [transform.toSheetX(wall.start[0] + nx * halfT), transform.toSheetY(wall.start[1] + nz * halfT)],
        [transform.toSheetX(wall.end[0] + nx * halfT), transform.toSheetY(wall.end[1] + nz * halfT)],
        [transform.toSheetX(wall.end[0] - nx * halfT), transform.toSheetY(wall.end[1] - nz * halfT)],
        [transform.toSheetX(wall.start[0] - nx * halfT), transform.toSheetY(wall.start[1] - nz * halfT)],
      ]
      primitives.push({
        kind: 'polyline',
        layer: 'A-WALL',
        points: quad,
        closed: true,
        fill: '#cbd5e1',
        fillOpacity: 0.45,
        strokeWidthMm: 0.32,
      })
    }
  }

  // 4. Hatched & Colored Masonry Zone Overlays
  for (const ov of masonrySummary.overlays) {
    if (ov.quadOrPoly.length < 3) continue
    const sheetPts: [number, number][] = ov.quadOrPoly.map((p) => [
      transform.toSheetX(p[0]),
      transform.toSheetY(p[1]),
    ])

    primitives.push({
      kind: 'polyline',
      layer: 'A-DETL',
      points: sheetPts,
      closed: true,
      fill: ov.hex,
      fillOpacity: ov.kind === 'raised-hearth' ? 0.52 : 0.44,
      stroke: ov.hex,
      strokeWidthMm: 0.42,
    })

    if (sheetPts.length === 4) {
      drawQuadHatchLines({
        primitives,
        sheetPts,
        stroke: ov.hex,
        stepMm: ov.kind === 'raised-hearth' ? 2.0 : 2.5,
      })
    }
  }

  // 5. Non-Overlapping MS-01..MS-08 Callout Badges (with leader lines when offset)
  const placedCenters: Array<{ x: number; y: number }> = []
  const marginMm = 11
  const minX = planDrawRect.x + marginMm
  const maxX = planDrawRect.x + planDrawRect.width - marginMm
  const minY = planDrawRect.y + marginMm
  const maxY = planDrawRect.y + planDrawRect.height - marginMm

  const candidateOffsets: readonly [number, number][] = [
    [0, 0],
    [0, -7.5],
    [0, 7.5],
    [-14, 0],
    [14, 0],
    [-14, -7.5],
    [14, 7.5],
    [-14, 7.5],
    [14, -7.5],
  ]

  // Prioritize distinct tags first (precomputed for strict weak ordering), then largest masonry areas
  const firstOverlayIds = new Set<string>()
  const seenTagOnce = new Set<string>()
  for (const ov of masonrySummary.overlays) {
    if (!seenTagOnce.has(ov.tag)) {
      seenTagOnce.add(ov.tag)
      firstOverlayIds.add(ov.id)
    }
  }
  const prioritizedOverlays = [...masonrySummary.overlays].sort((a, b) => {
    const aFirst = firstOverlayIds.has(a.id)
    const bFirst = firstOverlayIds.has(b.id)
    if (aFirst !== bFirst) return aFirst ? -1 : 1
    return b.netSqft - a.netSqft
  })

  for (const ov of prioritizedOverlays) {
    const anchorX = Math.min(maxX, Math.max(minX, transform.toSheetX(ov.anchor[0])))
    const anchorY = Math.min(maxY, Math.max(minY, transform.toSheetY(ov.anchor[1])))
    const rawX = transform.toSheetX(ov.anchor[0])
    const rawY = transform.toSheetY(ov.anchor[1])

    let chosen: { x: number; y: number } | null = null
    for (const [dx, dy] of candidateOffsets) {
      const cx = anchorX + dx
      const cy = anchorY + dy
      if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue
      const tooClose = placedCenters.some(
        (p) => Math.abs(p.x - cx) < 20 && Math.abs(p.y - cy) < 6.5,
      )
      if (!tooClose) {
        chosen = { x: cx, y: cy }
        break
      }
    }

    if (!chosen) continue
    placedCenters.push(chosen)

    const suffix =
      ov.kind === 'fireplace-surround'
        ? 'FP'
        : ov.kind === 'raised-hearth'
          ? 'HRTH'
          : ov.kind === 'porch-pier'
            ? 'PIER'
            : ov.kind === 'foundation-skirt'
              ? 'SKRT'
              : 'VEN'
    const badgeText = `${ov.tag} ${suffix}`
    const pillW = Math.max(13.5, Math.min(22, badgeText.length * 1.42 + 2.8))
    const pillH = 4.2

    const distFromAnchor = Math.hypot(chosen.x - rawX, chosen.y - rawY)
    if (
      distFromAnchor > 3.2 &&
      rawX >= planDrawRect.x + 2 &&
      rawX <= planDrawRect.x + planDrawRect.width - 2 &&
      rawY >= planDrawRect.y + 2 &&
      rawY <= planDrawRect.y + planDrawRect.height - 2
    ) {
      primitives.push({
        kind: 'line',
        layer: 'A-ANNO-NOTE',
        x1: rawX,
        y1: rawY,
        x2: chosen.x,
        y2: chosen.y,
        strokeWidthMm: 0.18,
      })
    }

    primitives.push({
      kind: 'rect',
      layer: 'A-WALL-PATT',
      x: chosen.x - pillW * 0.5,
      y: chosen.y - pillH * 0.5,
      width: pillW,
      height: pillH,
      fill: ov.hex,
      fillOpacity: 0.48,
      strokeWidthMm: 0.18,
    })

    primitives.push({
      kind: 'text',
      layer: 'A-AREA-IDEN',
      x: chosen.x,
      y: chosen.y,
      text: badgeText,
      fontSizeMm: 1.9,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
  }

  // Bottom Viewport Title, Graphic Scale Bar & North Arrow
  const bottomBandY = planDrawRect.y + planDrawRect.height + 8
  const titleWidthMm = Math.min(108, planVpWidth * 0.48)
  drawViewportTitle(
    primitives,
    planDrawRect.x + 2,
    bottomBandY,
    '1',
    level ? `${level.name.toUpperCase()} MASONRY & VENEER MAP` : 'FLOOR MASONRY & VENEER MAP',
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

  // Right Schedule, Swatches & IRC Clearance / Substrate Notes Column
  const schedX = planDrawRect.x + planVpWidth + 8
  const schedW = Math.max(92, layout.drawArea.x + layout.drawArea.width - schedX - 2)
  let cursorY = layout.drawArea.y + 4

  const maxSwatches = Math.min(masonrySummary.tags.length, 5)
  if (maxSwatches > 0) {
    const slotW = Math.floor((schedW - 2) / maxSwatches)
    const swatchBoxW = Math.min(6.5, Math.max(4, slotW * 0.22))
    const swatchBoxH = 4.2
    for (let i = 0; i < maxSwatches; i++) {
      const t = masonrySummary.tags[i]!
      const sx = schedX + i * slotW
      primitives.push({
        kind: 'rect',
        layer: 'A-WALL-PATT',
        x: sx,
        y: cursorY,
        width: swatchBoxW,
        height: swatchBoxH,
        fill: t.hex,
        fillOpacity: 0.88,
        strokeWidthMm: 0.18,
      })
      const maxChars = Math.max(4, Math.floor((slotW - swatchBoxW - 2.5) / 1.42))
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-NOTE',
        x: sx + swatchBoxW + 1.4,
        y: cursorY + swatchBoxH * 0.5,
        text: truncateText(`${t.tag} ${t.veneerName}`, maxChars),
        fontSizeMm: 1.85,
        align: 'left',
        baseline: 'middle',
      })
    }
    cursorY += swatchBoxH + 5
  }

  const tableAvailW = Math.max(60, schedW - 2)
  const colWeights = [0.08, 0.23, 0.14, 0.07, 0.09, 0.1, 0.18, 0.11] as const
  const colMinWidths = [9, 20, 14, 8, 9, 10, 18, 11] as const
  const rawWidths = colWeights.map((w, idx) => Math.max(colMinWidths[idx]!, Math.floor(tableAvailW * w)))
  const rawSum = rawWidths.reduce((s, v) => s + v, 0)
  const scaleW = rawSum > tableAvailW ? tableAvailW / rawSum : 1
  const scaledW = (idx: number) => Math.max(6, Math.floor(rawWidths[idx]! * scaleW))
  const cols = [
    { label: 'TAG', widthMm: scaledW(0), align: 'center' as const },
    { label: 'VENEER / PATTERN', widthMm: scaledW(1), align: 'left' as const },
    { label: 'JOINT & DEPTH', widthMm: scaledW(2), align: 'left' as const },
    { label: 'PSF', widthMm: scaledW(3), align: 'right' as const },
    { label: 'NET SF', widthMm: scaledW(4), align: 'right' as const },
    { label: 'CORNERS LF', widthMm: scaledW(5), align: 'right' as const },
    { label: 'PACKS / MORTAR / LATH', widthMm: scaledW(6), align: 'center' as const },
    { label: 'EST. TOTAL $', widthMm: scaledW(7), align: 'right' as const },
  ]

  const fitChars = (colIdx: number, fallback: number): number => {
    const col = cols[colIdx]
    return col ? Math.max(4, Math.floor((col.widthMm - 2.2) / 1.32)) : fallback
  }

  let grandTotalSqft = 0
  let grandTotalCornersLf = 0
  let grandTotalBoxes = 0
  let grandTotalMortar = 0
  let grandTotalLath = 0
  let grandTotalUsd = 0

  const scheduleRows: string[][] = masonrySummary.tags.map((t) => {
    grandTotalSqft += t.netSqft
    grandTotalCornersLf += t.cornersLf
    grandTotalBoxes += t.flatBoxes + t.cornerBoxes
    grandTotalMortar += t.mortarBags80Lb
    grandTotalLath += t.lathSheets
    grandTotalUsd += t.estTotalUsd

    const psfText = t.ircAdheredCompliant ? `${t.weightPsf}` : `${t.weightPsf}*`
    return [
      t.tag,
      truncateText(`${t.veneerName} (${t.pattern})`, fitChars(1, 24)),
      truncateText(t.jointAndDepth, fitChars(2, 15)),
      truncateText(psfText, fitChars(3, 6)),
      String(t.netSqft),
      `${t.cornersLf} LF`,
      truncateText(t.packsMortarLathSummary, fitChars(6, 18)),
      `$${t.estTotalUsd}`,
    ]
  })

  scheduleRows.push([
    'TOT',
    truncateText('INCL. 10% CUT WASTE + LAPS', fitChars(1, 24)),
    truncateText('IRC R703.8', fitChars(2, 14)),
    '<=15*',
    String(grandTotalSqft),
    `${grandTotalCornersLf} LF`,
    truncateText(`${grandTotalBoxes}PK/${grandTotalMortar}BG/${grandTotalLath}SH`, fitChars(6, 18)),
    `$${grandTotalUsd}`,
  ])

  const availColHeight = layout.drawArea.y + layout.drawArea.height - cursorY - 2
  const maxTableH = Math.max(42, availColHeight * 0.58)
  const tableUsedH = drawArchitecturalTable({
    primitives,
    x: schedX,
    y: cursorY,
    title: 'CONTRACTOR MASONRY & VENEER SCHEDULE',
    columns: cols,
    rows: scheduleRows,
    rowHeightMm: 4.8,
    fontSizeMm: 1.9,
    maxHeightMm: maxTableH,
  })

  cursorY += tableUsedH + 6

  const remainingNotesH = layout.drawArea.y + layout.drawArea.height - cursorY - 2
  if (remainingNotesH >= 22) {
    drawMasonryClearanceNotesBox({
      primitives,
      x: schedX,
      y: cursorY,
      widthMm: tableAvailW,
      maxHeightMm: remainingNotesH,
    })
  }

  return {
    sheetId,
    discipline: 'A',
    title: 'CONTRACTOR MASONRY & VENEER MAP',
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
      '1. ADHERED MASONRY VENEER (<= 15 PSF PER IRC R703.8.2) REQUIRES 2 LAYERS GRADE-D WRB, 2.5 LB/YD2 GALVANIZED METAL LATH, FOUNDATION WEEP SCREED, AND WEEP VENTS @ 24" OC.',
      '2. ANCHORED MASONRY VENEER (> 15 PSF MARKED *) REQUIRES CONCRETE LEDGE SUPPORT, 1" MIN. AIRSPACE, CORRUGATED WALL TIES, THROUGH-WALL FLASHING & WEEP VENTS @ 24" OC PER IRC R703.8.',
      '3. FIREPLACE & CHIMNEY MASONRY SHALL MAINTAIN 2" MIN. CLEARANCE TO COMBUSTIBLES AND NONCOMBUSTIBLE HEARTH EXTENSIONS PER IRC R1001.10, R1001.11 & R1003.10.',
    ],
  }
}
