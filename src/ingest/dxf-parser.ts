/**
 * Zero-Dependency ASCII AutoCAD DXF Vector Floorplan Parser (`src/ingest/dxf-parser.ts`).
 *
 * Parses standard DXF `BLOCKS` + `ENTITIES` sections (`LINE`, `ARC`, `LWPOLYLINE` with bulge,
 * R12 `POLYLINE`/`VERTEX`/`SEQEND` with bulge, `INSERT` block expansion, and `TEXT`/`MTEXT`)
 * grouped by AIA/NCS architectural layers (`A-WALL*`, `A-DOOR*`, `A-GLAZ*`, `A-WIND*`,
 * `A-FLOR-SLAB`, `A-ANNO-TEXT`, `A-AREA*`) into a canonical `BlueprintSpec`.
 *
 * Strictly framework-free: zero `three`, `react`, `@pascal-app/*`, `next`, or `node:*` imports.
 */

import type {
  BlueprintOpeningSpec,
  BlueprintSlabSpec,
  BlueprintSpec,
  BlueprintWallSpec,
  BlueprintZoneSpec,
  Point2,
} from './types'
import { FEET_TO_METERS, INCHES_TO_METERS, round3 } from './units'

export type DxfUnitKind = 'meters' | 'millimeters' | 'centimeters' | 'feet' | 'inches'

export type DxfParseOptions = {
  readonly projectName?: string
  readonly levelName?: string
  /** Drawing units inside the DXF coordinate space (defaults to `'feet'` or auto-detected via `$INSUNITS`) */
  readonly dxfUnits?: DxfUnitKind
  /** Optional drawing scale factor if the DXF is in paper-space inches (e.g. `48` for `1/4"=1'-0"`) */
  readonly paperScaleFactor?: number
  readonly wallHeightM?: number
  readonly stackHeightM?: number
  readonly minWallLengthM?: number
  /** Flip Y axis into Pascal +Z (DXF +Y is up; Pascal +Z is south/down) */
  readonly flipYToZ?: boolean
}

export type DxfEntitySummary = {
  readonly lines: number
  readonly polylines: number
  readonly texts: number
  readonly layers: readonly string[]
  readonly detectedUnits: DxfUnitKind
}

export type DxfParseResult = {
  readonly spec: BlueprintSpec
  readonly summary: DxfEntitySummary
}

interface RawSegment {
  layer: string
  start: Point2
  end: Point2
}

interface RawPolygon {
  layer: string
  points: Point2[]
}

interface RawText {
  layer: string
  position: Point2
  text: string
}

interface DoorArcCandidate {
  layer: string
  center: Point2
  p1: Point2
  p2: Point2
}

interface DxfVertex {
  x: number
  y: number
  bulge: number
}

type ParsedDxfEntity =
  | { kind: 'line'; layer: string; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'arc'; layer: string; cx: number; cy: number; r: number; startDeg: number; endDeg: number }
  | { kind: 'poly'; layer: string; closed: boolean; vertices: DxfVertex[] }
  | { kind: 'text'; layer: string; x: number; y: number; text: string }
  | {
      kind: 'insert'
      layer: string
      blockName: string
      x: number
      y: number
      scaleX: number
      scaleY: number
      rotationDeg: number
      cols: number
      rows: number
      colSpacing: number
      rowSpacing: number
    }

interface DxfBlockDef {
  name: string
  baseX: number
  baseY: number
  entities: ParsedDxfEntity[]
}

interface Affine2D {
  // Maps DXF local (x, y) -> DXF model (x', y')
  a: number
  b: number
  c: number
  d: number
  tx: number
  ty: number
}

const IDENTITY_AFFINE: Affine2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }
const MAX_INSERT_DEPTH = 8
const MAX_EXPANDED_ENTITIES = 50_000

function applyAffine(m: Affine2D, x: number, y: number): [number, number] {
  return [m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty]
}

function composeAffine(parent: Affine2D, child: Affine2D): Affine2D {
  return {
    a: parent.a * child.a + parent.c * child.b,
    b: parent.b * child.a + parent.d * child.b,
    c: parent.a * child.c + parent.c * child.d,
    d: parent.b * child.c + parent.d * child.d,
    tx: parent.a * child.tx + parent.c * child.ty + parent.tx,
    ty: parent.b * child.tx + parent.d * child.ty + parent.ty,
  }
}

function insunitsToKind(code: number): DxfUnitKind {
  switch (code) {
    case 1:
      return 'inches'
    case 2:
      return 'feet'
    case 4:
      return 'millimeters'
    case 5:
      return 'centimeters'
    case 6:
      return 'meters'
    default:
      return 'feet'
  }
}

