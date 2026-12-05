/**
 * Multi-Storey Geometric Impact & Lock Engine for `@kruschdev/pascal-plugin-blueprints/ingest`.
 *
 * Inspired by `ChanMeng666/archlang/src/lock.ts`, upgraded to compare ALL buildings
 * and ALL storeys (`levelIndex >= 0`) plus top-level lighting fixtures.
 *
 * Purity contract: ZERO imports from `three`, `react`, `@pascal-app/*`, `next`, `node:*`, or `bun:*`.
 */

import type {
  BlueprintFenceSpec,
  BlueprintLightingFixtureSpec,
  BlueprintOpeningSpec,
  BlueprintRoofSegmentSpec,
  BlueprintSlabSpec,
  BlueprintSpec,
  BlueprintStairSpec,
  BlueprintWallSpec,
  BlueprintZoneSpec,
  Point2,
  Point3,
} from './types'

export type BlueprintElementKind =
  | 'wall'
  | 'door'
  | 'window'
  | 'zone'
  | 'slab'
  | 'roof'
  | 'stair'
  | 'fence'
  | 'lighting'

export type BlueprintChangeKind =
  | 'moved'
  | 'resized'
  | 'rehosted'
  | 'rethickened'
  | 'changed'
  | 'relabeled'
  | 'vanished'
  | 'appeared'

export type BlueprintElementLocator = {
  readonly buildingName: string
  readonly levelName?: string
  readonly levelIndex?: number
  readonly hostWallId?: string
  readonly path: string
}

export type BlueprintImpactChange = {
  readonly id: string
  readonly writtenId: boolean
  readonly kind: BlueprintElementKind
  readonly change: BlueprintChangeKind
  readonly detail: string
  readonly before?: BlueprintElementLocator
  readonly after?: BlueprintElementLocator
}

export type BlueprintLockRefusal = {
  readonly code: 'BP-LOCK-UNNAMED'
  readonly id: string
  readonly message: string
  readonly hint: string
  readonly before?: BlueprintElementLocator
  readonly after?: BlueprintElementLocator
}

export type BlueprintLockViolation = {
  readonly code: 'BP-LOCKED-ELEMENT-CHANGED'
  readonly id: string
  readonly kind: BlueprintElementKind
  readonly change: Exclude<BlueprintChangeKind, 'relabeled'>
  readonly detail: string
  readonly message: string
  readonly before?: BlueprintElementLocator
  readonly after?: BlueprintElementLocator
}

export type BlueprintLockReport = {
  readonly ok: boolean
  readonly checked: boolean
  readonly locked: readonly string[]
  readonly violations: readonly BlueprintLockViolation[]
  readonly refused: readonly BlueprintLockRefusal[]
}

export type BlueprintImpactReport = {
  readonly ok: boolean
  readonly unchangedCount: number
  readonly changed: readonly BlueprintImpactChange[]
  readonly lock?: BlueprintLockReport
}

export type CheckBlueprintLocksOptions = {
  readonly toleranceM?: number
  readonly angleToleranceDeg?: number
}

export type DiffBlueprintSpecsOptions = CheckBlueprintLocksOptions & {
  readonly lock?: string | readonly string[]
}

const DEFAULT_TOLERANCE_M = 0.001
const DEFAULT_ANGLE_TOLERANCE_DEG = 0.05

const LOCK_UNNAMED_HINT =
  'Write an explicit semantic id (e.g. id="w_north" or id="r_bath") on the element in both BlueprintSpecs and lock that id.'

/**
 * Matches fallback `auto:...` keys and bare positional/unauthored placeholders
 * like `wall_0`, `room_2`, `Wall 1`, `door-1`, `lighting_0`, while allowing
 * authored semantic IDs such as `w_ext_1`, `d_01`, `w_north`, `r_bath`, `wall_north`.
 */
const AUTO_POSITIONAL_ID_RE =
  /^(?:auto:.+|(?:wall|door|window|opening|room|zone|slab|roof|stair|fence|light|lighting)[_\-\s]?\d+)$/i

const POSITIONAL_PREFIX_RE =
  /^(wall|door|window|opening|room|zone|slab|roof|stair|fence|light|lighting)[_\-\s]?(\d+)$/i

type ExtractedPayload =
  | { readonly family: 'wall'; readonly spec: BlueprintWallSpec }
  | {
      readonly family: 'opening'
      readonly spec: BlueprintOpeningSpec
      readonly hostWallKey: string
      readonly hostWallStart: Point2
      readonly hostWallEnd: Point2
    }
  | { readonly family: 'zone'; readonly spec: BlueprintZoneSpec }
  | { readonly family: 'slab'; readonly spec: BlueprintSlabSpec }
  | { readonly family: 'roof'; readonly spec: BlueprintRoofSegmentSpec }
  | { readonly family: 'stair'; readonly spec: BlueprintStairSpec }
  | { readonly family: 'fence'; readonly spec: BlueprintFenceSpec }
  | { readonly family: 'lighting'; readonly spec: BlueprintLightingFixtureSpec }

type ExtractedElement = {
  readonly pairKey: string
  readonly displayId: string
  readonly rawExplicitId?: string
  readonly writtenId: boolean
  readonly kind: BlueprintElementKind
  readonly buildingKey: string
  readonly levelKey: string
  readonly levelBaseElevationM?: number
  readonly levelWallHeightM?: number
  readonly locator: BlueprintElementLocator
  readonly labels: readonly string[]
  readonly payload: ExtractedPayload
}

type IndexedBlueprintSpec = {
  readonly elements: readonly ExtractedElement[]
  readonly byPairKey: ReadonlyMap<string, ExtractedElement>
  readonly byUniqueWrittenId: ReadonlyMap<string, ExtractedElement>
  readonly byExplicitPositionalId: ReadonlyMap<string, ExtractedElement>
  readonly duplicateExplicitIds: ReadonlyMap<string, readonly ExtractedElement[]>
  readonly byLabel: ReadonlyMap<string, ExtractedElement>
  readonly byKindList: ReadonlyMap<BlueprintElementKind | 'opening', readonly ExtractedElement[]>
}

/**
 * Parse a comma-separated lock string or string list into trimmed, non-empty,
 * deduplicated IDs preserving first-seen order.
 */
export function parseBlueprintLockList(input: string | readonly string[]): string[] {
  const rawParts: string[] = []
  if (typeof input === 'string') {
    rawParts.push(...input.split(','))
  } else if (Array.isArray(input)) {
    for (const entry of input) {
      if (typeof entry === 'string') {
        rawParts.push(...entry.split(','))
      }
    }
  }

  const seen = new Set<string>()
  const result: string[] = []
  for (const part of rawParts) {
    const trimmed = part.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

/**
 * Returns `true` when `id` matches a positional/auto-assigned placeholder pattern
 * (e.g. `wall_0`, `room_2`, `Wall 1`, `auto:b0:l0:wall:0`) rather than an authored semantic ID.
 */
export function isAutoPositionalId(id: string): boolean {
  if (typeof id !== 'string') return false
  const trimmed = id.trim()
  if (trimmed === '') return false
  return AUTO_POSITIONAL_ID_RE.test(trimmed)
}

function isValidBlueprintSpec(spec: unknown): spec is BlueprintSpec {
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return false
  const candidate = spec as { readonly buildings?: unknown }
  return Array.isArray(candidate.buildings)
}

function resolveToleranceM(options?: CheckBlueprintLocksOptions): number {
  const raw = options !== null && typeof options === 'object' ? options.toleranceM : undefined
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_TOLERANCE_M
}

function resolveAngleToleranceDeg(options?: CheckBlueprintLocksOptions): number {
  const raw =
    options !== null && typeof options === 'object' ? options.angleToleranceDeg : undefined
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
    ? raw
    : DEFAULT_ANGLE_TOLERANCE_DEG
}

function exceedsTolerance(dist: number, tol: number): boolean {
  return !Number.isFinite(dist) || dist > tol
}

function finitePositive(val: unknown, fallback: number): number {
  if (val === undefined || val === null) return fallback
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : Number.NaN
}

function isFinitePoint2(p: unknown): p is Point2 {
  return (
    Array.isArray(p) &&
    typeof p[0] === 'number' &&
    typeof p[1] === 'number' &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1])
  )
}

function isFinitePoint3(p: unknown): p is Point3 {
  return (
    Array.isArray(p) &&
    typeof p[0] === 'number' &&
    typeof p[1] === 'number' &&
    typeof p[2] === 'number' &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Number.isFinite(p[2])
  )
}

function dist2(a: Point2, b: Point2): number {
  if (!isFinitePoint2(a) || !isFinitePoint2(b)) return Number.NaN
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

function dist3(a: Point3, b: Point3): number {
  if (!isFinitePoint3(a) || !isFinitePoint3(b)) return Number.NaN
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function nearlyEqual(a: number, b: number, eps: number): boolean {
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) {
    return false
  }
  return !exceedsTolerance(Math.abs(a - b), eps)
}

function optNearlyEqual(a: number | undefined, b: number | undefined, eps: number): boolean {
  if (a === undefined && b === undefined) return true
  if (a === undefined || b === undefined) return false
  return nearlyEqual(a, b, eps)
}

function angleDeltaRad(radA: number, radB: number): number {
  if (
    typeof radA !== 'number' ||
    typeof radB !== 'number' ||
    !Number.isFinite(radA) ||
    !Number.isFinite(radB)
  ) {
    return Number.NaN
  }
  const delta = radA - radB
  return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)))
}

