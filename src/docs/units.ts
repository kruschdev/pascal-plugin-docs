/**
 * Architectural Unit Formatting, Paper Sizes & Standard Scale Engine (`src/docs/units.ts`).
 *
 * Pure framework-free TypeScript: zero React, Three.js, `@pascal-app/*`, Next, or `node:*`.
 */

import {
  CAD_LAYER_SPECS,
  type CadLayerId,
  type CadLayerSpec,
  type PaperSizeId,
  type PlotTheme,
  type ScalePresetId,
  type UnitSystem,
} from './types'

export const METERS_TO_FEET = 3.280839895013123
export const METERS_TO_INCHES = 39.37007874015748
export const M2_TO_SQFT = 10.763910416709722
export const MM_PER_INCH = 25.4
export const PT_PER_INCH = 72
export const PT_PER_MM = PT_PER_INCH / MM_PER_INCH

export type PaperSizeSpec = {
  readonly id: PaperSizeId
  readonly label: string
  readonly widthMm: number
  readonly heightMm: number
  readonly widthIn: number
  readonly heightIn: number
  readonly marginMm: number
  readonly titleBlockWidthMm: number
  readonly isMetric: boolean
}

export const PAPER_SIZES: Readonly<Record<PaperSizeId, PaperSizeSpec>> = {
  ARCH_D: {
    id: 'ARCH_D',
    label: 'ARCH D (24" x 36")',
    widthMm: 914.4,
    heightMm: 609.6,
    widthIn: 36,
    heightIn: 24,
    marginMm: 12.7,
    titleBlockWidthMm: 76.2,
    isMetric: false,
  },
  ARCH_C: {
    id: 'ARCH_C',
    label: 'ARCH C (18" x 24")',
    widthMm: 609.6,
    heightMm: 457.2,
    widthIn: 24,
    heightIn: 18,
    marginMm: 10.0,
    titleBlockWidthMm: 64.0,
    isMetric: false,
  },
  ANSI_B: {
    id: 'ANSI_B',
    label: 'ANSI B / Ledger (11" x 17")',
    widthMm: 431.8,
    heightMm: 279.4,
    widthIn: 17,
    heightIn: 11,
    marginMm: 8.0,
    titleBlockWidthMm: 52.0,
    isMetric: false,
  },
  ISO_A1: {
    id: 'ISO_A1',
    label: 'ISO A1 (594 x 841 mm)',
    widthMm: 841,
    heightMm: 594,
    widthIn: 841 / MM_PER_INCH,
    heightIn: 594 / MM_PER_INCH,
    marginMm: 12.0,
    titleBlockWidthMm: 72.0,
    isMetric: true,
  },
  ISO_A3: {
    id: 'ISO_A3',
    label: 'ISO A3 (297 x 420 mm)',
    widthMm: 420,
    heightMm: 297,
    widthIn: 420 / MM_PER_INCH,
    heightIn: 297 / MM_PER_INCH,
    marginMm: 8.0,
    titleBlockWidthMm: 50.0,
    isMetric: true,
  },
}

export type ArchitecturalScale = {
  readonly id: Exclude<ScalePresetId, 'auto'>
  readonly label: string
  /** Denominator S in 1:S (e.g. 48 for 1/4" = 1'-0", 50 for 1:50). */
  readonly ratio: number
  readonly unitSystem: UnitSystem
}

export const IMPERIAL_SCALES: readonly ArchitecturalScale[] = [
  { id: '1/2"=1\'-0"', label: '1/2" = 1\'-0"', ratio: 24, unitSystem: 'imperial' },
  { id: '1/4"=1\'-0"', label: '1/4" = 1\'-0"', ratio: 48, unitSystem: 'imperial' },
  { id: '3/16"=1\'-0"', label: '3/16" = 1\'-0"', ratio: 64, unitSystem: 'imperial' },
  { id: '1/8"=1\'-0"', label: '1/8" = 1\'-0"', ratio: 96, unitSystem: 'imperial' },
  { id: '3/32"=1\'-0"', label: '3/32" = 1\'-0"', ratio: 128, unitSystem: 'imperial' },
  { id: '1/16"=1\'-0"', label: '1/16" = 1\'-0"', ratio: 192, unitSystem: 'imperial' },
]

