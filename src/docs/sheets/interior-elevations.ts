/**
 * Sheets A5.01+ — Kitchen & Bath Orthographic Interior Elevations
 * (`src/docs/sheets/interior-elevations.ts`).
 *
 * Automatically identifies wet/service rooms (Kitchen, Kitchenette, Master Bath, Bathrooms,
 * Powder Room, Laundry, Pantry, Mudroom) with countertops, plumbing fixtures, or casework,
 * selects each room's primary feature wall, and renders up to 4 scaled orthographic interior
 * elevations per sheet in a crisp 2x2 grid:
 * - Room wall elevation boundary, FFL 0'-0" & CLG datum lines, vertical height dimensions
 * - Wall-hosted doors (`A-DOOR`) and windows (`A-GLAZ`) projected at exact sill/head elevations
 * - Base cabinets, toe-kick, countertops, backsplashes, upper cabinets & vanity mirrors (`A-CASE`)
 * - Plumbing fixtures (faucets, undermount sinks, water closets, tubs/showers, laundry) (`P-EQPM`)
 * - Kitchen/bath appliances & SKUs at true `widthM` x `heightM` (`A-FURN` / `A-CASE`)
 * - Wall GFCI outlets & vanity sconces at mounting elevation (`E-POWR` / `E-LITE`)
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { type CanonicalWall, pointInPolygon2D } from '@kruschdev/pascal-mep-kernel/anatomy'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawViewportTitle,
  truncateText,
} from '../titleblock'
import type {
  ExtractedBuildingModel,
  ExtractedCounterSlab,
  ExtractedElectricalDevice,
  ExtractedLevel,
  ExtractedPlumbingFixture,
  ExtractedRoom,
  ExtractedSkuItem,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
  Vec2,
} from '../types'
import { formatDimension, formatElevation, resolveViewportScale } from '../units'
import { matchesLevel } from './disciplines'

const WET_ROOM_RE =
  /\b(kitchen|kitchenette|bath|bathroom|powder|lavatory|restroom|laundry|pantry|mudroom|wet\s*bar)\b/i

const KITCHEN_BATH_SKU_RE =
  /\b(range|oven|stove|fridge|refrigerator|dishwasher|hood|microwave|cabinet|vanity|mirror|sink|washer|dryer|island|pantry|linen)\b/i

const MAX_INTERIOR_ELEVATION_VIEWS = 12
const VIEWS_PER_SHEET = 4

type WallEdgeFrame = {
  readonly a: Vec2
  readonly b: Vec2
  readonly lengthM: number
  /** Unit vector along wall from left (`u = 0`) to right (`u = lengthM`) when facing wall from inside room. */
  readonly rightX: number
  readonly rightZ: number
  /** Unit normal pointing from wall INTO the room interior. */
  readonly inNx: number
  readonly inNz: number
  /** Cardinal direction the viewer faces when looking at this wall. */
  readonly cardinalLabel: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST'
}

export type InteriorElevationTarget = {
  readonly level: ExtractedLevel
  readonly room: ExtractedRoom
  readonly wallFrame: WallEdgeFrame
  readonly counterSlabs: readonly ExtractedCounterSlab[]
  readonly fixtures: readonly ExtractedPlumbingFixture[]
  readonly skus: readonly ExtractedSkuItem[]
  readonly devices: readonly ExtractedElectricalDevice[]
  readonly priority: number
}

function pointToPolygonEdgeDist(x: number, z: number, poly: readonly Vec2[]): number {
  if (poly.length < 3) return Infinity
  let minD = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const lenSq = dx * dx + dz * dz
    const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lenSq)) : 0
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
    if (d < minD) minD = d
  }
  return minD
}

function pointNearRoom(x: number, z: number, room: ExtractedRoom, padM = 0.2): boolean {
  if (room.polygon.length < 3) return false
  if (pointInPolygon2D(x, z, room.polygon)) return true
  return pointToPolygonEdgeDist(x, z, room.polygon) <= padM
}

function normalizeRoomNameForMatch(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\bbathroom\b/g, 'bath')
    .replace(/\brestroom\b/g, 'bath')
    .replace(/\s+/g, ' ')
}

function roomNameMatches(itemRoomName: string, roomName: string): boolean {
  const a = normalizeRoomNameForMatch(itemRoomName)
  const b = normalizeRoomNameForMatch(roomName)
  if (!a || !b) return false
  return a === b
}

function belongsToRoom(params: {
  readonly itemRoomName: string
  readonly x: number
  readonly z: number
  readonly room: ExtractedRoom
  readonly allRooms: readonly ExtractedRoom[]
  readonly padM: number
}): boolean {
  const { itemRoomName, x, z, room, allRooms, padM } = params
  const sameNamedRooms = allRooms.filter((r) => roomNameMatches(r.name, room.name))
  const insideOtherRoom = allRooms.some(
    (other) => other.id !== room.id && other.polygon.length >= 3 && pointInPolygon2D(x, z, other.polygon),
  )
  // Trust roomName directly only when the normalized room name is unique on this level and not strictly inside another room (`AF-P4-08`)
  if (itemRoomName && roomNameMatches(itemRoomName, room.name) && sameNamedRooms.length === 1 && !insideOtherRoom) {
    return true
  }
  // Prevent cross-room bleed: if item explicitly names another room on this level, never steal it (`AF-P3-09`)
  if (
    itemRoomName &&
    !roomNameMatches(itemRoomName, room.name) &&
    allRooms.some((other) => other.id !== room.id && roomNameMatches(itemRoomName, other.name))
  ) {
    return false
  }
  if (insideOtherRoom) return false
  return pointNearRoom(x, z, room, padM)
}

function normalizeElevationLocalY(
  rawY: number,
  levelBaseY: number,
  clgH: number,
  nodeLevelId: string | null,
): number {
  if (!Number.isFinite(rawY)) return 0
  if (Math.abs(levelBaseY) <= 1e-4) return rawY
  const localCandidate = rawY - levelBaseY
  const inWorldBand = localCandidate >= -0.15 && localCandidate <= clgH + 0.5
  const inLocalBand = rawY >= -0.05 && rawY <= clgH + 0.25
  // Convert world-space Y on basement/sunken/upper stories to floor-relative AFF (`AF-P4-07`)
  if (inWorldBand && (!inLocalBand || nodeLevelId === null)) {
    return localCandidate
  }
  return rawY
}

function roomPriorityScore(name: string): number {
  const n = name.toLowerCase()
  if (/\bkitchen\b/.test(n) && !/\badu\b/.test(n)) return 0
  if (/\b(master|primary)\b/.test(n) && /\bbath/.test(n)) return 1
  if (/\bkitchenette\b|\bkitchen\b/.test(n)) return 2
  if (/\bbath/.test(n) && !/\badu\b/.test(n)) return 3
  if (/\bpowder\b|\blavatory\b|\brestroom\b/.test(n)) return 4
  if (/\blaundry\b|\bmudroom\b|\bpantry\b/.test(n)) return 5
  return 6
}

