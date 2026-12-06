/**
 * Sheet A0.01 — Architectural Site Plan (`src/docs/sheets/site-plan.ts`).
 *
 * Renders the parcel/lot property boundary (`C-PROP`), inward-clipped zoning setback envelope
 * (`C-PROP-SETB`), ground-level building footprint(s) with roof overhang silhouettes, site
 * hardscape slabs/driveways & perimeter fences (`C-SITE`), botanical planting symbols (`A-FURN`),
 * exterior property-line edge dimensions, building-to-lot-line clearance annotations, North arrow,
 * graphic scale bar, and a structured Site & Zoning Data Summary table (Lot Area, Building
 * Footprint, Lot Coverage %, FAR, Required vs. Provided Setbacks, and Site Legend).
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawArchitecturalTable,
  drawGraphicScaleBar,
  drawNorthArrow,
  drawViewportTitle,
  truncateText,
} from '../titleblock'
import {
  CAD_LAYER_SPECS,
  type CadLayerId,
  type ExtractedBuildingModel,
  type ExtractedLevel,
  type ExtractedSiteModel,
  type SheetDocument,
  type SheetPrimitive,
  type Vec2,
} from '../types'
import { formatArea, formatDimension, formatElevation, resolveViewportScale } from '../units'

type LabelBox = {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

function estimateLabelBox(
  x: number,
  y: number,
  text: string,
  fontSizeMm: number,
  align: 'left' | 'center' | 'right' = 'center',
  baseline: 'top' | 'middle' | 'bottom' = 'middle',
  rotationDeg = 0,
): LabelBox {
  const w = text.length * fontSizeMm * 0.62 + 1.4
  const h = fontSizeMm * 0.9 + 1.0
  const dx0 = align === 'center' ? -w / 2 : align === 'right' ? -w : 0
  const dx1 = dx0 + w
  const dy0 = baseline === 'top' ? 0 : baseline === 'bottom' ? -h : -h / 2
  const dy1 = dy0 + h
  if (Math.abs(rotationDeg) < 0.01) {
    return { minX: x + dx0, minY: y + dy0, maxX: x + dx1, maxY: y + dy1 }
  }
  const rad = (-rotationDeg * Math.PI) / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  const corners: readonly [number, number][] = [
    [dx0, dy0],
    [dx1, dy0],
    [dx1, dy1],
    [dx0, dy1],
  ]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [lx, ly] of corners) {
    const rx = x + lx * c - ly * s
    const ry = y + lx * s + ly * c
    if (rx < minX) minX = rx
    if (ry < minY) minY = ry
    if (rx > maxX) maxX = rx
    if (ry > maxY) maxY = ry
  }
  return { minX, minY, maxX, maxY }
}

function boxOverlapsAny(box: LabelBox, existing: readonly LabelBox[]): boolean {
  for (const b of existing) {
    if (box.minX < b.maxX && box.maxX > b.minX && box.minY < b.maxY && box.maxY > b.minY) {
      return true
    }
  }
  return false
}

function boxInside(box: LabelBox, bounds: LabelBox): boolean {
  return (
    box.minX >= bounds.minX &&
    box.maxX <= bounds.maxX &&
    box.minY >= bounds.minY &&
    box.maxY <= bounds.maxY
  )
}

function signedArea2(poly: readonly Vec2[]): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i]!
    const p2 = poly[(i + 1) % poly.length]!
    a += p1[0] * p2[1] - p2[0] * p1[1]
  }
  return a
}

function synthesizeFallbackSite(model: ExtractedBuildingModel): ExtractedSiteModel {
  const b = model.overallBounds
  const pad = Math.max(4.5, Math.min(9.0, Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.45))
  const poly: Vec2[] = [
    [b.minX - pad, b.minZ - pad],
    [b.maxX + pad, b.minZ - pad],
    [b.maxX + pad, b.maxZ + pad],
    [b.minX - pad, b.maxZ + pad],
  ]
  const areaM2 = (b.maxX - b.minX + pad * 2) * (b.maxZ - b.minZ + pad * 2)
  const groundLvl =
    model.levels.find((l) => Math.abs(l.baseElevationM) <= 1.2 && l.grossAreaM2 > 0.5) ??
    model.levels.reduce<ExtractedLevel | null>(
      (best, l) => (!best || l.grossAreaM2 > best.grossAreaM2 ? l : best),
      null,
    )
  const bldgFootprint = groundLvl ? groundLvl.grossAreaM2 : model.totalGrossAreaM2
  return {
    id: 'synthetic-site',
    name: model.config.projectName,
    polygon: poly,
    areaM2,
    centroid: [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2],
    frontEdgeIndex: 2,
    zoningDistrict: 'R-1',
    apn: model.config.parcelApn,
    setbacks: null,
    setbackPolygon: [],
    providedSetbacksM: { front: pad, rear: pad, left: pad, right: pad },
    buildingFootprintM2: bldgFootprint,
    lotCoveragePct: areaM2 > 0 ? (bldgFootprint / areaM2) * 100 : 0,
    far: areaM2 > 0 ? model.totalGrossAreaM2 / areaM2 : 0,
    fences: [],
    northRotationDeg: null,
    synthetic: true,
  }
}

export function buildSitePlanSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, sheetIndexPos, sheetCount } = params
  const { config } = model
  const site = model.site ?? synthesizeFallbackSite(model)

  const SCALE_SENTINEL = '__SITE_SCALE__'
  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId: 'A0.01',
    title: 'Architectural Site Plan',
    subtitle: `${site.zoningDistrict} Parcel Boundary, Setbacks, Coverage & Site Layout`,
    scaleLabel: SCALE_SENTINEL,
    sheetIndexPos,
    sheetCount,
  })

  const area = layout.drawArea
  const compact = layout.heightMm < 320
  const gap = compact ? 5 : 8
  const sidePanelW = Math.min(compact ? 110 : 178, Math.max(compact ? 88 : 136, area.width * 0.27))
  const vpW = Math.max(80, area.width - sidePanelW - gap)
  const vpH = area.height
  const vpX = area.x
  const vpY = area.y
  const sideX = vpX + vpW + gap

  // Compute combined world bounds of parcel + building + ground fences
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  const includePt = (x: number, z: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  for (const [px, pz] of site.polygon) includePt(px, pz)
  includePt(model.overallBounds.minX, model.overallBounds.minZ)
  includePt(model.overallBounds.maxX, model.overallBounds.maxZ)
  for (const f of site.fences) {
    if (!f.isGroundLevel) continue
    includePt(f.start[0], f.start[1])
    includePt(f.end[0], f.end[1])
  }
  if (!Number.isFinite(minX)) {
    minX = -10
    maxX = 10
    minZ = -10
    maxZ = 10
  }

  const worldW = Math.max(4, maxX - minX)
  const worldH = Math.max(4, maxZ - minZ)
  const bottomReserve = compact ? 18 : 24
  const padMarginMm = compact ? 9 : 14
  const drawW = Math.max(40, vpW - padMarginMm * 2)
  const drawH = Math.max(36, vpH - bottomReserve - padMarginMm * 2)

  const scale = resolveViewportScale({
    worldWidthM: worldW,
    worldHeightM: worldH,
    viewportWidthMm: drawW,
    viewportHeightMm: drawH,
    unitSystem: config.unitSystem,
    preset: 'auto',
    fillFraction: 0.88,
    allowSiteScales: true,
  })
  const mmPerM = scale.mmPerM

  // Patch titleblock scale sentinel immediately before emitting any viewport/table primitives (`P2-OPT-05`)
  for (let i = 0; i < primitives.length; i++) {
    const pr = primitives[i]!
    if (pr.kind === 'text' && pr.text === SCALE_SENTINEL) {
      primitives[i] = { ...pr, text: scale.label }
    }
  }

  const worldCx = (minX + maxX) / 2
  const worldCz = (minZ + maxZ) / 2
  const vpCx = vpX + vpW / 2
  const vpCy = vpY + (vpH - bottomReserve) / 2

  const toX = (wx: number): number => vpCx + (wx - worldCx) * mmPerM
  const toY = (wz: number): number => vpCy + (wz - worldCz) * mmPerM

  // Viewport frame & label collision guard (kept strictly above North arrow "N" cap & scale bar labels, `P4-04`)
  const vpBounds: LabelBox = {
    minX: vpX + 1.5,
    minY: vpY + 1.5,
    maxX: vpX + vpW - 1.5,
    maxY: vpY + vpH - bottomReserve - (compact ? 2.5 : 3.5),
  }
  const placedLabels: LabelBox[] = []

  const tryPlaceText = (paramsText: {
    readonly x: number
    readonly y: number
    readonly text: string
    readonly layer: 'A-ANNO-DIMS' | 'A-ANNO-TEXT' | 'A-AREA-IDEN' | 'A-ANNO-NOTE'
    readonly fontSizeMm: number
    readonly fontWeight?: 'normal' | 'bold'
    readonly fontFamily?: 'sans' | 'mono'
    readonly align?: 'left' | 'center' | 'right'
    readonly baseline?: 'top' | 'middle' | 'bottom'
    readonly rotationDeg?: number
    readonly color?: string
  }): boolean => {
    const box = estimateLabelBox(
      paramsText.x,
      paramsText.y,
      paramsText.text,
      paramsText.fontSizeMm,
      paramsText.align ?? 'center',
      paramsText.baseline ?? 'middle',
      paramsText.rotationDeg ?? 0,
    )
    if (!boxInside(box, vpBounds) || boxOverlapsAny(box, placedLabels)) return false
    placedLabels.push(box)
    primitives.push({
      kind: 'text',
      layer: paramsText.layer,
      x: paramsText.x,
      y: paramsText.y,
      text: paramsText.text,
      fontSizeMm: paramsText.fontSizeMm,
      fontWeight: paramsText.fontWeight,
      fontFamily: paramsText.fontFamily,
      align: paramsText.align ?? 'center',
      baseline: paramsText.baseline ?? 'middle',
      rotationDeg: paramsText.rotationDeg,
      color: paramsText.color,
    })
    return true
  }

  // Subtle viewport frame border
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: vpX,
    y: vpY,
    width: vpW,
    height: vpH,
    fill: 'none',
    strokeWidthMm: 0.2,
    opacity: 0.55,
  })

  // 1. Outdoor site hardscape slabs (driveways, patios, walkways, decks) on C-SITE
  const groundLevels: ExtractedLevel[] = model.levels.filter((l) => Math.abs(l.baseElevationM) <= 1.2)
  const activeGroundLevels = groundLevels.length > 0 ? groundLevels : model.levels.slice(0, 1)

  for (const lvl of activeGroundLevels) {
    for (const slab of lvl.slabs) {
      if (!slab.isOutdoor || slab.polygon.length < 3) continue
      const pts: Array<[number, number]> = slab.polygon.map(([px, pz]) => [toX(px), toY(pz)])
      primitives.push({
        kind: 'polyline',
        layer: 'C-SITE',
        points: pts,
        closed: true,
        fill: '#94a3b8',
        fillOpacity: 0.14,
        strokeWidthMm: 0.22,
      })
    }
  }

  // 2. Landscape trees / outdoor plants from furnishings:plant on A-FURN
  for (const item of model.trades.catalogAndFurnishings) {
    if (!item.isPlant) continue
    const cx = toX(item.position[0])
    const cy = toY(item.position[2])
    const rMm = Math.max(0.8, Math.min(7.5, (item.widthM / 2) * mmPerM))
    if (cx - rMm < vpX || cx + rMm > vpX + vpW || cy - rMm < vpY || cy + rMm > vpY + vpH - bottomReserve) {
      continue
    }
    primitives.push({
      kind: 'circle',
      layer: 'A-FURN',
      cx,
      cy,
      r: rMm,
      fill: '#15803d',
      fillOpacity: 0.08,
      strokeWidthMm: 0.15,
    })
    const tick = Math.min(0.9, rMm * 0.35)
    primitives.push({
      kind: 'line',
      layer: 'A-FURN',
      x1: cx - tick,
      y1: cy,
      x2: cx + tick,
      y2: cy,
      strokeWidthMm: 0.12,
    })
    primitives.push({
      kind: 'line',
      layer: 'A-FURN',
      x1: cx,
      y1: cy - tick,
      x2: cx,
      y2: cy + tick,
      strokeWidthMm: 0.12,
    })
  }

  // 3. Parcel / Property Boundary Polygon on C-PROP
  if (site.polygon.length >= 3) {
    const parcelPts: Array<[number, number]> = site.polygon.map(([px, pz]) => [toX(px), toY(pz)])
    primitives.push({
      kind: 'polyline',
      layer: 'C-PROP',
      points: parcelPts,
      closed: true,
      fill: 'none',
      strokeWidthMm: 0.55,
      lineStyle: 'center',
    })

    // Property-line edge length labels placed outside each parcel edge
    const areaSign = signedArea2(site.polygon) >= 0 ? 1 : -1
    const edgeDimFont = compact ? 1.85 : 2.35
    for (let i = 0; i < site.polygon.length; i++) {
      const a = site.polygon[i]!
      const b = site.polygon[(i + 1) % site.polygon.length]!
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const edgeLenM = Math.hypot(dx, dz)
      if (edgeLenM < 0.5) continue

      const ax = toX(a[0])
      const ay = toY(a[1])
      const bx = toX(b[0])
      const by = toY(b[1])
      const edgeLenMm = Math.hypot(bx - ax, by - ay)
      if (edgeLenMm < 12) continue

      const mx = (ax + bx) / 2
      const my = (ay + by) / 2
      // Outward normal in XZ -> sheet XY (same handedness since +X right, +Z down)
      const outNx = (areaSign * dz) / edgeLenM
      const outNz = (areaSign * -dx) / edgeLenM
      const offMm = compact ? 3.2 : 4.4
      const lx = mx + outNx * offMm
      const ly = my + outNz * offMm

      // Readable rotation angle along edge in visual paper space (CCW positive)
      let angleDeg = (-Math.atan2(by - ay, bx - ax) * 180) / Math.PI
      if (angleDeg > 90) angleDeg -= 180
      if (angleDeg < -90) angleDeg += 180

      const dimStr = formatDimension(edgeLenM, config.unitSystem, {
        precisionDenom: 2,
        metricMode: 'm',
      })
      const prefix = i === site.frontEdgeIndex ? 'FRONT PL ' : 'PL '
      const fullLabel = `${prefix}${dimStr}`
      if (
        !tryPlaceText({
          x: lx,
          y: ly,
          text: fullLabel,
          layer: 'A-ANNO-DIMS',
          fontSizeMm: edgeDimFont,
          fontFamily: 'mono',
          rotationDeg: angleDeg,
        })
      ) {
        // Fallback: shorter numeric dimension if full label overflows viewport edge
        tryPlaceText({
          x: mx - outNx * (compact ? 2.4 : 3.2),
          y: my - outNz * (compact ? 2.4 : 3.2),
          text: dimStr,
          layer: 'A-ANNO-DIMS',
          fontSizeMm: edgeDimFont * 0.92,
          fontFamily: 'mono',
          rotationDeg: angleDeg,
        })
      }
    }
  }

  // 4. Zoning Setback Envelope Polygon on C-PROP-SETB
  if (site.setbackPolygon.length >= 3) {
    const sbPts: Array<[number, number]> = site.setbackPolygon.map(([px, pz]) => [toX(px), toY(pz)])
    primitives.push({
      kind: 'polyline',
      layer: 'C-PROP-SETB',
      points: sbPts,
      closed: true,
      fill: 'none',
      strokeWidthMm: 0.24,
      lineStyle: 'dashed',
    })
  }

  // 5. Ground-level Perimeter & Site Fences on C-SITE with `-X-` tick marks
  for (const f of site.fences) {
    if (!f.isGroundLevel) continue
    const x1 = toX(f.start[0])
    const y1 = toY(f.start[1])
    const x2 = toX(f.end[0])
    const y2 = toY(f.end[1])
    const lenMm = Math.hypot(x2 - x1, y2 - y1)
    if (lenMm < 1.5) continue
    primitives.push({
      kind: 'line',
      layer: 'C-SITE',
      x1,
      y1,
      x2,
      y2,
      strokeWidthMm: 0.26,
    })
    const steps = Math.max(1, Math.min(18, Math.floor(lenMm / (compact ? 6 : 8))))
    const tickR = compact ? 0.55 : 0.75
    for (let s = 1; s < steps; s++) {
      const t = s / steps
      const fx = x1 + (x2 - x1) * t
      const fy = y1 + (y2 - y1) * t
      primitives.push({
        kind: 'line',
        layer: 'C-SITE',
        x1: fx - tickR,
        y1: fy - tickR,
        x2: fx + tickR,
        y2: fy + tickR,
        strokeWidthMm: 0.16,
      })
      primitives.push({
        kind: 'line',
        layer: 'C-SITE',
        x1: fx - tickR,
        y1: fy + tickR,
        x2: fx + tickR,
        y2: fy - tickR,
        strokeWidthMm: 0.16,
      })
    }
  }

  // 6. Ground-Level Building Footprint(s) (`A-WALL` & room fill) + Roof Overhang Outlines (`A-ROOF`)
  for (const lvl of activeGroundLevels) {
    // Lightly fill enclosed indoor rooms to clearly read the building footprint mass
    for (const room of lvl.rooms) {
      if (room.isOutdoor || room.polygon.length < 3) continue
      primitives.push({
        kind: 'polyline',
        layer: 'A-WALL-PATT',
        points: room.polygon.map(([px, pz]) => [toX(px), toY(pz)] as [number, number]),
        closed: true,
        fill: '#334155',
        fillOpacity: 0.14,
        stroke: 'none',
      })
    }
    // Bold exterior/ground wall linework
    for (const w of lvl.walls) {
      primitives.push({
        kind: 'line',
        layer: 'A-WALL',
        x1: toX(w.start[0]),
        y1: toY(w.start[1]),
        x2: toX(w.end[0]),
        y2: toY(w.end[1]),
        strokeWidthMm: compact ? 0.34 : 0.46,
      })
    }
  }

  // Roof overhang silhouette across all roof segments on A-ROOF (dashed)
  for (const seg of model.allRoofSegments) {
    const hasEndOverhang = seg.roofType !== 'gable' && seg.roofType !== 'shed'
    const hw = seg.effWidth / 2 + (hasEndOverhang ? seg.overhangM : 0)
    const hd = seg.effDepth / 2 + seg.overhangM
    const c = seg.effCos
    const s = seg.effSin
    const corners: Array<[number, number]> = [
      [toX(seg.cx - hw * c - hd * s), toY(seg.cz + hw * s - hd * c)],
      [toX(seg.cx + hw * c - hd * s), toY(seg.cz - hw * s - hd * c)],
      [toX(seg.cx + hw * c + hd * s), toY(seg.cz - hw * s + hd * c)],
      [toX(seg.cx - hw * c + hd * s), toY(seg.cz + hw * s + hd * c)],
    ]
    primitives.push({
      kind: 'polyline',
      layer: 'A-ROOF',
      points: corners,
      closed: true,
      fill: 'none',
      strokeWidthMm: 0.2,
      lineStyle: 'dashed',
    })
  }

  // Building footprint center tag (name + overall footprint W x D)
  const bldgMidX = toX((model.overallBounds.minX + model.overallBounds.maxX) / 2)
  const bldgMidY = toY((model.overallBounds.minZ + model.overallBounds.maxZ) / 2)
  const bldgSpanX = model.overallBounds.maxX - model.overallBounds.minX
  const bldgSpanZ = model.overallBounds.maxZ - model.overallBounds.minZ
  const bldgTitleFont = compact ? 2.0 : 2.6
  tryPlaceText({
    x: bldgMidX,
    y: bldgMidY - (compact ? 1.4 : 2.0),
    text: truncateText(config.projectName.toUpperCase(), 24),
    layer: 'A-AREA-IDEN',
    fontSizeMm: bldgTitleFont,
    fontWeight: 'bold',
  })
  tryPlaceText({
    x: bldgMidX,
    y: bldgMidY + (compact ? 1.8 : 2.5),
    text: `${formatDimension(bldgSpanX, config.unitSystem, { precisionDenom: 2, metricMode: 'm' })} x ${formatDimension(bldgSpanZ, config.unitSystem, { precisionDenom: 2, metricMode: 'm' })}`,
    layer: 'A-ANNO-DIMS',
    fontSizeMm: compact ? 1.7 : 2.1,
    fontFamily: 'mono',
  })

  // 7. North Arrow, Graphic Scale Bar & Viewport Title along viewport bottom
  const titleY = vpY + vpH - (compact ? 6.8 : 9.2)
  const titleW = Math.min(vpW * 0.56, compact ? 92 : 138)
  drawViewportTitle(primitives, vpX + 4, titleY, '1', 'Architectural Site Plan', scale.label, titleW)

  const scaleBarX = vpX + titleW + (compact ? 9 : 16)
  if (scaleBarX + 48 < vpX + vpW - 18) {
    drawGraphicScaleBar(primitives, scaleBarX, titleY - 1.0, mmPerM, config.unitSystem)
  }
  drawNorthArrow(
    primitives,
    vpX + vpW - (compact ? 10 : 14),
    titleY - (compact ? 2.5 : 3.5),
    compact ? 5.0 : 7.0,
    config.northAngleDeg,
  )

  // 8. Right Sidebar: Site & Zoning Data Summary Table + Setback Compliance Table + Legend
  const rowH = compact ? 4.4 : 5.6
  const tblFont = compact ? 1.65 : 2.05
  let curY = area.y

  const siteRows: string[][] = [
    ['APN / Parcel', site.apn || 'TBD'],
    ['Zoning District', site.zoningDistrict || 'R-1'],
    ['Lot Area', formatArea(site.areaM2, config.unitSystem)],
    ['Bldg Footprint', formatArea(site.buildingFootprintM2, config.unitSystem)],
    ['Lot Coverage', `${site.lotCoveragePct.toFixed(1)}%`],
    ['Gross Floor Area', formatArea(model.totalGrossAreaM2, config.unitSystem)],
    ['Floor Area Ratio (FAR)', site.far.toFixed(2)],
    ['Max Ridge Height', formatElevation(model.maxRidgeHeightM, config.unitSystem)],
    ['Stories / Levels', String(model.levels.length)],
  ]

  const dataH = drawArchitecturalTable({
    primitives,
    x: sideX,
    y: curY,
    title: 'Site & Zoning Summary',
    columns: [
      { label: 'Parameter', widthMm: sidePanelW * 0.54, align: 'left' },
      { label: 'Value', widthMm: sidePanelW * 0.46, align: 'right' },
    ],
    rows: siteRows,
    rowHeightMm: rowH,
    fontSizeMm: tblFont,
    maxHeightMm: area.height * 0.52,
  })
  curY += dataH + (compact ? 4 : 7)

  const fmtSb = (v: number | null | undefined): string =>
    typeof v === 'number' && Number.isFinite(v)
      ? formatDimension(v, config.unitSystem, { precisionDenom: 2, metricMode: 'm' })
      : 'N/A'

  const statusSb = (req: number | undefined, prov: number | null): string => {
    if (req === undefined || prov === null) return '-'
    return prov + 0.02 >= req ? 'OK' : 'CHECK'
  }

  const sbRows: string[][] = [
    [
      'Front Yard',
      fmtSb(site.setbacks?.front),
      fmtSb(site.providedSetbacksM.front),
      statusSb(site.setbacks?.front, site.providedSetbacksM.front),
    ],
    [
      'Rear Yard',
      fmtSb(site.setbacks?.rear),
      fmtSb(site.providedSetbacksM.rear),
      statusSb(site.setbacks?.rear, site.providedSetbacksM.rear),
    ],
    [
      'Left Side',
      fmtSb(site.setbacks?.left),
      fmtSb(site.providedSetbacksM.left),
      statusSb(site.setbacks?.left, site.providedSetbacksM.left),
    ],
    [
      'Right Side',
      fmtSb(site.setbacks?.right),
      fmtSb(site.providedSetbacksM.right),
      statusSb(site.setbacks?.right, site.providedSetbacksM.right),
    ],
  ]

  if (area.y + area.height - curY >= 26) {
    const sbH = drawArchitecturalTable({
      primitives,
      x: sideX,
      y: curY,
      title: 'Setback Verification',
      columns: [
        { label: 'Yard', widthMm: sidePanelW * 0.3, align: 'left' },
        { label: 'Req.', widthMm: sidePanelW * 0.25, align: 'right' },
        { label: 'Prov.', widthMm: sidePanelW * 0.27, align: 'right' },
        { label: 'Chk', widthMm: sidePanelW * 0.18, align: 'center' },
      ],
      rows: sbRows,
      rowHeightMm: rowH,
      fontSizeMm: tblFont,
      maxHeightMm: Math.max(24, area.y + area.height - curY - (compact ? 26 : 38)),
    })
    curY += sbH + (compact ? 4 : 7)
  }

  // Compact Site Plan Graphic Legend (if vertical space permits)
  const legendNeededH = compact ? 24 : 34
  if (area.y + area.height - curY >= legendNeededH) {
    const legH = Math.min(area.y + area.height - curY, compact ? 28 : 38)
    primitives.push({
      kind: 'rect',
      layer: 'A-ANNO-TTLB',
      x: sideX,
      y: curY,
      width: sidePanelW,
      height: legH,
      fill: 'none',
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: sideX + 2.5,
      y: curY + (compact ? 2.4 : 3.2),
      text: 'SITE LEGEND',
      fontSizeMm: tblFont * 1.05,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'top',
    })
    const items: ReadonlyArray<{
      readonly label: string
      readonly layer: 'C-PROP' | 'C-PROP-SETB' | 'A-WALL' | 'A-ROOF' | 'C-SITE'
      readonly style: 'center' | 'dashed' | 'solid'
      readonly weight: number
    }> = [
      { label: 'Property Line (PL)', layer: 'C-PROP', style: 'center', weight: 0.5 },
      { label: 'Zoning Setback Line', layer: 'C-PROP-SETB', style: 'dashed', weight: 0.24 },
      { label: 'Building Footprint', layer: 'A-WALL', style: 'solid', weight: 0.42 },
      { label: 'Roof Overhang', layer: 'A-ROOF', style: 'dashed', weight: 0.2 },
      { label: 'Site Fence / Hardscape', layer: 'C-SITE', style: 'solid', weight: 0.26 },
    ]
    const stepY = (legH - (compact ? 6.5 : 8.5)) / items.length
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx]!
      const iy = curY + (compact ? 6.8 : 9.2) + idx * stepY
      primitives.push({
        kind: 'line',
        layer: it.layer,
        x1: sideX + 3,
        y1: iy,
        x2: sideX + (compact ? 14 : 18),
        y2: iy,
        strokeWidthMm: it.weight,
        lineStyle: it.style,
      })
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: sideX + (compact ? 16.5 : 21),
        y: iy,
        text: it.label,
        fontSizeMm: tblFont * 0.9,
        align: 'left',
        baseline: 'middle',
      })
    }
  }

  return {
    sheetId: 'A0.01',
    discipline: 'A',
    title: 'Architectural Site Plan',
    subtitle: `${site.zoningDistrict} Parcel Boundary, Setbacks, Coverage & Site Layout`,
    scaleLabel: scale.label,
    scaleRatio: scale.ratio,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: site.synthetic
      ? ['Synthetic parcel boundary shown; attach a verified site parcel polygon for legal survey accuracy.']
      : [],
  }
}

export type CivilUtilityTradeCode = 'SD' | 'SS' | 'W' | 'FW' | 'E' | 'G' | 'RW' | 'IRR'

export const CIVIL_UTILITY_LAYER_MAP: Readonly<Record<CivilUtilityTradeCode, CadLayerId>> = {
  SD: 'C-STRM',
  SS: 'C-SSWR',
  W: 'C-WATR',
  FW: 'C-WATR',
  RW: 'C-WATR',
  IRR: 'C-WATR',
  E: 'C-ELEC',
  G: 'C-GAS',
}

export type InlineUtilityLineOptions = {
  readonly trade: CivilUtilityTradeCode
  /** Ordered 2D sheet points in millimeters (`[xMm, yMm]`). */
  readonly pointsMm: readonly Vec2[]
  /** `existing` renders screened/dashed; `proposed` (default) renders bold solid. */
  readonly status?: 'proposed' | 'existing'
  /** Optional custom inline label (defaults to `trade`, or `(${trade})` when `existing`). */
  readonly label?: string
  /** Target spacing between repeated inline labels in sheet mm (default `28`). */
  readonly labelIntervalMm?: number
  /** Inline label height in sheet mm (default `2.0`). */
  readonly fontSizeMm?: number
  /** Optional CAD layer override (defaults to `CIVIL_UTILITY_LAYER_MAP[trade]`). */
  readonly layer?: CadLayerId
}