function unitScaleToMeters(unit: DxfUnitKind): number {
  switch (unit) {
    case 'inches':
      return INCHES_TO_METERS
    case 'feet':
      return FEET_TO_METERS
    case 'millimeters':
      return 0.001
    case 'centimeters':
      return 0.01
    case 'meters':
      return 1
  }
}

const WALL_LAYER_RE = /(?:^|[-_])(WALL|A-WALL|AR-WALL|STRUCT-WALL|EXT-WALL|INT-WALL)/i
const DOOR_LAYER_RE = /(?:^|[-_])(DOOR|A-DOOR)/i
const WINDOW_LAYER_RE = /(?:^|[-_])(GLAZ|WIND|A-GLAZ|A-WIND)/i
const SLAB_LAYER_RE = /(?:^|[-_])(SLAB|FLOR-SLAB|FLOOR|OUTLINE|BOUNDARY)/i
const ROOM_TEXT_LAYER_RE = /(?:^|[-_])(AREA|ROOM|ANNO-TEXT|TEXT|LABEL|NAME)/i

const ROOM_NAME_HINTS =
  /\b(living|great\s*room|kitchen|dining|bedroom|bed\s*\d|master|primary|bath|bathroom|powder|pantry|study|office|laundry|garage|foyer|entry|hallway|closet|wic|adu|studio|porch|balcony)\b/i

function isNonWallFallbackLayer(layer: string): boolean {
  return (
    DOOR_LAYER_RE.test(layer) ||
    WINDOW_LAYER_RE.test(layer) ||
    /(?:^|[-_\s])(SLAB|FLOR-SLAB)(?:$|[-_\s])/i.test(layer) ||
    ROOM_TEXT_LAYER_RE.test(layer) ||
    /(?:^|[-_\s])(DEFPOINTS|TITLEBLOCK|TITLE|TBLK|BORDER|DIM|DIMS|DIMENSION|ANNO|HATCH|FURN|EQPM|GRID)(?:$|[-_\s])/i.test(
      layer,
    ) ||
    /^(?:DEFPOINTS|TITLEBLOCK)$/i.test(layer)
  )
}

/**
 * Clean AutoCAD MTEXT / TEXT escape sequences (`\P`, `\~`, `\f...;`, `\H...;`, `\C...;`, `%%C/D/P/U/O`, `{}`).
 */
export function cleanDxfText(raw: string): string {
  return raw
    .replace(
      /\\(?:U\+([0-9A-Fa-f]{4})|([\\{}])|([Pp~])|[LlOoKk]|[A-Za-z][^;\\]*;)|%%([CcDdPpUuOo])|[{}]/g,
      (
        _m,
        hex: string | undefined,
        lit: string | undefined,
        sp: string | undefined,
        pct: string | undefined,
      ) => {
        if (hex !== undefined) {
          const cp = Number.parseInt(hex, 16)
          return cp >= 0xd800 && cp <= 0xdfff ? '?' : String.fromCodePoint(cp)
        }
        if (lit !== undefined) return lit
        if (sp !== undefined) return ' '
        if (pct !== undefined) {
          const k = pct.toUpperCase()
          return k === 'C' ? 'Ø' : k === 'D' ? '°' : k === 'P' ? '±' : ''
        }
        return ''
      },
    )
    .replace(/\s+/g, ' ')
    .trim()
}

function pointToSegmentProjection(
  p: Point2,
  a: Point2,
  b: Point2,
): { dist: number; t: number; len: number } {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz)
  if (len < 1e-6) return { dist: Math.hypot(p[0] - a[0], p[1] - a[1]), t: 0, len: 0 }
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (len * len)
  const clampedT = Math.max(0, Math.min(1, t))
  const cx = a[0] + dx * clampedT
  const cz = a[1] + dz * clampedT
  return { dist: Math.hypot(p[0] - cx, p[1] - cz), t: clampedT, len }
}

/**
 * Tessellate a DXF bulge arc between `(x0, y0)` and `(x1, y1)` (`bulge = tan(theta / 4)`).
 * Returns intermediate + end points (excluding `(x0, y0)`).
 */
