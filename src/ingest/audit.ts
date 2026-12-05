/**
 * Pre-Compile Blueprint QA Auditor (`src/ingest/audit.ts`).
 * Validates geometric integrity, finite coordinates, unique level indices, wall length minimums,
 * opening containment/overlap/head-height, vertical datum stacking, and IMC 601.5 return-air zone
 * naming hazards BEFORE compiling a `BlueprintSpec` into live `@pascal-app/core` 3D scene nodes.
 */

import type { BlueprintAuditFinding, BlueprintAuditReport, BlueprintSpec, Point2 } from './types'
import { polygonAreaSqM, sqMetersToSqFt } from './units'

const KITCHEN_PLUS_LIVING_RE = /(?=.*\bkitchen\b)(?=.*\b(living|great|family|studio)\b)/i

function isFinitePolygon(poly: readonly Point2[] | undefined): poly is readonly Point2[] {
  if (!Array.isArray(poly) || poly.length < 3) return false
  return poly.every((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
}

export function auditBlueprintSpec(spec: BlueprintSpec): BlueprintAuditReport {
  const findings: BlueprintAuditFinding[] = []
  let seq = 1
  const push = (f: Omit<BlueprintAuditFinding, 'id'>) =>
    findings.push({ id: `BP-${String(seq++).padStart(3, '0')}`, ...f })

  let totalLevels = 0
  let totalWalls = 0
  let totalDoors = 0
  let totalWindows = 0
  let totalZones = 0
  let totalRoofs = 0
  let totalAreaSqM = 0

  if (spec.lotPolygon !== undefined && !isFinitePolygon(spec.lotPolygon)) {
    push({
      severity: 'error',
      code: 'BP-INVALID-POLYGON',
      path: 'lotPolygon',
      message: 'lotPolygon must have at least 3 finite [x, z] points.',
    })
  }

  if (!spec.buildings || spec.buildings.length === 0) {
    push({
      severity: 'error',
      code: 'BP-NO-BUILDINGS',
      message: 'BlueprintSpec contains zero buildings.',
      suggestion: 'Provide at least one building with at least one level and closed exterior walls.',
    })
  }

  for (const bldg of spec.buildings ?? []) {
    if (!bldg.levels || bldg.levels.length === 0) {
      push({
        severity: 'error',
        code: 'BP-NO-LEVELS',
        path: bldg.name,
        message: `Building "${bldg.name}" has no levels.`,
      })
      continue
    }

    let bldgHasExteriorDoor = false
    const seenLevelIndices = new Set<number>()

    for (const lvl of bldg.levels) {
      totalLevels++
      const levelPath = `${bldg.name} / ${lvl.name}`

      if (!Number.isInteger(lvl.levelIndex) || lvl.levelIndex < 0) {
        push({
          severity: 'error',
          code: 'BP-INVALID-LEVEL-INDEX',
          path: levelPath,
          message: `Level "${levelPath}" has invalid levelIndex (${String(lvl.levelIndex)}); expected a non-negative integer.`,
        })
      } else if (seenLevelIndices.has(lvl.levelIndex)) {
        push({
          severity: 'error',
          code: 'BP-DUPLICATE-LEVEL-INDEX',
          path: levelPath,
          message: `Duplicate levelIndex ${lvl.levelIndex} on "${levelPath}" within building "${bldg.name}".`,
          suggestion: 'Assign distinct sequential levelIndex values (0, 1, 2, ...) to each story.',
        })
      } else {
        seenLevelIndices.add(lvl.levelIndex)
      }

      if (!Number.isFinite(lvl.wallHeightM) || lvl.wallHeightM <= 0 || !Number.isFinite(lvl.stackHeightM) || lvl.stackHeightM <= 0) {
        push({
          severity: 'error',
          code: 'BP-NONFINITE-DATUM',
          path: levelPath,
          message: `Non-finite or non-positive vertical datum on "${levelPath}" (wallHeightM=${String(lvl.wallHeightM)}, stackHeightM=${String(lvl.stackHeightM)}).`,
        })
        continue
      }

      if (lvl.wallHeightM < 2.0 || lvl.wallHeightM > 6.5) {
        push({
          severity: 'warning',
          code: 'BP-WALL-HEIGHT',
          path: levelPath,
          message: `Unusual clear wall height ${lvl.wallHeightM.toFixed(2)} m on "${levelPath}".`,
          suggestion: 'Verify T.O. Slab -> T.O. Plate vertical datum from exterior elevation sheets (A4.1–A4.3).',
        })
      }
      if (lvl.stackHeightM < lvl.wallHeightM) {
        push({
          severity: 'error',
          code: 'BP-DATUM-STACK',
          path: levelPath,
          message: `stackHeightM (${lvl.stackHeightM}m) is less than wallHeightM (${lvl.wallHeightM}m) on "${levelPath}".`,
          suggestion: 'Set stackHeightM >= wallHeightM (typically wallHeightM + floor framing assembly thickness).',
        })
      }

      if (lvl.walls.length < 3) {
        push({
          severity: 'warning',
          code: 'BP-FEW-WALLS',
          path: levelPath,
          message: `Level "${levelPath}" has only ${lvl.walls.length} wall(s); cannot form a closed enclosure.`,
        })
      }

      for (let wi = 0; wi < lvl.walls.length; wi++) {
        const w = lvl.walls[wi]!
        totalWalls++
        const wallPath = `${levelPath} / ${w.name ?? `Wall ${wi + 1}`}`
        if (
          !Array.isArray(w.start) ||
          !Array.isArray(w.end) ||
          !Number.isFinite(w.start[0]) ||
          !Number.isFinite(w.start[1]) ||
          !Number.isFinite(w.end[0]) ||
          !Number.isFinite(w.end[1]) ||
          (w.heightM !== undefined && (!Number.isFinite(w.heightM) || w.heightM <= 0)) ||
          (w.thicknessM !== undefined && (!Number.isFinite(w.thicknessM) || w.thicknessM <= 0))
        ) {
          push({
            severity: 'error',
            code: 'BP-DEGENERATE-WALL',
            path: wallPath,
            message: `Wall "${w.name ?? `Wall ${wi + 1}`}" has non-finite or non-positive geometry.`,
            suggestion: 'Ensure wall start/end coordinates, heightM, and thicknessM are finite numbers.',
          })
          continue
        }

        const len = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1])
        if (!Number.isFinite(len) || len < 0.1) {
          push({
            severity: 'error',
            code: 'BP-DEGENERATE-WALL',
            path: wallPath,
            message: `Wall length is ${Number.isFinite(len) ? len.toFixed(3) : String(len)} m (< 0.10 m minimum).`,
            suggestion: 'Remove zero-length CAD artifact or merge collinear micro-segments.',
          })
          continue
        }

        const wallH = w.heightM ?? lvl.wallHeightM
        const spans: Array<{ tag: string; lo: number; hi: number }> = []
        for (const op of w.openings ?? []) {
          if (op.kind === 'door') {
            totalDoors++
            if (w.isExterior) bldgHasExteriorDoor = true
          } else {
            totalWindows++
          }

          if (
            !Number.isFinite(op.offsetM) ||
            op.offsetM < 0 ||
            !Number.isFinite(op.widthM) ||
            op.widthM <= 0 ||
            !Number.isFinite(op.heightM) ||
            op.heightM <= 0 ||
            (op.sillHeightM !== undefined && (!Number.isFinite(op.sillHeightM) || op.sillHeightM < 0))
          ) {
            push({
              severity: 'error',
              code: 'BP-INVALID-OPENING',
              path: `${levelPath} / ${op.tag ?? op.kind}`,
              message: `Opening "${op.tag ?? op.kind}" has non-finite, negative, or non-positive dimensions (${String(op.widthM)}m × ${String(op.heightM)}m @ offset ${String(op.offsetM)}m).`,
            })
            continue
          }

          const lo = op.offsetM - op.widthM / 2
          const hi = op.offsetM + op.widthM / 2
          if (lo < -0.05 || hi > len + 0.05) {
            push({
              severity: 'warning',
              code: 'BP-OPENING-BOUNDS',
              path: `${wallPath} / ${op.tag ?? op.kind}`,
              message: `Opening "${op.tag ?? op.kind}" (${lo.toFixed(2)}..${hi.toFixed(2)}m) extends past wall length (${len.toFixed(2)}m); compiler will clamp it.`,
            })
          }
          if (op.heightM > wallH) {
            push({
              severity: 'warning',
              code: 'BP-OPENING-TALL',
              path: `${levelPath} / ${op.tag ?? op.kind}`,
              message: `Opening height ${op.heightM.toFixed(2)}m exceeds wall height ${wallH.toFixed(2)}m.`,
            })
          } else if (op.sillHeightM !== undefined && op.sillHeightM + op.heightM > wallH + 1e-6) {
            push({
              severity: 'warning',
              code: 'BP-OPENING-HEAD-HEIGHT',
              path: `${levelPath} / ${op.tag ?? op.kind}`,
              message: `Opening head height (sillHeightM ${op.sillHeightM.toFixed(2)}m + heightM ${op.heightM.toFixed(2)}m = ${(op.sillHeightM + op.heightM).toFixed(2)}m) exceeds wall height ${wallH.toFixed(2)}m; compiler will clamp vertical placement.`,
              suggestion: 'Verify sill height and header datum against exterior elevations (A4.1–A4.3).',
            })
          }
          for (const prev of spans) {
            if (Math.min(hi, prev.hi) - Math.max(lo, prev.lo) > 0.05) {
              push({
                severity: 'error',
                code: 'BP-OPENING-OVERLAP',
                path: wallPath,
                message: `Openings "${prev.tag}" and "${op.tag ?? op.kind}" overlap along the same wall.`,
                suggestion: 'Adjust offsetM or widthM per Door/Window Schedule (A5.1).',
              })
            }
          }
          spans.push({ tag: op.tag ?? op.kind, lo, hi })
        }
      }

      for (const s of lvl.slabs ?? []) {
        if (!isFinitePolygon(s.polygon) || (s.holes ?? []).some((h) => !isFinitePolygon(h))) {
          push({
            severity: 'error',
            code: 'BP-INVALID-POLYGON',
            path: `${levelPath} / ${s.name}`,
            message: `Slab "${s.name}" has fewer than 3 vertices or non-finite coordinates.`,
          })
        }
      }

      for (let ci = 0; ci < (lvl.ceilings ?? []).length; ci++) {
        if (!isFinitePolygon(lvl.ceilings![ci])) {
          push({
            severity: 'error',
            code: 'BP-INVALID-POLYGON',
            path: `${levelPath} / Ceiling ${ci + 1}`,
            message: `Ceiling ${ci + 1} has fewer than 3 vertices or non-finite coordinates.`,
          })
        }
      }

      for (const z of lvl.zones ?? []) {
        totalZones++
        if (!isFinitePolygon(z.polygon)) {
          push({
            severity: 'error',
            code: 'BP-INVALID-POLYGON',
            path: `${levelPath} / ${z.name}`,
            message: `Room zone "${z.name}" has fewer than 3 vertices or non-finite coordinates.`,
          })
          continue
        }
        if (z.ceilingHeightM !== undefined && (!Number.isFinite(z.ceilingHeightM) || z.ceilingHeightM < 0.1)) {
          push({
            severity: 'error',
            code: 'BP-INVALID-CEILING-HEIGHT',
            path: `${levelPath} / ${z.name}`,
            message: `Room zone "${z.name}" has invalid ceilingHeightM (${String(z.ceilingHeightM)} m < 0.10 m).`,
          })
        }
        const area = polygonAreaSqM(z.polygon)
        if (!Number.isFinite(area)) {
          push({
            severity: 'error',
            code: 'BP-INVALID-POLYGON',
            path: `${levelPath} / ${z.name}`,
            message: `Room zone "${z.name}" produced non-finite polygon area.`,
          })
          continue
        }
        totalAreaSqM += area
        if (area < 0.5) {
          push({
            severity: 'warning',
            code: 'BP-TINY-ZONE',
            path: `${levelPath} / ${z.name}`,
            message: `Room zone "${z.name}" has degenerate area (${area.toFixed(2)} m²).`,
          })
        }
        if (KITCHEN_PLUS_LIVING_RE.test(z.name)) {
          push({
            severity: 'warning',
            code: 'BP-IMC-601-5-ZONE-NAME',
            path: `${levelPath} / ${z.name}`,
            message: `Room zone "${z.name}" combines "Kitchen" with a living/studio label; downstream HVAC return-air placement will flag IMC 601.5.`,
            suggestion: 'Split into separate "Living Room" and "Kitchenette" zones so HVAC returns place cleanly in the living space.',
          })
        }
      }

      totalRoofs += (lvl.roofs ?? []).length
    }

    if (!bldgHasExteriorDoor) {
      push({
        severity: 'warning',
        code: 'BP-NO-EXTERIOR-DOOR',
        path: bldg.name,
        message: `Building "${bldg.name}" has no exterior entry door on any exterior wall.`,
        suggestion: 'Tag at least one exterior wall opening as kind: "door" (e.g. D01 Entry Door).',
      })
    }
  }

  if (totalLevels > 0 && totalWalls === 0 && totalZones === 0 && totalRoofs === 0) {
    push({
      severity: 'error',
      code: 'BP-EMPTY-WALLS',
      message: 'BlueprintSpec contains zero walls, zones, or roof segments across all levels.',
      suggestion: 'Check DXF layer names / units or supply valid architectural wall geometry.',
    })
  }

  const errorCount = findings.filter((f) => f.severity === 'error').length
  const warningCount = findings.filter((f) => f.severity === 'warning').length
  const infoCount = findings.filter((f) => f.severity === 'info').length

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    findings,
    stats: {
      buildings: spec.buildings?.length ?? 0,
      levels: totalLevels,
      walls: totalWalls,
      doors: totalDoors,
      windows: totalWindows,
      zones: totalZones,
      roofs: totalRoofs,
      totalFloorAreaSqFt: sqMetersToSqFt(totalAreaSqM),
    },
  }
}