function buildRoomWallFrames(room: ExtractedRoom): WallEdgeFrame[] {
  const poly = room.polygon
  const frames: WallEdgeFrame[] = []
  if (poly.length < 3) return frames

  for (let i = 0; i < poly.length; i++) {
    const p0 = poly[i]!
    const p1 = poly[(i + 1) % poly.length]!
    const dx = p1[0] - p0[0]
    const dz = p1[1] - p0[1]
    const len = Math.hypot(dx, dz)
    if (len < 0.75) continue

    const tx = dx / len
    const tz = dz / len
    // Two candidate unit normals
    let inNx = -tz
    let inNz = tx
    const midX = (p0[0] + p1[0]) / 2
    const midZ = (p0[1] + p1[1]) / 2
    // Pick the normal pointing into the room interior (probe 0.15 m offset or centroid dot)
    const probePos = pointInPolygon2D(midX + inNx * 0.15, midZ + inNz * 0.15, poly)
    const probeNeg = pointInPolygon2D(midX - inNx * 0.15, midZ - inNz * 0.15, poly)
    if (!probePos && probeNeg) {
      inNx = -inNx
      inNz = -inNz
    } else if (!probePos && !probeNeg) {
      const toCent = (room.centroid[0] - midX) * inNx + (room.centroid[1] - midZ) * inNz
      if (toCent < 0) {
        inNx = -inNx
        inNz = -inNz
      }
    }

    // Viewer faces the wall (`look = -inN`); in Y-up XZ right-hand rule: `right = look x up = (-lookZ, lookX) = (inNz, -inNx)`
    const lookX = -inNx
    const lookZ = -inNz
    const rightX = -lookZ
    const rightZ = lookX

    // Orient endpoints so `a` is left (`u = 0`) and `b` is right (`u = len`)
    const dotDir = dx * rightX + dz * rightZ
    const a: Vec2 = dotDir >= 0 ? p0 : p1
    const b: Vec2 = dotDir >= 0 ? p1 : p0

    const cardinalLabel: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' =
      Math.abs(lookX) >= Math.abs(lookZ)
        ? lookX > 0
          ? 'EAST'
          : 'WEST'
        : lookZ > 0
          ? 'SOUTH'
          : 'NORTH'

    frames.push({
      a,
      b,
      lengthM: len,
      rightX,
      rightZ,
      inNx,
      inNz,
      cardinalLabel,
    })
  }
  return frames
}

function projectOntoWall(frame: WallEdgeFrame, wx: number, wz: number): { readonly u: number; readonly distIn: number } {
  const rx = wx - frame.a[0]
  const rz = wz - frame.a[1]
  return {
    u: rx * frame.rightX + rz * frame.rightZ,
    distIn: rx * frame.inNx + rz * frame.inNz,
  }
}

export function selectInteriorElevationTargets(
  model: ExtractedBuildingModel,
  includeEmptyWetRooms = false,
): InteriorElevationTarget[] {
  const targets: InteriorElevationTarget[] = []

  for (const level of model.levels) {
    const levelCounters = model.trades.surfaces.counterSlabs.filter(
      (c) =>
        c.application !== 'hearth' &&
        matchesLevel(c.levelId, level, model.levels, c.position[1], [c.position[0], c.position[2]]),
    )
    const levelFixtures = model.trades.plumbing.fixtures.filter((f) =>
      matchesLevel(f.levelId, level, model.levels, f.position[1], [f.position[0], f.position[2]]),
    )
    const levelSkus = model.trades.catalogAndFurnishings.filter(
      (s) =>
        !s.isPlant &&
        matchesLevel(s.levelId, level, model.levels, s.position[1], [s.position[0], s.position[2]]),
    )
    const levelDevices = model.trades.electrical.devices.filter((d) =>
      matchesLevel(d.levelId, level, model.levels, d.position[1], [d.position[0], d.position[2]]),
    )

    for (const room of level.rooms) {
      if (room.isOutdoor || room.polygon.length < 3 || room.areaM2 < 1.0) continue
      if (!WET_ROOM_RE.test(room.name)) continue

      const roomCounters = levelCounters.filter((c) =>
        belongsToRoom({
          itemRoomName: c.roomName,
          x: c.position[0],
          z: c.position[2],
          room,
          allRooms: level.rooms,
          padM: 0.2,
        }),
      )
      const roomFixtures = levelFixtures.filter((f) =>
        belongsToRoom({
          itemRoomName: f.roomName,
          x: f.position[0],
          z: f.position[2],
          room,
          allRooms: level.rooms,
          padM: 0.2,
        }),
      )
      const roomSkus = levelSkus.filter(
        (s) =>
          belongsToRoom({
            itemRoomName: s.roomName,
            x: s.position[0],
            z: s.position[2],
            room,
            allRooms: level.rooms,
            padM: 0.2,
          }) &&
          (KITCHEN_BATH_SKU_RE.test(s.label) || KITCHEN_BATH_SKU_RE.test(s.sku) || roomNameMatches(s.roomName, room.name)),
      )
      const roomDevices = levelDevices.filter((d) =>
        belongsToRoom({
          itemRoomName: '',
          x: d.position[0],
          z: d.position[2],
          room,
          allRooms: level.rooms,
          padM: 0.16,
        }),
      )

      const hasEquipment = roomCounters.length > 0 || roomFixtures.length > 0 || roomSkus.length > 0
      if (!hasEquipment && !includeEmptyWetRooms) continue

      const frames = buildRoomWallFrames(room)
      if (frames.length === 0) continue

      // Score each wall edge to select the room's primary feature wall (counters + plumbing + appliances),
      // rewarding flush backing distance (`distIn <= 0.75 m`) and parallel countertop orientation.
      let bestFrame = frames[0]!
      let bestScore = -Infinity
      for (const frame of frames) {
        let score = frame.lengthM * 0.35
        for (const c of roomCounters) {
          const p = projectOntoWall(frame, c.position[0], c.position[2])
          if (p.u >= -0.4 && p.u <= frame.lengthM + 0.4 && p.distIn >= -0.18 && p.distIn <= 1.15) {
            if (c.application === 'island') {
              score += 1.2
            } else {
              const cos = Math.cos(c.rotation)
              const sin = Math.sin(c.rotation)
              const parallelDot = Math.abs(cos * frame.rightX - sin * frame.rightZ)
              const distScore = p.distIn <= 0.75 ? 6.0 : 2.0
              score += distScore + parallelDot * 3.0
            }
          }
        }
        for (const f of roomFixtures) {
          const p = projectOntoWall(frame, f.position[0], f.position[2])
          if (p.u >= -0.3 && p.u <= frame.lengthM + 0.3 && p.distIn >= -0.18 && p.distIn <= 1.05) {
            score += p.distIn <= 0.75 ? 3.5 : 1.5
          }
        }
        for (const s of roomSkus) {
          const p = projectOntoWall(frame, s.position[0], s.position[2])
          if (p.u >= -0.3 && p.u <= frame.lengthM + 0.3 && p.distIn >= -0.18 && p.distIn <= 1.15) {
            score += p.distIn <= 0.75 ? 2.4 : 1.0
          }
        }
        if (score > bestScore) {
          bestScore = score
          bestFrame = frame
        }
      }

      targets.push({
        level,
        room,
        wallFrame: bestFrame,
        counterSlabs: roomCounters,
        fixtures: roomFixtures,
        skus: roomSkus,
        devices: roomDevices,
        priority: roomPriorityScore(room.name),
      })
    }
  }

  return targets
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority
      if (Math.abs(b.room.areaM2 - a.room.areaM2) > 0.25) return b.room.areaM2 - a.room.areaM2
      return a.room.name.localeCompare(b.room.name)
    })
    .slice(0, MAX_INTERIOR_ELEVATION_VIEWS)
}

