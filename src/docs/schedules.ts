/**
 * Architectural Schedules Builder & Formula-Safe CSV Exporter (`src/docs/schedules.ts`).
 *
 * Compiles Door Schedule (with rough openings), Window Schedule (with IRC R310.1 egress check),
 * Room Finish Schedule (hydrated from `surfaces:*`), and Consolidated CSI Manufacturer SKU Summary
 * (hydrated from `catalog:*` & `furnishings:*`).
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import type {
  DocumentSchedules,
  DoorScheduleRow,
  ExtractedBuildingModel,
  RoomFinishScheduleRow,
  SkuScheduleRow,
  UnitSystem,
  WindowScheduleRow,
} from './types'
import { csvCell, formatArea, formatDimension } from './units'

// Standard framing rough-opening allowances (2" width, 2-1/2" height for doors)
const DOOR_RO_WIDTH_ADD_M = 0.0508
const DOOR_RO_HEIGHT_ADD_M = 0.0635

export function buildDocumentSchedules(model: ExtractedBuildingModel): DocumentSchedules {
  const doors: DoorScheduleRow[] = []
  const windows: WindowScheduleRow[] = []
  const rooms: RoomFinishScheduleRow[] = []

  for (const lvl of model.levels) {
    for (const d of lvl.doors) {
      // Overhead garage doors and cased openings use nominal RO; hinged garage-entry walk doors keep frame RO (`BUG-06` / `R2-OPT-05` / `DOC-C2`)
      const isGarageOverhead =
        /\b(?:overhead|sectional|rollup|tiltup)\b/i.test(d.openingSubType) ||
        (/\bgarage\b/i.test(d.openingSubType) && !/\b(?:hinged|swing|entry|man|passage|walk)\b/i.test(d.openingSubType))
      const isCasedOpening = /\bcased(?:\s*opening)?\b/i.test(d.openingSubType)
      const noFrameAdd = isGarageOverhead || isCasedOpening
      doors.push({
        mark: d.mark,
        level: lvl.name,
        room: d.roomName,
        widthM: d.widthM,
        heightM: d.heightM,
        roughWidthM: d.widthM + (noFrameAdd ? 0 : DOOR_RO_WIDTH_ADD_M),
        roughHeightM: d.heightM + (noFrameAdd ? 0 : DOOR_RO_HEIGHT_ADD_M),
        doorType: d.openingSubType,
        location: d.isExterior ? 'Exterior' : 'Interior',
        notes: isCasedOpening
          ? 'Cased opening, finish trim'
          : d.isExterior
            ? isGarageOverhead
              ? 'Insulated sectional, weather-stripped'
              : 'Weather-stripped, deadbolt, threshold'
            : isGarageOverhead
              ? 'Insulated sectional, weather-stripped'
              : '1-3/8" solid/hollow core, verify swing',
      })
    }

    for (const w of lvl.windows) {
      const egressStatus =
        w.egressCompliant === true ? 'PASS' : w.egressCompliant === false ? 'FAIL' : 'N/A'
      const glazingAreaM2 = w.widthM * w.heightM
      // IRC R308.4.3 full safety glazing trigger: sill < 18" (0.457m), area > 9 SF (0.836 m2), top > 36" (0.914m) (`OPT-04`)
      const needsTempered = w.rawSillYM < 0.4572 && glazingAreaM2 > 0.8361 && w.headYM > 0.9144
      const noteParts: string[] = []
      if (w.egressCompliant !== null) noteParts.push(w.egressReason)
      if (needsTempered) noteParts.push('Tempered safety glazing req. (IRC R308.4.3)')
      if (noteParts.length === 0) noteParts.push('Low-E dual-pane, U<=0.30')
      windows.push({
        mark: w.mark,
        level: lvl.name,
        room: w.roomName,
        widthM: w.widthM,
        heightM: w.heightM,
        sillM: w.rawSillYM,
        headM: w.headYM,
        glazingAreaM2,
        windowType: w.openingSubType,
        egressStatus,
        notes: noteParts.join('; '),
      })
    }

    for (const r of lvl.rooms) {
      rooms.push({
        number: r.roomNumber,
        name: r.name,
        level: lvl.name,
        areaM2: r.areaM2,
        ceilingHeightM: r.ceilingHeightM,
        floorFinish: r.floorFinish,
        wallFinish: r.wallFinish,
        ceilingFinish: r.ceilingFinish,
        insulation: r.insulationSpec,
      })
    }
  }

  // Group Catalog + Furnishings SKUs by (source, sku)
  const skuMap = new Map<
    string,
    {
      sku: string
      description: string
      brand: string
      csiDivision: string
      rooms: Set<string>
      quantity: number
      source: 'catalog' | 'furnishings'
    }
  >()
  for (const item of model.trades.catalogAndFurnishings) {
    const key = `${item.source}:${item.sku}`
    const existing = skuMap.get(key)
    if (existing) {
      existing.quantity += item.quantity
      existing.rooms.add(item.roomName)
    } else {
      skuMap.set(key, {
        sku: item.sku,
        description: item.label,
        brand: item.brand,
        csiDivision: item.csiDivision,
        rooms: new Set([item.roomName]),
        quantity: item.quantity,
        source: item.source,
      })
    }
  }

  const skus: SkuScheduleRow[] = [...skuMap.values()]
    .sort((a, b) => a.csiDivision.localeCompare(b.csiDivision) || a.sku.localeCompare(b.sku))
    .map((s) => {
      const roomList = [...s.rooms]
      const roomsStr =
        roomList.length <= 3
          ? roomList.join(', ')
          : `${roomList.slice(0, 3).join(', ')} (+${roomList.length - 3})`
      return {
        sku: s.sku,
        description: s.description,
        brand: s.brand,
        csiDivision: s.csiDivision,
        rooms: roomsStr,
        quantity: s.quantity,
        source: s.source,
      }
    })

  return { doors, windows, rooms, skus }
}

/**
 * Format all architectural schedules into a single formula-safe RFC-4180 CSV export.
 */