function angleOptNearlyEqual(
  a: number | undefined,
  b: number | undefined,
  epsRad: number,
): boolean {
  const radA = a ?? 0
  const radB = b ?? 0
  return !exceedsTolerance(angleDeltaRad(radA, radB), epsRad)
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualJson(a[i], b[i])) return false
    }
    return true
  }
  const objA = a as Record<string, unknown>
  const objB = b as Record<string, unknown>
  const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined)
  const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false
    if (!deepEqualJson(objA[key], objB[key])) return false
  }
  return true
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  const rounded = Math.round(n * 1000) / 1000
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(3).replace(/\.?0+$/, '')
}

function fmtSigned(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  const formatted = fmtNum(n)
  return n >= 0 && formatted !== '0' ? `+${formatted}` : formatted
}

function fmtOptM(n: number | undefined): string {
  return n === undefined ? 'unset' : `${fmtNum(n)}m`
}

function fmtLocatorSummary(loc: BlueprintElementLocator): string {
  const parts = [loc.buildingName]
  if (loc.levelName !== undefined) {
    parts.push(
      loc.levelIndex !== undefined ? `${loc.levelName} (L${loc.levelIndex})` : loc.levelName,
    )
  } else if (loc.levelIndex !== undefined) {
    parts.push(`L${loc.levelIndex}`)
  }
  if (loc.hostWallId !== undefined) {
    parts.push(`wall=${loc.hostWallId}`)
  }
  return parts.join(' / ')
}

function polygonAreaAbs(poly: readonly Point2[]): number {
  if (!Array.isArray(poly) || poly.length < 3) return 0
  let sum = 0
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i]
    const next = poly[(i + 1) % poly.length]
    if (!isFinitePoint2(cur) || !isFinitePoint2(next)) return Number.NaN
    sum += cur[0] * next[1] - next[0] * cur[1]
  }
  return Math.abs(sum) * 0.5
}

function netPolygonArea(
  poly: readonly Point2[],
  holes: readonly (readonly Point2[])[],
): number {
  const outer = polygonAreaAbs(poly)
  if (!Number.isFinite(outer)) return Number.NaN
  let holeSum = 0
  for (const h of holes) {
    const ha = polygonAreaAbs(h)
    if (!Number.isFinite(ha)) return Number.NaN
    holeSum += ha
  }
  return Math.max(0, outer - holeSum)
}

function matchRingWithShift(
  ringA: readonly Point2[],
  ringB: readonly Point2[],
  dx: number,
  dz: number,
  toleranceM: number,
): boolean {
  if (!Array.isArray(ringA) || !Array.isArray(ringB)) return false
  const n = ringA.length
  if (n !== ringB.length) return false
  if (n === 0) return true
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return false

  for (let shift = 0; shift < n; shift++) {
    let forwardMatch = true
    for (let i = 0; i < n; i++) {
      const a = ringA[i]
      const b = ringB[(i + shift) % n]
      if (
        !isFinitePoint2(a) ||
        !isFinitePoint2(b) ||
        exceedsTolerance(Math.hypot(a[0] + dx - b[0], a[1] + dz - b[1]), toleranceM)
      ) {
        forwardMatch = false
        break
      }
    }
    if (forwardMatch) return true

    let reverseMatch = true
    for (let i = 0; i < n; i++) {
      const a = ringA[i]
      const b = ringB[(shift - i + n) % n]
      if (
        !isFinitePoint2(a) ||
        !isFinitePoint2(b) ||
        exceedsTolerance(Math.hypot(a[0] + dx - b[0], a[1] + dz - b[1]), toleranceM)
      ) {
        reverseMatch = false
        break
      }
    }
    if (reverseMatch) return true
  }
  return false
}

function matchHolesBijectively(
  holesA: readonly (readonly Point2[])[],
  holesB: readonly (readonly Point2[])[],
  dx: number,
  dz: number,
  toleranceM: number,
): boolean {
  const m = holesA.length
  if (m !== holesB.length) return false
  if (m === 0) return true

  const adj: number[][] = []
  for (let i = 0; i < m; i++) {
    const candidates: number[] = []
    for (let j = 0; j < m; j++) {
      if (matchRingWithShift(holesA[i]!, holesB[j]!, dx, dz, toleranceM)) {
        candidates.push(j)
      }
    }
    if (candidates.length === 0) return false
    adj.push(candidates)
  }

  const matchRight = new Array<number>(m).fill(-1)
  const dfs = (u: number, seen: Set<number>): boolean => {
    for (const v of adj[u]!) {
      if (seen.has(v)) continue
      seen.add(v)
      if (matchRight[v] === -1 || dfs(matchRight[v]!, seen)) {
        matchRight[v] = u
        return true
      }
    }
    return false
  }

  for (let u = 0; u < m; u++) {
    if (!dfs(u, new Set())) return false
  }
  return true
}

function classifyPolygonDelta(
  polyA: readonly Point2[],
  holesA: readonly (readonly Point2[])[] | undefined,
  polyB: readonly Point2[],
  holesB: readonly (readonly Point2[])[] | undefined,
  toleranceM: number,
  labelPrefix: string,
): { readonly change: 'moved' | 'resized'; readonly detail: string } | null {
  const pA = Array.isArray(polyA) ? polyA : []
  const pB = Array.isArray(polyB) ? polyB : []
  const hA = Array.isArray(holesA) ? holesA : []
  const hB = Array.isArray(holesB) ? holesB : []

  if (pA.length !== pB.length || hA.length !== hB.length) {
    const areaA = netPolygonArea(pA, hA)
    const areaB = netPolygonArea(pB, hB)
    return {
      change: 'resized',
      detail: `${labelPrefix} polygon vertex/hole count changed (${pA.length} -> ${pB.length} vertices, area ${fmtNum(areaA)}m² -> ${fmtNum(areaB)}m²)`,
    }
  }

  const sortedLensA = hA.map((r) => (Array.isArray(r) ? r.length : 0)).sort((a, b) => a - b)
  const sortedLensB = hB.map((r) => (Array.isArray(r) ? r.length : 0)).sort((a, b) => a - b)
  for (let h = 0; h < sortedLensA.length; h++) {
    if (sortedLensA[h] !== sortedLensB[h]) {
      const areaA = netPolygonArea(pA, hA)
      const areaB = netPolygonArea(pB, hB)
      return {
        change: 'resized',
        detail: `${labelPrefix} hole vertex counts changed (area ${fmtNum(areaA)}m² -> ${fmtNum(areaB)}m²)`,
      }
    }
  }

  // 1. Check in-place congruence (zero translation, forward or reverse winding, bijective holes)
  if (
    matchRingWithShift(pA, pB, 0, 0, toleranceM) &&
    matchHolesBijectively(hA, hB, 0, 0, toleranceM)
  ) {
    return null
  }

  // 2. Check pure translation by centroid delta (dx, dz)
  if (pA.length > 0 && pA.every(isFinitePoint2) && pB.every(isFinitePoint2)) {
    let sumAx = 0
    let sumAz = 0
    let sumBx = 0
    let sumBz = 0
    for (let i = 0; i < pA.length; i++) {
      sumAx += pA[i]![0]
      sumAz += pA[i]![1]
      sumBx += pB[i]![0]
      sumBz += pB[i]![1]
    }
    const dx = (sumBx - sumAx) / pA.length
    const dz = (sumBz - sumAz) / pA.length

    if (
      Number.isFinite(dx) &&
      Number.isFinite(dz) &&
      Math.hypot(dx, dz) > toleranceM &&
      matchRingWithShift(pA, pB, dx, dz, toleranceM) &&
      matchHolesBijectively(hA, hB, dx, dz, toleranceM)
    ) {
      return {
        change: 'moved',
        detail: `${labelPrefix} polygon translated by (${fmtSigned(dx)}m, ${fmtSigned(dz)}m)`,
      }
    }
  }

  const areaA = netPolygonArea(pA, hA)
  const areaB = netPolygonArea(pB, hB)
  return {
    change: 'resized',
    detail: nearlyEqual(areaA, areaB, toleranceM * toleranceM)
      ? `${labelPrefix} polygon shape altered (area ${fmtNum(areaB)}m²)`
      : `${labelPrefix} polygon resized (area ${fmtNum(areaA)}m² -> ${fmtNum(areaB)}m²)`,
  }
}

type PendingRawElement = {
  readonly explicitId?: string
  readonly fallbackId: string
  readonly hostWallRawIdx?: number
  readonly openingKindOrdinal?: number
  readonly scopePrefix?: string
  readonly kind: BlueprintElementKind
  readonly buildingKey: string
  readonly levelKey: string
  readonly levelBaseElevationM?: number
  readonly levelWallHeightM?: number
  readonly locator: BlueprintElementLocator
  readonly labels: readonly string[]
  readonly payload: ExtractedPayload
}

