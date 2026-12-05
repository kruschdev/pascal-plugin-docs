/**
 * Pure Architectural Sheet & Design Deck Page Classifier (`src/ingest/sheet-classifier.ts`).
 *
 * Classifies PDF pages from permit sets (Arch D / Arch C / ANSI D) and Canva/PDF interior
 * design decks using extracted page text and page dimensions (points), prioritizing the
 * minimal set of high-signal pages needed for 3D BIM extraction.
 *
 * Strictly framework-free: zero `three`, `react`, `@pascal-app/*`, `next`, or `node:*` imports.
 */

import type { SheetKind } from './types'

export type PageMetadataInput = {
  readonly pageNumber: number
  readonly text: string
  readonly widthPts?: number
  readonly heightPts?: number
}

export type ClassifiedSheetPage = {
  readonly pageNumber: number
  readonly sheetId: string | null
  readonly kind: SheetKind
  readonly priority: 'critical' | 'recommended' | 'optional'
  readonly reason: string
  readonly isArchDrawingSheet: boolean
}

export type SheetClassificationSummary = {
  readonly documentKind: 'permit-plan-set' | 'interior-design-deck' | 'mixed' | 'unknown'
  readonly totalPages: number
  readonly criticalPages: readonly number[]
  readonly recommendedPages: readonly number[]
  readonly pages: readonly ClassifiedSheetPage[]
}

const SHEET_ID_RE = /\b([TGDMASPECL]\d+\.\d+(?:[A-Z])?|SSW\d+)\b/i

function detectArchPaper(widthPts?: number, heightPts?: number): boolean {
  if (!widthPts || !heightPts || !Number.isFinite(widthPts) || !Number.isFinite(heightPts)) return false
  const longIn = Math.max(widthPts, heightPts) / 72
  const shortIn = Math.min(widthPts, heightPts) / 72
  // Arch C (24x18), Arch D (36x24), Arch E (48x36), ANSI D (34x22)
  return longIn >= 22 && shortIn >= 16
}

