/**
 * 2-Point Scale Calibration, URL Safety & Architectural Sheet Scale Registration (`src/ingest/scale.ts`).
 * Converts pixel coordinates on rendered PDF/PNG blueprint sheets to Pascal world meters `[X, Z]`.
 */

import type { AffineMatrix3x3, Point2, ScaleCalibration } from './types'
import { FEET_TO_METERS, parseDimensionToMeters, round3 } from './units'

export type StandardArchitecturalScaleKey =
  | '1/4"=1\'-0"'
  | '3/16"=1\'-0"'
  | '1/8"=1\'-0"'
  | '3/32"=1\'-0"'
  | '1/2"=1\'-0"'
  | '1"=10\'-0"'
  | '1:50'
  | '1:100'
  | '1:200'

/** Drawing-to-real-world scale factor (real-world units per 1 paper unit). */
export const ARCHITECTURAL_SCALE_FACTORS: Readonly<Record<StandardArchitecturalScaleKey, number>> = {
  '1/4"=1\'-0"': 48,
  '3/16"=1\'-0"': 64,
  '1/8"=1\'-0"': 96,
  '3/32"=1\'-0"': 128,
  '1/2"=1\'-0"': 24,
  '1"=10\'-0"': 120,
  '1:50': 50,
  '1:100': 100,
  '1:200': 200,
}

const MAX_DATA_URI_LENGTH = 16 * 1024 * 1024 // ~12 MB binary raster ceiling
const CONTROL_OR_BACKSLASH_RE = /[\u0000-\u001F\u007F\\]/
const DATA_RASTER_PREFIX_RE = /^data:image\/(?:png|jpeg|webp);base64,/i
// Canonical RFC 4648 base64 payload (enforces zero trailing padding bits)
const BASE64_PAYLOAD_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{4}|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=|[A-Za-z0-9+/][AQgw]==)$/

function isPrivateOrDisallowedTextureHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!h || h === '0.0.0.0' || h === '::' || h === 'localhost' || h.endsWith('.internal') || h.endsWith('.local')) {
    return true
  }
  // Block loopback 127.0.0.0/8, RFC1918, link-local/metadata 169.254.0.0/16, CGNAT 100.64.0.0/10, multicast/reserved 224+
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)/.test(h)) {
    return true
  }
  // For IPv6 literals, allow only global unicast 2000::/3 (blocks ::, ::1, ::ffff:, ::7f00:1, fc00::/7, fe80::/10, ff00::/8)
  if (h.includes(':')) {
    return !/^[23][0-9a-f]{3}:/i.test(h)
  }
  return false
}

/**
 * Validate that a blueprint underlay texture URL is safe to load:
 * - Rejects control characters, backslashes (`"/\\evil.com"`), `..` path traversal, double-encoded `%252e`/`%2f`/`%5c`, and `//` protocol-relative URLs.
 * - Rejects `http:` except loopback (`localhost`, `127.0.0.1`, `[::1]`), blocks literal private/link-local/metadata IP hosts, and rejects URLs carrying `username`/`password` credentials.
 * - Validates canonical RFC 4648 `data:image/(png|jpeg|webp);base64,` payloads and max size.
 */