export const METRIC_SCALES: readonly ArchitecturalScale[] = [
  { id: '1:20', label: '1 : 20', ratio: 20, unitSystem: 'metric' },
  { id: '1:50', label: '1 : 50', ratio: 50, unitSystem: 'metric' },
  { id: '1:100', label: '1 : 100', ratio: 100, unitSystem: 'metric' },
  { id: '1:200', label: '1 : 200', ratio: 200, unitSystem: 'metric' },
]

export const ALL_SCALES: readonly ArchitecturalScale[] = [...IMPERIAL_SCALES, ...METRIC_SCALES]

const SITE_EXTRA_IMPERIAL_SCALES: ReadonlyArray<{ readonly label: string; readonly ratio: number }> = [
  { label: '1" = 20\'-0"', ratio: 240 },
  { label: '1" = 30\'-0"', ratio: 360 },
  { label: '1/32" = 1\'-0"', ratio: 384 },
  { label: '1" = 40\'-0"', ratio: 480 },
  { label: '1" = 50\'-0"', ratio: 600 },
  { label: '1" = 60\'-0"', ratio: 720 },
]

const SITE_EXTRA_METRIC_SCALES: ReadonlyArray<{ readonly label: string; readonly ratio: number }> = [
  { label: '1 : 250', ratio: 250 },
  { label: '1 : 300', ratio: 300 },
  { label: '1 : 500', ratio: 500 },
  { label: '1 : 1000', ratio: 1000 },
]

export function safeFinite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y !== 0) {
    const t = x % y
    x = y
    y = t
  }
  return x || 1
}

/**
 * Format a length in meters as US architectural feet-and-inches (e.g. `14'-6 1/2"`)
 * or metric millimeters / meters.
 */
export function formatDimension(
  meters: number,
  unitSystem: UnitSystem,
  opts?: {
    readonly precisionDenom?: 2 | 4 | 8 | 16
    readonly metricMode?: 'mm' | 'm'
    readonly metricSuffix?: boolean
    readonly signed?: boolean
  },
): string {
  const raw = safeFinite(meters, 0)
  const absM = Math.abs(raw)

  if (unitSystem === 'metric') {
    if (opts?.metricMode === 'm') {
      const rounded = Number(absM.toFixed(2))
      const sign = rounded === 0 ? '' : raw < 0 ? '-' : opts?.signed ? '+' : ''
      return `${sign}${rounded.toFixed(2)} m`
    }
    const mm = Math.round(absM * 1000)
    const sign = mm === 0 ? '' : raw < 0 ? '-' : opts?.signed ? '+' : ''
    return `${sign}${mm}${opts?.metricSuffix ? ' mm' : ''}`
  }

  const denom = opts?.precisionDenom ?? 4
  const totalInches = absM * METERS_TO_INCHES
  const totalTicks = Math.round(totalInches * denom)
  const sign = totalTicks === 0 ? '' : raw < 0 ? '-' : opts?.signed ? '+' : ''
  const wholeInchesTotal = Math.floor(totalTicks / denom)
  const remTicks = totalTicks % denom

  const feet = Math.floor(wholeInchesTotal / 12)
  const inches = wholeInchesTotal % 12

  let fracStr = ''
  if (remTicks > 0) {
    const g = gcd(remTicks, denom)
    fracStr = ` ${remTicks / g}/${denom / g}`
  }

  if (feet === 0) {
    return `${sign}0'-${inches}${fracStr}"`
  }
  return `${sign}${feet}'-${inches}${fracStr}"`
}

/**
 * Format an opening width x height callout (e.g., `3'-0" x 6'-8"` or `914 x 2032 mm`).
 */
export function formatOpeningSize(widthM: number, heightM: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'metric') {
    return `${Math.round(safeFinite(widthM) * 1000)} x ${Math.round(safeFinite(heightM) * 1000)} mm`
  }
  return `${formatDimension(widthM, 'imperial', { precisionDenom: 2 })} x ${formatDimension(heightM, 'imperial', { precisionDenom: 2 })}`
}