function cleanOptionalId(id: string | undefined): string | undefined {
  if (typeof id !== 'string') return undefined
  const trimmed = id.trim()
  return trimmed === '' ? undefined : trimmed
}

function cleanBuildingName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined
  const trimmed = name.trim()
  return trimmed === '' ? undefined : trimmed
}

function computeBuildingKeysForSide(
  buildings: readonly BlueprintSpec['buildings'][number][],
): string[] {
  const seenNames = new Map<string, number>()
  const keys: string[] = []
  for (let bIdx = 0; bIdx < buildings.length; bIdx++) {
    const bName = cleanBuildingName(buildings[bIdx]?.name)
    if (bName === undefined) {
      keys.push(`bidx:${bIdx}`)
    } else {
      const occ = seenNames.get(bName) ?? 0
      seenNames.set(bName, occ + 1)
      keys.push(`bname:${bName}#${occ}`)
    }
  }
  return keys
}

function computeBuildingKeyPair(
  before: BlueprintSpec,
  after: BlueprintSpec,
): { readonly beforeKeys: readonly string[]; readonly afterKeys: readonly string[] } {
  if (before.buildings.length === 1 && after.buildings.length === 1) {
    return { beforeKeys: ['b0'], afterKeys: ['b0'] }
  }
  return {
    beforeKeys: computeBuildingKeysForSide(before.buildings),
    afterKeys: computeBuildingKeysForSide(after.buildings),
  }
}