function findHostWallsForFrame(
  walls: readonly CanonicalWall[],
  frame: WallEdgeFrame,
): readonly CanonicalWall[] {
  const out: CanonicalWall[] = []
  for (const w of walls) {
    const dotParallel = Math.abs(w.ux * frame.rightX + w.uz * frame.rightZ)
    if (dotParallel < 0.9) continue
    const pA = projectOntoWall(frame, w.start[0], w.start[1])
    const pB = projectOntoWall(frame, w.end[0], w.end[1])
    if (Math.abs(pA.distIn) > 0.45 || Math.abs(pB.distIn) > 0.45) continue
    const uMin = Math.min(pA.u, pB.u)
    const uMax = Math.max(pA.u, pB.u)
    if (uMax > 0.05 && uMin < frame.lengthM - 0.05) {
      out.push(w)
    }
  }
  return out
}

function formatMaterialShort(raw: string): string {
  return raw
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function renderSingleInteriorElevation(params: {
  readonly primitives: SheetPrimitive[]
  readonly model: ExtractedBuildingModel
  readonly target: InteriorElevationTarget
  readonly viewport: SheetViewportRect
  readonly detailNum: string
  readonly compact: boolean
}): { readonly scaleLabel: string; readonly scaleRatio: number } {
  const { primitives, model, target, viewport, detailNum, compact } = params
  const { config } = model
  const { level, room, wallFrame } = target

  const spanM = Math.max(0.75, wallFrame.lengthM)
  const clgH = Math.max(2.1, Math.min(5.0, room.ceilingHeightM || level.heightM || 2.74))

  const rightDatumW = compact ? 22 : 30
  const leftPad = compact ? 6 : 9
  const topPad = compact ? 6 : 8
  const bottomReserve = compact ? 17 : 22
  const usableW = Math.max(32, viewport.width - leftPad - rightDatumW)
  const usableH = Math.max(24, viewport.height - topPad - bottomReserve)

  const rawScale = resolveViewportScale({
    worldWidthM: spanM,
    worldHeightM: clgH,
    viewportWidthMm: usableW,
    viewportHeightMm: usableH,
    unitSystem: config.unitSystem,
    preset: config.scalePreset,
    fillFraction: 0.86,
  })
  // Cap zoom so compact powder rooms stay at crisp interior elevation scale (`<= 1/2"=1'-0"` / `1:20`)
  // and clamp fixed presets strictly inside `usableW` / `usableH` (`AF-P3-12`)
  const maxMmPerM = config.unitSystem === 'imperial' ? 41.6667 : 50
  const fitLimitMmPerM = Math.min(usableW / spanM, usableH / clgH) * 0.96
  const clampedCap = Math.min(maxMmPerM, fitLimitMmPerM)
  const mmPerM = Math.min(rawScale.mmPerM, clampedCap)
  const clampedByMax = rawScale.mmPerM > maxMmPerM && maxMmPerM <= fitLimitMmPerM
  const clampedByFit = rawScale.mmPerM > fitLimitMmPerM && fitLimitMmPerM < maxMmPerM
  const scaleLabel = clampedByFit
    ? 'N.T.S.'
    : clampedByMax
      ? config.unitSystem === 'imperial'
        ? '1/2" = 1\'-0"'
        : '1 : 20'
      : rawScale.label
  const scaleRatio = clampedByFit
    ? Math.max(1, Math.round(1000 / Math.max(1, mmPerM)))
    : clampedByMax
      ? config.unitSystem === 'imperial'
        ? 24
        : 20
      : rawScale.ratio

  const elevWmm = spanM * mmPerM
  const elevHmm = clgH * mmPerM
  const originX = viewport.x + leftPad + (usableW - elevWmm) / 2
  const floorY = viewport.y + topPad + (usableH + elevHmm) / 2
  const clgY = floorY - elevHmm

  const toX = (u: number): number => originX + u * mmPerM
  const toY = (yM: number): number => floorY - yM * mmPerM

  // 1. Subtle interior wall backdrop & heavy cut perimeter outline (`A-WALL`)
  primitives.push({
    kind: 'rect',
    layer: 'A-WALL',
    x: originX,
    y: clgY,
    width: elevWmm,
    height: elevHmm,
    fill: '#ffffff',
    fillOpacity: 0.96,
    strokeWidthMm: 0.42,
  })
  // Heavy FFL baseline extending slightly past wall jambs
  primitives.push({
    kind: 'line',
    layer: 'A-WALL',
    x1: originX - 3,
    y1: floorY,
    x2: originX + elevWmm + 3,
    y2: floorY,
    strokeWidthMm: 0.55,
  })
  // Ceiling datum line
  primitives.push({
    kind: 'line',
    layer: 'A-CLNG',
    x1: originX - 2,
    y1: clgY,
    x2: originX + elevWmm + 2,
    y2: clgY,
    strokeWidthMm: 0.24,
    lineStyle: 'dashed',
  })

  // 2. Project wall-hosted doors & windows onto the feature wall
  const hostWalls = findHostWallsForFrame(level.walls, wallFrame)
  const windowIntervals: Array<{ readonly u0: number; readonly u1: number; readonly sillY: number; readonly headY: number }> = []
  const doorIntervals: Array<{ readonly u0: number; readonly u1: number }> = []

  for (const w of hostWalls) {
    for (const op of w.openings) {
      const sX = w.start[0] + w.ux * op.startU
      const sZ = w.start[1] + w.uz * op.startU
      const eX = w.start[0] + w.ux * op.endU
      const eZ = w.start[1] + w.uz * op.endU
      const pS = projectOntoWall(wallFrame, sX, sZ)
      const pE = projectOntoWall(wallFrame, eX, eZ)
      const u0 = Math.max(0, Math.min(spanM, Math.min(pS.u, pE.u)))
      const u1 = Math.max(0, Math.min(spanM, Math.max(pS.u, pE.u)))
      if (u1 - u0 < 0.15) continue

      // Clamp headY <= clgH first so high clerestory/transom windows never protrude above ceiling (`AF-P4-10`)
      const headY = Math.min(clgH, Math.max(0.2, op.rawSillYM + op.heightM))
      const sillY = Math.max(0, Math.min(headY - 0.15, op.rawSillYM))
      const ox = toX(u0)
      const ow = (u1 - u0) * mmPerM
      const oy = toY(headY)
      const oh = (headY - sillY) * mmPerM

      if (op.kind === 'window') {
        windowIntervals.push({ u0, u1, sillY, headY })
        primitives.push({
          kind: 'rect',
          layer: 'A-GLAZ',
          x: ox,
          y: oy,
          width: ow,
          height: oh,
          fill: '#e0f2fe',
          fillOpacity: 0.45,
          strokeWidthMm: 0.26,
        })
        const inset = Math.min(1.0, ow * 0.12, oh * 0.12)
        if (ow > inset * 3 && oh > inset * 3) {
          primitives.push({
            kind: 'rect',
            layer: 'A-GLAZ',
            x: ox + inset,
            y: oy + inset,
            width: ow - inset * 2,
            height: oh - inset * 2,
            fill: 'none',
            strokeWidthMm: 0.16,
          })
          // Glazing reflection diagonal ticks
          primitives.push({
            kind: 'line',
            layer: 'A-GLAZ',
            x1: ox + ow * 0.35,
            y1: oy + oh * 0.32,
            x2: ox + ow * 0.52,
            y2: oy + oh * 0.18,
            strokeWidthMm: 0.14,
          })
          primitives.push({
            kind: 'line',
            layer: 'A-GLAZ',
            x1: ox + ow * 0.42,
            y1: oy + oh * 0.42,
            x2: ox + ow * 0.62,
            y2: oy + oh * 0.24,
            strokeWidthMm: 0.14,
          })
        }
      } else {
        doorIntervals.push({ u0, u1 })
        primitives.push({
          kind: 'rect',
          layer: 'A-DOOR',
          x: ox,
          y: oy,
          width: ow,
          height: oh,
          fill: '#f8fafc',
          fillOpacity: 0.85,
          strokeWidthMm: 0.26,
        })
        // Hinge chevron dashed lines
        primitives.push({
          kind: 'line',
          layer: 'A-DOOR',
          x1: ox,
          y1: oy,
          x2: ox + ow,
          y2: oy + oh / 2,
          strokeWidthMm: 0.12,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'line',
          layer: 'A-DOOR',
          x1: ox,
          y1: oy + oh,
          x2: ox + ow,
          y2: oy + oh / 2,
          strokeWidthMm: 0.12,
          lineStyle: 'dashed',
        })
      }
    }
  }

  // Pre-compute tall floor-standing appliance intervals (`topY > 1.37 m`) so upper wall cabinets break cleanly around fridges/tall pantries (`AF-P3-11`)
  const tallSkuIntervals: Array<{ readonly u0: number; readonly u1: number; readonly botY: number; readonly topY: number }> = []
  for (const sku of target.skus) {
    const p = projectOntoWall(wallFrame, sku.position[0], sku.position[2])
    if (p.distIn < -0.18 || p.distIn > 1.2 || p.u < -0.25 || p.u > spanM + 0.25) continue
    const wM = Math.max(0.3, Math.min(spanM * 0.65, sku.widthM))
    const hM = Math.max(0.35, Math.min(clgH - 0.1, sku.heightM || 0.9))
    const localY = normalizeElevationLocalY(sku.position[1], level.baseElevationM, clgH, sku.levelId)
    const baseY = Math.max(0, Math.min(clgH - hM, localY))
    if (baseY + hM > 1.35) {
      tallSkuIntervals.push({
        u0: Math.max(0, p.u - wM / 2),
        u1: Math.min(spanM, p.u + wM / 2),
        botY: baseY,
        topY: baseY + hM,
      })
    }
  }

  // 3. Base Cabinets, Countertop Slabs, Backsplashes, Upper Wall Cabinets & Vanity Mirrors (`A-CASE`)
  const wallCounters = target.counterSlabs
    .map((c) => {
      const p = projectOntoWall(wallFrame, c.position[0], c.position[2])
      return { slab: c, uCenter: p.u, distIn: p.distIn }
    })
    .filter((x) => x.distIn >= -0.18 && x.distIn <= 2.35 && x.uCenter >= -1.2 && x.uCenter <= spanM + 1.2)
    .sort((a, b) => b.distIn - a.distIn) // Draw foreground islands/farther counters subtly or perimeter against wall cleanly

  let primaryCounterTopY: number | null = null
  let primarySlabKind = ''
  const perimeterCounterSpans: Array<{ readonly u0: number; readonly u1: number; readonly topY: number; readonly app: string }> = []

  for (const { slab, uCenter, distIn } of wallCounters) {
    const isIsland = slab.application === 'island' || distIn > 1.2
    const cos = Math.cos(slab.rotation)
    const sin = Math.sin(slab.rotation)
    // Projected horizontal width of rotated counter slab onto wall's right axis `(rightX, rightZ)`
    const lenAxisProj = Math.abs(cos * wallFrame.rightX - sin * wallFrame.rightZ)
    const depAxisProj = Math.abs(sin * wallFrame.rightX + cos * wallFrame.rightZ)
    const projSpan = Math.max(0.45, slab.lengthM * lenAxisProj + slab.depthM * depAxisProj)

    const u0 = Math.max(0.02, uCenter - projSpan / 2)
    const u1 = Math.min(spanM - 0.02, uCenter + projSpan / 2)
    if (u1 - u0 < 0.25) continue

    const localCounterY = normalizeElevationLocalY(slab.position[1], level.baseElevationM, clgH, slab.levelId)
    const topY = Math.max(0.65, Math.min(clgH - 0.5, localCounterY))
    const toeKickY = 0.1016 // 4" recessed toe kick
    // Guard against thick slabs producing negative base-cabinet height (`AF-P3-12`)
    const thk = Math.max(0.025, Math.min(topY - toeKickY - 0.05, slab.thicknessM))
    const cabTopY = topY - thk

    if (!isIsland) {
      if (primaryCounterTopY === null) primaryCounterTopY = topY
      if (!primarySlabKind) primarySlabKind = slab.slabKind
      perimeterCounterSpans.push({ u0, u1, topY, app: slab.application })
    }

    const x0 = toX(u0)
    const wMm = (u1 - u0) * mmPerM

    if (isIsland) {
      // Foreground island shown in light dashed silhouette so wall millwork behind remains legible
      primitives.push({
        kind: 'rect',
        layer: 'A-CASE',
        x: x0,
        y: toY(topY),
        width: wMm,
        height: topY * mmPerM,
        fill: '#f1f5f9',
        fillOpacity: 0.28,
        strokeWidthMm: 0.18,
        lineStyle: 'dashed',
      })
      continue
    }

    // Toe kick band
    primitives.push({
      kind: 'rect',
      layer: 'A-CASE',
      x: x0,
      y: toY(toeKickY),
      width: wMm,
      height: toeKickY * mmPerM,
      fill: '#94a3b8',
      fillOpacity: 0.35,
      strokeWidthMm: 0.16,
    })

    // Base cabinet box (`toeKickY` .. `cabTopY`)
    primitives.push({
      kind: 'rect',
      layer: 'A-CASE',
      x: x0,
      y: toY(cabTopY),
      width: wMm,
      height: (cabTopY - toeKickY) * mmPerM,
      fill: '#f8fafc',
      fillOpacity: 0.9,
      strokeWidthMm: 0.24,
    })

    // Divide base cabinet into realistic doors/drawer bays (~0.55 m each)
    const bayCount = Math.max(1, Math.min(8, Math.round((u1 - u0) / 0.55)))
    const bayW = wMm / bayCount
    const topDrawerH = Math.min(0.16 * mmPerM, (cabTopY - toeKickY) * mmPerM * 0.26)
    primitives.push({
      kind: 'line',
      layer: 'A-CASE',
      x1: x0,
      y1: toY(cabTopY) + topDrawerH,
      x2: x0 + wMm,
      y2: toY(cabTopY) + topDrawerH,
      strokeWidthMm: 0.14,
    })
    for (let bi = 1; bi < bayCount; bi++) {
      const bx = x0 + bi * bayW
      primitives.push({
        kind: 'line',
        layer: 'A-CASE',
        x1: bx,
        y1: toY(cabTopY),
        x2: bx,
        y2: toY(toeKickY),
        strokeWidthMm: 0.16,
      })
    }
    // Cabinet hardware pull ticks
    for (let bi = 0; bi < bayCount; bi++) {
      const midX = x0 + (bi + 0.5) * bayW
      const pullW = Math.min(2.2, bayW * 0.32)
      primitives.push({
        kind: 'line',
        layer: 'A-CASE',
        x1: midX - pullW / 2,
        y1: toY(cabTopY) + topDrawerH * 0.5,
        x2: midX + pullW / 2,
        y2: toY(cabTopY) + topDrawerH * 0.5,
        strokeWidthMm: 0.2,
      })
    }

    // Stone countertop slab (`cabTopY` .. `topY`)
    primitives.push({
      kind: 'rect',
      layer: 'A-CASE',
      x: x0 - 0.3,
      y: toY(topY),
      width: wMm + 0.6,
      height: Math.max(0.7, thk * mmPerM),
      fill: '#cbd5e1',
      fillOpacity: 0.85,
      strokeWidthMm: 0.28,
    })

    // Backsplash band above countertop
    if (slab.includeBacksplash && slab.backsplashHeightM > 0.03) {
      const bsTopY = Math.min(clgH - 0.2, topY + slab.backsplashHeightM)
      const actualBsH = bsTopY - topY
      if (actualBsH > 0.02) {
        primitives.push({
          kind: 'rect',
          layer: 'A-CASE',
          x: x0,
          y: toY(bsTopY),
          width: wMm,
          height: actualBsH * mmPerM,
          fill: '#f1f5f9',
          fillOpacity: 0.48,
          strokeWidthMm: 0.16,
        })
        // Subtle horizontal tile courses strictly clamped within `[topY, bsTopY]` (`AF-P3-12`)
        if (actualBsH >= 0.25) {
          const courses = 3
          for (let ci = 1; ci < courses; ci++) {
            const cy = toY(topY + (actualBsH * ci) / courses)
            primitives.push({
              kind: 'line',
              layer: 'A-CASE',
              x1: x0,
              y1: cy,
              x2: x0 + wMm,
              y2: cy,
              strokeWidthMm: 0.1,
              opacity: 0.45,
            })
          }
        }
      }
    }

    // Upper wall cabinets (for kitchen/laundry perimeter runs, breaking around windows, doors & tall appliances, `AF-P3-11`)
    if (slab.application === 'kitchen-counter' || /laundry|kitchen/i.test(room.name)) {
      const upperBotY = Math.max(topY + 0.4572, 1.37)
      const upperTopY = Math.min(clgH - 0.12, 2.38)
      if (upperTopY - upperBotY >= 0.45) {
        const blockers: Array<{ readonly u0: number; readonly u1: number }> = []
        for (const win of windowIntervals) {
          if (win.headY > upperBotY && win.sillY < upperTopY) blockers.push(win)
        }
        for (const d of doorIntervals) blockers.push(d)
        for (const ts of tallSkuIntervals) {
          if (ts.topY > upperBotY && ts.botY < upperTopY) blockers.push(ts)
        }
        let segs: Array<[number, number]> = [[u0, u1]]
        for (const blk of blockers) {
          const next: Array<[number, number]> = []
          for (const [sa, sb] of segs) {
            if (blk.u1 <= sa + 0.05 || blk.u0 >= sb - 0.05) {
              next.push([sa, sb])
            } else {
              if (blk.u0 - sa >= 0.32) next.push([sa, blk.u0 - 0.04])
              if (sb - blk.u1 >= 0.32) next.push([blk.u1 + 0.04, sb])
            }
          }
          segs = next
        }
        for (const [sa, sb] of segs) {
          if (sb - sa < 0.32) continue
          const ux = toX(sa)
          const uw = (sb - sa) * mmPerM
          const uh = (upperTopY - upperBotY) * mmPerM
          primitives.push({
            kind: 'rect',
            layer: 'A-CASE',
            x: ux,
            y: toY(upperTopY),
            width: uw,
            height: uh,
            fill: '#ffffff',
            fillOpacity: 0.9,
            strokeWidthMm: 0.24,
          })
          const uBays = Math.max(1, Math.min(6, Math.round((sb - sa) / 0.48)))
          for (let bi = 1; bi < uBays; bi++) {
            const bx = ux + (uw * bi) / uBays
            primitives.push({
              kind: 'line',
              layer: 'A-CASE',
              x1: bx,
              y1: toY(upperTopY),
              x2: bx,
              y2: toY(upperBotY),
              strokeWidthMm: 0.14,
            })
          }
        }
      }
    } else if (slab.application === 'vanity') {
      // Bathroom vanity mirror centered over vanity (mirrors mount over full-height stone slab backsplashes >0.35m, `AF-P4-09` / `R2-C-OPT-01`)
      const splashH = slab.includeBacksplash ? slab.backsplashHeightM : 0
      const lowSplashOffset = splashH <= 0.35 ? splashH + 0.08 : 0.18
      const mirBotY = topY + Math.max(0.18, lowSplashOffset)
      const mirTopY = Math.min(clgH - 0.25, topY + 1.05)
      const blocksWin =
        windowIntervals.some(
          (w) => w.u0 < u1 - 0.1 && w.u1 > u0 + 0.1 && w.headY > mirBotY && w.sillY < mirTopY,
        ) ||
        doorIntervals.some((d) => d.u0 < u1 - 0.1 && d.u1 > u0 + 0.1) ||
        tallSkuIntervals.some(
          (ts) => ts.u0 < u1 - 0.1 && ts.u1 > u0 + 0.1 && ts.topY > mirBotY && ts.botY < mirTopY,
        )
      if (!blocksWin && mirTopY - mirBotY >= 0.4) {
        const padU = Math.min(0.08, (u1 - u0) * 0.08)
        const mx = toX(u0 + padU)
        const mw = (u1 - u0 - padU * 2) * mmPerM
        const mh = (mirTopY - mirBotY) * mmPerM
        primitives.push({
          kind: 'rect',
          layer: 'A-CASE',
          x: mx,
          y: toY(mirTopY),
          width: mw,
          height: mh,
          fill: '#e0f2fe',
          fillOpacity: 0.24,
          strokeWidthMm: 0.22,
        })
        // Architectural mirror diagonal gleam lines
        primitives.push({
          kind: 'line',
          layer: 'A-CASE',
          x1: mx + mw * 0.25,
          y1: toY(mirTopY) + mh * 0.35,
          x2: mx + mw * 0.42,
          y2: toY(mirTopY) + mh * 0.18,
          strokeWidthMm: 0.12,
        })
        primitives.push({
          kind: 'line',
          layer: 'A-CASE',
          x1: mx + mw * 0.32,
          y1: toY(mirTopY) + mh * 0.44,
          x2: mx + mw * 0.5,
          y2: toY(mirTopY) + mh * 0.26,
          strokeWidthMm: 0.12,
        })
      }
    }
  }

  // 4. Plumbing Fixtures Projected in Orthographic Elevation (`P-EQPM`)
  for (const fix of target.fixtures) {
    const p = projectOntoWall(wallFrame, fix.position[0], fix.position[2])
    // Exclude cross-wall fixtures (`distIn < -0.18`) and foreground island fixtures (`distIn > 1.2`, `AF-P3-11`)
    if (p.distIn < -0.18 || p.distIn > 1.2 || p.u < -0.25 || p.u > spanM + 0.25) continue
    const uClamped = Math.max(0.18, Math.min(spanM - 0.18, p.u))
    const rawFx = toX(uClamped)
    const k = fix.fixtureKind.toLowerCase()

    if (/sink|lavatory|basin/.test(k)) {
      const counterMatch = perimeterCounterSpans.find((s) => uClamped >= s.u0 - 0.25 && uClamped <= s.u1 + 0.25)
      const cTop = counterMatch?.topY ?? primaryCounterTopY ?? 0.914
      const basinW = Math.min(elevWmm - 1.2, (/kitchen/.test(k) ? 0.76 : 0.48) * mmPerM)
      const basinD = 0.21 * mmPerM
      const fx = Math.max(
        originX + basinW / 2 + 0.4,
        Math.min(originX + elevWmm - basinW / 2 - 0.4, rawFx),
      )
      // Dashed undermount basin profile
      primitives.push({
        kind: 'rect',
        layer: 'P-EQPM',
        x: fx - basinW / 2,
        y: toY(cTop) + 0.8,
        width: basinW,
        height: basinD,
        fill: 'none',
        strokeWidthMm: 0.18,
        lineStyle: 'dashed',
      })
      // Gooseneck faucet stem & spout above counter
      const fH = (/kitchen/.test(k) ? 0.34 : 0.2) * mmPerM
      primitives.push({
        kind: 'line',
        layer: 'P-EQPM',
        x1: fx,
        y1: toY(cTop),
        x2: fx,
        y2: toY(cTop) - fH,
        strokeWidthMm: 0.26,
      })
      primitives.push({
        kind: 'arc',
        layer: 'P-EQPM',
        cx: fx + fH * 0.22,
        cy: toY(cTop) - fH,
        r: fH * 0.22,
        startRad: Math.PI,
        endRad: Math.PI * 2,
        strokeWidthMm: 0.24,
      })
    } else if (/water-closet|toilet|wc/.test(k)) {
      const tankW = Math.min(elevWmm - 1.2, 0.44 * mmPerM)
      const fx = Math.max(
        originX + tankW / 2 + 0.4,
        Math.min(originX + elevWmm - tankW / 2 - 0.4, rawFx),
      )
      const tankTop = toY(0.76)
      const seatY = toY(0.41)
      primitives.push({
        kind: 'rect',
        layer: 'P-EQPM',
        x: fx - tankW / 2,
        y: tankTop,
        width: tankW,
        height: seatY - tankTop,
        fill: '#ffffff',
        fillOpacity: 0.92,
        strokeWidthMm: 0.24,
      })
      primitives.push({
        kind: 'rect',
        layer: 'P-EQPM',
        x: fx - tankW * 0.42,
        y: seatY,
        width: tankW * 0.84,
        height: floorY - seatY,
        fill: '#ffffff',
        fillOpacity: 0.92,
        strokeWidthMm: 0.24,
      })
    } else if (/tub|shower/.test(k)) {
      const encW = Math.min(elevWmm * 0.45, (/tub/.test(k) ? 1.52 : 0.96) * mmPerM)
      const encH = Math.min(clgH - 0.05, /tub/.test(k) ? 0.48 : 2.08) * mmPerM
      const ex = Math.max(originX + 0.5, Math.min(originX + elevWmm - encW - 0.5, rawFx - encW / 2))
      primitives.push({
        kind: 'rect',
        layer: 'P-EQPM',
        x: ex,
        y: floorY - encH,
        width: encW,
        height: encH,
        fill: /tub/.test(k) ? '#f8fafc' : '#e0f2fe',
        fillOpacity: /tub/.test(k) ? 0.88 : 0.18,
        strokeWidthMm: 0.26,
      })
      // Showerhead & mixing valve markers strictly clamped below ceiling datum (`R2-C-OPT-02`)
      const vx = ex + encW * 0.5
      const headR = compact ? 1.1 : 1.4
      primitives.push({
        kind: 'circle',
        layer: 'P-EQPM',
        cx: vx,
        cy: toY(1.12),
        r: compact ? 0.9 : 1.2,
        fill: '#ffffff',
        strokeWidthMm: 0.22,
      })
      primitives.push({
        kind: 'circle',
        layer: 'P-EQPM',
        cx: vx,
        cy: Math.max(clgY + headR + 0.3, toY(Math.min(clgH - 0.12, 2.03))),
        r: headR,
        fill: '#ffffff',
        strokeWidthMm: 0.22,
      })
    } else if (/washer|dryer|dishwasher/.test(k)) {
      const appW = Math.max(0.8, Math.min(elevWmm - 1.0, 0.68 * mmPerM))
      const appH = Math.min(clgH - 0.1, 0.92) * mmPerM
      const ax = Math.max(originX + 0.5, Math.min(originX + elevWmm - appW - 0.5, rawFx - appW / 2))
      primitives.push({
        kind: 'rect',
        layer: 'P-EQPM',
        x: ax,
        y: floorY - appH,
        width: appW,
        height: appH,
        fill: '#ffffff',
        fillOpacity: 0.9,
        strokeWidthMm: 0.24,
      })
      primitives.push({
        kind: 'circle',
        layer: 'P-EQPM',
        cx: ax + appW / 2,
        cy: floorY - appH * 0.46,
        r: appW * 0.28,
        fill: 'none',
        strokeWidthMm: 0.18,
      })
    }
  }

  // 5. Appliances & Casework SKUs Projected at Real `widthM x heightM` (`A-FURN`), clipped to `[0.01, spanM - 0.01]` matching `tallSkuIntervals` (`R2-C-BUG-02`)
  for (const sku of target.skus) {
    const p = projectOntoWall(wallFrame, sku.position[0], sku.position[2])
    if (p.distIn < -0.18 || p.distIn > 1.2 || p.u < -0.25 || p.u > spanM + 0.25) continue
    // Skip items that overlap an open door leaf
    if (doorIntervals.some((d) => p.u >= d.u0 && p.u <= d.u1)) continue
    const wM = Math.max(0.3, Math.min(spanM * 0.65, sku.widthM))
    const skuU0 = Math.max(0.01, p.u - wM / 2)
    const skuU1 = Math.min(spanM - 0.01, p.u + wM / 2)
    if (skuU1 - skuU0 < 0.2) continue
    const hM = Math.max(0.35, Math.min(clgH - 0.1, sku.heightM || 0.9))
    const localSkuY = normalizeElevationLocalY(sku.position[1], level.baseElevationM, clgH, sku.levelId)
    const baseY = Math.max(0, Math.min(clgH - hM, localSkuY))
    const sx = toX(skuU0)
    const sy = toY(baseY + hM)
    const sw = (skuU1 - skuU0) * mmPerM
    const sh = hM * mmPerM
    primitives.push({
      kind: 'rect',
      layer: 'A-FURN',
      x: sx,
      y: sy,
      width: sw,
      height: sh,
      fill: '#f1f5f9',
      fillOpacity: 0.45,
      strokeWidthMm: 0.22,
    })
    if (/range|oven|stove/i.test(sku.label + sku.sku)) {
      // Oven glass door window + burner control bar
      primitives.push({
        kind: 'rect',
        layer: 'A-FURN',
        x: sx + sw * 0.12,
        y: sy + sh * 0.24,
        width: sw * 0.76,
        height: sh * 0.45,
        fill: '#cbd5e1',
        fillOpacity: 0.35,
        strokeWidthMm: 0.16,
      })
    } else if (/fridge|refrigerator/i.test(sku.label + sku.sku)) {
      // French-door vertical center seam + freezer drawer split
      primitives.push({
        kind: 'line',
        layer: 'A-FURN',
        x1: sx + sw / 2,
        y1: sy,
        x2: sx + sw / 2,
        y2: sy + sh * 0.68,
        strokeWidthMm: 0.16,
      })
      primitives.push({
        kind: 'line',
        layer: 'A-FURN',
        x1: sx,
        y1: sy + sh * 0.68,
        x2: sx + sw,
        y2: sy + sh * 0.68,
        strokeWidthMm: 0.16,
      })
    }
  }

  // 6. Wall GFCI Receptacles & Vanity Sconces (`E-POWR` / `E-LITE`)
  for (const dev of target.devices) {
    const p = projectOntoWall(wallFrame, dev.position[0], dev.position[2])
    if (p.distIn < -0.18 || p.distIn > 0.55 || p.u < 0.08 || p.u > spanM - 0.08) continue
    const localDevY = normalizeElevationLocalY(dev.position[1], level.baseElevationM, clgH, dev.levelId)
    const mountY = Math.max(0.2, Math.min(clgH - 0.2, localDevY))
    const dx = toX(p.u)
    const dy = toY(mountY)
    const k = dev.deviceKind.toLowerCase()
    if (/gfci|duplex|240v/.test(k)) {
      primitives.push({
        kind: 'rect',
        layer: 'E-POWR',
        x: dx - 1.1,
        y: dy - 1.5,
        width: 2.2,
        height: 3.0,
        fill: '#ffffff',
        strokeWidthMm: 0.18,
      })
      primitives.push({
        kind: 'circle',
        layer: 'E-POWR',
        cx: dx,
        cy: dy,
        r: 0.45,
        fill: '#0f172a',
        strokeWidthMm: 0.12,
      })
    } else if (/sconce|vanity/.test(k)) {
      primitives.push({
        kind: 'circle',
        layer: 'E-LITE',
        cx: dx,
        cy: dy,
        r: 1.4,
        fill: '#fef9c3',
        fillOpacity: 0.5,
        strokeWidthMm: 0.2,
      })
    }
  }

  // 7. Right-Side Vertical Datum Labels (FFL, Countertop 3'-0", Ceiling) — guaranteed non-overlapping
  const datumX = originX + elevWmm + 2.5
  const datumFont = compact ? 1.35 : 1.7
  const drawDatum = (yM: number, label: string): void => {
    const sy = toY(yM)
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: originX + elevWmm,
      y1: sy,
      x2: datumX + 2.5,
      y2: sy,
      strokeWidthMm: 0.14,
      lineStyle: 'dashed',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-DIMS',
      x: datumX + 3.2,
      y: sy,
      text: truncateText(label, compact ? 12 : 16),
      fontSizeMm: datumFont,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'middle',
    })
  }

  drawDatum(0, `FFL ${formatElevation(0, config.unitSystem)}`)
  if (primaryCounterTopY !== null && toY(0) - toY(primaryCounterTopY) >= datumFont + 2.2 && toY(primaryCounterTopY) - clgY >= datumFont + 2.2) {
    drawDatum(
      primaryCounterTopY,
      `CTR ${formatDimension(primaryCounterTopY, config.unitSystem, { precisionDenom: 4, metricMode: 'm' })}`,
    )
  }
  drawDatum(
    clgH,
    `CLG ${formatDimension(clgH, config.unitSystem, { precisionDenom: 4, metricMode: 'm' })}`,
  )

  // Bottom overall wall width dimension chain
  const dimY = floorY + (compact ? 4.2 : 5.5)
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-DIMS',
    x1: originX,
    y1: floorY + 1.0,
    x2: originX,
    y2: dimY + 1.2,
    strokeWidthMm: 0.14,
  })
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-DIMS',
    x1: originX + elevWmm,
    y1: floorY + 1.0,
    x2: originX + elevWmm,
    y2: dimY + 1.2,
    strokeWidthMm: 0.14,
  })
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-DIMS',
    x1: originX,
    y1: dimY,
    x2: originX + elevWmm,
    y2: dimY,
    strokeWidthMm: 0.18,
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-DIMS',
    x: originX + elevWmm / 2,
    y: dimY - 1.1,
    text: formatDimension(spanM, config.unitSystem, { precisionDenom: 4, metricMode: 'm' }),
    fontSizeMm: compact ? 1.4 : 1.75,
    fontFamily: 'mono',
    align: 'center',
    baseline: 'bottom',
  })

  // Material callout caption neatly along top-left of viewport cell (keeps bottom NCS title crisp)
  const matNote = primarySlabKind
    ? `COUNTER: ${formatMaterialShort(primarySlabKind)} · WALL: ${room.wallFinish}`
    : `WALL: ${room.wallFinish} · FLOOR: ${room.floorFinish}`
  const titleY = viewport.y + viewport.height - (compact ? 5.2 : 7.0)
  const noteY = viewport.y + (compact ? 2.6 : 3.5)
  if (clgY > noteY + 2.4) {
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-NOTE',
      x: viewport.x + 2.5,
      y: noteY,
      text: truncateText(matNote.toUpperCase(), Math.max(24, Math.floor((viewport.width - 8) / ((compact ? 1.3 : 1.6) * 0.62)))),
      fontSizeMm: compact ? 1.25 : 1.55,
      align: 'left',
      baseline: 'middle',
    })
  }

  drawViewportTitle(
    primitives,
    viewport.x + 2,
    titleY,
    detailNum,
    truncateText(`${room.name} (${wallFrame.cardinalLabel})`, compact ? 24 : 34),
    scaleLabel,
    Math.min(viewport.width - 4, compact ? 72 : 112),
  )

  return { scaleLabel, scaleRatio }
}