export function isSafeTextureUrl(url: string): boolean {
  if (typeof url !== 'string' || CONTROL_OR_BACKSLASH_RE.test(url)) return false
  const s = url.trim()
  if (!s) return false

  if (s.slice(0, 5).toLowerCase() === 'data:') {
    if (s.length > MAX_DATA_URI_LENGTH) return false
    const match = s.match(DATA_RASTER_PREFIX_RE)
    if (!match) return false
    const payload = s.slice(match[0].length)
    if (payload.length < 4 || payload.length % 4 !== 0) return false
    return BASE64_PAYLOAD_RE.test(payload)
  }

  if (s.startsWith('/')) {
    if (s.startsWith('//')) return false
    const rawPath = s.split(/[?#]/, 1)[0] ?? ''
    if (/%2f|%5c/i.test(rawPath)) return false
    let decoded: string
    try {
      decoded = decodeURIComponent(rawPath)
    } catch {
      return false
    }
    if (CONTROL_OR_BACKSLASH_RE.test(decoded) || decoded.includes('//')) return false
    if (/%[0-9a-f]{2}/i.test(decoded)) return false
    const segments = decoded.split('/')
    if (segments.some((seg) => seg === '..' || seg === '.')) return false
    return true
  }

  try {
    const parsed = new URL(s)
    if (parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
    const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'
    if (parsed.protocol === 'http:') return isLoopback
    if (parsed.protocol === 'https:') return !isLoopback && !isPrivateOrDisallowedTextureHost(host)
    return false
  } catch {
    return false
  }
}

export function normalizeScaleKey(label?: string): StandardArchitecturalScaleKey | null {
  if (!label) return null
  const compact = label.replace(/\s+/g, '')
  if (Object.prototype.hasOwnProperty.call(ARCHITECTURAL_SCALE_FACTORS, compact)) {
    return compact as StandardArchitecturalScaleKey
  }
  return null
}

function assertValidCalibration(cal: ScaleCalibration): void {
  if (
    !cal ||
    !Number.isFinite(cal.metersPerPixel) ||
    cal.metersPerPixel <= 0 ||
    !Number.isFinite(cal.rotationRad) ||
    !Array.isArray(cal.originWorldXZ) ||
    !Number.isFinite(cal.originWorldXZ[0]) ||
    !Number.isFinite(cal.originWorldXZ[1]) ||
    (cal.pixelCenterOffset !== undefined && cal.pixelCenterOffset !== 0 && cal.pixelCenterOffset !== 0.5) ||
    (cal.metersPerPixelXZ !== undefined &&
      (!Array.isArray(cal.metersPerPixelXZ) ||
        !Number.isFinite(cal.metersPerPixelXZ[0]) ||
        cal.metersPerPixelXZ[0] <= 0 ||
        !Number.isFinite(cal.metersPerPixelXZ[1]) ||
        cal.metersPerPixelXZ[1] <= 0)) ||
    (cal.worldXZFromPixel !== undefined && !isValidAffine3x3(cal.worldXZFromPixel))
  ) {
    throw new Error('Invalid ScaleCalibration: metersPerPixel, originWorldXZ, rotationRad, and optional affine fields must be valid finite values')
  }
}

/**
 * Calibrate a blueprint image using two clicked/measured reference points and a real-world dimension
 * (e.g., `pointAPx: [120, 400]`, `pointBPx: [1040, 400]`, `realDistance: "30'-8\""`).
 */
export function calibrateBlueprintScale(params: {
  readonly pointAPx: Point2
  readonly pointBPx: Point2
  readonly realDistance: string | number
  readonly originWorldXZ?: Point2
  readonly rotationRad?: number
  readonly scaleLabel?: string
}): ScaleCalibration {
  if (
    !Number.isFinite(params.pointAPx[0]) ||
    !Number.isFinite(params.pointAPx[1]) ||
    !Number.isFinite(params.pointBPx[0]) ||
    !Number.isFinite(params.pointBPx[1])
  ) {
    throw new Error('Calibration pixel coordinates must be finite numbers')
  }
  const origin: Point2 = params.originWorldXZ ?? [0, 0]
  const rot = params.rotationRad ?? 0
  if (!Number.isFinite(origin[0]) || !Number.isFinite(origin[1]) || !Number.isFinite(rot)) {
    throw new Error('Calibration originWorldXZ and rotationRad must be finite')
  }
  const realDistanceM = parseDimensionToMeters(params.realDistance)
  if (!Number.isFinite(realDistanceM) || realDistanceM <= 0) {
    throw new Error(`Calibration distance must be positive (got ${params.realDistance})`)
  }
  const pxDist = Math.hypot(
    params.pointBPx[0] - params.pointAPx[0],
    params.pointBPx[1] - params.pointAPx[1],
  )
  if (!Number.isFinite(pxDist) || pxDist < 1) {
    throw new Error('Calibration points A and B must be at least 1 pixel apart')
  }
  const rawMpp = realDistanceM / pxDist
  const roundedMpp = Number(rawMpp.toFixed(6))
  const metersPerPixel = roundedMpp > 0 ? roundedMpp : rawMpp
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) {
    throw new Error('Derived metersPerPixel must be positive')
  }
  return {
    pointAPx: params.pointAPx,
    pointBPx: params.pointBPx,
    realDistanceM,
    metersPerPixel,
    originWorldXZ: origin,
    rotationRad: rot,
    scaleLabel: params.scaleLabel ?? `2-point (${realDistanceM.toFixed(3)} m / ${Math.round(pxDist)} px)`,
  }
}

/**
 * Derive exact scale calibration from a known PDF render DPI (e.g. `150` DPI from `pdftoppm -r 150`)
 * and an architectural scale key (e.g. `1/4"=1'-0"` on an Arch D `36" x 24"` sheet).
 */
export function calibrateFromSheetScale(params: {
  readonly scaleKey: StandardArchitecturalScaleKey
  readonly renderDpi: number
  readonly originWorldXZ?: Point2
  readonly rotationRad?: number
}): ScaleCalibration {
  const factor = Object.prototype.hasOwnProperty.call(ARCHITECTURAL_SCALE_FACTORS, params.scaleKey)
    ? ARCHITECTURAL_SCALE_FACTORS[params.scaleKey]
    : undefined
  if (!factor) throw new Error(`Unknown architectural scale key: ${params.scaleKey}`)
  if (!Number.isFinite(params.renderDpi) || params.renderDpi <= 0) {
    throw new Error(`renderDpi must be positive (got ${params.renderDpi})`)
  }
  const origin: Point2 = params.originWorldXZ ?? [0, 0]
  const rot = params.rotationRad ?? 0
  if (!Number.isFinite(origin[0]) || !Number.isFinite(origin[1]) || !Number.isFinite(rot)) {
    throw new Error('Calibration originWorldXZ and rotationRad must be finite')
  }
  // 1 pixel on paper = (1 / renderDpi) inches = (0.0254 / renderDpi) paper meters
  const paperMetersPerPx = 0.0254 / params.renderDpi
  const rawMpp = paperMetersPerPx * factor
  const roundedMpp = Number(rawMpp.toFixed(6))
  const metersPerPixel = roundedMpp > 0 ? roundedMpp : rawMpp
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) {
    throw new Error('Derived metersPerPixel must be positive')
  }
  return {
    pointAPx: [0, 0],
    pointBPx: [params.renderDpi, 0],
    realDistanceM: round3(rawMpp * params.renderDpi),
    metersPerPixel,
    originWorldXZ: origin,
    rotationRad: rot,
    scaleLabel: `${params.scaleKey} @ ${params.renderDpi} DPI`,
  }
}

function isValidAffine3x3(m: unknown): m is AffineMatrix3x3 {
  if (!Array.isArray(m) || m.length !== 3) return false
  for (let r = 0; r < 3; r++) {
    const row = m[r]
    if (!Array.isArray(row) || row.length !== 3) return false
    for (let c = 0; c < 3; c++) {
      if (typeof row[c] !== 'number' || !Number.isFinite(row[c])) return false
    }
  }
  return Math.abs(m[2][0]) <= 1e-12 && Math.abs(m[2][1]) <= 1e-12 && Math.abs(m[2][2] - 1) <= 1e-12
}

/** Invert a non-singular 3x3 homogeneous 2D affine matrix (`[[a, b, tx], [c, d, tz], [0, 0, 1]]`). */
export function invertAffine3x3(m: AffineMatrix3x3): AffineMatrix3x3 {
  if (!isValidAffine3x3(m)) {
    throw new Error('Invalid 3x3 homogeneous affine matrix: bottom row must be [0, 0, 1] with finite entries')
  }
  const [[a, b, tx], [c, d, tz]] = m
  const det = a * d - b * c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new Error(`Affine matrix is singular (det=${det})`)
  }
  const invA = d / det
  const invB = -b / det
  const invC = -c / det
  const invD = a / det
  const invTx = -(invA * tx + invB * tz)
  const invTz = -(invC * tx + invD * tz)
  return [
    [invA, invB, invTx],
    [invC, invD, invTz],
    [0, 0, 1],
  ]
}

