/**
 * Deterministic Architectural Schedule Parsers (`src/ingest/schedule-parser.ts`).
 * Parses A5.1-style Door & Window schedules (RFC-4180 CSV or Markdown tables) and Design Deck
 * room finish schedules into structured specs.
 */

import type {
  BlueprintRoomFinishSpec,
  ParsedDoorScheduleRow,
  ParsedWindowScheduleRow,
} from './types'
import { parseDimensionToMeters } from './units'

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function hasUnquotedComma(line: string): boolean {
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++
        continue
      }
      inQuotes = !inQuotes
    } else if (ch === ',' && !inQuotes) {
      return true
    }
  }
  return false
}

function splitCsvRowRfc4180(line: string): string[] {
  const fields: string[] = []
  let cur = ''
  let inQuotes = false
  let i = 0
  while (i < line.length) {
    const ch = line[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      cur += ch
      i++
    } else {
      if (ch === '"' && cur.trim() === '') {
        cur = ''
        inQuotes = true
        i++
        continue
      }
      if (ch === ',') {
        fields.push(cur.trim())
        cur = ''
        i++
        continue
      }
      cur += ch
      i++
    }
  }
  fields.push(cur.trim())
  return fields
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim()
  if (trimmed.startsWith('|') || (!hasUnquotedComma(trimmed) && trimmed.includes('|'))) {
    return trimmed
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim())
  }
  return splitCsvRowRfc4180(trimmed)
}

function inferDoorType(remarks: string, widthM: number): {
  doorType: ParsedDoorScheduleRow['doorType']
  leafCount: number
} {
  const r = remarks.toLowerCase()
  if (r.includes('garage')) return { doorType: 'garage-sectional', leafCount: 1 }
  if (r.includes('telescop') || r.includes('slid')) {
    return { doorType: 'sliding', leafCount: widthM >= 3.5 ? 3 : 2 }
  }
  if (r.includes('french')) return { doorType: 'french', leafCount: r.includes('pair') ? 2 : 1 }
  if (r.includes('pocket')) return { doorType: 'pocket', leafCount: 1 }
  if (r.includes('pair') || r.includes('double')) return { doorType: 'double', leafCount: 2 }
  return { doorType: 'hinged', leafCount: 1 }
}

function inferWindowType(remarks: string): ParsedWindowScheduleRow['windowType'] {
  const r = remarks.toLowerCase()
  if (r.includes('casement')) return 'casement'
  if (r.includes('sliding') || r.includes('slider')) return 'sliding'
  if (r.includes('awning')) return 'awning'
  if (r.includes('double-hung') || r.includes('double hung')) return 'double-hung'
  return 'fixed'
}

/**
 * Parse a Markdown or RFC-4180 CSV Door Schedule table (`Tag | Width | Height | Remarks`).
 */
export function parseDoorScheduleTable(tableText: string): ParsedDoorScheduleRow[] {
  const rows: ParsedDoorScheduleRow[] = []
  for (const rawLine of tableText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^[\s|:-]+$/.test(line)) continue
    const cols = splitTableRow(line)
    if (cols.length < 3) continue
    const tag = cols[0]!.trim().toUpperCase()
    if (!tag || /^(tag|door|mark|no\.?|id)$/i.test(tag)) continue
    try {
      const widthM = parseDimensionToMeters(cols[1]!)
      const heightM = parseDimensionToMeters(cols[2]!)
      if (!Number.isFinite(widthM) || widthM <= 0 || !Number.isFinite(heightM) || heightM <= 0) {
        continue
      }
      const remarks = cols.slice(3).join(' ').trim()
      const { doorType, leafCount } = inferDoorType(remarks, widthM)
      rows.push({
        tag,
        widthM,
        heightM,
        doorType,
        leafCount,
        remarks,
      })
    } catch {
      // Skip non-data header/footer lines cleanly
    }
  }
  return rows
}

/**
 * Parse a Markdown or RFC-4180 CSV Window Schedule table (`Tag | Width | Height | Remarks`).
 */
export function parseWindowScheduleTable(tableText: string): ParsedWindowScheduleRow[] {
  const rows: ParsedWindowScheduleRow[] = []
  for (const rawLine of tableText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^[\s|:-]+$/.test(line)) continue
    const cols = splitTableRow(line)
    if (cols.length < 3) continue
    const tag = cols[0]!.trim().toUpperCase()
    if (!tag || /^(tag|window|mark|no\.?|id)$/i.test(tag)) continue
    try {
      const widthM = parseDimensionToMeters(cols[1]!)
      const heightM = parseDimensionToMeters(cols[2]!)
      if (!Number.isFinite(widthM) || widthM <= 0 || !Number.isFinite(heightM) || heightM <= 0) {
        continue
      }
      const remarks = cols.slice(3).join(' ').trim()
      rows.push({
        tag,
        widthM,
        heightM,
        windowType: inferWindowType(remarks),
        egress: /egress/i.test(remarks),
        remarks,
      })
    } catch {
      // Skip non-data header/footer lines
    }
  }
  return rows
}

/**
 * Parse a Design Deck Finish Schedule table (`Room | Wall Paint | Floor | Countertop/Accent | Plumbing | Deck Ref`).
 */
export function parseDesignDeckFinishTable(
  tableText: string,
): Record<string, BlueprintRoomFinishSpec> {
  const out: Record<string, BlueprintRoomFinishSpec> = {}
  for (const rawLine of tableText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^[\s|:-]+$/.test(line)) continue
    const cols = splitTableRow(line)
    if (cols.length < 3) continue
    const roomName = cols[0]!.trim()
    if (!roomName || /^(room|space|zone)$/i.test(roomName)) continue
    if (FORBIDDEN_OBJECT_KEYS.has(roomName) || FORBIDDEN_OBJECT_KEYS.has(roomName.toLowerCase())) {
      continue
    }
    const spec: BlueprintRoomFinishSpec = {
      wallPaint: cols[1] || undefined,
      floorMaterial: cols[2] || undefined,
      countertopOrAccent: cols[3] || undefined,
      plumbingFinish: cols[4] || undefined,
      deckRef: cols[5] || undefined,
    }
    Object.defineProperty(out, roomName, {
      value: spec,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return out
}