/**
 * Format an elevation datum (e.g., `+9'-6"` or `0'-0"` or `+2.90 m`).
 */
export function formatElevation(elevationM: number, unitSystem: UnitSystem): string {
  const val = safeFinite(elevationM, 0)
  if (unitSystem === 'metric') {
    const rounded = Number(Math.abs(val).toFixed(2))
    if (rounded === 0) return '0.00 m'
    return `${val < 0 ? '-' : '+'}${rounded.toFixed(2)} m`
  }
  if (Math.abs(val) < 0.002) {
    return `0'-0"`
  }
  return formatDimension(val, 'imperial', { precisionDenom: 4, signed: true })
}

/**
 * Format an area in square feet (`1,842 SF`) or square meters (`171.1 m²`).
 */
export function formatArea(areaM2: number, unitSystem: UnitSystem): string {
  const safe = Math.max(0, safeFinite(areaM2, 0))
  if (unitSystem === 'metric') {
    return `${safe.toFixed(1)} m2`
  }
  const sqft = Math.round(safe * M2_TO_SQFT)
  return `${sqft.toLocaleString('en-US')} SF`
}

/**
 * Format roof pitch in rise:12 (Imperial) or degrees (Metric).
 */
export function formatRoofPitch(pitchDeg: number, unitSystem: UnitSystem): string {
  const safeDeg = Math.max(0, Math.min(75, safeFinite(pitchDeg, 0)))
  if (safeDeg < 0.25) return 'FLAT'
  if (unitSystem === 'metric') {
    return `${safeDeg.toFixed(1)} deg`
  }
  const riseOver12 = Math.tan((safeDeg * Math.PI) / 180) * 12
  const rounded = Math.round(riseOver12 * 2) / 2
  return `${rounded}:12`
}

/**
 * Resolve a physical drawing scale (`1 : ratio`) that fits a world box `(worldWidthM x worldHeightM)`
 * inside a target sheet viewport `(viewportWidthMm x viewportHeightMm)` while snapping to standard
 * architectural / ISO scales when `preset === 'auto'`.
 */
export function resolveViewportScale(params: {
  readonly worldWidthM: number
  readonly worldHeightM: number
  readonly viewportWidthMm: number
  readonly viewportHeightMm: number
  readonly unitSystem: UnitSystem
  readonly preset: ScalePresetId
  readonly fillFraction?: number
  readonly allowSiteScales?: boolean
}): { readonly ratio: number; readonly label: string; readonly mmPerM: number } {
  const fill = params.fillFraction ?? 0.86
  const availW = Math.max(20, safeFinite(params.viewportWidthMm, 200) * fill)
  const availH = Math.max(20, safeFinite(params.viewportHeightMm, 150) * fill)
  const wM = Math.max(1.0, safeFinite(params.worldWidthM, 10))
  const hM = Math.max(1.0, safeFinite(params.worldHeightM, 8))

  if (params.preset !== 'auto') {
    const match = ALL_SCALES.find((s) => s.id === params.preset)
    if (match) {
      return { ratio: match.ratio, label: match.label, mmPerM: 1000 / match.ratio }
    }
  }

  // Required ratio S >= max(wM * 1000 / availW, hM * 1000 / availH)
  const minRatio = Math.max((wM * 1000) / availW, (hM * 1000) / availH)
  const baseTable = params.unitSystem === 'metric' ? METRIC_SCALES : IMPERIAL_SCALES
  const table: ReadonlyArray<{ readonly label: string; readonly ratio: number }> = params.allowSiteScales
    ? [...baseTable, ...(params.unitSystem === 'metric' ? SITE_EXTRA_METRIC_SCALES : SITE_EXTRA_IMPERIAL_SCALES)]
    : baseTable

  for (const candidate of table) {
    if (candidate.ratio >= minRatio) {
      return {
        ratio: candidate.ratio,
        label: candidate.label,
        mmPerM: 1000 / candidate.ratio,
      }
    }
  }

  // Very large campus / compound: fall back to clean rounded ratio
  const fallbackRatio = Math.max(200, Math.ceil(minRatio / 50) * 50)
  return {
    ratio: fallbackRatio,
    label: `1 : ${fallbackRatio}`,
    mmPerM: 1000 / fallbackRatio,
  }
}

