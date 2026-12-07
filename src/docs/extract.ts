/**
 * Authoritative Multi-Trade Scene Graph Extractor (`src/docs/extract.ts`).
 *
 * Uses `@kruschdev/pascal-mep-kernel/anatomy` (`compileBuildingAnatomy`) for 100% consistent
 * levels, walls, openings, rooms, footprints, and 7-type canonical roof shells, plus duck-typed
 * inspection of all 7 sibling Pascal plugins (`structural`, `plumbing`, `hvac`, `electrical`,
 * `surfaces`, `catalog`, `furnishings`) with ZERO hard runtime dependencies on them.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import {
  type CanonicalRoofSegment,
  type CanonicalWall,
  compareLevelsVertically,
  compileBuildingAnatomy,
  evaluateRoofSegmentSurfaceY,
  isOutdoorOrUnwalledSlab,
  pointInPolygon2D,
  polygonAreaAndCentroid,
  resolveNodeLevelId,
} from '@kruschdev/pascal-mep-kernel/anatomy'
import { extractNodeYawRad, isVec3 } from '@kruschdev/pascal-mep-kernel/types'
import {
  DEFAULT_DOCUMENT_CONFIG,
  DEFAULT_SHEET_VISIBILITY,
  type DocumentSetConfig,
  type DocumentSetConfigOverrides,
  type ExtractedBuildingModel,
  type ExtractedCalloutNote,
  type ExtractedCeiling,
  type ExtractedColumn,
  type ExtractedCounterSlab,
  type ExtractedElectricalDevice,
  type ExtractedElectricalPanel,
  type ExtractedElectricalRun,
  type ExtractedElectricalTransformer,
  type ExtractedElevationMarker,
  type ExtractedFence,
  type ExtractedGutter,
  type ExtractedHvacDuct,
  type ExtractedHvacEquipment,
  type ExtractedHvacPlenum,
  type ExtractedHvacTerminal,
  type ExtractedLevel,
  type ExtractedOpening,
  type ExtractedPlumbingEquipment,
  type ExtractedPlumbingFixture,
  type ExtractedPlumbingManifold,
  type ExtractedPlumbingPipe,
  type ExtractedRoofFeature,
  type ExtractedRoom,
  type ExtractedSectionCut,
  type ExtractedSiteModel,
  type ExtractedSiteSetbacks,
  type ExtractedSkuItem,
  type ExtractedSlab,
  type ExtractedStair,
  type ExtractedStructuralAssembly,
  type ExtractedStructuralBeam,
  type ExtractedStructuralColumn,
  type ExtractedStructuralConnector,
  type ExtractedStructuralFirestop,
  type ExtractedSurfaceEnvelope,
  type ExtractedTradeData,
  PRELIMINARY_DISCLAIMER_TEXT,
  type PaperSizeId,
  type RevisionEntry,
  type RoofFeatureKind,
  type ScalePresetId,
  type SceneNodeLike,
  type SheetDiscipline,
  type UnitSystem,
  type Vec2,
  type Vec3,
  type XzBounds2D,
} from './types'
import { ALL_SCALES, isSleepingRoomName, M2_TO_SQFT, METERS_TO_INCHES, safeFinite } from './units'

type AnyRecord = Record<string, unknown>

function str(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val.trim() || fallback : fallback
}

function num(val: unknown, fallback = 0): number {
  return safeFinite(val, fallback)
}

function bool(val: unknown, fallback = false): boolean {
  return typeof val === 'boolean' ? val : fallback
}

function isVec2Val(v: unknown): v is Vec2 {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === 'number' &&
    Number.isFinite(v[0]) &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[1])
  )
}

function readVec2(val: unknown, fallback: Vec2 = [0, 0]): Vec2 {
  if (isVec2Val(val)) return [val[0], val[1]]
  return fallback
}

function readVec3(val: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (isVec3(val)) return [val[0], val[1], val[2]]
  return fallback
}

function readPath3(val: unknown): Vec3[] {
  if (!Array.isArray(val)) return []
  const out: Vec3[] = []
  for (const pt of val) {
    if (isVec3(pt)) out.push([pt[0], pt[1], pt[2]])
  }
  return out
}

function readPolygon2D(val: unknown): Vec2[] {
  if (!Array.isArray(val)) return []
  const pts: Vec2[] = []
  for (const p of val) {
    if (isVec2Val(p)) pts.push([p[0], p[1]])
  }
  return pts
}

function readSitePolygon2DWithMap(val: unknown): {
  readonly points: Vec2[]
  readonly rawToDedup: readonly number[]
} {
  const raw = Array.isArray(val)
    ? readPolygon2D(val)
    : val && typeof val === 'object' && Array.isArray((val as AnyRecord).points)
      ? readPolygon2D((val as AnyRecord).points)
      : []
  const dedup: Vec2[] = []
  const rawToDedup: number[] = []
  for (const pt of raw) {
    const prev = dedup[dedup.length - 1]
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) {
      dedup.push(pt)
    }
    rawToDedup.push(dedup.length - 1)
  }
  while (dedup.length >= 2) {
    const first = dedup[0]!
    const last = dedup[dedup.length - 1]!
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) {
      const removedIdx = dedup.length - 1
      dedup.pop()
      for (let i = 0; i < rawToDedup.length; i++) {
        if (rawToDedup[i] === removedIdx) rawToDedup[i] = 0
      }
    } else {
      break
    }
  }
  return { points: dedup, rawToDedup }
}

function isConvexPolygonXZ(poly: readonly Vec2[]): boolean {
  const n = poly.length
  if (n < 3) return false
  let sign = 0
  for (let i = 0; i < n; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % n]!
    const c = poly[(i + 2) % n]!
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (Math.abs(cross) > 1e-6) {
      const s = cross > 0 ? 1 : -1
      if (sign === 0) sign = s
      else if (s !== sign) return false
    }
  }
  return sign !== 0
}

function pointToSegmentDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const lenSq = dx * dx + dz * dz
  if (lenSq < 1e-10) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq))
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

function segmentToSegmentDist2D(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): number {
  // Check intersection first
  const rX = a2[0] - a1[0]
  const rZ = a2[1] - a1[1]
  const sX = b2[0] - b1[0]
  const sZ = b2[1] - b1[1]
  const denom = rX * sZ - rZ * sX
  if (Math.abs(denom) > 1e-9) {
    const qpX = b1[0] - a1[0]
    const qpZ = b1[1] - a1[1]
    const t = (qpX * sZ - qpZ * sX) / denom
    const u = (qpX * rZ - qpZ * rX) / denom
    if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) return 0
  }
  return Math.min(
    pointToSegmentDist2D(a1[0], a1[1], b1[0], b1[1], b2[0], b2[1]),
    pointToSegmentDist2D(a2[0], a2[1], b1[0], b1[1], b2[0], b2[1]),
    pointToSegmentDist2D(b1[0], b1[1], a1[0], a1[1], a2[0], a2[1]),
    pointToSegmentDist2D(b2[0], b2[1], a1[0], a1[1], a2[0], a2[1]),
  )
}

function signedArea2XZ(poly: readonly Vec2[]): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i]!
    const p2 = poly[(i + 1) % poly.length]!
    a += p1[0] * p2[1] - p2[0] * p1[1]
  }
  return a
}

/**
 * Sutherland-Hodgman clip of polygon `poly` against the half-plane `(P - origin) · normal >= dist`.
 */
