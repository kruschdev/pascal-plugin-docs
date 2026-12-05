/**
 * Architectural Document Readiness & Permit-Draft Completeness Auditor (`src/docs/audit.ts`).
 *
 * Evaluates a Pascal building model and its schedules for common permit-draft deficiencies:
 * - Title block completeness (placeholder project name/address)
 * - Missing walls or levels
 * - Unlabeled / generic room zones
 * - IRC R310.1 bedroom egress window compliance
 * - Auto-generated vs user-placed section cuts
 * - Multi-trade coordination coverage
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { computeSheetLayout } from './titleblock'
import type {
  DocumentAuditFinding,
  DocumentReadinessAudit,
  DocumentSchedules,
  ExtractedBuildingModel,
} from './types'
import { isSleepingRoomName, resolveViewportScale } from './units'

const GENERIC_ROOM_RE = /^(room|space|zone)\s*\d*$/i

function isNonHingedDoorSubType(subType: string): boolean {
  if (/\b(?:sliding|pocket|bifold|cased|overhead|sectional|rollup|tiltup)\b/i.test(subType)) {
    return true
  }
  return /\bgarage\b/i.test(subType) && !/\b(?:hinged|swing|entry|man|passage|walk)\b/i.test(subType)
}

export function auditDocumentReadiness(
  model: ExtractedBuildingModel,
  schedules: DocumentSchedules,
): DocumentReadinessAudit {
  const findings: DocumentAuditFinding[] = []
  let seq = 1
  const push = (f: Omit<DocumentAuditFinding, 'id'>): void => {
    findings.push({ id: `DOC-${String(seq++).padStart(2, '0')}`, ...f })
  }

  // 1. Building geometry sanity
  const totalWalls = model.levels.reduce((acc, l) => acc + l.walls.length, 0)
  if (model.levels.length === 0 || totalWalls === 0) {
    push({
      code: 'DOC-ARCH-01',
      severity: 'error',
      category: 'architecture',
      message: 'No walled building levels found in scene.',
      recommendation: 'Author at least one level with exterior walls before issuing architectural drawings.',
    })
  }

  // 2. Title block metadata completeness
  if (
    !model.config.projectName ||
    /^untitled/i.test(model.config.projectName)
  ) {
    push({
      code: 'DOC-TTLB-01',
      severity: 'warning',
      category: 'titleblock',
      message: 'Project title block still uses default "Untitled" project name.',
      recommendation: 'Run docs_init_sheet_set or update Project Name in the Docs panel.',
    })
  }
  if (!model.config.projectAddress || /^tbd/i.test(model.config.projectAddress)) {
    push({
      code: 'DOC-TTLB-02',
      severity: 'warning',
      category: 'titleblock',
      message: 'Project street address / site location is still TBD.',
      recommendation: 'Enter the parcel address and APN in the Docs Sheet Set metadata.',
    })
  }

  // 3. Rooms & labeling
  for (const lvl of model.levels) {
    if (lvl.walls.length > 0 && lvl.rooms.length === 0) {
      push({
        code: 'DOC-ARCH-02',
        severity: 'warning',
        category: 'architecture',
        levelId: lvl.id,
        message: `Level "${lvl.name}" has ${lvl.walls.length} walls but zero enclosed room zones.`,
        recommendation: 'Close exterior wall loops or add Pascal Zone nodes so room tags and areas populate.',
      })
    }
    const genericRooms = lvl.rooms.filter((r) => GENERIC_ROOM_RE.test(r.name))
    if (genericRooms.length > 0) {
      push({
        code: 'DOC-ARCH-03',
        severity: 'info',
        category: 'architecture',
        levelId: lvl.id,
        message: `${genericRooms.length} room(s) on "${lvl.name}" have generic names (e.g., "${genericRooms[0]!.name}").`,
        recommendation: 'Assign descriptive room names (Kitchen, Primary Bedroom, Bath 1) for accurate finish schedules and egress checks.',
      })
    }
  }

  // 3b. Fixed architectural scale overflow check (`DOC-O4`)
  if (model.config.scalePreset !== 'auto' && totalWalls > 0) {
    const layout = computeSheetLayout(model.config)
    const compact = model.config.paperSize === 'ANSI_B' || model.config.paperSize === 'ISO_A3'
    const dimReserve = compact ? 26 : 38
    const footerReserve = compact ? 16 : 22
    const vpW = Math.max(40, layout.drawArea.width - dimReserve * 2)
    const vpH = Math.max(40, layout.drawArea.height - dimReserve * 2 - footerReserve)
    const fixedScale = resolveViewportScale({
      worldWidthM: 10,
      worldHeightM: 10,
      viewportWidthMm: vpW,
      viewportHeightMm: vpH,
      unitSystem: model.config.unitSystem,
      preset: model.config.scalePreset,
    })
    const bW = Math.max(2, model.overallBounds.maxX - model.overallBounds.minX)
    const bD = Math.max(2, model.overallBounds.maxZ - model.overallBounds.minZ)
    const reqW = bW * fixedScale.mmPerM
    const reqH = bD * fixedScale.mmPerM
    if (reqW > vpW * 1.02 || reqH > vpH * 1.02) {
      push({
        code: 'DOC-ARCH-04',
        severity: 'warning',
        category: 'architecture',
        message: `Fixed scale "${model.config.scalePreset}" overflows ${model.config.paperSize} printable viewport (${Math.round(reqW)}x${Math.round(reqH)} mm > ${Math.round(vpW)}x${Math.round(vpH)} mm).`,
        recommendation:
          'Switch scalePreset to "auto", select a smaller architectural scale, or choose a larger sheet size (ARCH_D / ISO_A1).',
      })
    }
  }

  // 4. IRC R310.1 bedroom egress check evaluated per sleeping room by `roomId` (`BUG-01` / `R2-BUG-01`):
  // A sleeping room passes if it has >= 1 exterior egress-compliant window OR >= 1 qualifying exterior egress door.
  for (const lvl of model.levels) {
    for (const room of lvl.rooms) {
      if (room.isOutdoor || !isSleepingRoomName(room.name)) continue
      const roomWindows = lvl.windows.filter((w) => (w.roomId ? w.roomId === room.id : w.roomName === room.name))
      const roomExtDoors = lvl.doors.filter((d) => {
        const matchesRoom = d.roomId ? d.roomId === room.id : d.roomName === room.name
        const activeLeafW = d.widthM / Math.max(1, d.leafCount)
        return (
          matchesRoom &&
          d.isExterior &&
          !isNonHingedDoorSubType(d.openingSubType) &&
          activeLeafW >= 0.8128 &&
          d.heightM >= 1.9812
        )
      })
      const hasCompliantWindow = roomWindows.some((w) => w.egressCompliant === true)
      const hasExteriorDoor = roomExtDoors.length > 0
      if (!hasCompliantWindow && !hasExteriorDoor) {
        const detail =
          roomWindows.length === 0
            ? 'no exterior egress window or exterior door'
            : roomWindows.map((w) => `${w.mark} (${w.egressReason})`).join('; ')
        push({
          code: 'DOC-EGRESS-R310',
          severity: 'error',
          category: 'egress',
          levelId: lvl.id,
          nodeId: room.id,
          message: `Sleeping room "${room.name}" (${lvl.name}) fails IRC R310.1 egress: ${detail}.`,
          recommendation:
            'Provide at least one exterior operable casement/double-hung window (>=5.7 SF clear, 5.0 SF grade, min 20"W x 24"H, sill <=44") or an exterior egress door.',
        })
      }
    }
  }

  // 5. IRC R311.2 mandatory side-hinged exterior exit door on ground-accessible levels (>= 32" active leaf x 78" H, `BUG-06` / `R2-OPT-03`)
  const groundLevels = model.levels.filter((l) => Math.abs(l.baseElevationM) <= 0.6)
  const exitCheckLevels = groundLevels.length > 0 ? groundLevels : model.levels
  const compliantExitDoors = exitCheckLevels.flatMap((l) =>
    l.doors.filter((d) => {
      const activeLeafW = d.widthM / Math.max(1, d.leafCount)
      return (
        d.isExterior &&
        !isNonHingedDoorSubType(d.openingSubType) &&
        activeLeafW >= 0.8128 &&
        d.heightM >= 1.9812
      )
    }),
  )
  if (totalWalls > 0 && compliantExitDoors.length === 0) {
    push({
      code: 'DOC-EGRESS-R311',
      severity: 'warning',
      category: 'egress',
      message: 'No compliant side-hinged exterior exit door detected (IRC R311.2 requires >= 32" clear x 78" H side-hinged egress door; garage/sliding doors do not qualify).',
      recommendation: 'Place a >= 3\'-0" x 6\'-8" side-hinged exterior entry door on the primary ground floor wall.',
    })
  }

  // 6. Section cut placement
  if (model.sectionCuts.every((s) => s.autoGenerated)) {
    push({
      code: 'DOC-SECT-01',
      severity: 'info',
      category: 'sections',
      message: 'Using auto-centered Longitudinal Section A (no explicit docs:section-cut node placed).',
      recommendation: 'Place a docs:section-cut node across stairs or key double-height spaces to customize sheet A3.01.',
    })
  }

  // 7. Cross-trade coordination hints
  if (model.detectedPlugins.length === 0) {
    push({
      code: 'DOC-COORD-01',
      severity: 'info',
      category: 'coordination',
      message: 'No Structural, MEP, or Surfaces plugin nodes detected — generating core Architectural sheets (G0, A1-A4) only.',
      recommendation: 'Stamp Structural, Plumbing, HVAC, Electrical, or Surfaces plugins to auto-include coordinated S1/M1/P1/E1 sheets and finish specs.',
    })
  }

  const errorCount = findings.filter((f) => f.severity === 'error').length
  const warningCount = findings.filter((f) => f.severity === 'warning').length
  const infoCount = findings.filter((f) => f.severity === 'info').length
  const rawScore = 100 - errorCount * 22 - warningCount * 8 - infoCount * 2
  const scorePct = Math.max(0, Math.min(100, rawScore))

  return {
    passed: errorCount === 0,
    scorePct,
    errorCount,
    warningCount,
    infoCount,
    findings,
  }
}
