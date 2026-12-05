/**
 * Deterministic `BlueprintSpec -> PascalSceneGraph` Compiler (`src/ingest/compiler.ts`).
 *
 * Emits schema-compatible `@pascal-app/core` nodes (`site`, `building`, `level`, `wall`,
 * `door`, `window`, `slab`, `ceiling`, `roof`, `roof-segment`, `stair`, `stair-segment`,
 * `zone`, `fence`) with wall-endpoint snapping, opening containment clamping, cumulative
 * multi-story stacking (`baseElevation: 0`), inter-story stair linking, and auto-framed 3/4 hero camera.
 *
 * Strictly framework-free: zero `three`, `react`, `@pascal-app/*`, `next`, or `node:*` imports.
 */

import type { BlueprintSpec, CompiledPascalScene, Point2 } from './types'
import { round3 } from './units'

type AllowedDoorLeafCount = 1 | 2 | 3 | 4 | 6 | 8

function mat(color: string, roughness = 0.84, metalness = 0.03) {
  return { properties: { color, roughness, metalness } }
}

function normalizeDoorLeafCount(raw: number | undefined, fallback: 1 | 2): AllowedDoorLeafCount {
  if (raw === undefined || !Number.isFinite(raw)) return fallback
  const n = Math.round(raw)
  if (n <= 1) return 1
  if (n === 2) return 2
  if (n === 3) return 3
  if (n === 4) return 4
  if (n <= 6) return 6
  return 8
}

/**
 * Snap near-coincident wall endpoints within `toleranceM` (default `0.05 m`) so slightly noisy
 * CAD/DXF or vision-traced walls form watertight corners.
 */
export function snapWallEndpoints(
  walls: ReadonlyArray<{ start: Point2; end: Point2 }>,
  toleranceM = 0.05,
): Array<{ start: Point2; end: Point2 }> {
  const anchors: Point2[] = []
  const snapPt = (p: Point2): Point2 => {
    for (const a of anchors) {
      if (Math.hypot(a[0] - p[0], a[1] - p[1]) <= toleranceM) return [a[0], a[1]]
    }
    const clean: Point2 = [round3(p[0]), round3(p[1])]
    anchors.push(clean)
    return clean
  }
  return walls.map((w) => ({ start: snapPt(w.start), end: snapPt(w.end) }))
}