/**
 * RFC-4180 + spreadsheet formula-injection safe CSV cell encoder.
 * Strips ASCII control characters before prefix detection and preserves valid negative numeric dimensions.
 */
export function csvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value)
  str = str
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Strip ASCII control bytes (NUL..BS, VT, FF, SO..US, DEL) that bypass formula detection on import
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')

  // Test raw `str` (NOT trimmed) so leading-whitespace/tab cells like `"\t-12.5"` never bypass formula escaping (`DOC-B7`)
  const isPureSignedNumeric = /^-\d+(?:\.\d+)?$/.test(str)
  if (!isPureSignedNumeric && /^[\s]*[=+\-@\t\n|]/.test(str)) {
    str = `'${str}`
  }
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/**
 * Prototype-safe CAD layer spec lookup falling back cleanly when a custom/synthetic layer name is passed (`DOC-B7`).
 */
export function getCadLayerSpec(layer: string): CadLayerSpec {
  return Object.hasOwn(CAD_LAYER_SPECS, layer)
    ? CAD_LAYER_SPECS[layer as CadLayerId]
    : CAD_LAYER_SPECS['A-ANNO-TEXT']
}

/**
 * Normalize `#rgb` / `#RRGGBB` hex colors to lowercase `#rrggbb` (`DOC-B7`).
 */
export function normalizeHexColor(raw: string): string {
  const trimmed = raw.trim()
  const match = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(trimmed)
  if (!match) return trimmed
  const hex = match[1]!.toLowerCase()
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
  }
  return `#${hex}`
}

/**
 * Shared theme-aware color resolver used 1:1 across SVG and PDF 1.4 exporters (`CON-04` / `DOC-B7`).
 */
export function resolveThemeColor(
  explicit: string | 'none' | undefined,
  layer: CadLayerId,
  theme: PlotTheme,
): string | null {
  if (explicit === 'none') return null
  const normalized = typeof explicit === 'string' && explicit.trim().length > 0 ? normalizeHexColor(explicit) : ''
  if (normalized && theme === 'plot-white') return normalized
  const spec = getCadLayerSpec(layer)
  if (theme === 'blueprint') {
    if (!normalized) return spec.blueprintColor
    const lower = normalized.toLowerCase()
    if (lower === '#ffffff' || lower === '#f1f5f9') return '#0c2340'
    if (lower === '#0f172a' || lower === '#1e293b' || lower === '#09090b' || lower === '#000000') return '#e2e8f0'
    if (lower === '#334155' || lower === '#475569') return '#38bdf8'
    if (lower === '#e2e8f0' || lower === '#cbd5e1') return '#1e3a5f'
    return normalized
  }
  return spec.plotColor
}

/**
 * Sanitize a user-editable project/sheet identifier into a filesystem- and download-safe slug (`OPT-08`).
 */
export function sanitizeFilenameSlug(raw: string, fallback = 'project'): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/\.{2,}/g, '-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
  return slug || fallback
}

const SLEEPING_EXPLICIT_RE = /\b(bed(?:room)?|primary\s+suite|master\s+suite|sleeping|guest\s+room|nursery|bunk)\b/i
const SLEEPING_PREFIX_RE = /\b(master|primary)\b/i
const NON_SLEEPING_ROOM_RE =
  /\b(bath(?:room)?|closet|w\.?\s*i\.?\s*c\.?|walk[\s-]*in|lav(?:atory)?|toilet|water\s+closet|balcony|porch|deck|patio|hall(?:way)?|foyer|vestibule|entry|dressing|vanity|shower|laundry)\b/i

/**
 * Determine whether a room name represents a habitable sleeping room subject to IRC R310.1 egress.
 * Excludes master/primary accessory rooms such as "Master W.I.C.", "Master Bath", and "Master Balcony".
 */
export function isSleepingRoomName(name: string): boolean {
  if (NON_SLEEPING_ROOM_RE.test(name)) return false
  return SLEEPING_EXPLICIT_RE.test(name) || SLEEPING_PREFIX_RE.test(name)
}