export function formatSchedulesCsv(schedules: DocumentSchedules, unitSystem: UnitSystem): string {
  const lines: string[] = []
  const row = (cols: readonly unknown[]): void => {
    lines.push(cols.map(csvCell).join(','))
  }

  row(['SECTION', 'MARK/NO', 'LEVEL', 'ROOM', 'SPEC 1', 'SPEC 2', 'SPEC 3', 'NOTES'])

  const fmtDim = (m: number): string => formatDimension(m, unitSystem, { metricSuffix: true })

  for (const d of schedules.doors) {
    row([
      'DOOR SCHEDULE',
      d.mark,
      d.level,
      d.room,
      `${fmtDim(d.widthM)} x ${fmtDim(d.heightM)}`,
      `RO ${fmtDim(d.roughWidthM)} x ${fmtDim(d.roughHeightM)}`,
      `${d.location} / ${d.doorType}`,
      d.notes,
    ])
  }

  for (const w of schedules.windows) {
    row([
      'WINDOW SCHEDULE',
      w.mark,
      w.level,
      w.room,
      `${fmtDim(w.widthM)} x ${fmtDim(w.heightM)}`,
      `Sill ${fmtDim(w.sillM)} / Head ${fmtDim(w.headM)}`,
      `${w.windowType} / Egress: ${w.egressStatus}`,
      w.notes,
    ])
  }

  for (const r of schedules.rooms) {
    row([
      'ROOM FINISH SCHEDULE',
      r.number,
      r.level,
      r.name,
      `${formatArea(r.areaM2, unitSystem)} / Clg ${fmtDim(r.ceilingHeightM)}`,
      `Floor: ${r.floorFinish}`,
      `Walls: ${r.wallFinish} | Clg: ${r.ceilingFinish}`,
      r.insulation,
    ])
  }

  for (const s of schedules.skus) {
    row([
      'SKU SCHEDULE',
      s.sku,
      s.csiDivision,
      s.rooms,
      s.description,
      s.brand,
      `Qty ${s.quantity}`,
      s.source,
    ])
  }

  return `${lines.join('\n')}\n`
}