export function compileBlueprintToPascal(
  spec: BlueprintSpec,
  options: { readonly slugPrefix?: string; readonly snapToleranceM?: number } = {},
): CompiledPascalScene {
  const slug =
    (options.slugPrefix ?? spec.projectName)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 10) || 'bp'

  const counters: Record<string, number> = {}
  const nextId = (prefix: string) => {
    const n = (counters[prefix] ?? 0) + 1
    counters[prefix] = n
    return `${prefix}_${slug}${String(n).padStart(4, '0')}`
  }

  const nodes: Record<string, Record<string, unknown>> = {}
  const attach = (parentId: string, childId: string) => {
    const p = nodes[parentId]
    if (!p) return
    const ch = Array.isArray(p.children) ? (p.children as string[]) : []
    ch.push(childId)
    p.children = ch
  }

  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let maxY = 3.0
  const expand = (x: number, z: number, y = 0) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
    if (Number.isFinite(y) && y > maxY) maxY = y
  }

  const lotPts: Point2[] =
    spec.lotPolygon && spec.lotPolygon.length >= 3
      ? spec.lotPolygon.map(([x, z]) => [round3(x), round3(z)])
      : [
          [-5, -5],
          [15, -5],
          [15, 15],
          [-5, 15],
        ]
  for (const [x, z] of lotPts) expand(x, z, 0)

  const siteId = nextId('site')
  nodes[siteId] = {
    object: 'node',
    id: siteId,
    type: 'site',
    name: spec.projectName,
    parentId: null,
    visible: true,
    polygon: { type: 'polygon', points: lotPts },
    children: [],
    metadata: {
      ...(spec.metadata ?? {}),
      sourceKind: spec.sourceKind,
      ...(spec.architect ? { architect: spec.architect } : {}),
      ...(spec.interiorDesigner ? { interiorDesigner: spec.interiorDesigner } : {}),
      ...(spec.lightingPlan ? { lightingPlan: spec.lightingPlan } : {}),
      ...(spec.calibration ? { calibration: spec.calibration } : {}),
      ...(spec.surfacePlan ? { surfacePlan: spec.surfacePlan } : {}),
    },
  }

  const stats = {
    totalNodes: 0,
    buildings: 0,
    levels: 0,
    walls: 0,
    doors: 0,
    windows: 0,
    slabs: 0,
    ceilings: 0,
    roofs: 0,
    zones: 0,
    stairs: 0,
    fences: 0,
  }

  for (const bldg of spec.buildings) {
    const bldgId = nextId('building')
    stats.buildings++
    nodes[bldgId] = {
      object: 'node',
      id: bldgId,
      type: 'building',
      name: bldg.name,
      parentId: siteId,
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      children: [],
      metadata: {
        isAdu: Boolean(bldg.isAdu),
        ...(bldg.surfacePlan ? { surfacePlan: bldg.surfacePlan } : {}),
      },
    }
    attach(siteId, bldgId)

    const sortedLevels = [...bldg.levels].sort((a, b) => a.levelIndex - b.levelIndex)
    const lvlIds = sortedLevels.map(() => nextId('level'))

    let cumY = 0
    for (let li = 0; li < sortedLevels.length; li++) {
      const lvl = sortedLevels[li]!
      const lvlId = lvlIds[li]!
      const nextLvlId = lvlIds[li + 1] ?? null
      stats.levels++
      nodes[lvlId] = {
        object: 'node',
        id: lvlId,
        type: 'level',
        name: lvl.name,
        level: lvl.levelIndex,
        height: round3(lvl.stackHeightM),
        baseElevation: 0,
        parentId: bldgId,
        visible: true,
        children: [],
        metadata: {},
      }
      attach(bldgId, lvlId)
      expand(0, 0, cumY + lvl.stackHeightM)

      const snapped = snapWallEndpoints(lvl.walls, options.snapToleranceM ?? 0.04)
      for (let wi = 0; wi < lvl.walls.length; wi++) {
        const w = lvl.walls[wi]!
        const pair = snapped[wi]!
        const len = Math.hypot(pair.end[0] - pair.start[0], pair.end[1] - pair.start[1])
        if (!Number.isFinite(len) || len < 0.1) continue

        const wallId = nextId('wall')
        stats.walls++
        const wallH = round3(Math.max(0.2, w.heightM ?? lvl.wallHeightM))
        const thick = round3(Math.max(0.05, w.thicknessM ?? (w.isExterior ? 0.18 : 0.12)))
        nodes[wallId] = {
          object: 'node',
          id: wallId,
          type: 'wall',
          name: w.name ?? `Wall ${wi + 1}`,
          parentId: lvlId,
          visible: true,
          start: pair.start,
          end: pair.end,
          height: wallH,
          thickness: thick,
          frontSide: w.isExterior ? 'exterior' : 'interior',
          backSide: 'interior',
          exteriorMaterial: mat(w.exteriorColor ?? (w.isExterior ? '#D8CEC2' : '#E2DFD8'), 0.86, 0.02),
          interiorMaterial: mat(w.interiorColor ?? '#E2DFD8', 0.9, 0.0),
          children: [],
          metadata: w.surfacePlan ? { surfacePlan: w.surfacePlan } : {},
        }
        attach(lvlId, wallId)
        expand(pair.start[0], pair.start[1], cumY + wallH)
        expand(pair.end[0], pair.end[1], cumY + wallH)

        for (const op of w.openings ?? []) {
          // Skip openings on stub walls too narrow to fit a >= 0.20 m opening plus 0.06 m jamb clearances
          if (len < 0.34) continue
          if (!Number.isFinite(op.widthM) || op.widthM <= 0 || !Number.isFinite(op.heightM) || op.heightM <= 0) continue
          const clampedW = Math.min(op.widthM, len - 0.14)
          const clampedH = Math.min(op.heightM, Math.max(0.3, wallH - 0.1))
          const clampedX = Math.max(clampedW / 2 + 0.06, Math.min(len - clampedW / 2 - 0.06, op.offsetM))
          const cleanTag = op.tag?.trim() || undefined

          if (op.kind === 'door') {
            const doorId = nextId('door')
            stats.doors++
            const isGarage = op.doorType === 'garage-sectional'
            const isGlass = op.doorType === 'sliding' || op.doorType === 'french'
            const defaultLeaves: 1 | 2 = isGlass || op.doorType === 'double' ? 2 : 1
            nodes[doorId] = {
              object: 'node',
              id: doorId,
              type: 'door',
              name: op.name ?? cleanTag ?? 'Door',
              ...(cleanTag ? { mark: cleanTag } : {}),
              parentId: wallId,
              wallId,
              visible: true,
              position: [round3(clampedX), round3(clampedH / 2), 0],
              rotation: [0, 0, 0],
              width: round3(clampedW),
              height: round3(clampedH),
              side: 'front',
              doorType: op.doorType ?? 'hinged',
              doorCategory: isGarage ? 'garage' : 'interior',
              openingShape: 'rectangle',
              leafCount: normalizeDoorLeafCount(op.leafCount, defaultLeaves),
              garagePanelCount: 4,
              handle: !isGarage,
              segments: isGlass
                ? [{ type: 'glass', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.015, panelInset: 0.03 }]
                : [{ type: 'panel', heightRatio: 1, columnRatios: [1], dividerThickness: 0.02, panelDepth: 0.01, panelInset: 0.025 }],
              material: mat(op.color ?? (isGlass ? '#3D3834' : '#E6E3DC'), 0.6, isGlass ? 0.15 : 0.05),
              metadata: cleanTag ? { scheduleTag: cleanTag } : {},
            }
            attach(wallId, doorId)
          } else {
            const winId = nextId('window')
            stats.windows++
            const isLowSill = op.sillHeightM !== undefined && op.sillHeightM < 0.1
            const winH = Math.min(clampedH, Math.max(0.2, wallH - (isLowSill ? 0.1 : 0.2)))
            const sill = Math.max(0, Number.isFinite(op.sillHeightM) ? (op.sillHeightM as number) : 0.65)
            const minCenterY = isLowSill ? winH / 2 : winH / 2 + 0.1
            const maxCenterY = Math.max(minCenterY, wallH - winH / 2 - 0.1)
            const centerY = Math.max(minCenterY, Math.min(maxCenterY, sill + winH / 2))
            nodes[winId] = {
              object: 'node',
              id: winId,
              type: 'window',
              name: op.name ?? cleanTag ?? 'Window',
              ...(cleanTag ? { mark: cleanTag } : {}),
              parentId: wallId,
              wallId,
              visible: true,
              position: [round3(clampedX), round3(centerY), 0],
              rotation: [0, 0, 0],
              width: round3(clampedW),
              height: round3(winH),
              sillHeight: round3(sill),
              windowType: op.windowType ?? 'casement',
              openingShape: 'rectangle',
              columnRatios: clampedW >= 1.5 ? [0.5, 0.5] : [1],
              rowRatios: winH >= 1.5 ? [0.5, 0.5] : [1],
              sill: !isLowSill || sill > 0,
              shutters: 'none',
              material: mat(op.color ?? '#3D3834', 0.45, 0.18),
              metadata: {
                ...(cleanTag ? { scheduleTag: cleanTag } : {}),
                sillHeightM: round3(sill),
              },
            }
            attach(wallId, winId)
          }
        }
      }

      for (const s of lvl.slabs ?? []) {
        if (!s.polygon || s.polygon.length < 3) continue
        const slabId = nextId('slab')
        stats.slabs++
        const slabPoly: Point2[] = s.polygon.map(([x, z]) => [round3(x), round3(z)])
        const elev = round3(s.elevationM ?? 0.05)
        for (const [sx, sz] of slabPoly) expand(sx, sz, cumY + elev)
        nodes[slabId] = {
          object: 'node',
          id: slabId,
          type: 'slab',
          name: s.name,
          parentId: lvlId,
          visible: true,
          polygon: slabPoly,
          holes: (s.holes ?? []).filter((h) => h.length >= 3).map((h) => h.map(([x, z]) => [round3(x), round3(z)])),
          elevation: elev,
          thickness: round3(Math.max(0.02, s.thicknessM ?? 0.16)),
          recessed: false,
          autoFromWalls: false,
          material: mat(s.color ?? '#CBBAA2', 0.78, 0.02),
          metadata: { isOutdoor: Boolean(s.isOutdoor) },
        }
        attach(lvlId, slabId)
      }

      for (let ci = 0; ci < (lvl.ceilings ?? []).length; ci++) {
        const cPoly = lvl.ceilings![ci]!
        if (cPoly.length < 3) continue
        const ceilingId = nextId('ceiling')
        stats.ceilings++
        nodes[ceilingId] = {
          object: 'node',
          id: ceilingId,
          type: 'ceiling',
          name: `${lvl.name} Ceiling ${ci + 1}`,
          parentId: lvlId,
          visible: true,
          polygon: cPoly.map(([x, z]) => [round3(x), round3(z)]),
          holes: [],
          height: round3(lvl.wallHeightM),
          autoFromWalls: false,
          children: [],
          metadata: {},
        }
        attach(lvlId, ceilingId)
      }

      for (const z of lvl.zones ?? []) {
        if (!z.polygon || z.polygon.length < 3) continue
        const zoneId = nextId('zone')
        stats.zones++
        const wallFinish = z.finishSpec?.wallFinish ?? z.finishSpec?.wallPaint ?? ''
        const floorFinish = z.finishSpec?.floorFinish ?? z.finishSpec?.floorMaterial ?? ''
        const ceilingFinish = z.finishSpec?.ceilingFinish ?? ''
        const ceilH = round3(Math.max(0.1, z.ceilingHeightM ?? lvl.wallHeightM))
        nodes[zoneId] = {
          object: 'node',
          id: zoneId,
          type: 'zone',
          name: z.name,
          parentId: lvlId,
          visible: true,
          spaceRole: 'room',
          polygon: z.polygon.map(([x, zc]) => [round3(x), round3(zc)]),
          color: z.color ?? '#D8CFC2',
          ceilingHeight: ceilH,
          wallFinish,
          floorFinish,
          ceilingFinish,
          autoFromWalls: false,
          metadata: {
            ...(z.finishSpec ? { finishSpec: z.finishSpec } : {}),
            ...(z.surfacePlan ? { surfacePlan: z.surfacePlan } : {}),
            ...(z.furnishingPlan ? { furnishingPlan: z.furnishingPlan } : {}),
          },
        }
        attach(lvlId, zoneId)
      }

      if (lvl.roofs && lvl.roofs.length > 0) {
        const roofId = nextId('roof')
        nodes[roofId] = {
          object: 'node',
          id: roofId,
          type: 'roof',
          name: `${bldg.name} Roof Assembly`,
          parentId: lvlId,
          visible: true,
          position: [0, 0, 0],
          rotation: 0,
          children: [],
          metadata: {},
        }
        attach(lvlId, roofId)

        for (const r of lvl.roofs) {
          const rsegId = nextId('rseg')
          stats.roofs++
          const rx = round3(r.position[0])
          const ry = round3(r.position[1])
          const rz = round3(r.position[2])
          const rw = round3(Math.max(0.5, r.widthM))
          const rd = round3(Math.max(0.5, r.depthM))
          const pitch = Number(Math.min(75, Math.max(0, r.pitchDeg)).toFixed(2))
          const overhang = round3(Math.max(0, r.overhangM ?? 0.12))
          const heelH = round3(Math.max(0, r.wallHeightM ?? 0.15))
          const ridgeRise =
            r.roofType === 'flat'
              ? 0.2
              : Math.tan((pitch * Math.PI) / 180) * (Math.min(rw, rd) / 2)
          expand(rx - rw / 2 - overhang, rz - rd / 2 - overhang, cumY + ry + heelH + ridgeRise)
          expand(rx + rw / 2 + overhang, rz + rd / 2 + overhang, cumY + ry + heelH + ridgeRise)

          nodes[rsegId] = {
            object: 'node',
            id: rsegId,
            type: 'roof-segment',
            name: r.name,
            parentId: roofId,
            visible: true,
            roofType: r.roofType,
            position: [rx, ry, rz],
            rotation: r.rotationRad ?? 0,
            width: rw,
            depth: rd,
            pitch,
            overhang,
            wallHeight: heelH,
            deckThickness: 0.14,
            shingleThickness: 0.05,
            topMaterial: mat(r.topColor ?? '#4E5156', 0.78, 0.08),
            wallMaterial: mat(r.wallColor ?? '#D8CEC2', 0.86, 0.02),
            edgeMaterial: mat(r.edgeColor ?? '#484440', 0.65, 0.15),
            children: [],
            metadata: r.surfacePlan ? { surfacePlan: r.surfacePlan } : {},
          }
          attach(roofId, rsegId)
        }
      }

      for (const st of lvl.stairs ?? []) {
        const stairId = nextId('stair')
        const ssegId = nextId('sseg')
        stats.stairs++
        const stepCount = Math.min(40, Math.max(2, Math.round(st.stepCount)))
        const stPos: [number, number, number] = [
          round3(st.position[0]),
          round3(st.position[1]),
          round3(st.position[2]),
        ]
        expand(stPos[0], stPos[2], cumY + stPos[1] + st.totalRiseM)
        nodes[stairId] = {
          object: 'node',
          id: stairId,
          type: 'stair',
          name: st.name ?? 'Staircase',
          parentId: lvlId,
          fromLevelId: lvlId,
          toLevelId: nextLvlId,
          visible: true,
          position: stPos,
          rotation: st.rotationRad ?? 0,
          stairType: 'straight',
          width: round3(Math.max(0.5, st.widthM)),
          totalRise: round3(Math.max(0.2, st.totalRiseM)),
          stepCount,
          railingMode: 'both',
          material: mat(st.color ?? '#BFA98B', 0.72, 0.05),
          children: [ssegId],
          metadata: {},
        }
        nodes[ssegId] = {
          object: 'node',
          id: ssegId,
          type: 'stair-segment',
          name: 'Flight 1',
          parentId: stairId,
          visible: true,
          position: [0, 0, 0],
          rotation: 0,
          segmentType: 'stair',
          width: round3(Math.max(0.5, st.widthM)),
          length: round3(Math.max(0.5, st.lengthM)),
          height: round3(Math.max(0.2, st.totalRiseM)),
          stepCount,
          material: mat(st.color ?? '#BFA98B', 0.72, 0.05),
          metadata: {},
        }
        attach(lvlId, stairId)
      }

      for (const f of lvl.fences ?? []) {
        if (
          !Array.isArray(f.start) ||
          !Array.isArray(f.end) ||
          !Number.isFinite(f.start[0]) ||
          !Number.isFinite(f.start[1]) ||
          !Number.isFinite(f.end[0]) ||
          !Number.isFinite(f.end[1]) ||
          !Number.isFinite(f.heightM) ||
          f.heightM <= 0
        ) {
          continue
        }
        const fStart: Point2 = [round3(f.start[0]), round3(f.start[1])]
        const fEnd: Point2 = [round3(f.end[0]), round3(f.end[1])]
        const fLen = Math.hypot(fEnd[0] - fStart[0], fEnd[1] - fStart[1])
        if (!Number.isFinite(fLen) || fLen < 0.05) continue

        const fenceId = nextId('fence')
        stats.fences++
        expand(fStart[0], fStart[1], cumY + f.heightM)
        expand(fEnd[0], fEnd[1], cumY + f.heightM)
        nodes[fenceId] = {
          object: 'node',
          id: fenceId,
          type: 'fence',
          name: f.name ?? 'Fence',
          parentId: lvlId,
          visible: true,
          start: fStart,
          end: fEnd,
          height: round3(f.heightM),
          color: f.color ?? '#3B3734',
          material: mat(f.color ?? '#3B3734', 0.7, 0.25),
          children: [],
          metadata: {},
        }
        attach(lvlId, fenceId)
      }

      cumY += lvl.stackHeightM
    }
  }

  const cx = Number.isFinite(minX) ? round3((minX + maxX) / 2) : 0
  const cz = Number.isFinite(minZ) ? round3((minZ + maxZ) / 2) : 0
  const span = Math.max(
    10,
    Number.isFinite(maxX - minX) ? maxX - minX : 10,
    Number.isFinite(maxZ - minZ) ? maxZ - minZ : 10,
  )
  nodes[siteId].camera = {
    mode: 'perspective',
    position: [round3(cx + span * 0.9), round3(Math.max(8, maxY * 1.6)), round3(cz + span * 1.05)],
    target: [cx, round3(maxY * 0.35), cz],
  }

  stats.totalNodes = Object.keys(nodes).length
  return {
    rootNodeIds: [siteId],
    nodes,
    stats,
  }
}