function clipPolygonHalfPlane(
  poly: readonly Vec2[],
  origin: Vec2,
  nx: number,
  nz: number,
  dist: number,
): Vec2[] {
  if (poly.length < 3) return []
  const evalFn = (p: Vec2): number => (p[0] - origin[0]) * nx + (p[1] - origin[1]) * nz - dist
  const out: Vec2[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    const da = evalFn(a)
    const db = evalFn(b)
    const inA = da >= -1e-6
    const inB = db >= -1e-6
    if (inA && inB) {
      out.push(b)
    } else if (inA && !inB) {
      const denom = da - db
      if (Math.abs(denom) > 1e-9) {
        const t = da / denom
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
    } else if (!inA && inB) {
      const denom = da - db
      if (Math.abs(denom) > 1e-9) {
        const t = da / denom
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
      out.push(b)
    }
  }
  return out
}

type ParcelEdgeInfo = {
  readonly index: number
  readonly a: Vec2
  readonly b: Vec2
  readonly inNx: number
  readonly inNz: number
  readonly sideRole: 'front' | 'rear' | 'left' | 'right'
  readonly setbackM: number
}

function classifyParcelEdges(
  polygon: readonly Vec2[],
  rawFrontEdge: unknown,
  setbacks: ExtractedSiteSetbacks | null,
): { readonly frontEdgeIndex: number; readonly edges: readonly ParcelEdgeInfo[] } {
  const n = polygon.length
  if (n < 3) return { frontEdgeIndex: 0, edges: [] }
  const sign = signedArea2XZ(polygon) >= 0 ? 1 : -1

  const rawNormals: Array<{ a: Vec2; b: Vec2; inNx: number; inNz: number; outNx: number; outNz: number; len: number }> = []
  for (let i = 0; i < n; i++) {
    const a = polygon[i]!
    const b = polygon[(i + 1) % n]!
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 1e-5) {
      rawNormals.push({ a, b, inNx: 0, inNz: 0, outNx: 0, outNz: 0, len: 0 })
      continue
    }
    // When signedArea2 > 0, inward normal is (-dz/len, dx/len); outward is (dz/len, -dx/len)
    const inNx = (sign * -dz) / len
    const inNz = (sign * dx) / len
    rawNormals.push({ a, b, inNx, inNz, outNx: -inNx, outNz: -inNz, len })
  }

  let frontEdgeIndex =
    typeof rawFrontEdge === 'number' &&
    Number.isInteger(rawFrontEdge) &&
    rawFrontEdge >= 0 &&
    rawFrontEdge < n &&
    rawNormals[rawFrontEdge]!.len >= 1e-5
      ? rawFrontEdge
      : -1
  if (frontEdgeIndex < 0) {
    // Default front edge: most south-facing (+Z outward normal) per Pascal north-up (-Z = North) convention
    let bestScore = -Infinity
    for (let i = 0; i < n; i++) {
      if (rawNormals[i]!.len < 1e-5) continue
      const score = rawNormals[i]!.outNz
      if (score > bestScore) {
        bestScore = score
        frontEdgeIndex = i
      }
    }
    if (frontEdgeIndex < 0) frontEdgeIndex = 0
  }

  const frontOut = rawNormals[frontEdgeIndex]!
  const edges: ParcelEdgeInfo[] = []
  for (let i = 0; i < rawNormals.length; i++) {
    const e = rawNormals[i]!
    if (e.len < 1e-5) continue
    const dot = e.outNx * frontOut.outNx + e.outNz * frontOut.outNz
    let sideRole: 'front' | 'rear' | 'left' | 'right'
    if (i === frontEdgeIndex || dot > 0.72) {
      sideRole = 'front'
    } else if (dot < -0.72) {
      sideRole = 'rear'
    } else {
      // Facing from street toward lot (-frontOut), right-hand vector in Y-up XZ (+X right, +Z down) is (+frontOut.outNz, -frontOut.outNx)
      const rightDot = frontOut.outNz * e.outNx - frontOut.outNx * e.outNz
      sideRole = rightDot >= 0 ? 'right' : 'left'
    }
    const setbackM = setbacks
      ? sideRole === 'front'
        ? setbacks.front
        : sideRole === 'rear'
          ? setbacks.rear
          : sideRole === 'left'
            ? setbacks.left
            : setbacks.right
      : 0
    edges.push({
      index: i,
      a: e.a,
      b: e.b,
      inNx: e.inNx,
      inNz: e.inNz,
      sideRole,
      setbackM: Math.max(0, setbackM),
    })
  }

  return { frontEdgeIndex, edges }
}

function readSiteSetbacks(siteNode: AnyRecord): ExtractedSiteSetbacks | null {
  const meta = (siteNode.metadata as AnyRecord | undefined) ?? undefined
  const raw =
    siteNode.setbacks && typeof siteNode.setbacks === 'object'
      ? (siteNode.setbacks as AnyRecord)
      : meta?.setbacks && typeof meta.setbacks === 'object'
        ? (meta.setbacks as AnyRecord)
        : null
  if (!raw) return null
  const front = safeFinite(raw.front, -1)
  const rear = safeFinite(raw.rear, -1)
  const side = safeFinite(raw.side, -1)
  const rawLeft = safeFinite(raw.left, -1)
  const rawRight = safeFinite(raw.right, -1)
  if (front < 0 && rear < 0 && side < 0 && rawLeft < 0 && rawRight < 0) return null
  const inferredSide =
    side >= 0
      ? side
      : rawLeft >= 0 && rawRight >= 0
        ? Math.min(rawLeft, rawRight)
        : rawLeft >= 0
          ? rawLeft
          : rawRight >= 0
            ? rawRight
            : 1.524
  const safeSide = Math.max(0, inferredSide)
  const left = rawLeft >= 0 ? rawLeft : safeSide
  const right = rawRight >= 0 ? rawRight : safeSide
  const streetSide =
    typeof raw.streetSide === 'number' && Number.isFinite(raw.streetSide) && raw.streetSide >= 0
      ? raw.streetSide
      : undefined
  return {
    front: Math.max(0, front >= 0 ? front : 0),
    rear: Math.max(0, rear >= 0 ? rear : 0),
    side: safeSide,
    left,
    right,
    ...(streetSide !== undefined ? { streetSide } : {}),
    ...(str(siteNode.setbacksSource) || str(meta?.setbacksSource)
      ? { source: str(siteNode.setbacksSource) || str(meta?.setbacksSource) }
      : {}),
  }
}

function isNodeAncestorHidden(
  nodes: Readonly<Record<string, SceneNodeLike>>,
  raw: SceneNodeLike,
): boolean {
  let cur: SceneNodeLike | undefined = raw
  let depth = 0
  const seen = new Set<string>()
  while (cur && depth < 12) {
    if (cur.visible === false) return true
    const pid: string = typeof cur.parentId === 'string' ? cur.parentId : ''
    if (!pid || seen.has(pid)) break
    seen.add(pid)
    cur = nodes[pid]
    depth++
  }
  return false
}

const OUTDOOR_ROOM_RE =
  /\b(porch|patio|deck|balcony|lanai|veranda|terrace|courtyard|pool|yard|lawn|driveway|exterior|pergola|loggia|carport)\b/i
const UNCONDITIONED_ROOM_RE = /\b(garage|attic|crawl|shed|carport|porch|patio|deck|balcony|lanai|exterior)\b/i

function readNodeBaseElevation(node: AnyRecord | undefined): number | null {
  if (!node) return null
  if (typeof node.baseElevation === 'number' && Number.isFinite(node.baseElevation)) {
    return node.baseElevation
  }
  if (typeof node.elevation === 'number' && Number.isFinite(node.elevation)) {
    return node.elevation
  }
  return null
}

function resolveLevelBaseElevation(
  nodes: Readonly<Record<string, SceneNodeLike>>,
  levelId: string,
  orderedLevelIds: readonly string[],
  levelHeights: ReadonlyMap<string, number>,
): number {
  const node = nodes[levelId] as AnyRecord | undefined
  const buildingKey = typeof node?.parentId === 'string' && node.parentId.length > 0 ? node.parentId : '__default_building__'
  // Scope vertical story stacking strictly to non-skipped sibling levels within the SAME building
  // so detached ADUs / accessory buildings remain at grade (`0'-0"`) rather than floating above Main 1F.
  const siblingLevelIds = orderedLevelIds.filter((lid) => {
    const ln = nodes[lid] as AnyRecord | undefined
    const bk = typeof ln?.parentId === 'string' && ln.parentId.length > 0 ? ln.parentId : '__default_building__'
    return bk === buildingKey
  })
  const idx = siblingLevelIds.indexOf(levelId)
  const rawBase = readNodeBaseElevation(node)

  // Ground/lowest level of this building: honor explicit baseElevation or elevation (e.g., -2.6m basement or +2.4m stilts)
  if (idx <= 0) {
    return rawBase ?? 0
  }

  // Inductively resolve each preceding story's elevation (`DOC-B6`):
  // if story `i` has an explicit `baseElevation` above the stacked floor below, story `i+1` stacks from `resolved[i] + height[i]`.
  let prevResolvedY = readNodeBaseElevation(nodes[siblingLevelIds[0]!] as AnyRecord | undefined) ?? 0
  for (let i = 1; i <= idx; i++) {
    const prevId = siblingLevelIds[i - 1]!
    const prevNode = nodes[prevId] as AnyRecord | undefined
    const explicitStoryH =
      typeof prevNode?.height === 'number' && Number.isFinite(prevNode.height) && prevNode.height > 0.5
        ? prevNode.height
        : 0
    const wallH = levelHeights.get(prevId) ?? 2.74
    const stackedY = prevResolvedY + Math.max(explicitStoryH, wallH)
    const curRawBase = readNodeBaseElevation(nodes[siblingLevelIds[i]!] as AnyRecord | undefined)
    prevResolvedY = curRawBase !== null && curRawBase > stackedY - 0.5 ? curRawBase : stackedY
  }

  return prevResolvedY
}

/**
 * Read `docs:sheet-set` node (if present) and merge with optional runtime config overrides.
 */
export function resolveDocumentConfig(
  nodes: Readonly<Record<string, SceneNodeLike>>,
  overrides?: DocumentSetConfigOverrides,
): DocumentSetConfig {
  const sheetSetNode = Object.values(nodes).find(
    (n) => n && n.type === 'docs:sheet-set' && n.visible !== false,
  ) as AnyRecord | undefined

  const buildingNode = Object.values(nodes).find((n) => n && n.type === 'building') as
    | AnyRecord
    | undefined
  const siteNode = Object.values(nodes).find((n) => n && n.type === 'site') as AnyRecord | undefined

  const inferredName =
    str(sheetSetNode?.projectName) ||
    str(buildingNode?.name) ||
    str(siteNode?.name) ||
    DEFAULT_DOCUMENT_CONFIG.projectName

  const rawSheets = (sheetSetNode?.sheets as AnyRecord | undefined) ?? {}
  const mergedSheets = {
    ...DEFAULT_SHEET_VISIBILITY,
    ...(typeof rawSheets.cover === 'boolean' ? { cover: rawSheets.cover } : {}),
    ...(typeof rawSheets.sitePlan === 'boolean' ? { sitePlan: rawSheets.sitePlan } : {}),
    ...(typeof rawSheets.floorPlans === 'boolean' ? { floorPlans: rawSheets.floorPlans } : {}),
    ...(typeof rawSheets.reflectedCeilingPlans === 'boolean'
      ? { reflectedCeilingPlans: rawSheets.reflectedCeilingPlans }
      : {}),
    ...(typeof rawSheets.roofPlan === 'boolean' ? { roofPlan: rawSheets.roofPlan } : {}),
    ...(typeof rawSheets.elevations === 'boolean' ? { elevations: rawSheets.elevations } : {}),
    ...(typeof rawSheets.sections === 'boolean' ? { sections: rawSheets.sections } : {}),
    ...(typeof rawSheets.schedules === 'boolean' ? { schedules: rawSheets.schedules } : {}),
    ...(typeof rawSheets.interiorElevations === 'boolean'
      ? { interiorElevations: rawSheets.interiorElevations }
      : {}),
    ...(typeof rawSheets.paintMap === 'boolean' ? { paintMap: rawSheets.paintMap } : {}),
    ...(typeof rawSheets.foundationPlan === 'boolean' ? { foundationPlan: rawSheets.foundationPlan } : {}),
    ...(typeof rawSheets.structural === 'boolean' ? { structural: rawSheets.structural } : {}),
    ...(typeof rawSheets.mechanical === 'boolean' ? { mechanical: rawSheets.mechanical } : {}),
    ...(typeof rawSheets.plumbing === 'boolean' ? { plumbing: rawSheets.plumbing } : {}),
    ...(typeof rawSheets.electrical === 'boolean' ? { electrical: rawSheets.electrical } : {}),
    ...(typeof rawSheets.furnishingsUnderlay === 'boolean'
      ? { furnishingsUnderlay: rawSheets.furnishingsUnderlay }
      : {}),
    ...(overrides?.sheets ?? {}),
  }

  const rawRevs = Array.isArray(sheetSetNode?.revisions) ? sheetSetNode.revisions : null
  const revisions: RevisionEntry[] =
    overrides?.revisions !== undefined
      ? [...overrides.revisions]
      : rawRevs && rawRevs.length > 0
        ? rawRevs
            .filter((r): r is AnyRecord => Boolean(r && typeof r === 'object'))
            .map((r, idx) => ({
              rev: str(r.rev, String(idx)),
              date: str(r.date, DEFAULT_DOCUMENT_CONFIG.issueDate),
              description: str(r.description, 'Preliminary Issue'),
              by: str(r.by, 'PASCAL'),
            }))
        : [...DEFAULT_DOCUMENT_CONFIG.revisions]

  const unitSystem = (overrides?.unitSystem ??
    (sheetSetNode?.unitSystem === 'metric' ? 'metric' : 'imperial')) as UnitSystem
  const validPapers: readonly PaperSizeId[] = ['ARCH_D', 'ARCH_C', 'ANSI_B', 'ISO_A1', 'ISO_A3']
  const rawPaper = overrides?.paperSize ?? (sheetSetNode?.paperSize as PaperSizeId | undefined)
  const paperSize: PaperSizeId =
    rawPaper && validPapers.includes(rawPaper)
      ? rawPaper
      : unitSystem === 'metric'
        ? 'ISO_A1'
        : 'ARCH_D'

  const rawScale = overrides?.scalePreset ?? (typeof sheetSetNode?.scalePreset === 'string' ? sheetSetNode.scalePreset : 'auto')
  const validScaleIds = new Set<string>(['auto', ...ALL_SCALES.map((s) => s.id)])
  const scalePreset: ScalePresetId = validScaleIds.has(rawScale) ? (rawScale as ScalePresetId) : 'auto'

  const siteParcel = (siteNode?.parcel as AnyRecord | undefined) ?? undefined
  const siteMeta = (siteNode?.metadata as AnyRecord | undefined) ?? undefined
  const siteApn = str(siteParcel?.apn) || str(siteMeta?.apn)
  const siteNorthDeg =
    typeof siteNode?.northRotation === 'number' && Number.isFinite(siteNode.northRotation)
      ? (siteNode.northRotation * 180) / Math.PI
      : null

  return {
    projectName: overrides?.projectName ?? inferredName,
    projectNumber: overrides?.projectNumber ?? str(sheetSetNode?.projectNumber, DEFAULT_DOCUMENT_CONFIG.projectNumber),
    projectAddress:
      overrides?.projectAddress ?? str(sheetSetNode?.projectAddress, DEFAULT_DOCUMENT_CONFIG.projectAddress),
    parcelApn:
      overrides?.parcelApn ??
      (str(sheetSetNode?.parcelApn) || siteApn || DEFAULT_DOCUMENT_CONFIG.parcelApn),
    ownerName: overrides?.ownerName ?? str(sheetSetNode?.ownerName, DEFAULT_DOCUMENT_CONFIG.ownerName),
    designerName: overrides?.designerName ?? str(sheetSetNode?.designerName, DEFAULT_DOCUMENT_CONFIG.designerName),
    codeCycle: overrides?.codeCycle ?? str(sheetSetNode?.codeCycle, DEFAULT_DOCUMENT_CONFIG.codeCycle),
    occupancyGroup:
      overrides?.occupancyGroup ?? str(sheetSetNode?.occupancyGroup, DEFAULT_DOCUMENT_CONFIG.occupancyGroup),
    constructionType:
      overrides?.constructionType ??
      str(sheetSetNode?.constructionType, DEFAULT_DOCUMENT_CONFIG.constructionType),
    unitSystem,
    paperSize,
    scalePreset,
    northAngleDeg:
      overrides?.northAngleDeg ??
      (typeof sheetSetNode?.northAngleDeg === 'number' && Number.isFinite(sheetSetNode.northAngleDeg)
        ? sheetSetNode.northAngleDeg
        : siteNorthDeg ?? 0),
    issueDate: overrides?.issueDate ?? str(sheetSetNode?.issueDate, DEFAULT_DOCUMENT_CONFIG.issueDate),
    disclaimerText: PRELIMINARY_DISCLAIMER_TEXT,
    sheets: mergedSheets,
    revisions,
  }
}

function classifyWallExterior(wall: CanonicalWall, rawWall: AnyRecord | undefined, rooms: readonly ExtractedRoom[]): boolean {
  if (rawWall) {
    if (rawWall.frontSide === 'exterior' || rawWall.backSide === 'exterior') return true
    if (rawWall.frontSide === 'interior' && rawWall.backSide === 'interior') return false
  }
  // Probe 0.35m on both sides of wall midpoint against indoor room polygons
  const mx = (wall.start[0] + wall.end[0]) / 2
  const mz = (wall.start[1] + wall.end[1]) / 2
  const pA: Vec2 = [mx + wall.nx * 0.35, mz + wall.nz * 0.35]
  const pB: Vec2 = [mx - wall.nx * 0.35, mz - wall.nz * 0.35]
  const indoorRooms = rooms.filter((r) => !r.isOutdoor && r.polygon.length >= 3)
  if (indoorRooms.length === 0) return true
  const inA = indoorRooms.some((r) => pointInPolygon2D(pA[0], pA[1], r.polygon))
  const inB = indoorRooms.some((r) => pointInPolygon2D(pB[0], pB[1], r.polygon))
  return !(inA && inB)
}

function matchRoomCandidates(
  wall: CanonicalWall,
  cx: number,
  cz: number,
  candidates: readonly ExtractedRoom[],
): ExtractedRoom | null {
  if (candidates.length === 0) return null
  const offsets = [0.4, -0.4, 0.85, -0.85]
  for (const off of offsets) {
    const pt: Vec2 = [cx + wall.nx * off, cz + wall.nz * off]
    for (const r of candidates) {
      if (r.polygon.length >= 3 && pointInPolygon2D(pt[0], pt[1], r.polygon)) {
        return r
      }
    }
  }
  // Nearest room centroid fallback
  let best: ExtractedRoom | null = null
  let bestDist = Infinity
  for (const r of candidates) {
    const d = Math.hypot(r.centroid[0] - cx, r.centroid[1] - cz)
    if (d < bestDist) {
      bestDist = d
      best = r
    }
  }
  return bestDist < 8 ? best : null
}

function findRoomForOpening(
  wall: CanonicalWall,
  cx: number,
  cz: number,
  rooms: readonly ExtractedRoom[],
): ExtractedRoom | null {
  // Match indoor habitable rooms first so adjacent outdoor Porch/Balcony/Patio/Deck zones never steal bedroom egress windows (`DOC-B4`)
  const indoorRooms = rooms.filter((r) => !r.isOutdoor)
  const indoorMatch = matchRoomCandidates(wall, cx, cz, indoorRooms)
  if (indoorMatch) return indoorMatch
  const outdoorRooms = rooms.filter((r) => r.isOutdoor)
  return matchRoomCandidates(wall, cx, cz, outdoorRooms)
}

/**
 * Evaluate IRC R310.1 emergency escape and rescue opening (bedroom exterior egress window):
 * - Must open directly to the exterior (`isExterior === true`)
 * - Net clear opening >= 5.7 sq ft (5.0 sq ft on grade floor)
 * - Min width >= 20 in, Min height >= 24 in
 * - Max sill height <= 44 in above finished floor
 */
function checkWindowEgress(params: {
  readonly roomName: string
  readonly widthM: number
  readonly heightM: number
  readonly sillM: number
  readonly windowType: string
  readonly isExterior: boolean
  readonly isGroundLevel: boolean
}): { readonly compliant: boolean | null; readonly reason: string } {
  if (!isSleepingRoomName(params.roomName)) {
    return { compliant: null, reason: 'Non-sleeping room' }
  }
  if (!params.isExterior) {
    return { compliant: false, reason: 'IRC R310.1: interior window (must open to exterior)' }
  }
  const wIn = params.widthM * METERS_TO_INCHES
  const hIn = params.heightM * METERS_TO_INCHES
  const sillIn = params.sillM * METERS_TO_INCHES
  const isFixed = /fixed|picture|clerestory|transom/i.test(params.windowType)
  if (isFixed) {
    return { compliant: false, reason: 'Fixed sash (non-operable)' }
  }
  const isSlider = /sliding|slider|gliding/i.test(params.windowType)
  // Match hung windows specifically without catching "single-slider" or "double-casement" (`R2-BUG-02`)
  const isHung = /\b(?:(?:double|single)[\s-]*hung|hung)\b/i.test(params.windowType)
  const isAwning = /awning|hopper/i.test(params.windowType)

  // Clear operable dimensions by sash hardware geometry (`BUG-01`)
  const clearWIn = isSlider ? wIn * 0.45 : wIn * 0.88
  const clearHIn = isHung ? hIn * 0.45 : isAwning ? hIn * 0.35 : hIn * 0.88
  const openFactor = isAwning ? 0.32 : isSlider || isHung ? 0.45 : 0.82
  const clearAreaSqFt = params.widthM * params.heightM * M2_TO_SQFT * openFactor
  const minArea = params.isGroundLevel ? 5.0 : 5.7

  const issues: string[] = []
  if (sillIn > 44.1) issues.push(`sill ${Math.round(sillIn)}" > 44"`)
  if (clearAreaSqFt < minArea - 0.05) issues.push(`clear ${clearAreaSqFt.toFixed(1)} SF < ${minArea} SF`)
  if (clearWIn < 19.8) issues.push(`clear W ${Math.round(clearWIn)}" < 20"`)
  if (clearHIn < 23.8) issues.push(`clear H ${Math.round(clearHIn)}" < 24"`)

  if (issues.length === 0) {
    return { compliant: true, reason: `IRC R310.1 OK (${clearAreaSqFt.toFixed(1)} SF clear)` }
  }
  return { compliant: false, reason: `IRC R310.1: ${issues.join(', ')}` }
}

function extractTradeData(nodes: Readonly<Record<string, SceneNodeLike>>): {
  readonly trades: ExtractedTradeData
  readonly detectedPlugins: string[]
} {
  const beams: ExtractedStructuralBeam[] = []
  const strCols: ExtractedStructuralColumn[] = []
  const connectors: ExtractedStructuralConnector[] = []
  const firestops: ExtractedStructuralFirestop[] = []

  const ducts: ExtractedHvacDuct[] = []
  const hvacEq: ExtractedHvacEquipment[] = []
  const terminals: ExtractedHvacTerminal[] = []
  const plenums: ExtractedHvacPlenum[] = []

  const pipes: ExtractedPlumbingPipe[] = []
  const fixtures: ExtractedPlumbingFixture[] = []
  const plumbEq: ExtractedPlumbingEquipment[] = []
  const manifolds: ExtractedPlumbingManifold[] = []

  const panels: ExtractedElectricalPanel[] = []
  const devices: ExtractedElectricalDevice[] = []
  const runs: ExtractedElectricalRun[] = []
  const transformers: ExtractedElectricalTransformer[] = []

  let surfaceNodeCount = 0
  let envelope: ExtractedSurfaceEnvelope | null = null
  const counterSlabs: ExtractedCounterSlab[] = []
  const roomOverrides: Record<
    string,
    {
      floor?: string
      floorIsPrimary?: boolean
      wall?: string
      wallIsDecorative?: boolean
      ceiling?: string
      ceilingIsDedicated?: boolean
      insulation?: string
    }
  > = Object.create(null)

  const skus: ExtractedSkuItem[] = []
  const pluginSet = new Set<string>()

  let hasStructuralAssembly = false
  let studSize = '2x6'
  let studSpacing = '16" OC'
  let floorSystem = 'tji-ijoist'
  let joistDepthIn = 11.875
  let foundationSystem = 'auto'
  let hasExplicitFoundation = false
  let frostDepthIn = 36
  let soilBearingPsf = 1500
  let seismicCategory = 'C'
  let foundationConfig: Readonly<Record<string, unknown>> | undefined
  let foundationAsmElev = Infinity

  // Pre-compute lowest walled level elevation so upper-story assemblies never hijack S1.00 foundation extraction
  const walledLevelIds = new Set<string>()
  for (const raw of Object.values(nodes)) {
    if (raw && raw.type === 'wall' && raw.visible !== false) {
      const lid = resolveNodeLevelId(nodes, raw)
      if (lid) walledLevelIds.add(lid)
    }
  }
  let lowestWalledElev = Infinity
  for (const lid of walledLevelIds) {
    const ln = nodes[lid] as AnyRecord | undefined
    if (ln) {
      const e = num(ln.elevation, num(ln.level, 0))
      if (e < lowestWalledElev) lowestWalledElev = e
    }
  }

  for (const raw of Object.values(nodes)) {
    if (!raw || typeof raw !== 'object' || raw.visible === false) continue
    const n = raw as AnyRecord
    const type = typeof n.type === 'string' ? n.type : ''
    const levelId = resolveNodeLevelId(nodes, raw)

    if (type.startsWith('structural:')) {
      pluginSet.add('structural')
      if (type === 'structural:assembly') {
        hasStructuralAssembly = true
        studSize = str(n.studSize, studSize)
        const sp = num(n.studSpacingIn, 16)
        if (sp > 0) studSpacing = `${sp}" OC`
        const jd = num(n.joistDepthIn, joistDepthIn)
        if (jd > 0) joistDepthIn = jd
        const lvlNode = levelId ? (nodes[levelId] as AnyRecord | undefined) : undefined
        const asmElev = lvlNode ? num(lvlNode.elevation, num(lvlNode.level, 0)) : 0
        const rawFdnSys = str(n.foundationSystem, '')
        const asmHasExplicitFdn =
          (rawFdnSys.length > 0 && rawFdnSys !== 'auto') ||
          (n.foundationConfig !== undefined &&
            n.foundationConfig !== null &&
            typeof n.foundationConfig === 'object' &&
            !Array.isArray(n.foundationConfig))
        // Anchor foundation & ground-level floorSystem strictly to the lowest walled level (never let 2F hijack S1.00)
        const isGroundOrLowest = !Number.isFinite(lowestWalledElev) || asmElev <= lowestWalledElev + 0.05
        const shouldTakeFoundation =
          isGroundOrLowest &&
          ((asmHasExplicitFdn && !hasExplicitFoundation) ||
            (asmHasExplicitFdn === hasExplicitFoundation && asmElev <= foundationAsmElev))
        if (shouldTakeFoundation) {
          foundationAsmElev = asmElev
          floorSystem = str(n.floorSystem, 'tji-ijoist')
          foundationSystem = rawFdnSys || 'auto'
          foundationConfig =
            n.foundationConfig &&
            typeof n.foundationConfig === 'object' &&
            !Array.isArray(n.foundationConfig)
              ? (n.foundationConfig as Readonly<Record<string, unknown>>)
              : undefined
          hasExplicitFoundation = asmHasExplicitFdn
          const dp = n.designParams as AnyRecord | undefined
          frostDepthIn = dp && typeof dp === 'object' ? num(dp.frostDepthIn, 36) : 36
          soilBearingPsf = dp && typeof dp === 'object' ? num(dp.soilBearingPsf, 1500) : 1500
          seismicCategory = dp && typeof dp === 'object' ? str(dp.seismicCategory, 'C') : 'C'
        }
      } else if (type === 'structural:beam') {
        const rawStart = readVec2(n.start)
        const rawEnd = readVec2(n.end)
        const hostPos = isVec3(n.position) ? n.position : ([0, 0, 0] as const)
        const start: Vec2 = [rawStart[0] + hostPos[0], rawStart[1] + hostPos[2]]
        const end: Vec2 = [rawEnd[0] + hostPos[0], rawEnd[1] + hostPos[2]]
        beams.push({
          id: raw.id,
          levelId,
          start,
          end,
          elevationY: num(n.elevationY, 2.4) + hostPos[1],
          role: str(n.role, 'girder'),
          beamType: str(n.beamType, 'lvl'),
          designation: str(n.designation, 'LVL Beam'),
          widthIn: num(n.widthIn, 3.5),
          depthIn: num(n.depthIn, 11.875),
          spanM: Math.hypot(end[0] - start[0], end[1] - start[1]),
          jackStudsEachEnd: Math.max(1, Math.round(num(n.jackStudsEachEnd, 2))),
          endReactionLbs: num(n.endReactionLbs, 0),
        })
      } else if (type === 'structural:column') {
        strCols.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          rotation: extractNodeYawRad(n.rotation),
          designation: str(n.designation, '6x6 Post'),
          columnType: str(n.columnType, 'wood-solid'),
          heightM: num(n.heightM, 2.74),
          axialLoadLbs: num(n.axialLoadLbs, 0),
          footingWidthIn: num(n.footingWidthIn, 24),
          footingDepthIn: num(n.footingDepthIn, 12),
          footingRebar: str(n.footingRebar, '(4) #4 EW'),
        })
      } else if (type === 'structural:connector') {
        connectors.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          sku: str(n.sku, 'H2.5A'),
          category: str(n.category, 'connector'),
          quantity: Math.max(1, Math.round(num(n.quantity, 1))),
          fastenerSpec: str(n.fastenerSpec, '8d nails'),
          upliftCapacityLbs: num(n.upliftCapacityLbs, 0),
        })
      } else if (type === 'structural:firestop') {
        const rawStart = readVec2(n.start)
        const rawEnd = readVec2(n.end)
        const hostPos = isVec3(n.position) ? n.position : ([0, 0, 0] as const)
        firestops.push({
          id: raw.id,
          levelId,
          start: [rawStart[0] + hostPos[0], rawStart[1] + hostPos[2]],
          end: [rawEnd[0] + hostPos[0], rawEnd[1] + hostPos[2]],
          elevationY: num(n.elevationY, 2.4) + hostPos[1],
          firestopKind: str(n.firestopKind, 'wall-vertical-10ft'),
          material: str(n.material, '2x-lumber'),
          codeRef: str(n.codeRef, 'IRC R302.11'),
        })
      }
    } else if (type.startsWith('hvac:')) {
      pluginSet.add('hvac')
      if (type === 'hvac:duct-run') {
        const path = readPath3(n.path)
        if (path.length >= 2) {
          ducts.push({
            id: raw.id,
            levelId,
            path,
            system: str(n.system, 'supply-branch'),
            shape: str(n.shape, 'round'),
            material: str(n.material, 'flex-r8'),
            diameterIn: num(n.diameter, 6),
            widthIn: num(n.width, 6),
            heightIn: num(n.height, 6),
            airflowCfm: num(n.airflowCfm, 100),
            insulationR: num(n.insulationR, 8),
          })
        }
      } else if (type === 'hvac:equipment') {
        hvacEq.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          rotation: extractNodeYawRad(n.rotation),
          equipmentKind: str(n.equipmentKind, 'air-handler'),
          roomName: str(n.roomName, 'Mechanical'),
          coolingTons: num(n.coolingTons, 3),
          heatingBtuh: num(n.heatingBtuh, 36000),
          airflowCfm: num(n.airflowCfm, 1200),
          seer2: num(n.seer2, 15.2),
          refrigerant: str(n.refrigerant, 'R-454B'),
        })
      } else if (type === 'hvac:terminal') {
        terminals.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          terminalKind: str(n.terminalKind, 'supply-ceiling-diffuser'),
          roomName: str(n.roomName, 'Room'),
          designCfm: num(n.designCfm, 100),
          neckSizeIn: num(n.neckSizeIn, 6),
        })
      } else if (type === 'hvac:plenum') {
        plenums.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          rotation: extractNodeYawRad(n.rotation),
          plenumKind: str(n.plenumKind, 'supply-plenum'),
          widthIn: num(n.widthIn, 18),
          heightIn: num(n.heightIn, 10),
          depthIn: num(n.depthIn, 24),
          airflowCfm: num(n.airflowCfm, 1200),
          insulationR: num(n.insulationR, 8),
        })
      }
    } else if (type.startsWith('plumbing:')) {
      pluginSet.add('plumbing')
      if (type === 'plumbing:pipe-run') {
        const path = readPath3(n.path)
        if (path.length >= 2) {
          pipes.push({
            id: raw.id,
            levelId,
            path,
            system: str(n.system, 'cold-water'),
            material: str(n.material, 'pex-a'),
            nominalSize: str(n.nominalSize, '1/2"'),
            slopeInPerFt: num(n.slopeInPerFt, 0),
            dfuLoad: num(n.dfuLoad, 0),
          })
        }
      } else if (type === 'plumbing:fixture') {
        fixtures.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          fixtureKind: str(n.fixtureKind, 'lavatory'),
          roomName: str(n.roomName, 'Bathroom'),
          dfu: num(n.dfu, 1),
          wsfuTotal: num(n.wsfuTotal, 1),
          drainSize: str(n.drainSize, '1-1/2"'),
          supplySize: str(n.supplySize, '1/2"'),
        })
      } else if (type === 'plumbing:equipment') {
        plumbEq.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          equipmentKind: str(n.equipmentKind, 'water-heater'),
          roomName: str(n.roomName, 'Utility'),
          capacityGal: num(n.capacityGal, 50),
          watts: num(n.watts, 0),
          gasBtuh: num(n.gasBtuh, 0),
        })
      } else if (type === 'plumbing:manifold') {
        manifolds.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          manifoldKind: str(n.manifoldKind, 'pex-homerun'),
          portCount: Math.round(num(n.portCount, 12)),
          supplyMaterial: str(n.supplyMaterial, 'pex-a'),
        })
      }
    } else if (type.startsWith('electrical:')) {
      pluginSet.add('electrical')
      if (type === 'electrical:panel') {
        panels.push({
          id: raw.id,
          levelId,
          name: str(n.name, 'MDP-1'),
          position: readVec3(n.position),
          rotation: extractNodeYawRad(n.rotation),
          voltageSystem: str(n.voltageSystem, '120/240V-1P'),
          busRatingAmps: num(n.busRatingAmps, 200),
          mainBreakerAmps: num(n.mainBreakerAmps, 200),
          spaces: Math.round(num(n.spaces, 40)),
          nemaRating: str(n.nemaRating, 'NEMA-1'),
        })
      } else if (type === 'electrical:device') {
        devices.push({
          id: raw.id,
          levelId,
          position: readVec3(n.position),
          deviceKind: str(n.deviceKind, 'duplex'),
          panelId: str(n.panelId, ''),
          circuitNumber: Math.max(1, Math.round(num(n.circuitNumber, 1))),
          poles: Math.max(1, Math.round(num(n.poles, 1))),
          breakerAmps: num(n.breakerAmps, 20),
          loadVa: num(n.loadVa, 180),
          gfciProtected: bool(n.gfciProtected, false),
          afciProtected: bool(n.afciProtected, false),
        })
      } else if (type === 'electrical:conduit-run') {
        const path = readPath3(n.path)
        if (path.length >= 2) {
          runs.push({
            id: raw.id,
            levelId,
            path,
            racewayType: str(n.racewayType, 'nm-b'),
            tradeSize: str(n.tradeSize, '3/4"'),
            wireGauge: str(n.wireGauge, '12'),
            circuitNumber: Math.max(1, Math.round(num(n.circuitNumber, 1))),
            panelId: str(n.panelId, ''),
          })
        }
      } else if (type === 'electrical:transformer') {
        transformers.push({
          id: raw.id,
          levelId,
          name: str(n.name, 'TX-1'),
          position: readVec3(n.position),
          rotation: extractNodeYawRad(n.rotation),
          kvaRating: num(n.kvaRating, 75),
          primaryVoltage: num(n.primaryVoltage, 480),
          secondaryVoltage: num(n.secondaryVoltage, 208),
          fedFromPanelId: str(n.fedFromPanelId, ''),
          nemaRating: str(n.nemaRating, 'NEMA-2'),
          widthM: Math.max(0.3, num(n.width, 0.76)),
          depthM: Math.max(0.3, num(n.depth, 0.64)),
          showClearanceZone: bool(n.showClearanceZone, true),
        })
      }
    } else if (type.startsWith('surfaces:')) {
      pluginSet.add('surfaces')
      surfaceNodeCount += 1
      if (type === 'surfaces:assembly' && !envelope) {
        envelope = {
          climateZone: str(n.climateZone, '4A'),
          drywallFinishLevel: Math.round(num(n.drywallFinishLevel, 4)),
          exteriorSheathing: str(n.exteriorSheathing, 'osb-7/16'),
          exteriorSiding: str(n.exteriorSiding, 'fiber-cement-lap'),
          roofMaterial: str(n.roofMaterial, 'asphalt-architectural'),
          wallInsulationKind: str(n.wallInsulationKind, 'fiberglass-batt-r21'),
          atticInsulationKind: str(n.atticInsulationKind, 'blown-cellulose-r49'),
          vaporBarrier: str(n.vaporBarrier, 'kraft-faced'),
          studSize,
          studSpacing,
        }
      } else if (type === 'surfaces:floor-finish') {
        const roomKey = str(n.roomName).toLowerCase()
        if (roomKey) {
          const scopedKey = `${levelId ?? '*'}:${roomKey}`
          const cur = (roomOverrides[scopedKey] ??= {})
          const domain = str(n.jobDomain).toLowerCase()
          const areaKind = str(n.tileAreaKind).toLowerCase()
          const isRoomFloor =
            domain !== 'decking' &&
            domain !== 'ceiling' &&
            (domain !== 'tiling' || !areaKind || areaKind === 'floor' || areaKind === 'shower-floor')
          let fl = ''
          let isShowerFloor = false
          if (domain === 'ceiling') {
            fl = ''
          } else if (domain === 'tiling') {
            if (!areaKind || areaKind === 'floor' || areaKind === 'shower-floor') {
              fl = str(n.tileMaterial)
              isShowerFloor = areaKind === 'shower-floor'
            }
          } else if (domain === 'decking') {
            fl = str(n.deckingKind)
          } else if (domain === 'flooring') {
            fl = str(n.flooringKind)
          } else {
            const fg = str(n.flooringKind)
            if (fg) {
              fl = fg
            } else if (!areaKind || areaKind === 'floor' || areaKind === 'shower-floor') {
              const tileFl = str(n.tileMaterial)
              if (tileFl) {
                fl = tileFl
                isShowerFloor = areaKind === 'shower-floor'
              } else {
                fl = str(n.deckingKind)
              }
            } else {
              fl = str(n.deckingKind)
            }
          }
          if (fl && (!isShowerFloor || !cur.floorIsPrimary)) {
            cur.floor = fl
            if (!isShowerFloor) cur.floorIsPrimary = true
          }
          if (domain === 'ceiling') {
            const clg = str(n.ceilingSystem)
            if (clg) {
              cur.ceiling = clg
              cur.ceilingIsDedicated = true
            }
          } else if (isRoomFloor && n.includeCeilingDrywall !== false && !cur.ceilingIsDedicated) {
            const clg = str(n.ceilingSystem)
            if (clg) cur.ceiling = clg
          }
        }
      } else if (type === 'surfaces:wall-finish') {
        const side = str(n.side).toLowerCase()
        const domain = str(n.jobDomain).toLowerCase()
        const isExteriorCladding =
          side === 'exterior' ||
          domain === 'siding' ||
          domain === 'stone-veneer' ||
          domain === 'sheathing'
        const roomKey = str(n.roomName).toLowerCase()
        if (roomKey && !isExteriorCladding) {
          const scopedKey = `${levelId ?? '*'}:${roomKey}`
          const cur = (roomOverrides[scopedKey] ??= {})
          const ins = str(n.insulationKind)
          if (ins && ins.toLowerCase() !== 'none') {
            cur.insulation = ins
          }
          let wl = ''
          let isDecorative = false
          if (domain === 'tiling') {
            wl = str(n.tileMaterial)
            isDecorative = Boolean(wl)
          } else if (domain === 'plaster') {
            wl = str(n.plasterKind)
            isDecorative = Boolean(wl)
          } else if (domain === 'wall-paneling') {
            wl = str(n.panelingKind)
            isDecorative = Boolean(wl)
          } else if (domain === 'paint') {
            wl = str(n.paintFinish)
            isDecorative = Boolean(wl)
          } else if (domain === 'drywall') {
            wl = str(n.drywallBoard)
            isDecorative = false
          } else {
            const dec =
              str(n.tileMaterial) ||
              str(n.plasterKind) ||
              str(n.panelingKind) ||
              str(n.paintFinish)
            if (dec) {
              wl = dec
              isDecorative = true
            } else {
              wl = str(n.drywallBoard)
              isDecorative = false
            }
          }
          if (wl && (isDecorative || !cur.wallIsDecorative)) {
            cur.wall = wl
            if (isDecorative) cur.wallIsDecorative = true
          }
        }
      } else if (type === 'surfaces:counter-slab') {
        const pos = readVec3(n.position, [0, 0.914, 0])
        const app = str(n.application, 'kitchen-counter').toLowerCase()
        const thkCm = num(n.thicknessCm, 0)
        const thicknessM = Math.max(0.015, Math.min(0.25, thkCm > 0 ? thkCm / 100 : num(n.thicknessM, 0.03)))
        const includeBacksplash = bool(n.includeBacksplash, app === 'kitchen-counter')
        const rawBsIn = num(n.backsplashHeightIn, 0)
        const backsplashHeightM = includeBacksplash
          ? rawBsIn > 0
            ? rawBsIn / METERS_TO_INCHES
            : app === 'kitchen-counter'
              ? 0.4572 // 18" full-height kitchen backsplash
              : 0.1016 // 4" vanity/utility splash
          : 0
        counterSlabs.push({
          id: raw.id,
          levelId,
          name: str(n.name, 'Countertop'),
          roomName: str(n.roomName, app === 'vanity' ? 'Bathroom' : 'Kitchen'),
          application: app,
          slabKind: str(n.slabKind, 'quartz'),
          // Preserve negative world-space Y on basement levels; default to 0.914m only when Y ≈ 0 (`AF-P3-03`)
          position: [pos[0], Math.abs(pos[1]) > 0.05 ? pos[1] : 0.914, pos[2]],
          rotation: extractNodeYawRad(n.rotation),
          lengthM: Math.max(0.3, num(n.lengthM, num(n.widthM, 1.8))),
          depthM: Math.max(0.25, num(n.depthM, app === 'vanity' ? 0.56 : 0.64)),
          thicknessM,
          includeBacksplash,
          backsplashHeightM,
          edgeProfile: str(n.edgeProfile, 'eased'),
          cutoutCount: Math.max(0, Math.round(num(n.cutoutCount, 0))),
        })
      }
    } else if (type === 'catalog:sku-item') {
      pluginSet.add('catalog')
      const meta = n.metadata && typeof n.metadata === 'object' ? (n.metadata as AnyRecord) : null
      const dimsMm = Array.isArray(n.customDimensionsMm)
        ? n.customDimensionsMm
        : Array.isArray(meta?.dimensionsMm)
          ? meta.dimensionsMm
          : null
      const directW = typeof n.widthM === 'number' && Number.isFinite(n.widthM) && n.widthM > 0 ? n.widthM : null
      const directH = typeof n.heightM === 'number' && Number.isFinite(n.heightM) && n.heightM > 0 ? n.heightM : null
      const directD = typeof n.depthM === 'number' && Number.isFinite(n.depthM) && n.depthM > 0 ? n.depthM : null
      skus.push({
        id: raw.id,
        levelId,
        source: 'catalog',
        sku: str(n.sku, raw.id),
        label: str(n.name, str(n.sku, 'Catalog SKU')),
        brand: str(n.customManufacturer) || str(meta?.manufacturer) || 'Manufacturer SKU',
        csiDivision: str(n.customCsiDivision) || str(meta?.csiDivision) || 'Div 08/11',
        roomName: str(n.roomName, 'General'),
        quantity: Math.max(1, Math.round(num(n.quantity, 1))),
        position: readVec3(n.position),
        rotation: extractNodeYawRad(n.rotation),
        // Prefer direct `widthM`/`heightM`/`depthM`, falling back to `dimensionsMm` `[W, H, D]` (`DOC-B5`)
        widthM: directW ?? (dimsMm ? Math.max(0.05, num(dimsMm[0], 700) / 1000) : 0.7),
        heightM: directH ?? (dimsMm ? Math.max(0.05, num(dimsMm[1], 850) / 1000) : 0.85),
        depthM: directD ?? (dimsMm ? Math.max(0.05, num(dimsMm[2], 600) / 1000) : 0.6),
        unitPriceUsd:
          typeof n.unitPriceOverrideUsd === 'number' &&
          Number.isFinite(n.unitPriceOverrideUsd) &&
          n.unitPriceOverrideUsd >= 0
            ? n.unitPriceOverrideUsd
            : null,
      })
    } else if (type === 'furnishings:item' || type === 'furnishings:electronics') {
      pluginSet.add('furnishings')
      skus.push({
        id: raw.id,
        levelId,
        source: 'furnishings',
        sku: str(n.customSku, str(n.itemKind, type)),
        label: str(n.name, str(n.itemKind, 'Furnishing')),
        brand: str(n.customBrand, 'FF&E'),
        csiDivision: type === 'furnishings:electronics' ? 'Div 27 AV' : 'Div 12 FF&E',
        roomName: str(n.roomName, 'Room'),
        quantity: Math.max(1, Math.round(num(n.quantity, 1))),
        position: readVec3(n.position),
        rotation: extractNodeYawRad(n.rotation),
        widthM: Math.max(0.15, num(n.widthM, 0.8)),
        heightM: Math.max(0.15, num(n.heightM, 0.85)),
        depthM: Math.max(0.05, num(n.depthM, 0.6)),
        unitPriceUsd:
          typeof n.unitPriceOverrideUsd === 'number' &&
          Number.isFinite(n.unitPriceOverrideUsd) &&
          n.unitPriceOverrideUsd >= 0
            ? n.unitPriceOverrideUsd
            : null,
      })
    } else if (type === 'furnishings:plant') {
      pluginSet.add('furnishings')
      const canopyDiamM = Math.max(0.24, num(n.canopyRadiusM, 0.45) * 2)
      const isIndoorPotted = str(n.placement).toLowerCase() === 'indoor-potted'
      skus.push({
        id: raw.id,
        levelId,
        source: 'furnishings',
        sku: str(n.customSku, str(n.plantKind, type)),
        label: str(n.name) || str(n.species) || str(n.plantKind, 'Plant'),
        brand: str(n.customBrand, 'Botanical / Landscape'),
        csiDivision: isIndoorPotted ? 'Div 12 FF&E' : 'Div 32 Planting',
        roomName: str(n.roomName) || str(n.zoneName, 'Yard'),
        quantity: Math.max(1, Math.round(num(n.quantity, 1))),
        position: readVec3(n.position),
        rotation: extractNodeYawRad(n.rotation),
        widthM: canopyDiamM,
        heightM: Math.max(0.3, num(n.heightM, canopyDiamM * 1.4)),
        depthM: canopyDiamM,
        unitPriceUsd:
          typeof n.unitPriceOverrideUsd === 'number' &&
          Number.isFinite(n.unitPriceOverrideUsd) &&
          n.unitPriceOverrideUsd >= 0
            ? n.unitPriceOverrideUsd
            : null,
        isPlant: true,
      })
    }
  }

  // Propagate structural stud size/spacing into surface envelope if present
  if (envelope) {
    envelope = { ...envelope, studSize, studSpacing }
  }
  const structuralAssembly: ExtractedStructuralAssembly | null = hasStructuralAssembly
    ? {
        studSize,
        studSpacing,
        floorSystem,
        joistDepthIn,
        foundationSystem,
        hasExplicitFoundation,
        frostDepthIn,
        soilBearingPsf,
        seismicCategory,
        ...(foundationConfig ? { foundationConfig } : {}),
      }
    : null

  return {
    trades: {
      structural: { beams, columns: strCols, connectors, firestops, assembly: structuralAssembly },
      hvac: { ducts, equipment: hvacEq, terminals, plenums },
      plumbing: { pipes, fixtures, equipment: plumbEq, manifolds },
      electrical: { panels, devices, runs, transformers },
      surfaces: { nodeCount: surfaceNodeCount, envelope, roomOverrides, counterSlabs },
      catalogAndFurnishings: skus,
    },
    detectedPlugins: [...pluginSet].sort(),
  }
}