export function buildInteriorElevationSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
  readonly includeEmptyWetRooms?: boolean
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount, includeEmptyWetRooms = false } = params
  const { config } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'

  const targets = selectInteriorElevationTargets(model, includeEmptyWetRooms)
  if (targets.length === 0) return []

  const sheets: SheetDocument[] = []
  const pageCount = Math.ceil(targets.length / VIEWS_PER_SHEET)

  for (let p = 0; p < pageCount; p++) {
    const pageTargets = targets.slice(p * VIEWS_PER_SHEET, (p + 1) * VIEWS_PER_SHEET)
    const sheetId = `A5.${String(p + 1).padStart(2, '0')}`
    const title =
      pageCount === 1
        ? 'Kitchen & Bath Interior Elevations'
        : `Kitchen & Bath Interior Elevations (${p + 1}/${pageCount})`
    const subtitle = pageTargets.map((t) => t.room.name).join(' · ')

    const { layout, primitives } = buildSheetFrameAndTitleBlock({
      config,
      sheetId,
      title,
      subtitle: truncateText(subtitle, 68),
      scaleLabel: 'AS NOTED',
      sheetIndexPos: startIndexPos + p,
      sheetCount,
    })

    const drawArea = layout.drawArea
    const cols = pageTargets.length === 1 ? 1 : 2
    const rows = pageTargets.length <= 2 ? 1 : 2
    const gapX = compact ? 5 : 8
    const gapY = compact ? 5 : 8
    const cellW = (drawArea.width - gapX * (cols - 1)) / cols
    const cellH = (drawArea.height - gapY * (rows - 1)) / rows

    let firstScaleLabel = 'AS NOTED'
    let firstScaleRatio = 24
    const uniqueScales = new Set<string>()

    for (let idx = 0; idx < pageTargets.length; idx++) {
      const target = pageTargets[idx]!
      const col = idx % cols
      const row = Math.floor(idx / cols)
      const viewport: SheetViewportRect = {
        x: drawArea.x + col * (cellW + gapX),
        y: drawArea.y + row * (cellH + gapY),
        width: cellW,
        height: cellH,
      }

      // Light viewport divider border
      primitives.push({
        kind: 'rect',
        layer: 'A-ANNO-TTLB',
        x: viewport.x,
        y: viewport.y,
        width: viewport.width,
        height: viewport.height,
        fill: 'none',
        strokeWidthMm: 0.16,
        opacity: 0.45,
      })

      const res = renderSingleInteriorElevation({
        primitives,
        model,
        target,
        viewport,
        detailNum: String(idx + 1),
        compact,
      })
      if (idx === 0) {
        firstScaleLabel = res.scaleLabel
        firstScaleRatio = res.scaleRatio
      }
      uniqueScales.add(res.scaleLabel)
    }

    const sheetScaleLabel = uniqueScales.size === 1 ? firstScaleLabel : 'AS NOTED'
    // Update strictly the title-block scale cell if all viewports share one exact scale (`AF-P3-13`)
    const finalizedPrimitives =
      sheetScaleLabel !== 'AS NOTED'
        ? primitives.map((pr) =>
            pr.kind === 'text' && pr.x >= layout.titleBlockX && pr.text === 'AS NOTED'
              ? { ...pr, text: sheetScaleLabel }
              : pr,
          )
        : primitives

    sheets.push({
      sheetId,
      discipline: 'A',
      title,
      subtitle: truncateText(subtitle, 68),
      scaleLabel: sheetScaleLabel,
      scaleRatio: firstScaleRatio,
      paperSize: config.paperSize,
      widthMm: layout.widthMm,
      heightMm: layout.heightMm,
      unitSystem: config.unitSystem,
      primitives: finalizedPrimitives,
      layersUsed: collectLayersUsed(finalizedPrimitives),
      notes: [
        'VERIFY ALL APPLIANCE ROUGH-IN & CABINET DIMENSIONS IN FIELD PRIOR TO FABRICATION.',
        'GFCI PROTECTION REQUIRED FOR ALL KITCHEN COUNTERTOP & BATHROOM RECEPTACLES PER NEC 210.8(A).',
      ],
    })
  }

  return sheets
}