/**
 * Calibrate an orthographic floorplan underlay directly from a georeferenced 3x3 homogeneous
 * pixel-to-world affine transform (supporting anisotropic scales, axis handedness flips,
 * pixel-center offsets, and geometry-exact `rawImageUrl` vs. stylized `displayImageUrl`).
 */
export function calibrateFromAffineTransform(params: {
  readonly worldXZFromPixel?: AffineMatrix3x3
  readonly world_xz_from_pixel?: AffineMatrix3x3
  readonly pixelFromWorldXZ?: AffineMatrix3x3
  readonly pixel_from_world_xz?: AffineMatrix3x3
  readonly pixelCenterOffset?: 0 | 0.5
  readonly cutHeightY?: number
  readonly cut_height_y?: number
  readonly rawImageUrl?: string
  readonly displayImageUrl?: string
  readonly scaleLabel?: string
}): ScaleCalibration {
  const forward = params.worldXZFromPixel ?? params.world_xz_from_pixel
  if (!isValidAffine3x3(forward)) {
    throw new Error('calibrateFromAffineTransform requires a valid 3x3 homogeneous worldXZFromPixel matrix')
  }
  const derivedInverse = invertAffine3x3(forward)
  const suppliedInverse = params.pixelFromWorldXZ ?? params.pixel_from_world_xz
  let inverse = derivedInverse

  if (suppliedInverse !== undefined) {
    if (!isValidAffine3x3(suppliedInverse)) {
      throw new Error('Supplied pixelFromWorldXZ is not a valid 3x3 homogeneous affine matrix')
    }
    // Verify suppliedInverse * forward ≈ I (scale translation tolerance proportionally for float32 UTM offsets)
    const [[ia, ib, itx], [ic, id, itz]] = suppliedInverse
    const [[fa, fb, ftx], [fc, fd, ftz]] = forward
    const transTolX = 1e-3 * Math.max(1, Math.abs(itx))
    const transTolZ = 1e-3 * Math.max(1, Math.abs(itz))
    const checks: ReadonlyArray<readonly [number, number, number, string]> = [
      [ia * fa + ib * fc, 1, 1e-3, '(0,0)'],
      [ia * fb + ib * fd, 0, 1e-3, '(0,1)'],
      [ia * ftx + ib * ftz + itx, 0, transTolX, '(0,2)'],
      [ic * fa + id * fc, 0, 1e-3, '(1,0)'],
      [ic * fb + id * fd, 1, 1e-3, '(1,1)'],
      [ic * ftx + id * ftz + itz, 0, transTolZ, '(1,2)'],
    ]
    for (const [actual, expected, tol, pos] of checks) {
      if (Math.abs(actual - expected) > tol) {
        throw new Error(`Supplied pixelFromWorldXZ disagrees with inverse(worldXZFromPixel) at ${pos}`)
      }
    }
    inverse = suppliedInverse
  }

  if (params.pixelCenterOffset !== undefined && params.pixelCenterOffset !== 0 && params.pixelCenterOffset !== 0.5) {
    throw new Error(`pixelCenterOffset must be 0 or 0.5 (got ${String(params.pixelCenterOffset)})`)
  }
  const cutHeightY = params.cutHeightY ?? params.cut_height_y
  if (cutHeightY !== undefined && (typeof cutHeightY !== 'number' || !Number.isFinite(cutHeightY))) {
    throw new Error(`cutHeightY must be a finite number (got ${String(cutHeightY)})`)
  }

  const rawImageUrl = params.rawImageUrl
  if (rawImageUrl !== undefined && !isSafeTextureUrl(rawImageUrl)) {
    throw new Error(`Unsafe rawImageUrl rejected: ${rawImageUrl}`)
  }
  const displayImageUrl = params.displayImageUrl
  if (displayImageUrl !== undefined && !isSafeTextureUrl(displayImageUrl)) {
    throw new Error(`Unsafe displayImageUrl rejected: ${displayImageUrl}`)
  }

  const [[a, b, tx], [c, d, tz]] = forward
  const mppX = Math.hypot(a, c)
  const mppZ = Math.hypot(b, d)
  if (!Number.isFinite(mppX) || mppX <= 0 || !Number.isFinite(mppZ) || mppZ <= 0) {
    throw new Error('Affine matrix column norms must be positive finite numbers')
  }
  const metersPerPixel = Math.sqrt(mppX * mppZ)
  const rotationRad = Math.atan2(c, a)
  const pixelCenterOffset: 0 | 0.5 = params.pixelCenterOffset === 0 ? 0 : 0.5
  const defaultLabel =
    Math.abs(mppX - mppZ) > 1e-6
      ? `affine (${(mppX * 100).toFixed(2)}x${(mppZ * 100).toFixed(2)} cm/px)`
      : `affine (${(metersPerPixel * 100).toFixed(2)} cm/px)`

  return {
    pointAPx: [0, 0],
    pointBPx: [100, 0],
    realDistanceM: round3(100 * mppX),
    metersPerPixel,
    originWorldXZ: [tx, tz],
    rotationRad,
    scaleLabel: params.scaleLabel ?? defaultLabel,
    worldXZFromPixel: forward,
    pixelFromWorldXZ: inverse,
    pixelCenterOffset,
    metersPerPixelXZ: [mppX, mppZ],
    ...(cutHeightY !== undefined ? { cutHeightY } : {}),
    ...(rawImageUrl !== undefined ? { rawImageUrl } : {}),
    ...(displayImageUrl !== undefined ? { displayImageUrl } : {}),
  }
}

