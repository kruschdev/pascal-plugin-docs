/**
 * Architectural Dimension & Roof Pitch Parser (`src/ingest/units.ts`).
 * Parses imperial architectural strings (`30'-8"`, `14'-11 1/2"`, `14'-11-1/2"`, `14'-11½"`, `9'-10"`, `48"`, `2.5'`),
 * metric strings (`9.35m`, `9350mm`, `300cm`), and roof pitch strings (`6.5:12`, `4/12`, `28.4°`).
 * Strictly pure TypeScript: zero external dependencies.
 */

export const FEET_TO_METERS = 0.3048
export const INCHES_TO_METERS = 0.0254
export const METERS_TO_FEET = 1 / FEET_TO_METERS

const UNICODE_FRACTIONS: Readonly<Record<string, string>> = {
  '½': '1/2',
  '¼': '1/4',
  '¾': '3/4',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅙': '1/6',
  '⅚': '5/6',
}

export function round3(v: number): number {
  const r = Number(v.toFixed(3))
  return r === 0 ? 0 : r
}

export function feetInchesToMeters(feet: number, inches = 0): number {
  if (!Number.isFinite(feet) || !Number.isFinite(inches)) {
    throw new Error(`Invalid non-finite dimension: ${feet}'-${inches}"`)
  }
  const mag = (Math.abs(feet) + Math.abs(inches) / 12) * FEET_TO_METERS
  if (mag === 0) return 0
  const isNegative = feet < 0 || inches < 0 || Object.is(feet, -0)
  return round3(isNegative ? -mag : mag)
}

function normalizeUnicodeFractions(input: string): string {
  return input
    .replace(/(\d)\s*([½¼¾⅛⅜⅝⅞⅓⅔⅙⅚])/g, (_, d: string, f: string) => `${d} ${UNICODE_FRACTIONS[f] ?? f}`)
    .replace(/[½¼¾⅛⅜⅝⅞⅓⅔⅙⅚]/g, (f) => UNICODE_FRACTIONS[f] ?? f)
}

function parseFraction(raw: string): number {
  const s = normalizeUnicodeFractions(raw).trim()
  if (!s) return 0
  // Supports both space-separated ("11 1/2") and hyphenated ("11-1/2") mixed fractions
  const mixed = s.match(/^(\d+(?:\.\d+)?)(?:\s+|\s*-\s*)(\d+)\s*\/\s*(\d+)$/)
  if (mixed) {
    const den = Number(mixed[3])
    if (den === 0) return Number.NaN
    return Number(mixed[1]) + Number(mixed[2]) / den
  }
  const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/)
  if (frac) {
    const den = Number(frac[2])
    if (den === 0) return Number.NaN
    return Number(frac[1]) / den
  }
  return Number(s)
}

/**
 * Parse an architectural dimension string or numeric meter value into meters.
 * Examples:
 *  - `"30'-8\""` -> `9.347`
 *  - `"14'-11 1/2\""` / `"14'-11-1/2\""` / `"14'-11½\""` -> `4.559`
 *  - `"48\""` -> `1.219`
 *  - `"12.5ft"` -> `3.81`
 *  - `"9350mm"` -> `9.35`
 *  - `"3.35m"` -> `3.35`
 */