/**
 * Resolve default longitudinal Section A start/end endpoints (`43%` depth), anchoring to the primary
 * walled building level when detached multi-building footprints leave `overallBounds` 43% Z in empty yard space (`DOC-O1`).
 */
export function computeAutoSectionCutLine(
  levels: readonly ExtractedLevel[],
  overallBounds: XzBounds2D,
): { readonly start: Vec2; readonly end: Vec2 } {
  const cutHitsAnyWall = (z: number, minX: number, maxX: number): boolean => {
    for (const lvl of levels) {
      for (const w of lvl.walls) {
        const wMinZ = Math.min(w.start[1], w.end[1])
        const wMaxZ = Math.max(w.start[1], w.end[1])
        const wMinX = Math.min(w.start[0], w.end[0])
        const wMaxX = Math.max(w.start[0], w.end[0])
        if (
          wMaxZ - wMinZ > 0.05 &&
          z >= wMinZ - 1e-4 &&
          z <= wMaxZ + 1e-4 &&
          wMaxX >= minX - 1e-4 &&
          wMinX <= maxX + 1e-4
        ) {
          return true
        }
      }
    }
    return false
  }

  const overallCutZ = overallBounds.minZ + (overallBounds.maxZ - overallBounds.minZ) * 0.43
  const overallPad = Math.max(1.2, (overallBounds.maxX - overallBounds.minX) * 0.1)
  if (cutHitsAnyWall(overallCutZ, overallBounds.minX - overallPad, overallBounds.maxX + overallPad)) {
    return {
      start: [overallBounds.minX - overallPad, overallCutZ],
      end: [overallBounds.maxX + overallPad, overallCutZ],
    }
  }

  const primaryWalled = levels.find((l) => l.walls.length > 0)
  if (primaryWalled) {
    let wMinX = Infinity
    let wMaxX = -Infinity
    let wMinZ = Infinity
    let wMaxZ = -Infinity
    for (const w of primaryWalled.walls) {
      if (w.start[0] < wMinX) wMinX = w.start[0]
      if (w.start[0] > wMaxX) wMaxX = w.start[0]
      if (w.end[0] < wMinX) wMinX = w.end[0]
      if (w.end[0] > wMaxX) wMaxX = w.end[0]
      if (w.start[1] < wMinZ) wMinZ = w.start[1]
      if (w.start[1] > wMaxZ) wMaxZ = w.start[1]
      if (w.end[1] < wMinZ) wMinZ = w.end[1]
      if (w.end[1] > wMaxZ) wMaxZ = w.end[1]
    }
    if (Number.isFinite(wMinX)) {
      const cutZ = wMinZ + (wMaxZ - wMinZ) * 0.43
      const pad = Math.max(1.2, (wMaxX - wMinX) * 0.1)
      return {
        start: [wMinX - pad, cutZ],
        end: [wMaxX + pad, cutZ],
      }
    }
  }

  return {
    start: [overallBounds.minX - overallPad, overallCutZ],
    end: [overallBounds.maxX + overallPad, overallCutZ],
  }
}