/**
 * Resolve the preferred geometry-exact underlay image URL for wall tracing/snapping:
 * always prefers `rawImageUrl` (un-shifted geometry) over stylized `displayImageUrl`.
 */
export function resolveGeometryUnderlayUrl(cal: ScaleCalibration): string | null {
  if (cal.rawImageUrl && isSafeTextureUrl(cal.rawImageUrl)) {
    return cal.rawImageUrl
  }
  if (cal.displayImageUrl && isSafeTextureUrl(cal.displayImageUrl)) {
    return cal.displayImageUrl
  }
  return null
}

/** Project a 2D blueprint pixel coordinate `[px, py]` into Pascal world `[X, Z]` meters. */
export function pixelToWorldXZ(px: Point2, cal: ScaleCalibration): Point2 {
  if (!Number.isFinite(px[0]) || !Number.isFinite(px[1])) {
    throw new Error('Pixel coordinates must be finite numbers')
  }
  assertValidCalibration(cal)
  if (cal.worldXZFromPixel && isValidAffine3x3(cal.worldXZFromPixel)) {
    const off = cal.pixelCenterOffset ?? 0.5
    const u = px[0] + off
    const v = px[1] + off
    const [[a, b, tx], [c, d, tz]] = cal.worldXZFromPixel
    return [round3(a * u + b * v + tx), round3(c * u + d * v + tz)]
  }
  const dx = px[0] * cal.metersPerPixel
  const dz = px[1] * cal.metersPerPixel
  const c = Math.cos(cal.rotationRad)
  const s = Math.sin(cal.rotationRad)
  const wx = cal.originWorldXZ[0] + dx * c - dz * s
  const wz = cal.originWorldXZ[1] + dx * s + dz * c
  return [round3(wx), round3(wz)]
}