function tessellateBulgeSegment(x0: number, y0: number, x1: number, y1: number, bulge: number): Array<[number, number]> {
  const dx = x1 - x0
  const dy = y1 - y0
  const chord = Math.hypot(dx, dy)
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-5 || chord < 1e-6) {
    return [[x1, y1]]
  }
  const theta = 4 * Math.atan(bulge)
  const sinHalf = Math.sin(Math.abs(theta) / 2)
  if (sinHalf < 1e-6) return [[x1, y1]]
  const radius = chord / (2 * sinHalf)
  const cotHalf = (1 - bulge * bulge) / (2 * bulge)
  const mx = (x0 + x1) / 2
  const my = (y0 + y1) / 2
  const nx = -dy / chord
  const ny = dx / chord
  const offset = (chord / 2) * cotHalf
  const cx = mx + nx * offset
  const cy = my + ny * offset
  const startAngle = Math.atan2(y0 - cy, x0 - cx)
  const steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 12))))
  const out: Array<[number, number]> = []
  for (let s = 1; s <= steps; s++) {
    if (s === steps) {
      out.push([x1, y1])
    } else {
      const ang = startAngle + (theta * s) / steps
      out.push([cx + radius * Math.cos(ang), cy + radius * Math.sin(ang)])
    }
  }
  return out
}

function parseDxfGroupPairs(dxfText: string): Array<[number, string]> {
  const lines = dxfText.replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  // Strip leading blank lines so template-literal leading newlines never shift group-code pairing (`BP-B7`)
  while (i < lines.length && lines[i]!.trim() === '') {
    i++
  }
  const pairs: Array<[number, string]> = []
  while (i + 1 < lines.length) {
    const codeStr = lines[i]!.trim()
    if (!/^\d+$/.test(codeStr)) {
      i++
      continue
    }
    const code = Number(codeStr)
    const val = lines[i + 1]!.trim()
    pairs.push([code, val])
    i += 2
  }
  return pairs
}