export function classifySheetPage(page: PageMetadataInput): ClassifiedSheetPage {
  const txt = page.text.trim()
  const upper = txt.toUpperCase()
  const isArch = detectArchPaper(page.widthPts, page.heightPts)
  const idMatch = upper.match(SHEET_ID_RE)
  const sheetId = idMatch ? idMatch[1]!.toUpperCase() : null

  // 1. Check Title / Cover / Sheet-Index sheets (`T0.`, `T1.`, `G0.`) BEFORE schedule/floor-plan body keywords,
  //    because cover sheets contain a Sheet Index table listing "A1.0 FLOOR PLANS" and "A5.1 DOOR SCHEDULE".
  if (
    /^(?:T\d+\.|G0\.)/i.test(sheetId ?? '') ||
    /\b(?:TITLE\s*SHEET|SHEET\s*INDEX|COVER\s*SHEET|PROJECT\s*DATA\s*(?:&|AND)\s*SHEET\s*INDEX)\b/i.test(txt)
  ) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'site-plan',
      priority: 'critical',
      reason: 'Title / cover sheet, sheet index, lot dimensions & setbacks',
      isArchDrawingSheet: isArch,
    }
  }

  if (/LIGHTING\s+(?:SWITCH\s+)?PLAN|SWITCH\s+PLAN|\bR\s*=\s*RECESSED\b/i.test(txt)) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'lighting-plan',
      priority: 'critical',
      reason: 'Electrical lighting / switch plan with fixture legend',
      isArchDrawingSheet: isArch,
    }
  }
  if (/DOOR\s*(?:&|AND)\s*WINDOW\s*SCHEDULE|WINDOW\s*SCHEDULE|DOOR\s*SCHEDULE|^A5\./i.test(txt) || (sheetId?.startsWith('A5.') ?? false)) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'door-window-schedule',
      priority: 'critical',
      reason: 'Door & Window Schedule (exact opening widths, heights, egress & types)',
      isArchDrawingSheet: isArch,
    }
  }
  if (/FLOOR\s*PLANS?|FIRST\s+FLOOR\s+PLAN|SECOND\s+FLOOR\s+PLAN|SUBMITTAL\s+SET/i.test(txt) || (sheetId?.startsWith('A1.') ?? false)) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'floor-plan',
      priority: 'critical',
      reason: 'Dimensioned architectural floor plan',
      isArchDrawingSheet: isArch,
    }
  }
  if (/SITE\s*PLAN|PLOT\s*PLAN|LOT\s*COVERAGE/i.test(txt) || (sheetId?.startsWith('A0.') ?? false)) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'site-plan',
      priority: 'critical',
      reason: 'Site plan, lot dimensions & setbacks',
      isArchDrawingSheet: isArch,
    }
  }
  if (/ROOF\s*PLAN|ROOFING\s*DETAILS|SOLAR\s*ZONE/i.test(txt) || (sheetId?.startsWith('A3.') ?? false)) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'roof-plan',
      priority: 'critical',
      reason: 'Roof plan with ridges, valleys, pitches & solar zone',
      isArchDrawingSheet: isArch,
    }
  }
  if (/EXTERIOR\s*ELEVATIONS?|NORTH\s+ELEVATION|EAST\s+ELEVATION|SOUTH\s+ELEVATION|WEST\s+ELEVATION/i.test(txt) || /^A4\.[12]$/i.test(sheetId ?? '')) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'elevation',
      priority: 'critical',
      reason: 'Exterior elevations & vertical datums (T.O. Slab, Plate, Ridge)',
      isArchDrawingSheet: isArch,
    }
  }
  if (/BUILDING\s*SECTION|CROSS\s*SECTION|R\.F\.A\.\s*DIAGRAMS/i.test(txt) || /^A4\.3$/i.test(sheetId ?? '')) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'section',
      priority: 'critical',
      reason: 'Building cross-section & floor-to-floor vertical datums',
      isArchDrawingSheet: isArch,
    }
  }

  // 2. Check Structural and MEP engineering sheets BEFORE room-word finish-deck heuristics,
  //    so "P1.0 PLUMBING PLAN - KITCHEN" or "S2.0 FRAMING PLAN - GREAT ROOM" classify accurately.
  if (
    /FOUNDATION\s*PLAN|FRAMING\s*PLAN|SHEAR\s*WALL|STRUCTURAL\s*NOTES/i.test(txt) ||
    (sheetId !== null && (/^S\d+\./i.test(sheetId) || /^SSW\d+/i.test(sheetId)))
  ) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'structural',
      priority: 'recommended',
      reason: 'Structural framing / foundation sheet',
      isArchDrawingSheet: isArch,
    }
  }
  if (
    /ELECTRICAL\s*PLAN|PLUMBING\s*PLAN|MECHANICAL\s*PLAN|HVAC\s*PLAN|RISER\s*DIAGRAM/i.test(txt) ||
    /^[MPE]\d+\./i.test(sheetId ?? '')
  ) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'mep',
      priority: 'recommended',
      reason: 'MEP engineering discipline sheet',
      isArchDrawingSheet: isArch,
    }
  }

  if (/GENERAL\s+MATERIALS|CONCEPTUAL\s+DESIGN|SOURCED\s+MATERIALS?|KITCHEN|PRIMARY\s+BATH|MASTER\s+BATH|GREAT\s+ROOM|POWDER\s+ROOM|LAUNDRY|ADU\s+(?:LIVING|LVING|KITCHEN)/i.test(txt)) {
    return {
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'finish-deck',
      priority: 'recommended',
      reason: 'Interior design deck room finish, cabinetry & fixture board',
      isArchDrawingSheet: isArch,
    }
  }

  // Scanned / outlined Arch D permit sets often have 0 extractable text bytes — prioritize standard architectural cover/plan range (pages 1, 5-10)
  if (isArch && txt.length === 0) {
    const isCoreArchRange = page.pageNumber === 1 || (page.pageNumber >= 5 && page.pageNumber <= 10)
    return {
      pageNumber: page.pageNumber,
      sheetId: null,
      kind: page.pageNumber === 1 ? 'site-plan' : 'unknown',
      priority: isCoreArchRange ? 'critical' : 'optional',
      reason: isCoreArchRange
        ? 'Vector/scanned Arch D sheet in primary architectural range (render via pdftoppm for vision extraction)'
        : 'Vector/scanned Arch D sheet (inspect cover sheet index first)',
      isArchDrawingSheet: true,
    }
  }

  return {
    pageNumber: page.pageNumber,
    sheetId,
    kind: 'unknown',
    priority: page.pageNumber <= 5 ? 'recommended' : 'optional',
    reason: page.pageNumber <= 5 ? 'Cover / exterior rendering or overview slide' : 'Supplemental page',
    isArchDrawingSheet: isArch,
  }
}

export function classifyBlueprintDocument(pages: readonly PageMetadataInput[]): SheetClassificationSummary {
  if (!pages || pages.length === 0) {
    return {
      documentKind: 'unknown',
      totalPages: 0,
      criticalPages: [],
      recommendedPages: [],
      pages: [],
    }
  }

  const classified = pages.map(classifySheetPage)
  const archCount = classified.filter((p) => p.isArchDrawingSheet).length
  const deckCount = classified.filter((p) => p.kind === 'finish-deck' || p.kind === 'lighting-plan').length

  const documentKind: SheetClassificationSummary['documentKind'] =
    archCount >= pages.length * 0.6
      ? 'permit-plan-set'
      : deckCount >= 2 && archCount === 0
        ? 'interior-design-deck'
        : 'mixed'

  return {
    documentKind,
    totalPages: classified.length,
    criticalPages: classified.filter((p) => p.priority === 'critical').map((p) => p.pageNumber),
    recommendedPages: classified.filter((p) => p.priority === 'recommended').map((p) => p.pageNumber),
    pages: classified,
  }
}