/** Inverse project a Pascal world `[X, Z]` meter point back into blueprint pixel coordinates. */
export function worldXZToPixel(world: Point2, cal: ScaleCalibration): Point2 {
  if (!Number.isFinite(world[0]) || !Number.isFinite(world[1])) {
    throw new Error('World coordinates must be finite numbers')
  }
  assertValidCalibration(cal)
  if (cal.worldXZFromPixel && isValidAffine3x3(cal.worldXZFromPixel)) {
    let inv = invertAffine3x3(cal.worldXZFromPixel)
    if (cal.pixelFromWorldXZ && isValidAffine3x3(cal.pixelFromWorldXZ)) {
      const [[ia, ib, itx], [ic, id, itz]] = cal.pixelFromWorldXZ
      const invDet = ia * id - ib * ic
      if (Number.isFinite(invDet) && Math.abs(invDet) >= 1e-12) {
        const [[fa, fb, ftx], [fc, fd, ftz]] = cal.worldXZFromPixel
        const transTolX = 1e-3 * Math.max(1, Math.abs(itx))
        const transTolZ = 1e-3 * Math.max(1, Math.abs(itz))
        if (
          Math.abs(ia * fa + ib * fc - 1) <= 1e-3 &&
          Math.abs(ia * fb + ib * fd) <= 1e-3 &&
          Math.abs(ia * ftx + ib * ftz + itx) <= transTolX &&
          Math.abs(ic * fa + id * fc) <= 1e-3 &&
          Math.abs(ic * fb + id * fd - 1) <= 1e-3 &&
          Math.abs(ic * ftx + id * ftz + itz) <= transTolZ
        ) {
          inv = cal.pixelFromWorldXZ
        }
      }
    }
    const off = cal.pixelCenterOffset ?? 0.5
    const [[ia, ib, itx], [ic, id, itz]] = inv
    return [
      round3(ia * world[0] + ib * world[1] + itx - off),
      round3(ic * world[0] + id * world[1] + itz - off),
    ]
  }
  const dx = world[0] - cal.originWorldXZ[0]
  const dz = world[1] - cal.originWorldXZ[1]
  const c = Math.cos(-cal.rotationRad)
  const s = Math.sin(-cal.rotationRad)
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  return [round3(lx / cal.metersPerPixel), round3(lz / cal.metersPerPixel)]
}

/** Compute underlay plane world dimensions `[widthM, depthM]` for an image of `widthPx x heightPx`. */
export function computeUnderlayWorldSize(
  widthPx: number,
  heightPx: number,
  cal: ScaleCalibration,
): { readonly widthM: number; readonly depthM: number; readonly areaSqFt: number } {
  if (!Number.isFinite(widthPx) || widthPx <= 0 || !Number.isFinite(heightPx) || heightPx <= 0) {
    throw new Error(`Image dimensions must be positive finite numbers (got ${widthPx}x${heightPx})`)
  }
  assertValidCalibration(cal)
  const mppX = cal.metersPerPixelXZ ? cal.metersPerPixelXZ[0] : cal.metersPerPixel
  const mppZ = cal.metersPerPixelXZ ? cal.metersPerPixelXZ[1] : cal.metersPerPixel
  const widthM = round3(Math.max(0.5, widthPx * mppX))
  const depthM = round3(Math.max(0.5, heightPx * mppZ))
  const areaSqFt = Number(((widthM * depthM) / (FEET_TO_METERS * FEET_TO_METERS)).toFixed(1))
  return { widthM, depthM, areaSqFt }
}