function parseEntityList(
  pairs: ReadonlyArray<[number, string]>,
  startIdx: number,
  stopEntityVal: 'ENDSEC' | 'ENDBLK',
): { entities: ParsedDxfEntity[]; nextIdx: number } {
  const entities: ParsedDxfEntity[] = []
  let i = startIdx

  while (i < pairs.length) {
    const [code, val] = pairs[i]!
    if (code === 0 && val === stopEntityVal) {
      return { entities, nextIdx: i + 1 }
    }
    if (code !== 0) {
      i++
      continue
    }

    const entityType = val
    i++

    if (entityType === 'LINE') {
      let layer = '0'
      let x1: number | null = null
      let y1: number | null = null
      let x2: number | null = null
      let y2: number | null = null
      while (i < pairs.length && pairs[i]![0] !== 0) {
        const [c, v] = pairs[i]!
        if (c === 8) layer = v
        else if (c === 10) x1 = Number(v)
        else if (c === 20) y1 = Number(v)
        else if (c === 11) x2 = Number(v)
        else if (c === 21) y2 = Number(v)
        i++
      }
      if (
        x1 !== null &&
        y1 !== null &&
        x2 !== null &&
        y2 !== null &&
        Number.isFinite(x1) &&
        Number.isFinite(y1) &&
        Number.isFinite(x2) &&
        Number.isFinite(y2)
      ) {
        entities.push({ kind: 'line', layer, x1, y1, x2, y2 })
      }
    } else if (entityType === 'ARC') {
      let layer = '0'
      let cx: number | null = null
      let cy: number | null = null
      let r: number | null = null
      let startDeg = 0
      let endDeg = 360
      while (i < pairs.length && pairs[i]![0] !== 0) {
        const [c, v] = pairs[i]!
        if (c === 8) layer = v
        else if (c === 10) cx = Number(v)
        else if (c === 20) cy = Number(v)
        else if (c === 40) r = Number(v)
        else if (c === 50) startDeg = Number(v)
        else if (c === 51) endDeg = Number(v)
        i++
      }
      if (
        cx !== null &&
        cy !== null &&
        r !== null &&
        Number.isFinite(cx) &&
        Number.isFinite(cy) &&
        Number.isFinite(r) &&
        r > 0 &&
        Number.isFinite(startDeg) &&
        Number.isFinite(endDeg)
      ) {
        entities.push({ kind: 'arc', layer, cx, cy, r, startDeg, endDeg })
      }
    } else if (entityType === 'LWPOLYLINE') {
      let layer = '0'
      let closed = false
      const vertices: DxfVertex[] = []
      let pendingX: number | null = null
      while (i < pairs.length && pairs[i]![0] !== 0) {
        const [c, v] = pairs[i]!
        if (c === 8) layer = v
        else if (c === 70) closed = (Number(v) & 1) === 1
        else if (c === 10) {
          const parsedX = Number(v)
          pendingX = Number.isFinite(parsedX) ? parsedX : null
        } else if (c === 20 && pendingX !== null) {
          const parsedY = Number(v)
          if (Number.isFinite(parsedY)) {
            vertices.push({ x: pendingX, y: parsedY, bulge: 0 })
          }
          pendingX = null
        } else if (c === 42 && vertices.length > 0 && pendingX === null) {
          const parsedB = Number(v)
          if (Number.isFinite(parsedB)) {
            vertices[vertices.length - 1]!.bulge = parsedB
          }
        }
        i++
      }
      if (vertices.length >= 2) {
        entities.push({ kind: 'poly', layer, closed, vertices })
      }
    } else if (entityType === 'POLYLINE') {
      let layer = '0'
      let closed = false
      while (i < pairs.length && pairs[i]![0] !== 0) {
        const [c, v] = pairs[i]!
        if (c === 8) layer = v
        else if (c === 70) closed = (Number(v) & 1) === 1
        i++
      }
      const vertices: DxfVertex[] = []
      while (i < pairs.length) {
        if (pairs[i]![0] === 0 && pairs[i]![1] === 'SEQEND') {
          i++
          break
        }
        if (pairs[i]![0] === 0 && pairs[i]![1] === 'ENDSEC') {
          break
        }
        if (pairs[i]![0] === 0 && pairs[i]![1] === 'VERTEX') {
          i++
          let vx: number | null = null
          let vy: number | null = null
          let bulge = 0
          while (i < pairs.length && pairs[i]![0] !== 0) {
            const [c, v] = pairs[i]!
            if (c === 10) vx = Number(v)
            else if (c === 20) vy = Number(v)
            else if (c === 42) {
              const parsedB = Number(v)
              if (Number.isFinite(parsedB)) bulge = parsedB
            }
            i++
          }
          if (vx !== null && vy !== null && Number.isFinite(vx) && Number.isFinite(vy)) {
            vertices.push({ x: vx, y: vy, bulge })
          }
        } else {
          i++
        }
      }
      if (vertices.length >= 2) {
        entities.push({ kind: 'poly', layer, closed, vertices })
      }
    } else if (entityType === 'TEXT' || entityType === 'MTEXT') {
      let layer = '0'
      let x: number | null = null
      let y: number | null = null
      let txt = ''
      while (i < pairs.length && pairs[i]![0] !== 0) {
        const [c, v] = pairs[i]!
        if (c === 8) layer = v
        else if (c === 10) x = Number(v)
        else if (c === 20) y = Number(v)
        else if (c === 1 || c === 3) txt += v
        i++
      }
      const cleaned = cleanDxfText(txt)
      if (cleaned && x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)) {
        entities.push({ kind: 'text', layer, x, y, text: cleaned })
      }
    } else if (entityType === 'INSERT') {
      let layer = '0'
      let blockName = ''
      let x = 0
      let y = 0
      let scaleX = 1
      let scaleY = 1
      let rotationDeg = 0
      let cols = 1
      let rows = 1
      let colSpacing = 0
      let rowSpacing = 0
      while (i < pairs.length && pairs[i]![0] !== 0) {
        const [c, v] = pairs[i]!
        if (c === 2) blockName = v
        else if (c === 8) layer = v
        else if (c === 10) x = Number(v)
        else if (c === 20) y = Number(v)
        else if (c === 41) scaleX = Number(v)
        else if (c === 42) scaleY = Number(v)
        else if (c === 50) rotationDeg = Number(v)
        else if (c === 70) cols = Math.max(1, Math.min(32, Math.trunc(Number(v) || 1)))
        else if (c === 71) rows = Math.max(1, Math.min(32, Math.trunc(Number(v) || 1)))
        else if (c === 44) colSpacing = Number(v) || 0
        else if (c === 45) rowSpacing = Number(v) || 0
        i++
      }
      if (
        blockName &&
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(scaleX) &&
        Number.isFinite(scaleY) &&
        scaleX !== 0 &&
        scaleY !== 0 &&
        Number.isFinite(rotationDeg)
      ) {
        entities.push({
          kind: 'insert',
          layer,
          blockName,
          x,
          y,
          scaleX,
          scaleY,
          rotationDeg,
          cols,
          rows,
          colSpacing,
          rowSpacing,
        })
      }
    } else {
      while (i < pairs.length && pairs[i]![0] !== 0) i++
    }
  }

  return { entities, nextIdx: i }
}

/**
 * Parse an ASCII AutoCAD DXF string into a normalized `BlueprintSpec` with walls,
 * snapped doors/windows, floor slabs, and room zone annotations.
 */