/**
 * Select the best visible host level in a scene graph, preferring a visible level that hosts
 * visible walls, zones, or slabs before falling back to the first visible level.
 */
export function selectFallbackVisibleLevelId(
  nodes: Readonly<Record<string, SceneNodeLike>>,
): string | null {
  const visibleLevels: SceneNodeLike[] = []
  const hostedLevelIds = new Set<string>()
  for (const raw of Object.values(nodes)) {
    if (!raw || typeof raw !== 'object' || raw.visible === false) continue
    if (raw.type === 'level') {
      visibleLevels.push(raw)
    } else if (raw.type === 'wall' || raw.type === 'zone' || raw.type === 'slab') {
      const lid = resolveNodeLevelId(nodes, raw)
      if (lid) hostedLevelIds.add(lid)
    }
  }
  if (visibleLevels.length === 0) return null
  const preferred = visibleLevels.find((l) => hostedLevelIds.has(l.id))
  return (preferred ?? visibleLevels[0]!).id
}

function sanitizeSceneRecord(
  nodes: Readonly<Record<string, SceneNodeLike>>,
): Readonly<Record<string, SceneNodeLike>> {
  let hasInvalid = false
  for (const v of Object.values(nodes)) {
    if (!v || typeof v !== 'object') {
      hasInvalid = true
      break
    }
  }
  if (!hasInvalid) return nodes
  const clean: Record<string, SceneNodeLike> = {}
  for (const [k, v] of Object.entries(nodes)) {
    if (v && typeof v === 'object') clean[k] = v
  }
  return clean
}