export function parseDimensionToMeters(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error(`Non-finite numeric dimension: ${input}`)
    return round3(input)
  }

  const raw = normalizeUnicodeFractions(
    input
      .trim()
      .replace(/[′’`]/g, "'")
      .replace(/[″“”]/g, '"')
      .replace(/±/g, ''),
  ).trim()

  if (!raw) throw new Error('Empty architectural dimension string')

  // Feet + optional inches: e.g. 30'-8", 30'8", 30' 8 1/2", 14'-11-1/2", 9'-10, 12'
  const ftIn = raw.match(
    /^([+-]?\d+(?:\.\d+)?)\s*(?:'|ft\.?)\s*(?:[-\s]*(\d+(?:\.\d+)?(?:(?:\s+|\s*-\s*)\d+\s*\/\s*\d+)?|\d+\s*\/\s*\d+)\s*(?:"|in\.?)?)?$/i,
  )
  if (ftIn && ftIn[1]) {
    const sign = ftIn[1].startsWith('-') ? -1 : 1
    const ftAbs = Math.abs(Number(ftIn[1]))
    const inches = ftIn[2] ? parseFraction(ftIn[2]) : 0
    if (!Number.isFinite(ftAbs) || !Number.isFinite(inches)) {
      throw new Error(`Unable to parse imperial dimension "${input}"`)
    }
    return round3(sign * (ftAbs + inches / 12) * FEET_TO_METERS)
  }

  // Inches only: e.g. 48", 10.5", 3 1/2 in, 3-1/2", 3/4"
  const inOnly = raw.match(
    /^([+-]?\d+(?:\.\d+)?(?:(?:\s+|\s*-\s*)\d+\s*\/\s*\d+)?|[+-]?\d+\s*\/\s*\d+)\s*(?:"|in\.?)$/i,
  )
  if (inOnly && inOnly[1]) {
    const sign = inOnly[1].trim().startsWith('-') ? -1 : 1
    const val = parseFraction(inOnly[1].trim().replace(/^[+-]\s*/, ''))
    if (!Number.isFinite(val)) throw new Error(`Unable to parse inch dimension "${input}"`)
    return round3(sign * val * INCHES_TO_METERS)
  }

  // Millimeters
  const mm = raw.match(/^([+-]?\d+(?:\.\d+)?)\s*mm$/i)
  if (mm) return round3(Number(mm[1]) / 1000)

  // Centimeters
  const cm = raw.match(/^([+-]?\d+(?:\.\d+)?)\s*cm$/i)
  if (cm) return round3(Number(cm[1]) / 100)

  // Meters (explicit or bare number)
  const m = raw.match(/^([+-]?\d+(?:\.\d+)?)\s*m?$/i)
  if (m) return round3(Number(m[1]))

  throw new Error(`Unrecognized architectural dimension format: "${input}"`)
}

/**
 * Parse a roof pitch specification (`"6.5:12"`, `"4/12"`, `"28.4°"`, or degrees number) into degrees `[0, 75]`.
 */
export function parseRoofPitchDegrees(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0 || input > 75) {
      throw new Error(`Roof pitch degrees out of bounds [0..75]: ${input}`)
    }
    const r = Number(input.toFixed(2))
    return r === 0 ? 0 : r
  }
  const raw = input.trim()
  const ratio = raw.match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/)
  if (ratio) {
    const rise = Number(ratio[1])
    const run = Number(ratio[2])
    if (!Number.isFinite(rise) || !Number.isFinite(run) || run <= 0 || rise < 0) {
      throw new Error(`Invalid roof pitch ratio "${input}"`)
    }
    const deg = Math.min(75, Math.max(0, (Math.atan(rise / run) * 180) / Math.PI))
    const r = Number(deg.toFixed(2))
    return r === 0 ? 0 : r
  }
  const deg = raw.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:°|deg)?$/i)
  if (deg) {
    const v = Number(deg[1])
    if (!Number.isFinite(v) || v < 0 || v > 75) {
      throw new Error(`Roof pitch degrees out of bounds [0..75]: ${v}`)
    }
    const r = Number(v.toFixed(2))
    return r === 0 ? 0 : r
  }
  throw new Error(`Unrecognized roof pitch format: "${input}"`)
}

export function formatMetersToFeetInches(meters: number): string {
  if (!Number.isFinite(meters)) {
    throw new Error(`Invalid non-finite meters: ${meters}`)
  }
  const totalIn = Math.round(Math.abs(meters) / INCHES_TO_METERS)
  if (totalIn === 0) return `0'-0"`
  const sign = meters < 0 ? '-' : ''
  const feet = Math.floor(totalIn / 12)
  const inches = totalIn % 12
  return `${sign}${feet}'-${inches}"`
}

export function polygonAreaSqM(polygon: readonly [number, number][]): number {
  if (polygon.length < 3) return 0
  let sum = 0
  for (let i = 0; i < polygon.length; i++) {
    const [x1, z1] = polygon[i]!
    const [x2, z2] = polygon[(i + 1) % polygon.length]!
    if (!Number.isFinite(x1) || !Number.isFinite(z1) || !Number.isFinite(x2) || !Number.isFinite(z2)) {
      return Number.NaN
    }
    sum += x1 * z2 - x2 * z1
  }
  return Math.abs(sum) / 2
}

export function sqMetersToSqFt(sqM: number): number {
  if (!Number.isFinite(sqM)) return 0
  const r = Number((sqM / (FEET_TO_METERS * FEET_TO_METERS)).toFixed(1))
  return r === 0 ? 0 : r
}