function collectLabels(...candidates: Array<string | undefined>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const c of candidates) {
    if (typeof c !== 'string') continue
    const trimmed = c.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function resolveLightingLevelMeta(
  spec: BlueprintSpec,
  floorLabel: string,
): {
  readonly buildingName: string
  readonly levelName?: string
  readonly levelIndex?: number
} {
  const normalizedFloor = typeof floorLabel === 'string' ? floorLabel.trim().toLowerCase() : ''
  if (normalizedFloor !== '') {
    for (const b of spec.buildings) {
      if (!b || !Array.isArray(b.levels)) continue
      for (const lvl of b.levels) {
        if (!lvl || typeof lvl.name !== 'string') continue
        if (lvl.name.trim().toLowerCase() === normalizedFloor) {
          return {
            buildingName: b.name,
            levelName: floorLabel,
            levelIndex: lvl.levelIndex,
          }
        }
      }
    }
  }
  return {
    buildingName: spec.buildings[0]?.name ?? spec.projectName ?? 'Project',
    ...(typeof floorLabel === 'string' && floorLabel.trim() !== ''
      ? { levelName: floorLabel.trim() }
      : {}),
  }
}

function indexBlueprintSpec(
  spec: BlueprintSpec,
  buildingKeys: readonly string[],
): IndexedBlueprintSpec {
  const pending: PendingRawElement[] = []
  const explicitOccurrences = new Map<string, number>()

  const bumpExplicitCount = (explicitId: string | undefined) => {
    if (explicitId === undefined) return
    explicitOccurrences.set(explicitId, (explicitOccurrences.get(explicitId) ?? 0) + 1)
  }

  // First pass: collect raw elements across ALL buildings, ALL storeys, and lightingPlan
  for (let bIdx = 0; bIdx < spec.buildings.length; bIdx++) {
    const building = spec.buildings[bIdx]
    if (!building || !Array.isArray(building.levels)) continue
    const buildingName = building.name ?? `Building ${bIdx}`
    const buildingKey = buildingKeys[bIdx] ?? `bidx:${bIdx}`

    // Sort levels identically to compiler.ts to accumulate lower-storey stackHeightM
    const levelEntries: Array<{
      readonly lvl: (typeof building.levels)[number]
      readonly origIdx: number
      readonly sortKey: number
    }> = []
    for (let lIdx = 0; lIdx < building.levels.length; lIdx++) {
      const lvl = building.levels[lIdx]
      if (!lvl) continue
      const sortKey =
        typeof lvl.levelIndex === 'number' && Number.isInteger(lvl.levelIndex)
          ? lvl.levelIndex
          : lIdx
      levelEntries.push({ lvl, origIdx: lIdx, sortKey })
    }
    levelEntries.sort((a, b) => a.sortKey - b.sortKey || a.origIdx - b.origIdx)

    const baseElevationByOrigIdx = new Map<number, number>()
    let cumY = 0
    for (const entry of levelEntries) {
      baseElevationByOrigIdx.set(entry.origIdx, cumY)
      cumY += finitePositive(entry.lvl.stackHeightM, 3.0)
    }

    const seenLevelIndices = new Map<number, number>()
    for (let lIdx = 0; lIdx < building.levels.length; lIdx++) {
      const level = building.levels[lIdx]
      if (!level) continue

      let levelKey: string
      if (typeof level.levelIndex === 'number' && Number.isInteger(level.levelIndex)) {
        const dupSeq = seenLevelIndices.get(level.levelIndex) ?? 0
        seenLevelIndices.set(level.levelIndex, dupSeq + 1)
        levelKey = dupSeq === 0 ? `l${level.levelIndex}` : `l${level.levelIndex}#${dupSeq}`
      } else {
        levelKey = `li${lIdx}`
      }

      const scopePrefix = `auto:${buildingKey}:${levelKey}`
      const levelBaseElevationM = baseElevationByOrigIdx.get(lIdx) ?? 0
      const levelWallHeightM = finitePositive(level.wallHeightM, 2.8)

      let unauthoredWallIdx = 0
      const walls = Array.isArray(level.walls) ? level.walls : []
      for (let wIdx = 0; wIdx < walls.length; wIdx++) {
        const wall = walls[wIdx]
        if (!wall) continue
        const explicitWallId = cleanOptionalId(wall.id)
        bumpExplicitCount(explicitWallId)
        const fallbackWallId = `${scopePrefix}:wall:${unauthoredWallIdx}`
        if (explicitWallId === undefined) unauthoredWallIdx++

        const effectiveWallId = explicitWallId ?? fallbackWallId
        const wallRawIdx = pending.length

        pending.push({
          explicitId: explicitWallId,
          fallbackId: fallbackWallId,
          kind: 'wall',
          buildingKey,
          levelKey,
          levelBaseElevationM,
          levelWallHeightM,
          locator: {
            buildingName,
            levelName: level.name,
            levelIndex: level.levelIndex,
            path: `buildings[${bIdx}].levels[${lIdx}].walls[${wIdx}]`,
          },
          labels: collectLabels(wall.name),
          payload: { family: 'wall', spec: wall },
        })

        const openings = Array.isArray(wall.openings) ? wall.openings : []
        let unauthoredDoorIdx = 0
        let unauthoredWindowIdx = 0
        for (let oIdx = 0; oIdx < openings.length; oIdx++) {
          const opening = openings[oIdx]
          if (!opening) continue
          const kind: BlueprintElementKind = opening.kind === 'window' ? 'window' : 'door'
          const explicitOpeningId = cleanOptionalId(opening.id)
          bumpExplicitCount(explicitOpeningId)
          const ordinal = kind === 'window' ? unauthoredWindowIdx : unauthoredDoorIdx
          if (explicitOpeningId === undefined) {
            if (kind === 'window') unauthoredWindowIdx++
            else unauthoredDoorIdx++
          }

          pending.push({
            explicitId: explicitOpeningId,
            fallbackId: '',
            hostWallRawIdx: wallRawIdx,
            openingKindOrdinal: ordinal,
            scopePrefix,
            kind,
            buildingKey,
            levelKey,
            levelBaseElevationM,
            levelWallHeightM,
            locator: {
              buildingName,
              levelName: level.name,
              levelIndex: level.levelIndex,
              hostWallId: effectiveWallId,
              path: `buildings[${bIdx}].levels[${lIdx}].walls[${wIdx}].openings[${oIdx}]`,
            },
            labels: collectLabels(opening.name, opening.tag),
            payload: {
              family: 'opening',
              spec: opening,
              hostWallKey: '',
              hostWallStart: wall.start,
              hostWallEnd: wall.end,
            },
          })
        }
      }

      const zones = Array.isArray(level.zones) ? level.zones : []
      let unauthoredZoneIdx = 0
      for (let zIdx = 0; zIdx < zones.length; zIdx++) {
        const zone = zones[zIdx]
        if (!zone) continue
        const explicitId = cleanOptionalId(zone.id)
        bumpExplicitCount(explicitId)
        const fallbackId = `${scopePrefix}:zone:${unauthoredZoneIdx}`
        if (explicitId === undefined) unauthoredZoneIdx++

        pending.push({
          explicitId,
          fallbackId,
          kind: 'zone',
          buildingKey,
          levelKey,
          levelBaseElevationM,
          levelWallHeightM,
          locator: {
            buildingName,
            levelName: level.name,
            levelIndex: level.levelIndex,
            path: `buildings[${bIdx}].levels[${lIdx}].zones[${zIdx}]`,
          },
          labels: collectLabels(zone.name),
          payload: { family: 'zone', spec: zone },
        })
      }

      const slabs = Array.isArray(level.slabs) ? level.slabs : []
      let unauthoredSlabIdx = 0
      for (let sIdx = 0; sIdx < slabs.length; sIdx++) {
        const slab = slabs[sIdx]
        if (!slab) continue
        const explicitId = cleanOptionalId(slab.id)
        bumpExplicitCount(explicitId)
        const fallbackId = `${scopePrefix}:slab:${unauthoredSlabIdx}`
        if (explicitId === undefined) unauthoredSlabIdx++

        pending.push({
          explicitId,
          fallbackId,
          kind: 'slab',
          buildingKey,
          levelKey,
          levelBaseElevationM,
          levelWallHeightM,
          locator: {
            buildingName,
            levelName: level.name,
            levelIndex: level.levelIndex,
            path: `buildings[${bIdx}].levels[${lIdx}].slabs[${sIdx}]`,
          },
          labels: collectLabels(slab.name),
          payload: { family: 'slab', spec: slab },
        })
      }

      const roofs = Array.isArray(level.roofs) ? level.roofs : []
      let unauthoredRoofIdx = 0
      for (let rIdx = 0; rIdx < roofs.length; rIdx++) {
        const roof = roofs[rIdx]
        if (!roof) continue
        const explicitId = cleanOptionalId(roof.id)
        bumpExplicitCount(explicitId)
        const fallbackId = `${scopePrefix}:roof:${unauthoredRoofIdx}`
        if (explicitId === undefined) unauthoredRoofIdx++

        pending.push({
          explicitId,
          fallbackId,
          kind: 'roof',
          buildingKey,
          levelKey,
          levelBaseElevationM,
          levelWallHeightM,
          locator: {
            buildingName,
            levelName: level.name,
            levelIndex: level.levelIndex,
            path: `buildings[${bIdx}].levels[${lIdx}].roofs[${rIdx}]`,
          },
          labels: collectLabels(roof.name),
          payload: { family: 'roof', spec: roof },
        })
      }

      const stairs = Array.isArray(level.stairs) ? level.stairs : []
      let unauthoredStairIdx = 0
      for (let stIdx = 0; stIdx < stairs.length; stIdx++) {
        const stair = stairs[stIdx]
        if (!stair) continue
        const explicitId = cleanOptionalId(stair.id)
        bumpExplicitCount(explicitId)
        const fallbackId = `${scopePrefix}:stair:${unauthoredStairIdx}`
        if (explicitId === undefined) unauthoredStairIdx++

        pending.push({
          explicitId,
          fallbackId,
          kind: 'stair',
          buildingKey,
          levelKey,
          levelBaseElevationM,
          levelWallHeightM,
          locator: {
            buildingName,
            levelName: level.name,
            levelIndex: level.levelIndex,
            path: `buildings[${bIdx}].levels[${lIdx}].stairs[${stIdx}]`,
          },
          labels: collectLabels(stair.name),
          payload: { family: 'stair', spec: stair },
        })
      }

      const fences = Array.isArray(level.fences) ? level.fences : []
      let unauthoredFenceIdx = 0
      for (let fIdx = 0; fIdx < fences.length; fIdx++) {
        const fence = fences[fIdx]
        if (!fence) continue
        const explicitId = cleanOptionalId(fence.id)
        bumpExplicitCount(explicitId)
        const fallbackId = `${scopePrefix}:fence:${unauthoredFenceIdx}`
        if (explicitId === undefined) unauthoredFenceIdx++

        pending.push({
          explicitId,
          fallbackId,
          kind: 'fence',
          buildingKey,
          levelKey,
          levelBaseElevationM,
          levelWallHeightM,
          locator: {
            buildingName,
            levelName: level.name,
            levelIndex: level.levelIndex,
            path: `buildings[${bIdx}].levels[${lIdx}].fences[${fIdx}]`,
          },
          labels: collectLabels(fence.name),
          payload: { family: 'fence', spec: fence },
        })
      }
    }
  }

  const lightingPlan = Array.isArray(spec.lightingPlan) ? spec.lightingPlan : []
  let unauthoredLightingIdx = 0
  for (let liIdx = 0; liIdx < lightingPlan.length; liIdx++) {
    const fixture = lightingPlan[liIdx]
    if (!fixture) continue
    const explicitId = cleanOptionalId(fixture.id)
    bumpExplicitCount(explicitId)
    const fallbackId = `auto:lighting:${unauthoredLightingIdx}`
    if (explicitId === undefined) unauthoredLightingIdx++
    const levelMeta = resolveLightingLevelMeta(spec, fixture.floor)

    pending.push({
      explicitId,
      fallbackId,
      kind: 'lighting',
      buildingKey: 'lighting',
      levelKey: 'lighting',
      locator: {
        ...levelMeta,
        path: `lightingPlan[${liIdx}]`,
      },
      labels: collectLabels(fixture.label),
      payload: { family: 'lighting', spec: fixture },
    })
  }

  // Second pass: finalize pairing keys, hostWallKey, duplicate maps, and lookup tables
  const elements: ExtractedElement[] = []
  const byPairKey = new Map<string, ExtractedElement>()
  const byUniqueWrittenId = new Map<string, ExtractedElement>()
  const byExplicitPositionalId = new Map<string, ExtractedElement>()
  const duplicateExplicitIds = new Map<string, ExtractedElement[]>()
  const byLabel = new Map<string, ExtractedElement>()
  const byKindList = new Map<BlueprintElementKind | 'opening', ExtractedElement[]>()
  const dupOrdinal = new Map<string, number>()
  const resolvedPairKeyByRawIdx: string[] = []

  const pushKind = (k: BlueprintElementKind | 'opening', elem: ExtractedElement) => {
    const list = byKindList.get(k)
    if (list) list.push(elem)
    else byKindList.set(k, [elem])
  }

  for (let rawIdx = 0; rawIdx < pending.length; rawIdx++) {
    const raw = pending[rawIdx]!
    const resolvedHostWallKey =
      raw.payload.family === 'opening' && raw.hostWallRawIdx !== undefined
        ? (resolvedPairKeyByRawIdx[raw.hostWallRawIdx] ?? '')
        : ''
    const resolvedFallbackId =
      raw.payload.family === 'opening'
        ? `${raw.scopePrefix}:${resolvedHostWallKey}:${raw.kind}:${raw.openingKindOrdinal ?? 0}`
        : raw.fallbackId

    let pairKey: string
    let displayId: string
    let writtenId: boolean

    if (raw.explicitId !== undefined) {
      const count = explicitOccurrences.get(raw.explicitId) ?? 1
      displayId = raw.explicitId
      if (count > 1) {
        const occ = dupOrdinal.get(raw.explicitId) ?? 0
        dupOrdinal.set(raw.explicitId, occ + 1)
        pairKey = `dup:${raw.explicitId}#${occ}`
        writtenId = false
      } else if (isAutoPositionalId(raw.explicitId)) {
        pairKey = `posid:${raw.explicitId}`
        writtenId = false
      } else {
        pairKey = `id:${raw.explicitId}`
        writtenId = true
      }
    } else {
      pairKey = resolvedFallbackId
      displayId = resolvedFallbackId
      writtenId = false
    }

    resolvedPairKeyByRawIdx[rawIdx] = pairKey

    const finalizedPayload: ExtractedPayload =
      raw.payload.family === 'opening'
        ? { ...raw.payload, hostWallKey: resolvedHostWallKey }
        : raw.payload

    const elem: ExtractedElement = {
      pairKey,
      displayId,
      ...(raw.explicitId !== undefined ? { rawExplicitId: raw.explicitId } : {}),
      writtenId,
      kind: raw.kind,
      buildingKey: raw.buildingKey,
      levelKey: raw.levelKey,
      ...(raw.levelBaseElevationM !== undefined
        ? { levelBaseElevationM: raw.levelBaseElevationM }
        : {}),
      ...(raw.levelWallHeightM !== undefined ? { levelWallHeightM: raw.levelWallHeightM } : {}),
      locator: raw.locator,
      labels: raw.labels,
      payload: finalizedPayload,
    }

    elements.push(elem)
    byPairKey.set(pairKey, elem)

    if (raw.explicitId !== undefined) {
      const count = explicitOccurrences.get(raw.explicitId) ?? 1
      if (count > 1) {
        const dupList = duplicateExplicitIds.get(raw.explicitId)
        if (dupList) dupList.push(elem)
        else duplicateExplicitIds.set(raw.explicitId, [elem])
      } else if (writtenId) {
        byUniqueWrittenId.set(raw.explicitId, elem)
      } else {
        byExplicitPositionalId.set(raw.explicitId, elem)
      }
    }

    for (const label of raw.labels) {
      const existing = byLabel.get(label)
      if (!existing || (existing.writtenId && !elem.writtenId)) {
        byLabel.set(label, elem)
      }
    }

    pushKind(elem.kind, elem)
    if (elem.kind === 'door' || elem.kind === 'window') {
      pushKind('opening', elem)
    }
  }

  return {
    elements,
    byPairKey,
    byUniqueWrittenId,
    byExplicitPositionalId,
    duplicateExplicitIds,
    byLabel,
    byKindList,
  }
}

function isLevelStoreyRehosted(
  beforeElem: ExtractedElement,
  afterElem: ExtractedElement,
): boolean {
  return (
    beforeElem.buildingKey !== afterElem.buildingKey ||
    beforeElem.levelKey !== afterElem.levelKey
  )
}

function checkStoreyElevationShift(
  beforeElem: ExtractedElement,
  afterElem: ExtractedElement,
  toleranceM: number,
  prefix: string,
): { readonly change: 'moved'; readonly detail: string } | null {
  if (
    beforeElem.levelBaseElevationM !== undefined &&
    afterElem.levelBaseElevationM !== undefined &&
    exceedsTolerance(
      Math.abs(beforeElem.levelBaseElevationM - afterElem.levelBaseElevationM),
      toleranceM,
    )
  ) {
    return {
      change: 'moved',
      detail: `${prefix} storey base elevation shifted from ${fmtNum(beforeElem.levelBaseElevationM)}m to ${fmtNum(afterElem.levelBaseElevationM)}m`,
    }
  }
  return null
}

function resolveOpeningWorldPose(
  payload: Extract<ExtractedPayload, { family: 'opening' }>,
): {
  readonly worldPos: Point2
  readonly hasTangent: boolean
  readonly tangentAngleRad: number
} {
  const { hostWallStart: start, hostWallEnd: end, spec } = payload
  const offsetM = spec.offsetM
  if (
    !isFinitePoint2(start) ||
    !isFinitePoint2(end) ||
    typeof offsetM !== 'number' ||
    !Number.isFinite(offsetM)
  ) {
    return {
      worldPos: [Number.NaN, Number.NaN],
      hasTangent: false,
      tangentAngleRad: Number.NaN,
    }
  }
  const wallDx = end[0] - start[0]
  const wallDz = end[1] - start[1]
  const wallLen = Math.hypot(wallDx, wallDz)
  if (wallLen > 1e-9) {
    const ux = wallDx / wallLen
    const uz = wallDz / wallLen
    return {
      worldPos: [start[0] + ux * offsetM, start[1] + uz * offsetM],
      hasTangent: true,
      tangentAngleRad: Math.atan2(uz, ux),
    }
  }
  return {
    worldPos: [start[0], start[1]],
    hasTangent: false,
    tangentAngleRad: 0,
  }
}

function comparePairedElements(
  beforeElem: ExtractedElement,
  afterElem: ExtractedElement,
  beforeIndex: IndexedBlueprintSpec,
  afterIndex: IndexedBlueprintSpec,
  toleranceM: number,
  angleToleranceDeg: number,
): { readonly change: BlueprintChangeKind; readonly detail: string } | null {
  const angleToleranceRad = (angleToleranceDeg * Math.PI) / 180
  const pA = beforeElem.payload
  const pB = afterElem.payload

  if (pA.family !== pB.family) {
    if (isLevelStoreyRehosted(beforeElem, afterElem)) {
      return {
        change: 'rehosted',
        detail: `Element rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
      }
    }
    return {
      change: 'changed',
      detail: `Element kind changed from "${beforeElem.kind}" to "${afterElem.kind}"`,
    }
  }

  switch (pA.family) {
    case 'wall': {
      const wA = pA.spec
      const wB = (pB as Extract<ExtractedPayload, { family: 'wall' }>).spec
      if (isLevelStoreyRehosted(beforeElem, afterElem)) {
        return {
          change: 'rehosted',
          detail: `Wall rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      const startShift = dist2(wA.start, wB.start)
      const endShift = dist2(wA.end, wB.end)
      if (exceedsTolerance(startShift, toleranceM) || exceedsTolerance(endShift, toleranceM)) {
        const lenA = dist2(wA.start, wA.end)
        const lenB = dist2(wB.start, wB.end)
        if (!nearlyEqual(lenA, lenB, toleranceM)) {
          return {
            change: 'resized',
            detail: `Wall length changed from ${fmtNum(lenA)}m to ${fmtNum(lenB)}m`,
          }
        }
        const dx = wB.start[0] - wA.start[0]
        const dz = wB.start[1] - wA.start[1]
        const endMatchesTranslation = !exceedsTolerance(
          Math.hypot(wA.end[0] + dx - wB.end[0], wA.end[1] + dz - wB.end[1]),
          toleranceM,
        )
        return {
          change: 'moved',
          detail: endMatchesTranslation
            ? `Wall moved by (${fmtSigned(dx)}m, ${fmtSigned(dz)}m)`
            : `Wall endpoints rotated/moved (length ${fmtNum(lenB)}m unchanged)`,
        }
      }

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Wall')
      if (elevShift !== null) return elevShift

      if (!optNearlyEqual(wA.thicknessM, wB.thicknessM, toleranceM)) {
        return {
          change: 'rethickened',
          detail: `Wall thicknessM changed from ${fmtOptM(wA.thicknessM)} to ${fmtOptM(wB.thicknessM)}`,
        }
      }

      const effHeightA = wA.heightM ?? beforeElem.levelWallHeightM ?? 2.8
      const effHeightB = wB.heightM ?? afterElem.levelWallHeightM ?? 2.8
      if (!nearlyEqual(effHeightA, effHeightB, toleranceM)) {
        return {
          change: 'changed',
          detail: `Wall heightM changed from ${fmtNum(effHeightA)}m to ${fmtNum(effHeightB)}m`,
        }
      }
      if (wA.isExterior !== wB.isExterior) {
        return {
          change: 'changed',
          detail: `Wall isExterior changed from ${wA.isExterior} to ${wB.isExterior}`,
        }
      }
      if (
        wA.exteriorColor !== wB.exteriorColor ||
        wA.interiorColor !== wB.interiorColor ||
        !deepEqualJson(wA.surfacePlan, wB.surfacePlan)
      ) {
        return {
          change: 'changed',
          detail: 'Wall finish/color properties changed',
        }
      }

      if ((wA.name ?? '') !== (wB.name ?? '')) {
        return {
          change: 'relabeled',
          detail: `Wall relabeled from "${wA.name ?? ''}" to "${wB.name ?? ''}"`,
        }
      }
      return null
    }

    case 'opening': {
      const oA = pA.spec
      const pOpenB = pB as Extract<ExtractedPayload, { family: 'opening' }>
      const oB = pOpenB.spec
      const beforeHost = pA.hostWallKey ? beforeIndex.byPairKey.get(pA.hostWallKey) : undefined
      const pairedAfterHostKey = beforeHost
        ? (resolvePairedAfterElement(beforeHost, beforeIndex, afterIndex)?.pairKey ?? pA.hostWallKey)
        : pA.hostWallKey
      if (
        isLevelStoreyRehosted(beforeElem, afterElem) ||
        pairedAfterHostKey !== pOpenB.hostWallKey
      ) {
        return {
          change: 'rehosted',
          detail: `Opening rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      if (
        !nearlyEqual(oA.widthM, oB.widthM, toleranceM) ||
        !nearlyEqual(oA.heightM, oB.heightM, toleranceM)
      ) {
        return {
          change: 'resized',
          detail: `Opening size changed from ${fmtNum(oA.widthM)}m x ${fmtNum(oA.heightM)}m to ${fmtNum(oB.widthM)}m x ${fmtNum(oB.heightM)}m`,
        }
      }

      const poseA = resolveOpeningWorldPose(pA)
      const poseB = resolveOpeningWorldPose(pOpenB)
      const worldShift = dist2(poseA.worldPos, poseB.worldPos)
      const hostEndpointsUnchanged =
        !exceedsTolerance(dist2(pA.hostWallStart, pOpenB.hostWallStart), toleranceM) &&
        !exceedsTolerance(dist2(pA.hostWallEnd, pOpenB.hostWallEnd), toleranceM)

      if (exceedsTolerance(worldShift, toleranceM)) {
        return {
          change: 'moved',
          detail:
            hostEndpointsUnchanged && !nearlyEqual(oA.offsetM, oB.offsetM, toleranceM)
              ? `Opening offsetM shifted along wall from ${fmtNum(oA.offsetM)}m to ${fmtNum(oB.offsetM)}m`
              : `Opening shifted in world plan by ${fmtNum(worldShift)}m due to host wall / offset movement`,
        }
      }

      if (poseA.hasTangent !== poseB.hasTangent) {
        return {
          change: 'changed',
          detail: 'Opening host wall degenerated to/from zero length',
        }
      }

      if (!poseA.hasTangent || !poseB.hasTangent) {
        if (!nearlyEqual(oA.offsetM, oB.offsetM, toleranceM)) {
          return {
            change: 'moved',
            detail: `Opening offsetM shifted along wall from ${fmtNum(oA.offsetM)}m to ${fmtNum(oB.offsetM)}m`,
          }
        }
      }

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Opening')
      if (elevShift !== null) return elevShift

      if (poseA.hasTangent && poseB.hasTangent) {
        const tangentDeltaRad = angleDeltaRad(poseA.tangentAngleRad, poseB.tangentAngleRad)
        if (exceedsTolerance(tangentDeltaRad, angleToleranceRad)) {
          return {
            change: 'changed',
            detail: `Opening host wall orientation rotated/reversed by ${fmtNum((tangentDeltaRad * 180) / Math.PI)}deg`,
          }
        }
      }

      if (oA.kind !== oB.kind) {
        return {
          change: 'changed',
          detail: `Opening kind changed from "${oA.kind}" to "${oB.kind}"`,
        }
      }
      if (!optNearlyEqual(oA.sillHeightM, oB.sillHeightM, toleranceM)) {
        return {
          change: 'changed',
          detail: `Opening sillHeightM changed from ${fmtOptM(oA.sillHeightM)} to ${fmtOptM(oB.sillHeightM)}`,
        }
      }
      if (
        oA.doorType !== oB.doorType ||
        oA.windowType !== oB.windowType ||
        oA.leafCount !== oB.leafCount ||
        oA.color !== oB.color
      ) {
        return {
          change: 'changed',
          detail: 'Opening schedule/type attributes changed',
        }
      }

      if ((oA.name ?? '') !== (oB.name ?? '') || (oA.tag ?? '') !== (oB.tag ?? '')) {
        return {
          change: 'relabeled',
          detail: `Opening relabeled from "${oA.name ?? oA.tag ?? ''}" to "${oB.name ?? oB.tag ?? ''}"`,
        }
      }
      return null
    }

    case 'zone': {
      const zA = pA.spec
      const zB = (pB as Extract<ExtractedPayload, { family: 'zone' }>).spec
      if (isLevelStoreyRehosted(beforeElem, afterElem)) {
        return {
          change: 'rehosted',
          detail: `Zone rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      const polyDelta = classifyPolygonDelta(
        zA.polygon,
        undefined,
        zB.polygon,
        undefined,
        toleranceM,
        'Zone',
      )
      if (polyDelta !== null) return polyDelta

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Zone')
      if (elevShift !== null) return elevShift

      const effCeilA = zA.ceilingHeightM ?? beforeElem.levelWallHeightM ?? 2.8
      const effCeilB = zB.ceilingHeightM ?? afterElem.levelWallHeightM ?? 2.8
      if (!nearlyEqual(effCeilA, effCeilB, toleranceM)) {
        return {
          change: 'changed',
          detail: `Zone ceilingHeightM changed from ${fmtNum(effCeilA)}m to ${fmtNum(effCeilB)}m`,
        }
      }
      if (
        zA.color !== zB.color ||
        !deepEqualJson(zA.finishSpec, zB.finishSpec) ||
        !deepEqualJson(zA.surfacePlan, zB.surfacePlan) ||
        !deepEqualJson(zA.furnishingPlan, zB.furnishingPlan)
      ) {
        return {
          change: 'changed',
          detail: 'Zone finish/plan attributes changed',
        }
      }

      if (zA.name !== zB.name) {
        return {
          change: 'relabeled',
          detail: `Zone relabeled from "${zA.name}" to "${zB.name}"`,
        }
      }
      return null
    }

    case 'slab': {
      const sA = pA.spec
      const sB = (pB as Extract<ExtractedPayload, { family: 'slab' }>).spec
      if (isLevelStoreyRehosted(beforeElem, afterElem)) {
        return {
          change: 'rehosted',
          detail: `Slab rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      const polyDelta = classifyPolygonDelta(
        sA.polygon,
        sA.holes,
        sB.polygon,
        sB.holes,
        toleranceM,
        'Slab',
      )
      if (polyDelta !== null) return polyDelta

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Slab')
      if (elevShift !== null) return elevShift

      if (
        !optNearlyEqual(sA.elevationM, sB.elevationM, toleranceM) ||
        !optNearlyEqual(sA.thicknessM, sB.thicknessM, toleranceM) ||
        sA.isOutdoor !== sB.isOutdoor ||
        sA.color !== sB.color
      ) {
        return {
          change: 'changed',
          detail: 'Slab structural/elevation properties changed',
        }
      }

      if (sA.name !== sB.name) {
        return {
          change: 'relabeled',
          detail: `Slab relabeled from "${sA.name}" to "${sB.name}"`,
        }
      }
      return null
    }

    case 'roof': {
      const rA = pA.spec
      const rB = (pB as Extract<ExtractedPayload, { family: 'roof' }>).spec
      if (isLevelStoreyRehosted(beforeElem, afterElem)) {
        return {
          change: 'rehosted',
          detail: `Roof segment rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      if (
        !nearlyEqual(rA.widthM, rB.widthM, toleranceM) ||
        !nearlyEqual(rA.depthM, rB.depthM, toleranceM)
      ) {
        return {
          change: 'resized',
          detail: `Roof footprint changed from ${fmtNum(rA.widthM)}m x ${fmtNum(rA.depthM)}m to ${fmtNum(rB.widthM)}m x ${fmtNum(rB.depthM)}m`,
        }
      }

      if (exceedsTolerance(dist3(rA.position, rB.position), toleranceM)) {
        const dx =
          (Array.isArray(rB.position) ? rB.position[0] : Number.NaN) -
          (Array.isArray(rA.position) ? rA.position[0] : Number.NaN)
        const dy =
          (Array.isArray(rB.position) ? rB.position[1] : Number.NaN) -
          (Array.isArray(rA.position) ? rA.position[1] : Number.NaN)
        const dz =
          (Array.isArray(rB.position) ? rB.position[2] : Number.NaN) -
          (Array.isArray(rA.position) ? rA.position[2] : Number.NaN)
        return {
          change: 'moved',
          detail: `Roof position shifted by (${fmtSigned(dx)}m, ${fmtSigned(dy)}m, ${fmtSigned(dz)}m)`,
        }
      }

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Roof segment')
      if (elevShift !== null) return elevShift

      if (
        rA.roofType !== rB.roofType ||
        !nearlyEqual(rA.pitchDeg, rB.pitchDeg, angleToleranceDeg) ||
        !angleOptNearlyEqual(rA.rotationRad, rB.rotationRad, angleToleranceRad) ||
        !optNearlyEqual(rA.overhangM, rB.overhangM, toleranceM) ||
        !optNearlyEqual(rA.wallHeightM, rB.wallHeightM, toleranceM) ||
        rA.topColor !== rB.topColor ||
        rA.wallColor !== rB.wallColor ||
        rA.edgeColor !== rB.edgeColor ||
        !deepEqualJson(rA.surfacePlan, rB.surfacePlan)
      ) {
        return {
          change: 'changed',
          detail: 'Roof profile/pitch/orientation properties changed',
        }
      }

      if (rA.name !== rB.name) {
        return {
          change: 'relabeled',
          detail: `Roof segment relabeled from "${rA.name}" to "${rB.name}"`,
        }
      }
      return null
    }

    case 'stair': {
      const stA = pA.spec
      const stB = (pB as Extract<ExtractedPayload, { family: 'stair' }>).spec
      if (isLevelStoreyRehosted(beforeElem, afterElem)) {
        return {
          change: 'rehosted',
          detail: `Stair rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      if (
        !nearlyEqual(stA.widthM, stB.widthM, toleranceM) ||
        !nearlyEqual(stA.totalRiseM, stB.totalRiseM, toleranceM) ||
        !nearlyEqual(stA.lengthM, stB.lengthM, toleranceM)
      ) {
        return {
          change: 'resized',
          detail: `Stair dimensions changed from ${fmtNum(stA.widthM)}m x ${fmtNum(stA.lengthM)}m (rise ${fmtNum(stA.totalRiseM)}m) to ${fmtNum(stB.widthM)}m x ${fmtNum(stB.lengthM)}m (rise ${fmtNum(stB.totalRiseM)}m)`,
        }
      }

      if (exceedsTolerance(dist3(stA.position, stB.position), toleranceM)) {
        const dx =
          (Array.isArray(stB.position) ? stB.position[0] : Number.NaN) -
          (Array.isArray(stA.position) ? stA.position[0] : Number.NaN)
        const dy =
          (Array.isArray(stB.position) ? stB.position[1] : Number.NaN) -
          (Array.isArray(stA.position) ? stA.position[1] : Number.NaN)
        const dz =
          (Array.isArray(stB.position) ? stB.position[2] : Number.NaN) -
          (Array.isArray(stA.position) ? stA.position[2] : Number.NaN)
        return {
          change: 'moved',
          detail: `Stair position shifted by (${fmtSigned(dx)}m, ${fmtSigned(dy)}m, ${fmtSigned(dz)}m)`,
        }
      }

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Stair')
      if (elevShift !== null) return elevShift

      if (
        stA.stepCount !== stB.stepCount ||
        !angleOptNearlyEqual(stA.rotationRad, stB.rotationRad, angleToleranceRad) ||
        stA.color !== stB.color
      ) {
        return {
          change: 'changed',
          detail: 'Stair stepCount/orientation/color changed',
        }
      }

      if ((stA.name ?? '') !== (stB.name ?? '')) {
        return {
          change: 'relabeled',
          detail: `Stair relabeled from "${stA.name ?? ''}" to "${stB.name ?? ''}"`,
        }
      }
      return null
    }

    case 'fence': {
      const fA = pA.spec
      const fB = (pB as Extract<ExtractedPayload, { family: 'fence' }>).spec
      if (isLevelStoreyRehosted(beforeElem, afterElem)) {
        return {
          change: 'rehosted',
          detail: `Fence rehosted from ${fmtLocatorSummary(beforeElem.locator)} to ${fmtLocatorSummary(afterElem.locator)}`,
        }
      }

      const lenA = dist2(fA.start, fA.end)
      const lenB = dist2(fB.start, fB.end)
      if (!nearlyEqual(lenA, lenB, toleranceM) || !nearlyEqual(fA.heightM, fB.heightM, toleranceM)) {
        return {
          change: 'resized',
          detail: `Fence size changed from length ${fmtNum(lenA)}m / height ${fmtNum(fA.heightM)}m to length ${fmtNum(lenB)}m / height ${fmtNum(fB.heightM)}m`,
        }
      }

      if (
        exceedsTolerance(dist2(fA.start, fB.start), toleranceM) ||
        exceedsTolerance(dist2(fA.end, fB.end), toleranceM)
      ) {
        const dx = fB.start[0] - fA.start[0]
        const dz = fB.start[1] - fA.start[1]
        const endMatchesTranslation = !exceedsTolerance(
          Math.hypot(fA.end[0] + dx - fB.end[0], fA.end[1] + dz - fB.end[1]),
          toleranceM,
        )
        return {
          change: 'moved',
          detail: endMatchesTranslation
            ? `Fence moved by (${fmtSigned(dx)}m, ${fmtSigned(dz)}m)`
            : `Fence endpoints rotated/moved (length ${fmtNum(lenB)}m unchanged)`,
        }
      }

      const elevShift = checkStoreyElevationShift(beforeElem, afterElem, toleranceM, 'Fence')
      if (elevShift !== null) return elevShift

      if (fA.color !== fB.color) {
        return {
          change: 'changed',
          detail: `Fence color changed from "${fA.color ?? ''}" to "${fB.color ?? ''}"`,
        }
      }

      if ((fA.name ?? '') !== (fB.name ?? '')) {
        return {
          change: 'relabeled',
          detail: `Fence relabeled from "${fA.name ?? ''}" to "${fB.name ?? ''}"`,
        }
      }
      return null
    }

    case 'lighting': {
      const lA = pA.spec
      const lB = (pB as Extract<ExtractedPayload, { family: 'lighting' }>).spec
      if (lA.floor !== lB.floor || lA.room !== lB.room) {
        return {
          change: 'rehosted',
          detail: `Lighting fixture rehosted from "${lA.floor} / ${lA.room}" to "${lB.floor} / ${lB.room}"`,
        }
      }

      if (exceedsTolerance(dist3(lA.position, lB.position), toleranceM)) {
        const dx =
          (Array.isArray(lB.position) ? lB.position[0] : Number.NaN) -
          (Array.isArray(lA.position) ? lA.position[0] : Number.NaN)
        const dy =
          (Array.isArray(lB.position) ? lB.position[1] : Number.NaN) -
          (Array.isArray(lA.position) ? lA.position[1] : Number.NaN)
        const dz =
          (Array.isArray(lB.position) ? lB.position[2] : Number.NaN) -
          (Array.isArray(lA.position) ? lA.position[2] : Number.NaN)
        return {
          change: 'moved',
          detail: `Lighting fixture moved by (${fmtSigned(dx)}m, ${fmtSigned(dy)}m, ${fmtSigned(dz)}m)`,
        }
      }

      if (lA.code !== lB.code || lA.switchCircuit !== lB.switchCircuit) {
        return {
          change: 'changed',
          detail: `Lighting code/circuit changed (${lA.code}/${lA.switchCircuit ?? 'none'} -> ${lB.code}/${lB.switchCircuit ?? 'none'})`,
        }
      }

      if (lA.label !== lB.label) {
        return {
          change: 'relabeled',
          detail: `Lighting fixture relabeled from "${lA.label}" to "${lB.label}"`,
        }
      }
      return null
    }
  }
}

function findPositionalCandidateLocator(
  indexed: IndexedBlueprintSpec,
  targetId: string,
): BlueprintElementLocator | undefined {
  const byPos = indexed.byExplicitPositionalId.get(targetId)
  if (byPos) return byPos.locator

  const byPair = indexed.byPairKey.get(targetId)
  if (byPair) return byPair.locator

  const byLabel = indexed.byLabel.get(targetId)
  if (byLabel) return byLabel.locator

  const match = POSITIONAL_PREFIX_RE.exec(targetId)
  if (!match) return undefined
  const rawKind = match[1]!.toLowerCase()
  const idx = Number.parseInt(match[2]!, 10)
  if (!Number.isFinite(idx) || idx < 0) return undefined

  let lookupKind: BlueprintElementKind | 'opening'
  switch (rawKind) {
    case 'room':
    case 'zone':
      lookupKind = 'zone'
      break
    case 'light':
    case 'lighting':
      lookupKind = 'lighting'
      break
    case 'opening':
      lookupKind = 'opening'
      break
    default:
      lookupKind = rawKind as BlueprintElementKind
      break
  }

  return indexed.byKindList.get(lookupKind)?.[idx]?.locator
}

function resolvePairedAfterElement(
  beforeElem: ExtractedElement,
  beforeIndex: IndexedBlueprintSpec,
  afterIndex: IndexedBlueprintSpec,
): ExtractedElement | undefined {
  const direct = afterIndex.byPairKey.get(beforeElem.pairKey)
  if (direct !== undefined) return direct

  if (beforeElem.rawExplicitId === undefined) {
    if (beforeElem.payload.family === 'opening' && beforeElem.payload.hostWallKey) {
      const beforeHost = beforeIndex.byPairKey.get(beforeElem.payload.hostWallKey)
      const pairedHost = beforeHost
        ? resolvePairedAfterElement(beforeHost, beforeIndex, afterIndex)
        : undefined
      if (pairedHost && pairedHost.pairKey !== beforeElem.payload.hostWallKey) {
        const needle = `:${beforeElem.payload.hostWallKey}:`
        const idx = beforeElem.pairKey.indexOf(needle)
        if (idx >= 0) {
          const remappedKey =
            beforeElem.pairKey.slice(0, idx) +
            `:${pairedHost.pairKey}:` +
            beforeElem.pairKey.slice(idx + needle.length)
          return afterIndex.byPairKey.get(remappedKey)
        }
      }
    }
    return undefined
  }
  const explicitId = beforeElem.rawExplicitId

  // WS4-O3: Unique on before (`id:X` / `posid:X`) <-> first duplicate `dup:X#0` on after
  if (!beforeIndex.duplicateExplicitIds.has(explicitId)) {
    return afterIndex.byPairKey.get(`dup:${explicitId}#0`)
  }

  // WS4-O3: First duplicate `dup:X#0` on before <-> unique (`id:X` / `posid:X`) on after
  if (
    beforeElem.pairKey === `dup:${explicitId}#0` &&
    !afterIndex.duplicateExplicitIds.has(explicitId)
  ) {
    return (
      afterIndex.byUniqueWrittenId.get(explicitId) ??
      afterIndex.byExplicitPositionalId.get(explicitId)
    )
  }

  return undefined
}

function computeDiffInternal(
  beforeIndex: IndexedBlueprintSpec,
  afterIndex: IndexedBlueprintSpec,
  toleranceM: number,
  angleToleranceDeg: number,
): {
  readonly unchangedCount: number
  readonly changed: BlueprintImpactChange[]
  readonly changesByWrittenId: ReadonlyMap<string, BlueprintImpactChange>
} {
  let unchangedCount = 0
  const changed: BlueprintImpactChange[] = []
  const changesByWrittenId = new Map<string, BlueprintImpactChange>()
  const visitedAfterKeys = new Set<string>()

  for (const beforeElem of beforeIndex.elements) {
    const afterElem = resolvePairedAfterElement(beforeElem, beforeIndex, afterIndex)
    if (!afterElem) {
      const entry: BlueprintImpactChange = {
        id: beforeElem.displayId,
        writtenId: beforeElem.writtenId,
        kind: beforeElem.kind,
        change: 'vanished',
        detail: `${beforeElem.kind} "${beforeElem.displayId}" was removed from ${fmtLocatorSummary(beforeElem.locator)}`,
        before: beforeElem.locator,
      }
      changed.push(entry)
      if (beforeElem.writtenId && beforeElem.rawExplicitId !== undefined) {
        changesByWrittenId.set(beforeElem.rawExplicitId, entry)
      }
      continue
    }

    visitedAfterKeys.add(afterElem.pairKey)
    const delta = comparePairedElements(
      beforeElem,
      afterElem,
      beforeIndex,
      afterIndex,
      toleranceM,
      angleToleranceDeg,
    )
    if (delta === null) {
      unchangedCount++
      continue
    }

    const entry: BlueprintImpactChange = {
      id: afterElem.displayId,
      writtenId: beforeElem.writtenId && afterElem.writtenId,
      kind: afterElem.kind,
      change: delta.change,
      detail: delta.detail,
      before: beforeElem.locator,
      after: afterElem.locator,
    }
    changed.push(entry)
    if (entry.writtenId && afterElem.rawExplicitId !== undefined) {
      changesByWrittenId.set(afterElem.rawExplicitId, entry)
    }
  }

  for (const afterElem of afterIndex.elements) {
    if (visitedAfterKeys.has(afterElem.pairKey)) continue
    const entry: BlueprintImpactChange = {
      id: afterElem.displayId,
      writtenId: afterElem.writtenId,
      kind: afterElem.kind,
      change: 'appeared',
      detail: `${afterElem.kind} "${afterElem.displayId}" appeared in ${fmtLocatorSummary(afterElem.locator)}`,
      after: afterElem.locator,
    }
    changed.push(entry)
    if (afterElem.writtenId && afterElem.rawExplicitId !== undefined) {
      changesByWrittenId.set(afterElem.rawExplicitId, entry)
    }
  }

  return { unchangedCount, changed, changesByWrittenId }
}

function evaluateLocksAgainstIndex(
  beforeIndex: IndexedBlueprintSpec,
  afterIndex: IndexedBlueprintSpec,
  changesByWrittenId: ReadonlyMap<string, BlueprintImpactChange>,
  locked: readonly string[],
): BlueprintLockReport {
  if (locked.length === 0) {
    return {
      ok: true,
      checked: false,
      locked: [],
      violations: [],
      refused: [],
    }
  }

  const violations: BlueprintLockViolation[] = []
  const refused: BlueprintLockRefusal[] = []

  for (const targetId of locked) {
    const dupBefore = beforeIndex.duplicateExplicitIds.get(targetId)
    const dupAfter = afterIndex.duplicateExplicitIds.get(targetId)
    if (dupBefore !== undefined || dupAfter !== undefined) {
      const beforeLoc =
        dupBefore?.[0]?.locator ??
        beforeIndex.byUniqueWrittenId.get(targetId)?.locator ??
        beforeIndex.byExplicitPositionalId.get(targetId)?.locator
      const afterLoc =
        dupAfter?.[0]?.locator ??
        afterIndex.byUniqueWrittenId.get(targetId)?.locator ??
        afterIndex.byExplicitPositionalId.get(targetId)?.locator
      const where =
        dupBefore !== undefined && dupAfter !== undefined
          ? `both before (${dupBefore.length}x) and after (${dupAfter.length}x) BlueprintSpecs`
          : dupBefore !== undefined
            ? `before BlueprintSpec (${dupBefore.length}x)`
            : `after BlueprintSpec (${dupAfter!.length}x)`
      refused.push({
        code: 'BP-LOCK-UNNAMED',
        id: targetId,
        message: `Cannot lock "${targetId}": duplicate explicit id appears in ${where}, making pairing ambiguous.`,
        hint: `Assign a unique semantic id to each element (e.g. id="${targetId}_1", id="${targetId}_2") in both BlueprintSpecs and lock that id.`,
        ...(beforeLoc !== undefined ? { before: beforeLoc } : {}),
        ...(afterLoc !== undefined ? { after: afterLoc } : {}),
      })
      continue
    }

    if (isAutoPositionalId(targetId)) {
      const beforeLoc = findPositionalCandidateLocator(beforeIndex, targetId)
      const afterLoc = findPositionalCandidateLocator(afterIndex, targetId)
      refused.push({
        code: 'BP-LOCK-UNNAMED',
        id: targetId,
        message: `Cannot lock auto-positional identifier "${targetId}"; positional indices are unstable across edits.`,
        hint: LOCK_UNNAMED_HINT,
        ...(beforeLoc !== undefined ? { before: beforeLoc } : {}),
        ...(afterLoc !== undefined ? { after: afterLoc } : {}),
      })
      continue
    }

    const writtenBefore = beforeIndex.byUniqueWrittenId.get(targetId)
    const writtenAfter = afterIndex.byUniqueWrittenId.get(targetId)
    if (writtenBefore === undefined && writtenAfter === undefined) {
      const labelBefore = beforeIndex.byLabel.get(targetId)?.locator
      const labelAfter = afterIndex.byLabel.get(targetId)?.locator
      const matchedByLabel = labelBefore !== undefined || labelAfter !== undefined
      refused.push({
        code: 'BP-LOCK-UNNAMED',
        id: targetId,
        message: matchedByLabel
          ? `Cannot lock "${targetId}" by name/tag because the element does not declare an explicit id.`
          : `Cannot lock "${targetId}": no element with explicit id="${targetId}" exists in before or after BlueprintSpec.`,
        hint: LOCK_UNNAMED_HINT,
        ...(labelBefore !== undefined ? { before: labelBefore } : {}),
        ...(labelAfter !== undefined ? { after: labelAfter } : {}),
      })
      continue
    }

    const impact = changesByWrittenId.get(targetId)
    if (impact === undefined || impact.change === 'relabeled') {
      // ArchLang Lock Law: pure relabeling is not a geometric violation.
      continue
    }

    violations.push({
      code: 'BP-LOCKED-ELEMENT-CHANGED',
      id: targetId,
      kind: impact.kind,
      change: impact.change,
      detail: impact.detail,
      message: `Locked ${impact.kind} "${targetId}" ${impact.change}: ${impact.detail}`,
      ...(impact.before !== undefined ? { before: impact.before } : {}),
      ...(impact.after !== undefined ? { after: impact.after } : {}),
    })
  }

  return {
    ok: violations.length === 0 && refused.length === 0,
    checked: true,
    locked,
    violations,
    refused,
  }
}

/**
 * Compute geometric, structural, hosting, and label impact across ALL buildings,
 * ALL storeys (`levelIndex >= 0`), and `lightingPlan` between two `BlueprintSpec` objects.
 */
export function diffBlueprintSpecs(
  before: BlueprintSpec,
  after: BlueprintSpec,
  options?: DiffBlueprintSpecsOptions,
): BlueprintImpactReport {
  const hasLockOption = options !== null && typeof options === 'object' && options.lock !== undefined
  const locked = hasLockOption ? parseBlueprintLockList(options.lock!) : []

  if (!isValidBlueprintSpec(before) || !isValidBlueprintSpec(after)) {
    return {
      ok: false,
      unchangedCount: 0,
      changed: [],
      ...(hasLockOption
        ? {
            lock: {
              ok: false,
              checked: false,
              locked,
              violations: [],
              refused: [],
            },
          }
        : {}),
    }
  }

  const toleranceM = resolveToleranceM(options)
  const angleToleranceDeg = resolveAngleToleranceDeg(options)
  const { beforeKeys, afterKeys } = computeBuildingKeyPair(before, after)
  const beforeIndex = indexBlueprintSpec(before, beforeKeys)
  const afterIndex = indexBlueprintSpec(after, afterKeys)
  const { unchangedCount, changed, changesByWrittenId } = computeDiffInternal(
    beforeIndex,
    afterIndex,
    toleranceM,
    angleToleranceDeg,
  )

  if (!hasLockOption) {
    return {
      ok: true,
      unchangedCount,
      changed,
    }
  }

  const lockReport = evaluateLocksAgainstIndex(
    beforeIndex,
    afterIndex,
    changesByWrittenId,
    locked,
  )

  return {
    ok: lockReport.ok,
    unchangedCount,
    changed,
    lock: lockReport,
  }
}

/**
 * Verify that every element ID in `lockIds` has a unique authored semantic `id`
 * and experienced zero geometric, hosting, or structural mutations between `before` and `after`.
 */
export function checkBlueprintLocks(
  before: BlueprintSpec,
  after: BlueprintSpec,
  lockIds: string | readonly string[],
  options?: CheckBlueprintLocksOptions,
): BlueprintLockReport {
  const locked = parseBlueprintLockList(lockIds)

  if (!isValidBlueprintSpec(before) || !isValidBlueprintSpec(after)) {
    return {
      ok: false,
      checked: false,
      locked,
      violations: [],
      refused: [],
    }
  }

  const toleranceM = resolveToleranceM(options)
  const angleToleranceDeg = resolveAngleToleranceDeg(options)
  const { beforeKeys, afterKeys } = computeBuildingKeyPair(before, after)
  const beforeIndex = indexBlueprintSpec(before, beforeKeys)
  const afterIndex = indexBlueprintSpec(after, afterKeys)
  const { changesByWrittenId } = computeDiffInternal(
    beforeIndex,
    afterIndex,
    toleranceM,
    angleToleranceDeg,
  )

  return evaluateLocksAgainstIndex(beforeIndex, afterIndex, changesByWrittenId, locked)
}
