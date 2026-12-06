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

export type FieldMarkupCategory = 'rfi-hold' | 'remediation' | 'cover-constraint'

export type FieldMarkupNotice = {
  readonly category: FieldMarkupCategory
  readonly label: string
  readonly rawText: string
  readonly bottomElevFt?: number
  readonly topElevFt?: number
  readonly minCoverFt?: number
}

export type PageMetadataInput = {
  readonly pageNumber: number
  readonly text: string
  /** Optional text extracted strictly from PDF `/Annots` / Bluebeam redline overlays. */
  readonly annotationsText?: string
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
  /** True when a large-format sheet has raster base CAD and only sparse field annotation text. */
  readonly isRasterWithAnnotations?: boolean
  /** Structured field redlines (RFI holds, CLSM remediation zones, min-cover rules) when detected. */
  readonly fieldMarkups?: readonly FieldMarkupNotice[]
  /** Continuation sheet IDs referenced via `MATCHLINE - SEE SHEET ...`. */
  readonly matchlineRefs?: readonly string[]
}

export type SheetClassificationSummary = {
  readonly documentKind: 'permit-plan-set' | 'interior-design-deck' | 'mixed' | 'unknown'
  readonly totalPages: number
  readonly criticalPages: readonly number[]
  readonly recommendedPages: readonly number[]
  readonly pages: readonly ClassifiedSheetPage[]
}

const SHEET_ID_RE =
  /\b([TGDMASPECL]\d+\.\d+(?:[A-Z])?|SSW\d+|C-(?:GP|ST|DR|UT|GR|SD)-\d+[A-Z]?|C[GDU]-\d+[A-Z]?|[A-Z]{2,6}-(?:DA|GP|ST|UT)-\d+[A-Z]?)\b/i

const MATCHLINE_REF_RE = new RegExp(
  `MATCH\\s*LINE\\s*[-–—:]?\\s*(?:SEE\\s+)?(?:SHEET\\s+)?${SHEET_ID_RE.source}`,
  'gi',
)

export function extractMatchlineRefs(text: string): readonly string[] {
  if (!text) return []
  const refs = new Set<string>()
  let m: RegExpExecArray | null
  MATCHLINE_REF_RE.lastIndex = 0
  while ((m = MATCHLINE_REF_RE.exec(text)) !== null) {
    const id = m[1]?.trim().toUpperCase()
    if (id) refs.add(id)
  }
  return Array.from(refs)
}

const UTILITY_CROSSING_LINE_RE =
  /\b(?:elect(?:rical)?|util(?:ity)?|water|gas|sewer|fiber)\s+(?:crossing|conflict)\b/i