export function parseDxfToBlueprintSpec(dxfText: string, options: DxfParseOptions = {}): DxfParseResult {
  const pairs = parseDxfGroupPairs(dxfText)

  let detectedUnits: DxfUnitKind = 'feet'
  for (let i = 0; i + 2 < pairs.length; i++) {
    if (pairs[i]![0] === 9 && pairs[i]![1] === '$INSUNITS') {
      const nextVal = Number(pairs[i + 1]![1])
      if (Number.isFinite(nextVal) && nextVal > 0) detectedUnits = insunitsToKind(nextVal)
      break
    }
  }

  const activeUnit = options.dxfUnits ?? detectedUnits
  const scale = unitScaleToMeters(activeUnit) * (options.paperScaleFactor ?? 1)
  const flipY = options.flipYToZ ?? true
  const toPt = (x: number, y: number): Point2 => [round3(x * scale), round3((flipY ? -y : y) * scale)]

  // Pass 1: Parse BLOCKS and ENTITIES sections
  const blocks = new Map<string, DxfBlockDef>()
  let topEntities: ParsedDxfEntity[] = []

  let idx = 0
  while (idx < pairs.length) {
    const [code, val] = pairs[idx]!
    if (code === 2 && val === 'BLOCKS') {
      idx++
      while (idx < pairs.length) {
        const [bc, bv] = pairs[idx]!
        if (bc === 0 && bv === 'ENDSEC') {
          idx++
          break
        }
        if (bc === 0 && bv === 'BLOCK') {
          idx++
          let blockName = ''
          let baseX = 0
          let baseY = 0
          while (idx < pairs.length && pairs[idx]![0] !== 0) {
            const [hc, hv] = pairs[idx]!
            if (hc === 2 || hc === 3) blockName = blockName || hv
            else if (hc === 10) baseX = Number(hv) || 0
            else if (hc === 20) baseY = Number(hv) || 0
            idx++
          }
          const parsedBlock = parseEntityList(pairs, idx, 'ENDBLK')
          idx = parsedBlock.nextIdx
          if (blockName && !blockName.startsWith('*Model_Space') && !blockName.startsWith('*Paper_Space')) {
            blocks.set(blockName.toUpperCase(), {
              name: blockName,
              baseX: Number.isFinite(baseX) ? baseX : 0,
              baseY: Number.isFinite(baseY) ? baseY : 0,
              entities: parsedBlock.entities,
            })
          }
        } else {
          idx++
        }
      }
      continue
    }

    if (code === 2 && val === 'ENTITIES') {
      const parsedEnts = parseEntityList(pairs, idx + 1, 'ENDSEC')
      topEntities = topEntities.concat(parsedEnts.entities)
      idx = parsedEnts.nextIdx
      continue
    }

    idx++
  }

  const rawSegments: RawSegment[] = []
  const rawPolygons: RawPolygon[] = []
  const rawTexts: RawText[] = []
  const doorArcs: DoorArcCandidate[] = []
  const layerSet = new Set<string>()
  let lineCount = 0
  let polyCount = 0
  let textCount = 0
  let expandedCount = 0

  const emitEntities = (
    entities: readonly ParsedDxfEntity[],
    xf: Affine2D,
    inheritedLayer: string | null,
    depth: number,
    activeBlocks: Set<string>,
  ) => {
    for (const ent of entities) {
      if (expandedCount >= MAX_EXPANDED_ENTITIES) return
      expandedCount++
      const layer = ent.layer === '0' && inheritedLayer ? inheritedLayer : ent.layer

      if (ent.kind === 'line') {
        layerSet.add(layer)
        lineCount++
        const [x1, y1] = applyAffine(xf, ent.x1, ent.y1)
        const [x2, y2] = applyAffine(xf, ent.x2, ent.y2)
        rawSegments.push({ layer, start: toPt(x1, y1), end: toPt(x2, y2) })
      } else if (ent.kind === 'arc') {
        layerSet.add(layer)
        const rawSweep = ((ent.endDeg - ent.startDeg) % 360 + 360) % 360
        const sweepDeg = rawSweep < 1e-6 ? 360 : rawSweep
        const sRad = (ent.startDeg * Math.PI) / 180
        const eRad = ((ent.startDeg + sweepDeg) * Math.PI) / 180

        if (DOOR_LAYER_RE.test(layer) && sweepDeg >= 25 && sweepDeg <= 185) {
          const [cx, cy] = applyAffine(xf, ent.cx, ent.cy)
          const [p1x, p1y] = applyAffine(xf, ent.cx + ent.r * Math.cos(sRad), ent.cy + ent.r * Math.sin(sRad))
          const [p2x, p2y] = applyAffine(xf, ent.cx + ent.r * Math.cos(eRad), ent.cy + ent.r * Math.sin(eRad))
          doorArcs.push({ layer, center: toPt(cx, cy), p1: toPt(p1x, p1y), p2: toPt(p2x, p2y) })
        } else {
          const steps = Math.max(4, Math.min(24, Math.ceil(sweepDeg / 15)))
          let prev = applyAffine(xf, ent.cx + ent.r * Math.cos(sRad), ent.cy + ent.r * Math.sin(sRad))
          for (let s = 1; s <= steps; s++) {
            const ang = sRad + ((eRad - sRad) * s) / steps
            const next = applyAffine(xf, ent.cx + ent.r * Math.cos(ang), ent.cy + ent.r * Math.sin(ang))
            rawSegments.push({ layer, start: toPt(prev[0], prev[1]), end: toPt(next[0], next[1]) })
            prev = next
          }
        }
      } else if (ent.kind === 'poly') {
        layerSet.add(layer)
        polyCount++
        const verts = ent.vertices
        const firstM = toPt(...applyAffine(xf, verts[0]!.x, verts[0]!.y))
        const lastM = toPt(...applyAffine(xf, verts[verts.length - 1]!.x, verts[verts.length - 1]!.y))
        const hasDuplicateClose =
          verts.length >= 4 &&
          Math.abs(verts[verts.length - 1]!.bulge) < 1e-5 &&
          Math.hypot(firstM[0] - lastM[0], firstM[1] - lastM[1]) < 0.05
        const isLoopClosed = ent.closed || hasDuplicateClose
        const activeVerts = hasDuplicateClose ? verts.slice(0, -1) : verts
        if (activeVerts.length < 2) continue

        const expandedDxfPts: Array<[number, number]> = [applyAffine(xf, activeVerts[0]!.x, activeVerts[0]!.y)]
        const edgeCount = isLoopClosed ? activeVerts.length : activeVerts.length - 1
        // Mirror bulge sign if block transform has negative determinant (mirrored X/Y scale)
        const detSign = xf.a * xf.d - xf.b * xf.c < 0 ? -1 : 1

        for (let k = 0; k < edgeCount; k++) {
          const v0 = activeVerts[k]!
          const v1 = activeVerts[(k + 1) % activeVerts.length]!
          const [p0x, p0y] = applyAffine(xf, v0.x, v0.y)
          const [p1x, p1y] = applyAffine(xf, v1.x, v1.y)
          const tess = tessellateBulgeSegment(p0x, p0y, p1x, p1y, v0.bulge * detSign)
          for (const tp of tess) expandedDxfPts.push(tp)
        }

        const worldPts = expandedDxfPts.map(([px, py]) => toPt(px, py))
        if (isLoopClosed) {
          const ringPts = worldPts.slice(0, -1)
          if (ringPts.length >= 3) rawPolygons.push({ layer, points: ringPts })
        }
        for (let k = 0; k + 1 < worldPts.length; k++) {
          rawSegments.push({ layer, start: worldPts[k]!, end: worldPts[k + 1]! })
        }
      } else if (ent.kind === 'text') {
        layerSet.add(layer)
        textCount++
        const [tx, ty] = applyAffine(xf, ent.x, ent.y)
        rawTexts.push({ layer, position: toPt(tx, ty), text: ent.text })
      } else if (ent.kind === 'insert') {
        if (depth >= MAX_INSERT_DEPTH) continue
        const key = ent.blockName.toUpperCase()
        if (activeBlocks.has(key)) continue
        const blk = blocks.get(key)
        if (!blk) continue
        layerSet.add(layer)

        const rad = (ent.rotationDeg * Math.PI) / 180
        const cosR = Math.cos(rad)
        const sinR = Math.sin(rad)

        activeBlocks.add(key)
        for (let r = 0; r < ent.rows; r++) {
          for (let c = 0; c < ent.cols; c++) {
            const arrDx = c * ent.colSpacing
            const arrDy = r * ent.rowSpacing
            const insX = ent.x + arrDx * cosR - arrDy * sinR
            const insY = ent.y + arrDx * sinR + arrDy * cosR
            // Transform: T(insX, insY) * R(rad) * S(scaleX, scaleY) * T(-baseX, -baseY)
            const a = cosR * ent.scaleX
            const b = sinR * ent.scaleX
            const cc = -sinR * ent.scaleY
            const d = cosR * ent.scaleY
            const localXf: Affine2D = {
              a,
              b,
              c: cc,
              d,
              tx: insX - a * blk.baseX - cc * blk.baseY,
              ty: insY - b * blk.baseX - d * blk.baseY,
            }
            emitEntities(blk.entities, composeAffine(xf, localXf), layer, depth + 1, activeBlocks)
          }
        }
        activeBlocks.delete(key)
      }
    }
  }

  emitEntities(topEntities, IDENTITY_AFFINE, null, 0, new Set())

  // Normalize coordinates so bounding box min corner starts cleanly at [0, 0]
  const wallSegs = rawSegments.filter((s) => WALL_LAYER_RE.test(s.layer))
  const sourceSegs =
    wallSegs.length > 0 ? wallSegs : rawSegments.filter((s) => !isNonWallFallbackLayer(s.layer))

  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (const s of sourceSegs) {
    for (const p of [s.start, s.end]) {
      if (p[0] < minX) minX = p[0]
      if (p[1] < minZ) minZ = p[1]
      if (p[0] > maxX) maxX = p[0]
      if (p[1] > maxZ) maxZ = p[1]
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0
    minZ = 0
    maxX = 0
    maxZ = 0
  }
  const norm = (p: Point2): Point2 => [round3(p[0] - minX), round3(p[1] - minZ)]

  const minWallLen = options.minWallLengthM ?? 0.35
  const wallHeightM = options.wallHeightM ?? 2.997
  const stackHeightM = options.stackHeightM ?? 3.353

  // Deduplicate nearly identical overlapping wall lines (common in double-line CAD walls)
  const seenWallKeys = new Set<string>()
  const wallDrafts: Array<BlueprintWallSpec & { openings: BlueprintOpeningSpec[] }> = []

  const spanX = Math.max(0.1, maxX - minX)
  const spanZ = Math.max(0.1, maxZ - minZ)

  for (const s of sourceSegs) {
    const a = norm(s.start)
    const b = norm(s.end)
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < minWallLen) continue
    // Canonical undirected key quantized to 10cm to collapse parallel double-line wall edges
    const q = (v: number) => Math.round(v * 10)
    const k1 = `${q(a[0])},${q(a[1])}|${q(b[0])},${q(b[1])}`
    const k2 = `${q(b[0])},${q(b[1])}|${q(a[0])},${q(a[1])}`
    if (seenWallKeys.has(k1) || seenWallKeys.has(k2)) continue
    seenWallKeys.add(k1)
    seenWallKeys.add(k2)

    const onBoundary =
      (a[0] <= 0.25 && b[0] <= 0.25) ||
      (a[0] >= spanX - 0.25 && b[0] >= spanX - 0.25) ||
      (a[1] <= 0.25 && b[1] <= 0.25) ||
      (a[1] >= spanZ - 0.25 && b[1] >= spanZ - 0.25)

    wallDrafts.push({
      name: `DXF Wall ${wallDrafts.length + 1} (${s.layer})`,
      start: a,
      end: b,
      heightM: wallHeightM,
      thicknessM: onBoundary ? 0.18 : 0.12,
      isExterior: onBoundary,
      openings: [],
    })
  }

  // Convert 90-degree door swing ARCs into closed-threshold opening segments along their host wall
  const derivedDoorArcSegs: RawSegment[] = []
  for (const da of doorArcs) {
    const cNorm = norm(da.center)
    const p1Norm = norm(da.p1)
    const p2Norm = norm(da.p2)
    let bestWall: (typeof wallDrafts)[number] | null = null
    let bestDist = Infinity
    for (const w of wallDrafts) {
      const proj = pointToSegmentProjection(cNorm, w.start, w.end)
      if (proj.dist < bestDist) {
        bestDist = proj.dist
        bestWall = w
      }
    }
    if (!bestWall || bestDist > 0.35) continue
    const d1 = pointToSegmentProjection(p1Norm, bestWall.start, bestWall.end).dist
    const d2 = pointToSegmentProjection(p2Norm, bestWall.start, bestWall.end).dist
    const latchRaw = d1 <= d2 ? da.p1 : da.p2
    if (Math.min(d1, d2) <= 0.35) {
      derivedDoorArcSegs.push({ layer: da.layer, start: da.center, end: latchRaw })
    }
  }

  // Attach DXF Door & Window segments onto nearest host wall (preferring closed-arc spans before raw lines)
  const openingSegs = [
    ...derivedDoorArcSegs,
    ...rawSegments.filter((s) => DOOR_LAYER_RE.test(s.layer) || WINDOW_LAYER_RE.test(s.layer)),
  ]
  let doorSeq = 1
  let winSeq = 1
  for (const os of openingSegs) {
    const a = norm(os.start)
    const b = norm(os.end)
    const widthM = round3(Math.hypot(b[0] - a[0], b[1] - a[1]))
    if (widthM < 0.45 || widthM > 6.0) continue
    const mid: Point2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    let bestWall: (typeof wallDrafts)[number] | null = null
    let bestProj = { dist: Infinity, t: 0.5, len: 1 }
    for (const w of wallDrafts) {
      const proj = pointToSegmentProjection(mid, w.start, w.end)
      if (proj.dist < bestProj.dist) {
        bestProj = proj
        bestWall = w
      }
    }
    if (!bestWall || bestProj.dist > 0.35) continue
    const isDoor = DOOR_LAYER_RE.test(os.layer)
    const offsetM = round3(bestProj.t * bestProj.len)
    // Deduplicate host-wall openings by actual span overlap (`BP-B7`)
    if (bestWall.openings.some((o) => Math.abs(o.offsetM - offsetM) < (o.widthM + widthM) / 2 - 0.02)) {
      continue
    }
    bestWall.openings.push(
      isDoor
        ? {
            tag: `D${String(doorSeq++).padStart(2, '0')}`,
            kind: 'door',
            offsetM,
            widthM,
            heightM: 2.438,
            doorType: widthM >= 2.2 ? 'sliding' : 'hinged',
          }
        : {
            tag: `W${String(winSeq++).padStart(2, '0')}`,
            kind: 'window',
            offsetM,
            widthM,
            heightM: 1.524,
            sillHeightM: 0.762,
            windowType: 'casement',
          },
    )
  }

  // Extract slab polygons from SLAB layers or fallback to normalized wall bounding box
  const slabs: BlueprintSlabSpec[] = []
  for (const poly of rawPolygons) {
    if (!SLAB_LAYER_RE.test(poly.layer)) continue
    const pts = poly.points.map(norm)
    if (pts.length >= 3) {
      slabs.push({
        name: `DXF Slab (${poly.layer})`,
        polygon: pts,
        elevationM: 0.05,
        thicknessM: 0.16,
      })
    }
  }
  if (slabs.length === 0 && spanX > 0.5 && spanZ > 0.5) {
    slabs.push({
      name: 'Auto-Derived Floor Slab',
      polygon: [
        [0, 0],
        [round3(spanX), 0],
        [round3(spanX), round3(spanZ)],
        [0, round3(spanZ)],
      ],
      elevationM: 0.05,
      thicknessM: 0.16,
    })
  }

  // Extract room zone labels from TEXT/MTEXT entities
  const zones: BlueprintZoneSpec[] = []
  const seenRoomNames = new Set<string>()
  for (const t of rawTexts) {
    if (!ROOM_TEXT_LAYER_RE.test(t.layer) && !ROOM_NAME_HINTS.test(t.text)) continue
    if (!ROOM_NAME_HINTS.test(t.text)) continue
    if (t.text.length > 42) continue
    const p = norm(t.position)
    if (p[0] < -0.5 || p[0] > spanX + 0.5 || p[1] < -0.5 || p[1] > spanZ + 0.5) continue
    const cleanName = t.text.replace(/\s+/g, ' ').trim()
    if (seenRoomNames.has(cleanName.toLowerCase())) continue
    seenRoomNames.add(cleanName.toLowerCase())
    const half = 1.6
    const x1 = round3(Math.max(0, p[0] - half))
    const z1 = round3(Math.max(0, p[1] - half))
    const x2 = round3(Math.min(spanX, p[0] + half))
    const z2 = round3(Math.min(spanZ, p[1] + half))
    if (x2 - x1 >= 0.8 && z2 - z1 >= 0.8) {
      zones.push({
        name: cleanName,
        polygon: [
          [x1, z1],
          [x2, z1],
          [x2, z2],
          [x1, z2],
        ],
        ceilingHeightM: wallHeightM,
      })
    }
  }

  const spec: BlueprintSpec = {
    projectName: options.projectName ?? 'Imported DXF Blueprint',
    sourceKind: 'dxf',
    units: activeUnit === 'feet' || activeUnit === 'inches' ? 'imperial' : 'metric',
    lotPolygon: [
      [-1.5, -1.5],
      [round3(spanX + 1.5), -1.5],
      [round3(spanX + 1.5), round3(spanZ + 1.5)],
      [-1.5, round3(spanZ + 1.5)],
    ],
    buildings: [
      {
        name: options.projectName ?? 'DXF Building',
        levels: [
          {
            name: options.levelName ?? '1st Floor',
            levelIndex: 0,
            stackHeightM,
            wallHeightM,
            walls: wallDrafts,
            slabs,
            zones,
          },
        ],
      },
    ],
  }

  return {
    spec,
    summary: {
      lines: lineCount,
      polylines: polyCount,
      texts: textCount,
      layers: [...layerSet].sort(),
      detectedUnits: activeUnit,
    },
  }
}