/**
 * Emits a civil engineering inline-labeled utility line (`---SD---`, `---SS---`, `---E---`, `---W---`)
 * into `primitives` in sheet mm coordinates. Breaks each segment cleanly around upright rotated
 * trade labels so dense multi-utility plans stay legible across SVG, PDF 1.4, and DXF R12.
 */
export function emitInlineLabeledUtilityLine(
  primitives: SheetPrimitive[],
  options: InlineUtilityLineOptions,
): number {
  if (!Array.isArray(primitives) || !options || !Array.isArray(options.pointsMm) || options.pointsMm.length < 2) {
    return 0
  }
  const safeTrade =
    typeof options.trade === 'string' && options.trade.trim() ? options.trade.trim() : 'UTIL'
  const layer: CadLayerId =
    typeof options.layer === 'string' && Object.hasOwn(CAD_LAYER_SPECS, options.layer)
      ? (options.layer as CadLayerId)
      : Object.hasOwn(CIVIL_UTILITY_LAYER_MAP, safeTrade)
        ? CIVIL_UTILITY_LAYER_MAP[safeTrade as CivilUtilityTradeCode]
        : 'C-SITE'
  const isExisting = options.status === 'existing'
  const rawLabel =
    typeof options.label === 'string' && options.label.trim()
      ? options.label.trim()
      : isExisting
        ? `(${safeTrade})`
        : safeTrade
  const fontSizeMm =
    typeof options.fontSizeMm === 'number' && Number.isFinite(options.fontSizeMm)
      ? Math.max(1.2, Math.min(6, options.fontSizeMm))
      : 2.0
  const intervalMm =
    typeof options.labelIntervalMm === 'number' && Number.isFinite(options.labelIntervalMm)
      ? Math.max(8, Math.min(200, options.labelIntervalMm))
      : 28
  const gapHalfMm = (rawLabel.length * fontSizeMm * 0.62 + 2.4) / 2
  const lineStyle = isExisting ? 'dashed' : 'solid'
  const strokeWidthMm = isExisting ? 0.18 : 0.34
  const opacity = isExisting ? 0.68 : 1

  let emitted = 0
  for (let i = 0; i < options.pointsMm.length - 1; i += 1) {
    const a = options.pointsMm[i]
    const b = options.pointsMm[i + 1]
    if (!Array.isArray(a) || !Array.isArray(b)) continue
    const x1 = a[0]
    const y1 = a[1]
    const x2 = b[0]
    const y2 = b[1]
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) continue

    const dx = x2 - x1
    const dy = y2 - y1
    const len = Math.hypot(dx, dy)
    if (len < 1e-4) continue

    const ux = dx / len
    const uy = dy / len

    // Visual CCW angle in sheet Y-down coordinates, kept strictly upright in (-90, 90]
    let rotDeg = (Math.atan2(-dy, dx) * 180) / Math.PI
    if (rotDeg > 90) rotDeg -= 180
    if (rotDeg <= -90) rotDeg += 180

    const minLabelSpan = gapHalfMm * 2 + 4
    if (len < minLabelSpan) {
      primitives.push({
        kind: 'line',
        layer,
        x1,
        y1,
        x2,
        y2,
        strokeWidthMm,
        lineStyle,
        ...(isExisting ? { opacity } : {}),
      })
      emitted += 1
      continue
    }

    const maxFittingLabels = Math.max(1, Math.floor(len / minLabelSpan) - 1)
    const labelCount = Math.max(1, Math.min(Math.floor(len / intervalMm), maxFittingLabels))
    const step = len / (labelCount + 1)
    let cursor = 0

    for (let k = 1; k <= labelCount; k += 1) {
      const center = k * step
      const segEnd = Math.max(cursor, center - gapHalfMm)
      if (segEnd - cursor > 0.25) {
        primitives.push({
          kind: 'line',
          layer,
          x1: x1 + ux * cursor,
          y1: y1 + uy * cursor,
          x2: x1 + ux * segEnd,
          y2: y1 + uy * segEnd,
          strokeWidthMm,
          lineStyle,
          ...(isExisting ? { opacity } : {}),
        })
        emitted += 1
      }
      primitives.push({
        kind: 'text',
        layer,
        x: x1 + ux * center,
        y: y1 + uy * center,
        text: rawLabel,
        fontSizeMm,
        align: 'center',
        baseline: 'middle',
        rotationDeg: Math.round(rotDeg * 100) / 100 || 0,
        fontWeight: isExisting ? 'normal' : 'bold',
        ...(isExisting ? { opacity } : {}),
      })
      emitted += 1
      cursor = Math.min(len, center + gapHalfMm)
    }

    if (len - cursor > 0.25) {
      primitives.push({
        kind: 'line',
        layer,
        x1: x1 + ux * cursor,
        y1: y1 + uy * cursor,
        x2,
        y2,
        strokeWidthMm,
        lineStyle,
        ...(isExisting ? { opacity } : {}),
      })
      emitted += 1
    }
  }
  return emitted
}