const RFI_LINE_RE = /\bRFI\b/i
const COVER_LINE_RE = /(?:concrete\s+blanket|encasement|minimum\s+cover|min\.?\s+cover)/i
const COVER_AFTER_PREFIX_RE =
  /(?:(?:less\s+than|<)\s*|min(?:imum|\.)?\s+cover\s*(?:is|of|[:=])?\s*)(\d+(?:\.\d+)?)\s*(?:'\s*(?:-\s*)?(?:(\d+(?:\.\d+)?)\s*")?|ft\b|feet\b)/i
const COVER_BEFORE_SUFFIX_RE =
  /(\d+(?:\.\d+)?)\s*(?:'\s*(?:-\s*)?(?:(\d+(?:\.\d+)?)\s*")?|ft\b|feet\b)\s+min(?:imum|\.)?\s+cover\b/i

function parseFeetInches(feetStr: string | undefined, inchesStr: string | undefined): number | undefined {
  if (!feetStr) return undefined
  const ft = Number(feetStr)
  if (!Number.isFinite(ft)) return undefined
  const inches = inchesStr ? Number(inchesStr) : 0
  if (!Number.isFinite(inches)) return undefined
  return Math.round((ft + inches / 12) * 1000) / 1000
}

export function extractFieldMarkups(text: string): readonly FieldMarkupNotice[] {
  if (!text || !text.trim()) return []
  const notices: FieldMarkupNotice[] = []
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n').map((l) => l.trim())

  // 1. RFI / utility-crossing coordination holds (linear line scan — checks both prev & next line + uncaptured crossings)
  const capturedCrossingLines = new Set<number>()
  let emittedRfi = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (!RFI_LINE_RE.test(line)) continue
    emittedRfi = true
    const parts: string[] = []
    if (i > 0 && UTILITY_CROSSING_LINE_RE.test(lines[i - 1]!)) {
      parts.push(lines[i - 1]!)
      capturedCrossingLines.add(i - 1)
    }
    parts.push(line)
    if (UTILITY_CROSSING_LINE_RE.test(line)) capturedCrossingLines.add(i)
    if (i + 1 < lines.length && UTILITY_CROSSING_LINE_RE.test(lines[i + 1]!)) {
      parts.push(lines[i + 1]!)
      capturedCrossingLines.add(i + 1)
    }
    const raw = parts.join(' ').replace(/\s+/g, ' ').trim()
    notices.push({
      category: 'rfi-hold',
      label: UTILITY_CROSSING_LINE_RE.test(raw) ? 'Utility crossing RFI hold' : 'Field RFI hold',
      rawText: raw,
    })
  }
  for (let i = 0; i < lines.length; i += 1) {
    if (capturedCrossingLines.has(i)) continue
    const line = lines[i]!
    if (!UTILITY_CROSSING_LINE_RE.test(line)) continue
    notices.push({
      category: 'rfi-hold',
      label: 'Utility crossing conflict',
      rawText: line.replace(/\s+/g, ' ').trim(),
    })
    if (!emittedRfi) break
  }

  // 2. Subsurface over-excavation / CLSM / slurry backfill callouts (e.g. "Bottom 87.5\nCLSM to 93.0")
  if (/\b(?:CLSM|SLURRY\s+BACKFILL|OVER[-\s]?EXCAV)/i.test(normalized)) {
    const bottomM = normalized.match(/\b(?:bottom|bot\.?|excav(?:ate)?\s+to)\s*[:=]?\s*(-?\d+(?:\.\d+)?)\b/i)
    const topM = normalized.match(/\b(?:CLSM|slurry(?:\s+backfill)?)\s+(?:to|up\s+to)\s*[:=]?\s*(-?\d+(?:\.\d+)?)\b/i)
    const bottomElevFt = bottomM ? Number(bottomM[1]) : undefined
    const topElevFt = topM ? Number(topM[1]) : undefined
    const rawLines = lines.filter((l) => /\b(?:CLSM|SLURRY|OVER[-\s]?EXCAV|BOTTOM|BOT\.?)\b/i.test(l))
    notices.push({
      category: 'remediation',
      label: 'Subsurface CLSM / over-excavation zone',
      rawText: rawLines.join(' / ') || 'CLSM remediation',
      ...(bottomElevFt !== undefined && Number.isFinite(bottomElevFt) ? { bottomElevFt } : {}),
      ...(topElevFt !== undefined && Number.isFinite(topElevFt) ? { topElevFt } : {}),
    })
  }

  // 3. Minimum burial cover / concrete blanket constraints (2-line bounded window for wrapped general notes)
  const coverIdx = lines.findIndex((l) => COVER_LINE_RE.test(l))
  if (coverIdx !== -1) {
    const coverLine = lines[coverIdx]!.replace(/\s+/g, ' ').trim()
    const nextLine = coverIdx + 1 < lines.length ? lines[coverIdx + 1]!.replace(/\s+/g, ' ').trim() : ''
    let dimMatch = coverLine.match(COVER_AFTER_PREFIX_RE) ?? coverLine.match(COVER_BEFORE_SUFFIX_RE)
    let raw = coverLine
    if (!dimMatch && nextLine) {
      const twoLine = `${coverLine} ${nextLine}`
      dimMatch = twoLine.match(COVER_AFTER_PREFIX_RE) ?? twoLine.match(COVER_BEFORE_SUFFIX_RE)
      if (dimMatch) raw = twoLine
    }
    const minCoverFt = dimMatch ? parseFeetInches(dimMatch[1], dimMatch[2]) : undefined
    notices.push({
      category: 'cover-constraint',
      label: 'Minimum burial cover / concrete blanket constraint',
      rawText: raw,
      ...(minCoverFt !== undefined ? { minCoverFt } : {}),
    })
  }

  return notices
}

function detectArchPaper(widthPts?: number, heightPts?: number): boolean {
  if (!widthPts || !heightPts || !Number.isFinite(widthPts) || !Number.isFinite(heightPts)) return false
  const longIn = Math.max(widthPts, heightPts) / 72
  const shortIn = Math.min(widthPts, heightPts) / 72
  // Arch C (24x18), Arch D (36x24), Arch E (48x36), ANSI D (34x22)
  return longIn >= 22 && shortIn >= 16
}

export function classifySheetPage(page: PageMetadataInput): ClassifiedSheetPage {
  const txt = page.text.trim()
  const annotTxt = (page.annotationsText ?? '').trim()
  const combinedForMarkups = annotTxt ? `${txt}\n${annotTxt}` : txt
  const upper = txt.toUpperCase()
  const isArch = detectArchPaper(page.widthPts, page.heightPts)
  // Strip top-of-sheet MATCHLINE references before matching SHEET_ID_RE so neighbor sheets never hijack sheetId
  const upperWithoutMatchlines = upper.replace(MATCHLINE_REF_RE, ' ')
  const idMatch = upperWithoutMatchlines.match(SHEET_ID_RE)
  const sheetId = idMatch ? idMatch[1]!.toUpperCase() : null
  const fieldMarkups = extractFieldMarkups(combinedForMarkups)
  const matchlineRefs = extractMatchlineRefs(combinedForMarkups)

  const finalize = (base: ClassifiedSheetPage): ClassifiedSheetPage => ({
    ...base,
    ...(fieldMarkups.length > 0 ? { fieldMarkups } : {}),
    ...(matchlineRefs.length > 0 ? { matchlineRefs } : {}),
  })

  // 1. Check Title / Cover / Sheet-Index sheets (`T0.`, `T1.`, `G0.`) BEFORE schedule/floor-plan body keywords,
  //    because cover sheets contain a Sheet Index table listing "A1.0 FLOOR PLANS" and "A5.1 DOOR SCHEDULE".
  if (
    /^(?:T\d+\.|G0\.)/i.test(sheetId ?? '') ||
    /\b(?:TITLE\s*SHEET|SHEET\s*INDEX|COVER\s*SHEET|PROJECT\s*DATA\s*(?:&|AND)\s*SHEET\s*INDEX)\b/i.test(txt)
  ) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'site-plan',
      priority: 'critical',
      reason: 'Title / cover sheet, sheet index, lot dimensions & setbacks',
      isArchDrawingSheet: isArch,
    })
  }

  if (/LIGHTING\s+(?:SWITCH\s+)?PLAN|SWITCH\s+PLAN|\bR\s*=\s*RECESSED\b/i.test(txt)) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'lighting-plan',
      priority: 'critical',
      reason: 'Electrical lighting / switch plan with fixture legend',
      isArchDrawingSheet: isArch,
    })
  }
  if (/DOOR\s*(?:&|AND)\s*WINDOW\s*SCHEDULE|WINDOW\s*SCHEDULE|DOOR\s*SCHEDULE|^A5\./i.test(txt) || (sheetId?.startsWith('A5.') ?? false)) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'door-window-schedule',
      priority: 'critical',
      reason: 'Door & Window Schedule (exact opening widths, heights, egress & types)',
      isArchDrawingSheet: isArch,
    })
  }
  if (/FLOOR\s*PLANS?|FIRST\s+FLOOR\s+PLAN|SECOND\s+FLOOR\s+PLAN|SUBMITTAL\s+SET/i.test(txt) || (sheetId?.startsWith('A1.') ?? false)) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'floor-plan',
      priority: 'critical',
      reason: 'Dimensioned architectural floor plan',
      isArchDrawingSheet: isArch,
    })
  }
  // Civil Grading, Drainage & Underground Utility Plans (e.g. C-GP-107, C-ST-108, WITF-DA-5605, WITF-ST-5605)
  if (
    /\b(?:DRAINAGE\s+PLAN|STORM\s+DRAIN\s+PLAN|STORMWATER\s+PLAN)\b/i.test(txt) ||
    /^(?:C-(?:ST|DR|SD)-|CD-|[A-Z]{2,6}-(?:DA|ST)-)/i.test(sheetId ?? '')
  ) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'drainage-plan',
      priority: 'critical',
      reason: 'Civil storm drainage / underground pipe & invert plan',
      isArchDrawingSheet: isArch,
    })
  }
  if (
    /\b(?:GRADING\s+PLAN|GRADING\s*(?:&|AND)\s*DRAINAGE|GRADING\s+LIMIT)\b/i.test(txt) ||
    /^(?:C-(?:GP|GR)-|CG-|[A-Z]{2,6}-GP-)/i.test(sheetId ?? '')
  ) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'grading-plan',
      priority: 'critical',
      reason: 'Civil grading plan with contours, flowlines & earthwork boundaries',
      isArchDrawingSheet: isArch,
    })
  }
  if (
    /\b(?:UTILITY\s+PLAN|WET\s+UTILITY|DRY\s+UTILITY)\b/i.test(txt) ||
    /^(?:C-UT-|CU-|[A-Z]{2,6}-UT-)/i.test(sheetId ?? '')
  ) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'utility-plan',
      priority: 'recommended',
      reason: 'Civil underground wet/dry utility plan',
      isArchDrawingSheet: isArch,
    })
  }
  if (/SITE\s*PLAN|PLOT\s*PLAN|LOT\s*COVERAGE/i.test(txt) || (sheetId?.startsWith('A0.') ?? false)) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'site-plan',
      priority: 'critical',
      reason: 'Site plan, lot dimensions & setbacks',
      isArchDrawingSheet: isArch,
    })
  }
  if (/ROOF\s*PLAN|ROOFING\s*DETAILS|SOLAR\s*ZONE/i.test(txt) || (sheetId?.startsWith('A3.') ?? false)) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'roof-plan',
      priority: 'critical',
      reason: 'Roof plan with ridges, valleys, pitches & solar zone',
      isArchDrawingSheet: isArch,
    })
  }
  if (/EXTERIOR\s*ELEVATIONS?|NORTH\s+ELEVATION|EAST\s+ELEVATION|SOUTH\s+ELEVATION|WEST\s+ELEVATION/i.test(txt) || /^A4\.[12]$/i.test(sheetId ?? '')) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'elevation',
      priority: 'critical',
      reason: 'Exterior elevations & vertical datums (T.O. Slab, Plate, Ridge)',
      isArchDrawingSheet: isArch,
    })
  }
  if (/BUILDING\s*SECTION|CROSS\s*SECTION|R\.F\.A\.\s*DIAGRAMS/i.test(txt) || /^A4\.3$/i.test(sheetId ?? '')) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'section',
      priority: 'critical',
      reason: 'Building cross-section & floor-to-floor vertical datums',
      isArchDrawingSheet: isArch,
    })
  }

  // 2. Check Structural and MEP engineering sheets BEFORE room-word finish-deck heuristics,
  //    so "P1.0 PLUMBING PLAN - KITCHEN" or "S2.0 FRAMING PLAN - GREAT ROOM" classify accurately.
  if (
    /FOUNDATION\s*PLAN|FRAMING\s*PLAN|SHEAR\s*WALL|STRUCTURAL\s*NOTES/i.test(txt) ||
    (sheetId !== null && (/^S\d+\./i.test(sheetId) || /^SSW\d+/i.test(sheetId)))
  ) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'structural',
      priority: 'recommended',
      reason: 'Structural framing / foundation sheet',
      isArchDrawingSheet: isArch,
    })
  }
  if (
    /ELECTRICAL\s*PLAN|PLUMBING\s*PLAN|MECHANICAL\s*PLAN|HVAC\s*PLAN|RISER\s*DIAGRAM/i.test(txt) ||
    /^[MPE]\d+\./i.test(sheetId ?? '')
  ) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'mep',
      priority: 'recommended',
      reason: 'MEP engineering discipline sheet',
      isArchDrawingSheet: isArch,
    })
  }

  if (/GENERAL\s+MATERIALS|CONCEPTUAL\s+DESIGN|SOURCED\s+MATERIALS?|KITCHEN|PRIMARY\s+BATH|MASTER\s+BATH|GREAT\s+ROOM|POWDER\s+ROOM|LAUNDRY|ADU\s+(?:LIVING|LVING|KITCHEN)/i.test(txt)) {
    return finalize({
      pageNumber: page.pageNumber,
      sheetId,
      kind: 'finish-deck',
      priority: 'recommended',
      reason: 'Interior design deck room finish, cabinetry & fixture board',
      isArchDrawingSheet: isArch,
    })
  }

  // Scanned / raster Arch D / Civil sheets with live Bluebeam field annotations (e.g. RFI / CLSM redlines)
  // have sparse or empty base text while field markups live in PDF /Annots (`annotationsText` or inline).
  if (isArch && !sheetId && combinedForMarkups.length > 0 && txt.length < 180 && fieldMarkups.length > 0) {
    const isCoreRange = page.pageNumber === 1 || (page.pageNumber >= 5 && page.pageNumber <= 10)
    return finalize({
      pageNumber: page.pageNumber,
      sheetId: null,
      kind: 'unknown',
      priority: isCoreRange ? 'critical' : 'recommended',
      reason:
        'Raster large-format drawing sheet with live field annotation overlays (render via pdftoppm for base CAD vision extraction; preserve extracted fieldMarkups)',
      isArchDrawingSheet: true,
      isRasterWithAnnotations: true,
    })
  }

  // Scanned / outlined Arch D permit sets often have 0 extractable text bytes — prioritize standard architectural cover/plan range (pages 1, 5-10)
  if (isArch && txt.length === 0) {
    const isCoreArchRange = page.pageNumber === 1 || (page.pageNumber >= 5 && page.pageNumber <= 10)
    return finalize({
      pageNumber: page.pageNumber,
      sheetId: null,
      kind: page.pageNumber === 1 ? 'site-plan' : 'unknown',
      priority: isCoreArchRange ? 'critical' : 'optional',
      reason: isCoreArchRange
        ? 'Vector/scanned Arch D sheet in primary architectural range (render via pdftoppm for vision extraction)'
        : 'Vector/scanned Arch D sheet (inspect cover sheet index first)',
      isArchDrawingSheet: true,
    })
  }

  return finalize({
    pageNumber: page.pageNumber,
    sheetId,
    kind: 'unknown',
    priority: page.pageNumber <= 5 ? 'recommended' : 'optional',
    reason: page.pageNumber <= 5 ? 'Cover / exterior rendering or overview slide' : 'Supplemental page',
    isArchDrawingSheet: isArch,
  })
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