/**
 * Extract the complete multi-story architectural & coordinated MEP model from a Pascal scene graph.
 */
export function extractBuildingModel(
  rawNodes: Readonly<Record<string, SceneNodeLike>>,
  configOverrides?: DocumentSetConfigOverrides,
): ExtractedBuildingModel {
  const nodes = sanitizeSceneRecord(rawNodes)
  const config = resolveDocumentConfig(nodes, configOverrides)
  const anatomy = compileBuildingAnatomy(nodes)
  const { trades, detectedPlugins } = extractTradeData(nodes)

  // Group multi-building levels by parent building first (so Main 1F/2F stay contiguous before detached ADU, `R2-CON-03`),
  // then sort vertically within each building.
  const rawLevels = Object.values(nodes).filter((n): n is SceneNodeLike =>
    Boolean(n && n.type === 'level' && n.visible !== false),
  )
  const buildingOrder = new Map<string, number>()
  const buildingKeyOf = (n: SceneNodeLike): string =>
    typeof n.parentId === 'string' && n.parentId.length > 0 ? n.parentId : '__default_building__'
  for (const n of Object.values(nodes)) {
    if (n && n.type === 'building' && !buildingOrder.has(n.id)) {
      buildingOrder.set(n.id, buildingOrder.size)
    }
  }
  const orderedLevels = [...rawLevels].sort((a, b) => {
    const ba = buildingKeyOf(a)
    const bb = buildingKeyOf(b)
    if (ba !== bb) {
      const oa = buildingOrder.get(ba) ?? Number.MAX_SAFE_INTEGER
      const ob = buildingOrder.get(bb) ?? Number.MAX_SAFE_INTEGER
      if (oa !== ob) return oa - ob
      return ba.localeCompare(bb)
    }
    return compareLevelsVertically(a, b)
  })

  // Prefer first level with walls as fallback host for unleveled zones/slabs/stairs/columns
  const firstWalledLevel = orderedLevels.find((l) => anatomy.getWalls(l.id).length > 0)
  const fallbackLevelId = firstWalledLevel?.id ?? orderedLevels[0]?.id ?? '__default_level__'
  const heightMap = new Map<string, number>()
  for (const lvl of orderedLevels) {
    heightMap.set(lvl.id, anatomy.getLevelHeightM(lvl.id))
  }

  let doorSeq = 1
  let windowSeq = 1
  const extractedLevels: ExtractedLevel[] = []
  const allRoofSegments: CanonicalRoofSegment[] = []
  const allRoofFeatures: ExtractedRoofFeature[] = []
  const seenRoofIds = new Set<string>()
  let skylightSeq = 1
  let chimneySeq = 1
  let hatchSeq = 1
  let chaseSeq = 1
  let ventSeq = 1
  let rtuSeq = 1

  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let maxRidgeHeightM = 0

  const expandBounds = (x: number, z: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }

  // Pre-index visible scene nodes by (type, levelId) and visible stair-segments by stairId in one O(N) pass (`OPT-01` / `R2-BUG-03` / `R2-BUG-05`)
  const zonesByLevel = new Map<string, SceneNodeLike[]>()
  const slabsByLevel = new Map<string, SceneNodeLike[]>()
  const ceilingsByLevel = new Map<string, SceneNodeLike[]>()
  const stairsByLevel = new Map<string, SceneNodeLike[]>()
  const stairSegsByParent = new Map<string, SceneNodeLike[]>()
  const columnsByLevel = new Map<string, SceneNodeLike[]>()
  const roofFeaturesByLevel = new Map<string, SceneNodeLike[]>()
  const rawFenceNodes: SceneNodeLike[] = []
  const rawGutterNodes: SceneNodeLike[] = []
  const docNodes: SceneNodeLike[] = []

  const addBucket = (map: Map<string, SceneNodeLike[]>, key: string, node: SceneNodeLike): void => {
    const arr = map.get(key)
    if (arr) arr.push(node)
    else map.set(key, [node])
  }

  const ROOF_FEATURE_TYPES = new Set([
    'skylight',
    'roof-skylight',
    'chimney',
    'roof-hatch',
    'roof-chase',
    'box-vent',
    'turbine-vent',
  ])

  for (const raw of Object.values(nodes)) {
    if (!raw || typeof raw !== 'object' || raw.visible === false || isNodeAncestorHidden(nodes, raw)) continue
    const t = raw.type
    if (t === 'docs:section-cut' || t === 'docs:callout-note' || t === 'docs:elevation-marker') {
      docNodes.push(raw)
      continue
    }
    if (t === 'stair-segment') {
      if (typeof raw.parentId === 'string' && raw.parentId.length > 0) {
        addBucket(stairSegsByParent, raw.parentId, raw)
      }
      continue
    }
    if (t === 'fence') {
      rawFenceNodes.push(raw)
      continue
    }
    if (t === 'gutter' || t === 'downspout') {
      rawGutterNodes.push(raw)
      continue
    }
    const isRooftopHvac =
      t === 'hvac:equipment' &&
      ((typeof raw.parentId === 'string' && nodes[raw.parentId]?.type === 'roof-segment') ||
        /\b(rtu|rooftop|roof[-_\s]?curb|roof[-_\s]?exhaust)\b/i.test(str((raw as AnyRecord).equipmentKind)))
    if (ROOF_FEATURE_TYPES.has(t) || isRooftopHvac) {
      const rsegId =
        typeof (raw as AnyRecord).roofSegmentId === 'string' && (raw as AnyRecord).roofSegmentId
          ? ((raw as AnyRecord).roofSegmentId as string)
          : typeof raw.parentId === 'string' && nodes[raw.parentId]?.type === 'roof-segment'
            ? raw.parentId
            : null
      const hostSegNode = rsegId ? nodes[rsegId] : undefined
      const lid =
        (hostSegNode ? resolveNodeLevelId(nodes, hostSegNode) : null) ??
        resolveNodeLevelId(nodes, raw) ??
        fallbackLevelId
      addBucket(roofFeaturesByLevel, lid, raw)
      continue
    }
    if (t !== 'zone' && t !== 'slab' && t !== 'ceiling' && t !== 'stair' && t !== 'column') continue
    const lid = resolveNodeLevelId(nodes, raw) ?? fallbackLevelId
    if (t === 'zone') addBucket(zonesByLevel, lid, raw)
    else if (t === 'slab') addBucket(slabsByLevel, lid, raw)
    else if (t === 'ceiling') addBucket(ceilingsByLevel, lid, raw)
    else if (t === 'stair') addBucket(stairsByLevel, lid, raw)
    else if (t === 'column') addBucket(columnsByLevel, lid, raw)
  }

  // Exclude empty wall-less/slab-less datum levels BEFORE computing `orderedLevelIds` so they never inflate story elevations (`DOC-B6`)
  const nonEmptyOrderedLevels =
    orderedLevels.length > 1
      ? orderedLevels.filter((l) => {
          const walls = anatomy.getWalls(l.id)
          if (walls.length > 0) return true
          const fp = anatomy.getFootprint(l.id)
          const hasZonesOrSlabs =
            fp.roomPolygons.length > 0 ||
            (zonesByLevel.get(l.id)?.length ?? 0) > 0 ||
            (slabsByLevel.get(l.id)?.length ?? 0) > 0
          return hasZonesOrSlabs
        })
      : orderedLevels
  const activeOrderedLevels =
    nonEmptyOrderedLevels.length === 0 && orderedLevels.length > 0
      ? [orderedLevels[0]!]
      : nonEmptyOrderedLevels
  const orderedLevelIds = activeOrderedLevels.map((l) => l.id)

  // Fallback synthetic level if scene has walls without explicit level node
  const levelList: readonly { id: string; name: string; index: number }[] =
    orderedLevels.length > 0
      ? activeOrderedLevels.map((l, i) => ({
          id: l.id,
          name: str((l as AnyRecord).name, `Level ${i + 1}`),
          index: typeof (l as AnyRecord).level === 'number' ? num((l as AnyRecord).level, i) : i,
        }))
      : [{ id: '__default_level__', name: 'Main Floor', index: 0 }]

  const lookupRoomOverride = (levelId: string, roomKey: string) =>
    trades.surfaces.roomOverrides[`${levelId}:${roomKey}`] ?? trades.surfaces.roomOverrides[`*:${roomKey}`]

  for (let i = 0; i < levelList.length; i++) {
    const lvlInfo = levelList[i]!
    const queryLevelId = lvlInfo.id === '__default_level__' ? null : lvlInfo.id
    const walls = anatomy.getWalls(queryLevelId)
    const footprint = anatomy.getFootprint(queryLevelId)
    const heightM = anatomy.getLevelHeightM(queryLevelId)
    const baseElevationM =
      queryLevelId !== null
        ? resolveLevelBaseElevation(nodes, queryLevelId, orderedLevelIds, heightMap)
        : 0

    const explicitZones = zonesByLevel.get(lvlInfo.id) ?? []
    const levelSlabNodes = slabsByLevel.get(lvlInfo.id) ?? []
    const levelCeilingNodes = ceilingsByLevel.get(lvlInfo.id) ?? []
    const levelStairNodes = stairsByLevel.get(lvlInfo.id) ?? []
    const levelColNodes = columnsByLevel.get(lvlInfo.id) ?? []

    // Ceilings (explicit `ceiling` nodes with optional `holes` for stairwells / skylight wells)
    const ceilings: ExtractedCeiling[] = []
    for (const raw of levelCeilingNodes) {
      const cr = raw as AnyRecord
      const poly = readPolygon2D(cr.polygon)
      if (poly.length < 3) continue
      const holes: Vec2[][] = []
      if (Array.isArray(cr.holes)) {
        for (const h of cr.holes) {
          const hp = readPolygon2D(h)
          if (hp.length >= 3) holes.push(hp)
        }
      }
      const clgH =
        typeof cr.height === 'number' && Number.isFinite(cr.height) && cr.height >= 1.2 && cr.height <= 20
          ? cr.height
          : heightM
      const clgName = str(cr.name, 'Gypsum Board Ceiling')
      ceilings.push({
        id: raw.id,
        levelId: lvlInfo.id,
        name: clgName,
        polygon: poly,
        holes,
        heightM: clgH,
        finish: /wood|cedar|plank|oak|tongue/i.test(clgName)
          ? 'Wood Plank'
          : /acoustic|act|tile/i.test(clgName)
            ? 'Acoustic Tile'
            : /concrete|exposed/i.test(clgName)
              ? 'Exposed / Concrete'
              : '5/8" Gypsum Board, Flat',
      })
    }

    const resolveCeilingAt = (cx: number, cz: number): ExtractedCeiling | null => {
      for (const clg of ceilings) {
        if (pointInPolygon2D(cx, cz, clg.polygon)) {
          const inHole = clg.holes.some((h) => pointInPolygon2D(cx, cz, h))
          if (!inHole) return clg
        }
      }
      return null
    }

    // Keep roofShell in level-local Y (`levelBaseY = 0`) so elevations & sections add `lvl.baseElevationM` exactly once
    const roofShell = anatomy.getRoofShell(queryLevelId)
    for (const seg of roofShell.segments) {
      if (!seenRoofIds.has(seg.id)) {
        seenRoofIds.add(seg.id)
        allRoofSegments.push(seg)
      }
      const worldPeak = baseElevationM + seg.peakY
      if (worldPeak > maxRidgeHeightM) maxRidgeHeightM = worldPeak
    }
    if (baseElevationM + heightM > maxRidgeHeightM) {
      maxRidgeHeightM = baseElevationM + heightM
    }

    // Build rooms from explicit zones and merge any unzoned walled room polygons (`OPT-02`)
    const rooms: ExtractedRoom[] = []
    let roomIdx = 1

    const usedRoomNumbers = new Set<string>()
    const nextRoomNumber = (preferred?: string): string => {
      const cleaned = preferred?.trim()
      if (cleaned && !usedRoomNumbers.has(cleaned)) {
        usedRoomNumbers.add(cleaned)
        return cleaned
      }
      let candidate = `${i + 1}${String(roomIdx).padStart(2, '0')}`
      while (usedRoomNumbers.has(candidate)) {
        roomIdx += 1
        candidate = `${i + 1}${String(roomIdx).padStart(2, '0')}`
      }
      usedRoomNumbers.add(candidate)
      return candidate
    }

    for (const zNode of explicitZones) {
      const zr = zNode as AnyRecord
      const poly = readPolygon2D(zr.polygon)
      if (poly.length < 3) continue
      const { areaSqM, centroid } = polygonAreaAndCentroid(poly)
      if (areaSqM < 0.25) continue
      const name = str(zr.name, `Room ${roomIdx}`)
      const key = name.toLowerCase()
      const surfOv = lookupRoomOverride(lvlInfo.id, key)
      const isOutdoor = OUTDOOR_ROOM_RE.test(name)
      const isConditioned = !isOutdoor && !UNCONDITIONED_ROOM_RE.test(name)
      const env = trades.surfaces.envelope
      const matchedClg = resolveCeilingAt(centroid[0], centroid[1])
      rooms.push({
        id: zNode.id,
        levelId: lvlInfo.id,
        name,
        roomNumber: nextRoomNumber(typeof zr.roomNumber === 'string' ? zr.roomNumber : undefined),
        polygon: poly,
        areaM2: areaSqM,
        centroid,
        ceilingHeightM:
          typeof zr.ceilingHeight === 'number' &&
          Number.isFinite(zr.ceilingHeight) &&
          zr.ceilingHeight >= 1.2 &&
          zr.ceilingHeight <= 20
            ? zr.ceilingHeight
            : (matchedClg?.heightM ?? heightM),
        floorFinish: str(zr.floorFinish) || surfOv?.floor || (isOutdoor ? 'Concrete / Decking' : 'Hardwood / Tile'),
        wallFinish:
          str(zr.wallFinish) ||
          surfOv?.wall ||
          (env ? `Gyp Bd GA-214 L${env.drywallFinishLevel}` : '1/2" Gypsum Board, Painted'),
        ceilingFinish: str(zr.ceilingFinish) || surfOv?.ceiling || matchedClg?.finish || '5/8" Gypsum Board, Flat',
        insulationSpec:
          surfOv?.insulation ||
          (isConditioned ? env?.wallInsulationKind ?? 'R-21 Wall / R-49 Attic' : 'Unconditioned'),
        isOutdoor,
        isConditioned,
      })
      roomIdx += 1
    }

    for (const rp of footprint.roomPolygons) {
      if (rp.polygon.length < 3 || rp.areaSqM < 0.25) continue
      // Bidirectional containment + interior sample point check prevents double-counting concave/nested rooms (`R2-BUG-04`)
      const alreadyZoned = rooms.some((existing) => {
        if (existing.polygon.length < 3) return false
        if (pointInPolygon2D(rp.centroid[0], rp.centroid[1], existing.polygon)) return true
        if (pointInPolygon2D(existing.centroid[0], existing.centroid[1], rp.polygon)) return true
        // Check midpoints toward centroid for concave L/U-shaped rooms whose centroid falls outside
        for (let vi = 0; vi < rp.polygon.length; vi++) {
          const pA = rp.polygon[vi]!
          const pB = rp.polygon[(vi + 1) % rp.polygon.length]!
          const mx = (pA[0] + pB[0] + rp.centroid[0]) / 3
          const mz = (pA[1] + pB[1] + rp.centroid[1]) / 3
          if (pointInPolygon2D(mx, mz, rp.polygon) && pointInPolygon2D(mx, mz, existing.polygon)) {
            return true
          }
        }
        return false
      })
      if (alreadyZoned) continue
      const roomNumber = nextRoomNumber()
      const name = rp.name || `Space ${roomIdx}`
      const key = name.toLowerCase()
      const surfOv = lookupRoomOverride(lvlInfo.id, key)
      const isOutdoor = OUTDOOR_ROOM_RE.test(name)
      const isConditioned = !isOutdoor && !UNCONDITIONED_ROOM_RE.test(name)
      const env = trades.surfaces.envelope
      const matchedClg = resolveCeilingAt(rp.centroid[0], rp.centroid[1])
      rooms.push({
        id: rp.id,
        levelId: lvlInfo.id,
        name,
        roomNumber,
        polygon: rp.polygon,
        areaM2: rp.areaSqM,
        centroid: rp.centroid,
        ceilingHeightM: matchedClg?.heightM ?? heightM,
        floorFinish: surfOv?.floor || (isOutdoor ? 'Concrete / Decking' : 'Hardwood / Tile'),
        wallFinish:
          surfOv?.wall || (env ? `Gyp Bd GA-214 L${env.drywallFinishLevel}` : '1/2" Gypsum Board, Painted'),
        ceilingFinish: surfOv?.ceiling || matchedClg?.finish || '5/8" Gypsum Board, Flat',
        insulationSpec:
          surfOv?.insulation ||
          (isConditioned ? env?.wallInsulationKind ?? 'R-21 Wall / R-49 Attic' : 'Unconditioned'),
        isOutdoor,
        isConditioned,
      })
      roomIdx += 1
    }

    // Slabs
    const slabs: ExtractedSlab[] = []
    for (const raw of levelSlabNodes) {
      const sr = raw as AnyRecord
      const poly = readPolygon2D(sr.polygon)
      if (poly.length < 3) continue
      const outdoor = isOutdoorOrUnwalledSlab(raw, walls)
      slabs.push({
        id: raw.id,
        levelId: lvlInfo.id,
        name: str(sr.name, 'Floor Slab'),
        polygon: poly,
        elevationM: num(sr.elevation, 0),
        thicknessM: Math.max(0.05, num(sr.thickness, 0.2)),
        isOutdoor: outdoor,
      })
      if (walls.length === 0 && !outdoor) {
        for (const p of poly) expandBounds(p[0], p[1])
      }
    }

    // Expand bounds by all walls
    for (const w of walls) {
      expandBounds(w.start[0], w.start[1])
      expandBounds(w.end[0], w.end[1])
    }

    // Openings (doors & windows) with sequential NCS marks D1..Dn, W1..Wn
    const doors: ExtractedOpening[] = []
    const windows: ExtractedOpening[] = []
    // Grade-floor 5.0 SF egress exception applies strictly at/near grade, not basements (`BUG-01`)
    const isGroundLevel = Math.abs(baseElevationM) <= 0.6

    for (const wall of walls) {
      const rawWall = nodes[wall.id] as AnyRecord | undefined
      const isExterior = classifyWallExterior(wall, rawWall, rooms)
      for (const op of wall.openings) {
        const rawOp = nodes[op.id] as AnyRecord | undefined
        const room = findRoomForOpening(wall, op.centerX, op.centerZ, rooms)
        const roomId = room?.id ?? null
        const roomName = room?.name ?? 'General'
        if (op.kind === 'door') {
          const doorSub =
            str(rawOp?.doorType) || str(rawOp?.doorCategory) || (op.widthM >= 2.2 ? 'garage-sectional' : 'single-swing')
          const swingSide = rawOp?.side === 'back' ? 'back' : 'front'
          const leafCount = Math.max(1, Math.round(num(rawOp?.leafCount, op.widthM >= 1.5 && op.widthM < 2.2 ? 2 : 1)))
          doors.push({
            ...op,
            mark: `D${doorSeq++}`,
            levelId: lvlInfo.id,
            levelName: lvlInfo.name,
            roomId,
            roomName,
            openingSubType: doorSub,
            swingSide,
            leafCount,
            isExterior,
            columnSplits: 1,
            rowSplits: 1,
            egressCompliant: null,
            egressReason: '',
          })
        } else {
          const winSub = str(rawOp?.windowType) || 'double-hung'
          const colRatios = Array.isArray(rawOp?.columnRatios) ? rawOp.columnRatios.length : 1
          const rowRatios = Array.isArray(rawOp?.rowRatios) ? rawOp.rowRatios.length : 1
          const egress = checkWindowEgress({
            roomName,
            widthM: op.widthM,
            heightM: op.heightM,
            sillM: op.rawSillYM,
            windowType: winSub,
            isExterior,
            isGroundLevel,
          })
          windows.push({
            ...op,
            mark: `W${windowSeq++}`,
            levelId: lvlInfo.id,
            levelName: lvlInfo.name,
            roomId,
            roomName,
            openingSubType: winSub,
            swingSide: 'front',
            leafCount: 1,
            isExterior,
            columnSplits: Math.max(1, Math.min(4, colRatios)),
            rowSplits: Math.max(1, Math.min(4, rowRatios)),
            egressCompliant: egress.compliant,
            egressReason: egress.reason,
          })
        }
      }
    }

    // Stairs (sum visible multi-flight stair-segment step counts via O(1) bucketed `parentId` + `children[]`, `BUG-05` / `R2-BUG-05`)
    const stairs: ExtractedStair[] = []
    for (const raw of levelStairNodes) {
      const sr = raw as AnyRecord
      const pos = readVec3(sr.position)
      const rot = extractNodeYawRad(sr.rotation)
      const segIds = new Set<string>()
      if (Array.isArray(sr.children)) {
        for (const cid of sr.children) {
          if (typeof cid === 'string') segIds.add(cid)
        }
      }
      for (const candidate of stairSegsByParent.get(raw.id) ?? []) {
        segIds.add(candidate.id)
      }
      let segLen = 0
      let segStepsSum = 0
      let segCount = 0
      for (const cid of segIds) {
        const seg = nodes[cid] as AnyRecord | undefined
        if (seg && seg.type === 'stair-segment' && seg.visible !== false) {
          segLen += num(seg.length, 3.2)
          segStepsSum += Math.max(1, Math.round(num(seg.stepCount, 14)))
          segCount += 1
        }
      }
      const totalSteps = segCount > 0 ? segStepsSum : Math.round(num(sr.stepCount, 14))
      stairs.push({
        id: raw.id,
        levelId: lvlInfo.id,
        name: str(sr.name, 'Stair'),
        position: pos,
        rotation: rot,
        widthM: Math.max(0.75, num(sr.width, 1.0)),
        lengthM: Math.max(1.2, segLen || num(sr.length, 3.2)),
        totalRiseM: Math.max(0.5, num(sr.totalRise, heightM)),
        stepCount: Math.max(3, Math.min(60, totalSteps)),
      })
    }

    // Architectural columns (preserving node yaw rotation, `OPT-09`)
    const columns: ExtractedColumn[] = []
    for (const raw of levelColNodes) {
      const cr = raw as AnyRecord
      const r = num(cr.radius, 0.1)
      columns.push({
        id: raw.id,
        levelId: lvlInfo.id,
        name: str(cr.name, 'Column'),
        position: readVec3(cr.position),
        rotation: extractNodeYawRad(cr.rotation),
        widthM: Math.max(0.08, num(cr.width, r * 2)),
        depthM: Math.max(0.08, num(cr.depth, r * 2)),
        heightM: Math.max(0.5, num(cr.height, heightM)),
        crossSection: cr.crossSection === 'round' ? 'round' : 'square',
      })
    }

    // Roof features: skylights, chimneys, mechanical roof hatches/chases/vents, and rooftop HVAC units
    const roofFeatures: ExtractedRoofFeature[] = []
    const canonicalSegById = new Map<string, CanonicalRoofSegment>()
    for (const seg of roofShell.segments) canonicalSegById.set(seg.id, seg)
    const levelRoofFeatureNodes = roofFeaturesByLevel.get(lvlInfo.id) ?? []

    for (const raw of levelRoofFeatureNodes) {
      const fr = raw as AnyRecord
      const t = raw.type
      let kind: RoofFeatureKind
      let mark: string
      let subType: string
      if (t === 'skylight' || t === 'roof-skylight') {
        kind = 'skylight'
        mark = `SK${skylightSeq++}`
        subType = str(fr.skylightType, 'flat')
      } else if (t === 'chimney') {
        kind = 'chimney'
        mark = `CH${chimneySeq++}`
        subType = str(fr.bodyShape, 'square')
      } else if (t === 'roof-hatch') {
        kind = 'roof-hatch'
        mark = `RH${hatchSeq++}`
        subType = str(fr.hatchType, 'access-hatch')
      } else if (t === 'roof-chase') {
        kind = 'roof-chase'
        mark = `MC${chaseSeq++}`
        subType = str(fr.chaseType, 'mechanical-chase')
      } else if (t === 'box-vent' || t === 'turbine-vent') {
        kind = 'roof-vent'
        mark = `RV${ventSeq++}`
        subType = t === 'turbine-vent' ? 'turbine' : str(fr.style, 'cap')
      } else {
        kind = 'rooftop-unit'
        mark = `RTU${rtuSeq++}`
        subType = str(fr.equipmentKind, 'rtu')
      }

      const roofSegmentId =
        typeof fr.roofSegmentId === 'string' && fr.roofSegmentId
          ? fr.roofSegmentId
          : typeof raw.parentId === 'string' && nodes[raw.parentId]?.type === 'roof-segment'
            ? raw.parentId
            : null
      const rawSeg = roofSegmentId ? (nodes[roofSegmentId] as AnyRecord | undefined) : undefined
      const canonicalSeg = roofSegmentId ? canonicalSegById.get(roofSegmentId) : undefined

      const localPos = readVec3(fr.position)
      const localYaw = extractNodeYawRad(fr.rotation)
      let worldX = localPos[0]
      let worldZ = localPos[2]
      let rotationRad = localYaw

      // Walk actual `raw.parentId` transform chain up to level/building/site so roof-parented features
      // get transformed and level-parented RTUs with a `roofSegmentId` hint are never double-offset (`P2-OPT-01`)
      if (typeof raw.parentId === 'string' && nodes[raw.parentId]) {
        let px = localPos[0]
        let pz = localPos[2]
        let yaw = localYaw
        let curParentId: string | undefined = raw.parentId
        let depth = 0
        const seen = new Set<string>([raw.id])
        while (curParentId && depth < 8 && !seen.has(curParentId)) {
          seen.add(curParentId)
          const pNode = nodes[curParentId] as AnyRecord | undefined
          if (!pNode || pNode.type === 'level' || pNode.type === 'building' || pNode.type === 'site') break
          const pPos = readVec3(pNode.position)
          const pYaw = extractNodeYawRad(pNode.rotation)
          const c = Math.cos(pYaw)
          const s = Math.sin(pYaw)
          const nx = pPos[0] + px * c + pz * s
          const nz = pPos[2] - px * s + pz * c
          px = nx
          pz = nz
          yaw += pYaw
          curParentId = typeof pNode.parentId === 'string' ? pNode.parentId : undefined
          depth++
        }
        worldX = px
        worldZ = pz
        rotationRad = yaw
      } else if (rawSeg && rawSeg.type === 'roof-segment') {
        const segPos = readVec3(rawSeg.position)
        const segYaw = extractNodeYawRad(rawSeg.rotation)
        const parentRoof =
          typeof rawSeg.parentId === 'string' && nodes[rawSeg.parentId]?.type === 'roof'
            ? (nodes[rawSeg.parentId] as AnyRecord)
            : undefined
        const roofPos = parentRoof ? readVec3(parentRoof.position) : ([0, 0, 0] as Vec3)
        const roofYaw = parentRoof ? extractNodeYawRad(parentRoof.rotation) : 0
        const cS = Math.cos(segYaw)
        const sS = Math.sin(segYaw)
        const rx = segPos[0] + localPos[0] * cS + localPos[2] * sS
        const rz = segPos[2] - localPos[0] * sS + localPos[2] * cS
        const cR = Math.cos(roofYaw)
        const sR = Math.sin(roofYaw)
        worldX = roofPos[0] + rx * cR + rz * sR
        worldZ = roofPos[2] - rx * sR + rz * cR
        rotationRad = roofYaw + segYaw + localYaw
      }

      // Evaluate roof surface Y at (worldX, worldZ) in level-local coordinates
      let matchedSeg = canonicalSeg
      let surfaceYM: number | null = matchedSeg
        ? evaluateRoofSegmentSurfaceY(matchedSeg, worldX, worldZ, { footprintPadM: 0.45 })
        : null
      if (surfaceYM === null) {
        for (const seg of roofShell.segments) {
          const sy = evaluateRoofSegmentSurfaceY(seg, worldX, worldZ, { footprintPadM: 0.35 })
          if (sy !== null && (surfaceYM === null || sy > surfaceYM)) {
            surfaceYM = sy
            matchedSeg = seg
          }
        }
      }
      const resolvedSurfaceY =
        surfaceYM !== null
          ? surfaceYM
          : matchedSeg
            ? matchedSeg.eaveY
            : localPos[1] > 0.5
              ? localPos[1]
              : heightM

      // Pascal SkylightNode uses `width` (X) & `height` (plan depth along slope Z), while Chimney/Hatch use `width` & `depth`
      const widthM = Math.max(
        0.2,
        num(fr.width, kind === 'skylight' ? 0.9 : kind === 'chimney' ? 0.65 : kind === 'roof-vent' ? 0.4 : 0.9),
      )
      const depthM = Math.max(
        0.2,
        kind === 'skylight'
          ? num(fr.depth, num(fr.height, 1.2))
          : num(fr.depth, kind === 'chimney' ? 0.65 : kind === 'roof-vent' ? 0.4 : 0.9),
      )
      const curbHeightM =
        kind === 'skylight'
          ? fr.curb === false
            ? 0
            : Math.max(0, num(fr.curbHeight, 0.1))
          : kind === 'roof-hatch' || kind === 'roof-chase'
            ? Math.max(0.15, num(fr.curbHeight, 0.3))
            : 0
      const lanternHeightM = kind === 'skylight' && subType === 'lantern' ? Math.max(0.15, num(fr.lanternHeight, 0.45)) : 0
      const frameDepthM = kind === 'skylight' ? Math.max(0.04, num(fr.frameDepth, 0.08)) : 0

      let heightMFeat: number
      let topYM: number
      if (kind === 'chimney') {
        const aboveRidge = Math.max(0.3, num(fr.heightAboveRidge, 0.75))
        const refPeakY = matchedSeg ? matchedSeg.peakY : resolvedSurfaceY
        topYM = Math.max(resolvedSurfaceY + 0.6, refPeakY + aboveRidge)
        heightMFeat = Math.max(0.5, topYM - resolvedSurfaceY)
      } else if (kind === 'skylight') {
        heightMFeat = Math.max(0.06, curbHeightM + frameDepthM + lanternHeightM)
        topYM = resolvedSurfaceY + heightMFeat
      } else if (kind === 'roof-vent') {
        heightMFeat = Math.max(0.1, num(fr.height, 0.18))
        topYM = resolvedSurfaceY + heightMFeat
      } else {
        heightMFeat = Math.max(0.25, num(fr.height, kind === 'rooftop-unit' ? 0.85 : 0.45))
        topYM = resolvedSurfaceY + heightMFeat
      }

      if (baseElevationM + topYM > maxRidgeHeightM) {
        maxRidgeHeightM = baseElevationM + topYM
      }

      const feat: ExtractedRoofFeature = {
        id: raw.id,
        mark,
        kind,
        subType,
        name: str(fr.name, kind === 'skylight' ? 'Skylight' : kind === 'chimney' ? 'Chimney' : 'Roof Curb'),
        levelId: lvlInfo.id,
        roofSegmentId: matchedSeg?.id ?? roofSegmentId,
        worldX,
        worldZ,
        baseElevationM,
        surfaceYM: resolvedSurfaceY,
        topYM,
        widthM,
        depthM,
        heightM: heightMFeat,
        rotationRad,
        bodyShape: fr.bodyShape === 'round' || t === 'turbine-vent' ? 'round' : 'square',
        curbHeightM,
        lanternHeightM,
        flueCount: kind === 'chimney' ? Math.max(0, Math.min(4, Math.round(num(fr.flueCount, 1)))) : 0,
        hasCap: kind === 'chimney' ? fr.cap !== false : kind !== 'skylight',
      }
      roofFeatures.push(feat)
      allRoofFeatures.push(feat)
    }

    const grossFromRooms = rooms.reduce((acc, r) => acc + (r.isOutdoor ? 0 : r.areaM2), 0)
    const conditionedAreaM2 = rooms.reduce((acc, r) => acc + (r.isConditioned ? r.areaM2 : 0), 0)
    const fallbackFootprintArea =
      footprint.bounds !== null
        ? Math.max(0, (footprint.bounds.maxX - footprint.bounds.minX) * (footprint.bounds.maxZ - footprint.bounds.minZ))
        : 0
    const grossAreaM2 = grossFromRooms > 0.5 ? grossFromRooms : fallbackFootprintArea

    extractedLevels.push({
      id: lvlInfo.id,
      name: lvlInfo.name,
      levelIndex: lvlInfo.index,
      baseElevationM,
      heightM,
      walls,
      doors,
      windows,
      rooms,
      stairs,
      slabs,
      ceilings,
      columns,
      roofFeatures,
      footprint,
      roofShell,
      grossAreaM2,
      // Preserve 0 conditioned area when explicit rooms exist and are all unconditioned (`BUG-04`)
      conditionedAreaM2: rooms.length > 0 ? conditionedAreaM2 : grossAreaM2,
    })
  }

  if (!Number.isFinite(minX)) {
    minX = -5
    maxX = 5
    minZ = -4
    maxZ = 4
  }
  const overallBounds: XzBounds2D = { minX, maxX, minZ, maxZ }

  // Extract explicit `docs:section-cut`, `docs:callout-note`, and `docs:elevation-marker` nodes
  const sectionCuts: ExtractedSectionCut[] = []
  const calloutNotes: ExtractedCalloutNote[] = []
  const elevationMarkers: ExtractedElevationMarker[] = []

  for (const raw of docNodes) {
    const n = raw as AnyRecord
    if (raw.type === 'docs:section-cut') {
      const rawStart = readVec2(n.start, [minX - 1.2, (minZ + maxZ) / 2])
      const rawEnd = readVec2(n.end, [maxX + 1.2, (minZ + maxZ) / 2])
      // Apply host node `position`/`rotation` if dragged/rotated in Pascal viewport (`BUG-18`)
      const hostPos = isVec3(n.position) ? n.position : ([0, 0, 0] as const)
      const hostYaw = extractNodeYawRad(n.rotation)
      const cos = Math.cos(hostYaw)
      const sin = Math.sin(hostYaw)
      const xf = (p: Vec2): Vec2 => [
        hostPos[0] + p[0] * cos + p[1] * sin,
        hostPos[2] - p[0] * sin + p[1] * cos,
      ]
      sectionCuts.push({
        id: raw.id,
        label: str(n.label, 'A'),
        sheetRef: str(n.sheetRef, `A3.${String(sectionCuts.length + 1).padStart(2, '0')}`),
        start: xf(rawStart),
        end: xf(rawEnd),
        lookDirection: n.lookDirection === -1 ? -1 : 1,
        autoGenerated: false,
      })
    } else if (raw.type === 'docs:callout-note') {
      const pos = readVec3(n.position)
      const target = isVec3(n.targetPosition)
        ? ([n.targetPosition[0], n.targetPosition[2]] as Vec2)
        : isVec2Val(n.targetPosition)
          ? ([n.targetPosition[0], n.targetPosition[1]] as Vec2)
          : ([pos[0] + 0.8, pos[2] - 0.8] as Vec2)
      const disc = str(n.discipline, 'A') as SheetDiscipline
      calloutNotes.push({
        id: raw.id,
        levelId: resolveNodeLevelId(nodes, raw),
        code: str(n.code, `KN-${calloutNotes.length + 1}`),
        text: str(n.text, 'ARCHITECTURAL NOTE'),
        position: [pos[0], pos[2]],
        targetPosition: target,
        discipline: ['G', 'A', 'S', 'M', 'P', 'E'].includes(disc) ? disc : 'A',
      })
    } else if (raw.type === 'docs:elevation-marker') {
      const pos = readVec3(n.position)
      elevationMarkers.push({
        id: raw.id,
        levelId: resolveNodeLevelId(nodes, raw),
        label: str(n.label, '1'),
        sheetRef: str(n.sheetRef, 'A2.01'),
        position: [pos[0], pos[2]],
        directionRad: num(n.directionRad, 0) - extractNodeYawRad(n.rotation),
      })
    }
  }

  // Auto-generate longitudinal Section A offset slightly from dead-center (43% depth) so it avoids colliding with centered room text;
  // when detached multi-building footprints leave overall 43% Z in empty yard space, anchor to the primary walled level (`DOC-O1`)
  if (sectionCuts.length === 0) {
    const autoCut = computeAutoSectionCutLine(extractedLevels, overallBounds)
    sectionCuts.push({
      id: 'auto-section-a',
      label: 'A',
      sheetRef: 'A3.01',
      start: autoCut.start,
      end: autoCut.end,
      lookDirection: 1,
      autoGenerated: true,
    })
  }

  const totalGrossAreaM2 = extractedLevels.reduce((acc, l) => acc + l.grossAreaM2, 0)
  const totalConditionedAreaM2 = extractedLevels.reduce((acc, l) => acc + l.conditionedAreaM2, 0)
  const totalDoors = extractedLevels.reduce((acc, l) => acc + l.doors.length, 0)
  const totalWindows = extractedLevels.reduce((acc, l) => acc + l.windows.length, 0)

  // Extract Site Plan parcel model (when a visible `site` node defines a parcel polygon or setbacks)
  let siteModel: ExtractedSiteModel | null = null
  const siteNode = Object.values(nodes).find(
    (n) => n && typeof n === 'object' && n.type === 'site' && n.visible !== false && !isNodeAncestorHidden(nodes, n),
  ) as AnyRecord | undefined

  if (siteNode) {
    const { points: rawSitePoly, rawToDedup } = readSitePolygon2DWithMap(siteNode.polygon)
    const setbacks = readSiteSetbacks(siteNode)
    if (rawSitePoly.length >= 3 || setbacks !== null) {
      const polygon: Vec2[] =
        rawSitePoly.length >= 3
          ? rawSitePoly
          : [
              [overallBounds.minX - 6, overallBounds.minZ - 6],
              [overallBounds.maxX + 6, overallBounds.minZ - 6],
              [overallBounds.maxX + 6, overallBounds.maxZ + 6],
              [overallBounds.minX - 6, overallBounds.maxZ + 6],
            ]
      const { areaSqM, centroid } = polygonAreaAndCentroid(polygon)
      const parcelObj = (siteNode.parcel as AnyRecord | undefined) ?? undefined
      const metaObj = (siteNode.metadata as AnyRecord | undefined) ?? undefined
      const lotAreaFromParcel =
        typeof parcelObj?.lotAreaSqFt === 'number' && Number.isFinite(parcelObj.lotAreaSqFt) && parcelObj.lotAreaSqFt > 0
          ? parcelObj.lotAreaSqFt / M2_TO_SQFT
          : 0
      const areaM2 = areaSqM > 1 ? areaSqM : lotAreaFromParcel

      // Remap `siteNode.frontEdge` through vertex deduplication so stripping duplicate vertices never shifts the front edge (`P4-01`)
      const remappedFrontEdge =
        rawSitePoly.length >= 3 &&
        typeof siteNode.frontEdge === 'number' &&
        Number.isInteger(siteNode.frontEdge) &&
        siteNode.frontEdge >= 0 &&
        siteNode.frontEdge < rawToDedup.length
          ? rawToDedup[siteNode.frontEdge]!
          : siteNode.frontEdge
      const { frontEdgeIndex, edges } = classifyParcelEdges(polygon, remappedFrontEdge, setbacks)

      // Compute inward-clipped zoning setback envelope via Sutherland-Hodgman on convex parcels (`P4-02`)
      let setbackPolygon: Vec2[] = []
      if (setbacks && edges.length >= 3 && isConvexPolygonXZ(polygon)) {
        let clipped: Vec2[] = [...polygon]
        for (const e of edges) {
          if (e.setbackM > 1e-4) {
            clipped = clipPolygonHalfPlane(clipped, e.a, e.inNx, e.inNz, e.setbackM)
            if (clipped.length < 3) {
              clipped = []
              break
            }
          }
        }
        setbackPolygon = clipped
      }

      // Identify ground/primary footprint level per building (largest floor plate per building so partial basements don't under-report zoning lot coverage)
      const groundLevelByBuilding = new Map<string, ExtractedLevel>()
      const maxFootprintByBuilding = new Map<string, number>()
      for (const lvl of extractedLevels) {
        const rawLvl = nodes[lvl.id]
        const bk = rawLvl ? buildingKeyOf(rawLvl) : '__default_building__'
        const prevMax = maxFootprintByBuilding.get(bk) ?? 0
        if (lvl.grossAreaM2 > prevMax) maxFootprintByBuilding.set(bk, lvl.grossAreaM2)
        const prev = groundLevelByBuilding.get(bk)
        if (lvl.walls.length > 0 || lvl.grossAreaM2 > 0.5) {
          if (
            !prev ||
            (Math.abs(lvl.baseElevationM) <= 1.2 && Math.abs(prev.baseElevationM) > 1.2) ||
            (Math.abs(lvl.baseElevationM) <= 1.2 &&
              Math.abs(prev.baseElevationM) <= 1.2 &&
              lvl.grossAreaM2 > prev.grossAreaM2) ||
            (Math.abs(prev.baseElevationM) > 1.2 &&
              Math.abs(lvl.baseElevationM) < Math.abs(prev.baseElevationM))
          ) {
            groundLevelByBuilding.set(bk, lvl)
          }
        }
      }
      const groundLevels = [...groundLevelByBuilding.values()]
      const groundLevelIds = new Set(groundLevels.map((l) => l.id))
      const buildingFootprintM2 = [...maxFootprintByBuilding.values()].reduce((acc, a) => acc + a, 0)
      const lotCoveragePct = areaM2 > 0.1 ? (buildingFootprintM2 / areaM2) * 100 : 0
      const far = areaM2 > 0.1 ? totalGrossAreaM2 / areaM2 : 0

      // Compute true segment-to-segment clearance from ground-level building walls to each parcel edge (`P4-02`)
      const bldgWalls: Array<{ start: Vec2; end: Vec2 }> = []
      for (const lvl of groundLevels) {
        for (const w of lvl.walls) {
          bldgWalls.push({ start: w.start, end: w.end })
        }
      }
      const provided: { front: number | null; rear: number | null; left: number | null; right: number | null } = {
        front: null,
        rear: null,
        left: null,
        right: null,
      }
      if (bldgWalls.length > 0) {
        const parcelIsConvex = isConvexPolygonXZ(polygon)
        for (const e of edges) {
          let minD = Infinity
          for (const w of bldgWalls) {
            // Check encroachment outside convex parcel half-plane, or true segment distance for concave parcels
            const dSeg = segmentToSegmentDist2D(w.start, w.end, e.a, e.b)
            let d = dSeg
            if (parcelIsConvex) {
              const dA = (w.start[0] - e.a[0]) * e.inNx + (w.start[1] - e.a[1]) * e.inNz
              const dB = (w.end[0] - e.a[0]) * e.inNx + (w.end[1] - e.a[1]) * e.inNz
              if (dA < 0 || dB < 0) d = 0
            } else {
              if (!pointInPolygon2D(w.start[0], w.start[1], polygon) || !pointInPolygon2D(w.end[0], w.end[1], polygon)) {
                d = 0
              }
            }
            if (d < minD) minD = d
          }
          if (Number.isFinite(minD)) {
            const cur = provided[e.sideRole]
            if (cur === null || minD < cur) provided[e.sideRole] = Math.max(0, minD)
          }
        }
      }

      // Extract fences (flagging ground-level site/perimeter fences separately from 2F balcony guardrails)
      const RAILING_NAME_RE = /\b(guardrail|balcony|railing|stairwell|bridge|gallery|2f|deck\s+rail)\b/i
      const levelBaseById = new Map<string, number>()
      for (const lvl of extractedLevels) levelBaseById.set(lvl.id, lvl.baseElevationM)
      const fences: ExtractedFence[] = []
      for (const rawF of rawFenceNodes) {
        const fr = rawF as AnyRecord
        if (!isVec2Val(fr.start) || !isVec2Val(fr.end)) continue
        const lid = resolveNodeLevelId(nodes, rawF) ?? fallbackLevelId
        const name = str(fr.name, 'Fence')
        const baseElev = levelBaseById.get(lid) ?? 0
        const isGroundLevel =
          (groundLevelIds.has(lid) || Math.abs(baseElev) <= 1.2) && !RAILING_NAME_RE.test(name)
        fences.push({
          id: rawF.id,
          levelId: lid,
          name,
          start: [fr.start[0], fr.start[1]],
          end: [fr.end[0], fr.end[1]],
          heightM: Math.max(0.3, num(fr.height, 1.8)),
          style: str(fr.style, 'fence'),
          isGroundLevel,
        })
      }

      const northRotationDeg =
        typeof siteNode.northRotation === 'number' && Number.isFinite(siteNode.northRotation)
          ? (siteNode.northRotation * 180) / Math.PI
          : null

      siteModel = {
        id: String(siteNode.id ?? 'site'),
        name: str(siteNode.name, config.projectName),
        polygon,
        areaM2,
        centroid,
        frontEdgeIndex,
        zoningDistrict: str(siteNode.zone) || str(metaObj?.zone) || 'R-1',
        apn: str(parcelObj?.apn) || str(metaObj?.apn) || config.parcelApn,
        setbacks,
        setbackPolygon,
        providedSetbacksM: provided,
        buildingFootprintM2,
        lotCoveragePct,
        far,
        fences,
        northRotationDeg,
        synthetic: rawSitePoly.length < 3,
      }
    }
  }

  // Extract optional roof gutters & downspouts for Dedicated Roof Plan (`A1.90`), honoring host `position`/`rotation` and 3D `start`/`end` (`AF-P3-04`)
  const gutters: ExtractedGutter[] = []
  for (const rawG of rawGutterNodes) {
    const gr = rawG as AnyRecord
    const lid = resolveNodeLevelId(nodes, rawG)
    const sizeIn = Math.max(2, num(gr.sizeIn, num(gr.widthIn, rawG.type === 'downspout' ? 3 : 5)))
    const hostPos = isVec3(gr.position) ? gr.position : ([0, 0, 0] as const)
    const hostYaw = extractNodeYawRad(gr.rotation)
    const cos = Math.cos(hostYaw)
    const sin = Math.sin(hostYaw)
    const xfXz = (lx: number, lz: number): Vec2 => [
      hostPos[0] + lx * cos + lz * sin,
      hostPos[2] - lx * sin + lz * cos,
    ]
    if (rawG.type === 'downspout') {
      const dsLocalXz: Vec2 | null = isVec3(gr.start)
        ? [gr.start[0], gr.start[2]]
        : isVec2Val(gr.start)
          ? [gr.start[0], gr.start[1]]
          : null
      const dsPathFirst = !dsLocalXz ? readPath3(gr.path)[0] : undefined
      const dsWorld: Vec2 = dsLocalXz
        ? xfXz(dsLocalXz[0], dsLocalXz[1])
        : dsPathFirst
          ? xfXz(dsPathFirst[0], dsPathFirst[2])
          : [hostPos[0], hostPos[2]]
      const dsY = dsPathFirst ? hostPos[1] + dsPathFirst[1] : hostPos[1]
      gutters.push({
        id: rawG.id,
        levelId: lid,
        kind: 'downspout',
        start: dsWorld,
        end: dsWorld,
        position: [dsWorld[0], dsY, dsWorld[1]],
        sizeIn,
      })
    } else {
      const startXz: Vec2 | null = isVec3(gr.start)
        ? [gr.start[0], gr.start[2]]
        : isVec2Val(gr.start)
          ? [gr.start[0], gr.start[1]]
          : null
      const endXz: Vec2 | null = isVec3(gr.end)
        ? [gr.end[0], gr.end[2]]
        : isVec2Val(gr.end)
          ? [gr.end[0], gr.end[1]]
          : null
      if (startXz && endXz) {
        gutters.push({
          id: rawG.id,
          levelId: lid,
          kind: 'gutter',
          start: xfXz(startXz[0], startXz[1]),
          end: xfXz(endXz[0], endXz[1]),
          position: [hostPos[0], hostPos[1], hostPos[2]],
          sizeIn,
        })
      } else {
        const pathPts = readPath3(gr.path)
        for (let pi = 0; pi + 1 < pathPts.length; pi++) {
          const a = pathPts[pi]!
          const b = pathPts[pi + 1]!
          const sa = xfXz(a[0], a[2])
          const sb = xfXz(b[0], b[2])
          gutters.push({
            id: pi === 0 ? rawG.id : `${rawG.id}_${pi}`,
            levelId: lid,
            kind: 'gutter',
            start: sa,
            end: sb,
            position: [sa[0], hostPos[1] + a[1], sa[1]],
            sizeIn,
          })
        }
      }
    }
  }

  return {
    config,
    site: siteModel,
    levels: extractedLevels,
    allRoofSegments,
    allRoofFeatures,
    gutters,
    overallBounds,
    totalGrossAreaM2,
    totalConditionedAreaM2,
    maxRidgeHeightM: Math.max(2.74, maxRidgeHeightM),
    totalDoors,
    totalWindows,
    sectionCuts,
    calloutNotes,
    elevationMarkers,
    trades,
    detectedPlugins,
  }
}
