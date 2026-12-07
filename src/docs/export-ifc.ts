/**
 * Zero-Dependency IFC4 (ISO-10303-21 STEP) 3D BIM Exporter (`src/docs/export-ifc.ts`).
 *
 * Exports a Pascal scene graph (`Record<string, AnySceneNode>`) directly to an industry-standard
 * IFC4 STEP Physical File (`.ifc`) for native 3D BIM import into Autodesk Revit (`File -> Open -> IFC`
 * or `Insert -> Link IFC`), ArchiCAD, Vectorworks, BlenderBIM/Bonsai, FreeCAD, and lossless
 * round-trip re-import via `importIfc4ToScene`.
 *
 * Coordinate Transform (right-handed Y-up Pascal -> right-handed Z-up IFC/Revit):
 *   X_ifc =  X_pascal (East)
 *   Y_ifc = -Z_pascal (North)
 *   Z_ifc =  Y_pascal (Up / Elevation)
 *
 * Pure framework-free TypeScript (`./docs` purity gate — zero `three`, `react`, or `node:*` imports).
 */

import { compareLevelsVertically } from '@kruschdev/pascal-mep-kernel/anatomy'
import {
  type IfcCostItemSpec,
  type PascalBomDocument,
  buildIfcCostScheduleSpec,
} from '@kruschdev/pascal-mep-kernel/bom'
import { extractNodeYawRad } from '@kruschdev/pascal-mep-kernel/types'

export type IfcExportOptions = {
  /** Project name written to IFCPROJECT and FILE_NAME. */
  projectName?: string
  /** Site / street address written to IFCSITE. */
  siteAddress?: string
  /** Author / organization written to IFCOWNERHISTORY and FILE_NAME. */
  author?: string
  /** Organization name. */
  organization?: string
  /** Include furnishings, plants, electronics, and catalog SKUs (default: true). */
  includeFurnishings?: boolean
  /** Include structural framing beams, columns, and firestops (default: true). */
  includeStructural?: boolean
  /** Include MEP pipes, ducts, conduits, equipment, panels, fixtures, terminals (default: true). */
  includeMep?: boolean
  /** Optional ISO-8601 timestamp override for deterministic STEP FILE_NAME output. */
  timestampIso?: string
  /** Optional IFC STEP schema header (`'IFC4'` default, or `'IFC4X3_ADD2'` for IFC 4.3 hosts like MutinyBIM). */
  schema?: 'IFC4' | 'IFC4X3_ADD2'
  /** Optional unified `PascalBomDocument` (`pascal-bom/1.0`) to embed as IFC4 `IFCCOSTSCHEDULE` + `IFCCOSTITEM` hierarchy. */
  bom?: PascalBomDocument
}

export type IfcExportStats = {
  entityCount: number
  buildings: number
  storeys: number
  walls: number
  doors: number
  windows: number
  slabs: number
  roofs: number
  skylights: number
  chimneys: number
  roofFeatures: number
  ceilings: number
  spaces: number
  stairs: number
  fences: number
  structuralMembers: number
  pipes: number
  ducts: number
  conduits: number
  equipmentAndFixtures: number
  furnishings: number
  costItems?: number
}

export type IfcExportResult = {
  ifc: string
  stats: IfcExportStats
}

type AnyNode = Record<string, unknown>

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
const INCH_TO_M = 0.0254

/**
 * Deterministic 22-char IFC GlobalId (base64 over 128-bit FNV-1a-expanded hash) so repeated
 * exports preserve element GUIDs when reloading a Linked IFC inside Autodesk Revit.
 */
function deterministicIfcGuid(seed: string): string {
  const bytes = new Uint8Array(16)
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  let h3 = 0x9e3779b9
  let h4 = 0x85ebca6b
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0
    h3 = Math.imul(h3 ^ (c * 31), 0xc2b2ae35) >>> 0
    h4 = Math.imul(h4 ^ (c + 17 * i), 0x27d4eb2f) >>> 0
  }
  const words = [h1, h2, h3, h4]
  for (let w = 0; w < 4; w++) {
    bytes[w * 4] = (words[w]! >>> 24) & 0xff
    bytes[w * 4 + 1] = (words[w]! >>> 16) & 0xff
    bytes[w * 4 + 2] = (words[w]! >>> 8) & 0xff
    bytes[w * 4 + 3] = words[w]! & 0xff
  }
  // Standard IFC base64 encoding of 16 bytes -> 22 chars
  let out = ''
  const first = bytes[0]!
  out += IFC_GUID_CHARS[(first >> 6) & 0x03]!
  out += IFC_GUID_CHARS[first & 0x3f]!
  for (let i = 1; i < 16; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
    out += IFC_GUID_CHARS[(n >> 18) & 0x3f]!
    out += IFC_GUID_CHARS[(n >> 12) & 0x3f]!
    out += IFC_GUID_CHARS[(n >> 6) & 0x3f]!
    out += IFC_GUID_CHARS[n & 0x3f]!
  }
  return out
}

/** Escape a string for ISO-10303-21 STEP single-quoted literals. */
export function encodeStepString(value: unknown): string {
  const raw = String(value ?? '')
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (raw[i] === "'") {
      out += "''"
    } else if (raw[i] === '\\') {
      out += '\\\\'
    } else if (code >= 32 && code <= 126) {
      out += raw[i]
    } else if (code === 0x0a || code === 0x0d || code === 0x09) {
      out += ' '
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < raw.length) {
      const low = raw.charCodeAt(i + 1)
      if (low >= 0xdc00 && low <= 0xdfff) {
        const cp = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000
        out += `\\X4\\${cp.toString(16).toUpperCase().padStart(8, '0')}\\X0\\`
        i++
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      // Skip lone surrogate
    } else if (code > 126 && code <= 0xffff) {
      out += `\\X2\\${code.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`
    } else {
      out += ' '
    }
  }
  return `'${out}'`
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-7) return '0.'
  const rounded = Number(n.toFixed(5))
  const s = String(rounded)
  if (s.includes('e') || s.includes('E')) {
    const [mant, exp] = s.toUpperCase().split('E')
    return `${mant!.includes('.') ? mant : `${mant}.`}E${exp}`
  }
  return s.includes('.') ? s : `${s}.`
}

function num(v: unknown, fallback: number): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  return fallback
}

function isFiniteVec2(v: unknown): v is [number, number] {
  return (
    Array.isArray(v) &&
    v.length >= 2 &&
    typeof v[0] === 'number' &&
    Number.isFinite(v[0]) &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[1])
  )
}

function isFiniteVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length >= 3 &&
    typeof v[0] === 'number' &&
    Number.isFinite(v[0]) &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[1]) &&
    typeof v[2] === 'number' &&
    Number.isFinite(v[2])
  )
}

function isNodeVisible(node: AnyNode | undefined, nodes: Record<string, AnyNode>): boolean {
  let cur: AnyNode | undefined = node
  let depth = 0
  const seen = new Set<string>()
  while (cur && depth < 10) {
    if (cur.visible === false) return false
    const pid: string = typeof cur.parentId === 'string' ? cur.parentId : ''
    if (!pid || seen.has(pid)) break
    seen.add(pid)
    cur = nodes[pid]
    depth++
  }
  return Boolean(node)
}

function readNodeBaseElevation(node: AnyNode | undefined): number | null {
  if (!node) return null
  if (typeof node.baseElevation === 'number' && Number.isFinite(node.baseElevation)) {
    return node.baseElevation
  }
  if (typeof node.elevation === 'number' && Number.isFinite(node.elevation)) {
    return node.elevation
  }
  return null
}

/** Parse Imperial pipe/conduit size strings like `1-1/4"`, `3/4"`, `2"`, `1.5"` -> meters. */
function parseNominalInchesToM(raw: unknown, fallbackM: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw * INCH_TO_M
  }
  const s = String(raw ?? '').trim().replace(/"/g, '')
  if (!s) return fallbackM
  const mixed = s.match(/^(\d+)\s*-\s*(\d+)\/(\d+)$/)
  if (mixed) {
    const whole = Number(mixed[1])
    const numPart = Number(mixed[2])
    const denPart = Number(mixed[3])
    if (denPart > 0) return (whole + numPart / denPart) * INCH_TO_M
  }
  const frac = s.match(/^(\d+)\/(\d+)$/)
  if (frac) {
    const denPart = Number(frac[2])
    if (denPart > 0) return (Number(frac[1]) / denPart) * INCH_TO_M
  }
  const dec = Number.parseFloat(s)
  if (Number.isFinite(dec) && dec > 0) return dec * INCH_TO_M
  return fallbackM
}

/** Convert Pascal 3D point [x, y, z] -> IFC Z-up point [x, -z, y]. */
function toIfcPt(p: [number, number, number]): [number, number, number] {
  return [p[0], -p[2], p[1]]
}

/** Convert Pascal 2D plan point [x, z] -> IFC 2D plan point [x, -z]. */
function toIfc2D(p: [number, number]): [number, number] {
  return [p[0], -p[1]]
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2])
  if (len < 1e-9) return [0, 0, 1]
  return [v[0] / len, v[1] / len, v[2] / len]
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

/** Choose a stable orthonormal RefDirection (X axis) perpendicular to a given Axis (Z axis). */
function refDirForAxis(axis: [number, number, number]): [number, number, number] {
  const z = normalize3(axis)
  const up: [number, number, number] = Math.abs(z[2]) < 0.92 ? [0, 0, 1] : [1, 0, 0]
  return normalize3(cross3(up, z))
}

function resolveYaw(node: AnyNode): number {
  const yaw = extractNodeYawRad(node.rotation)
  return Number.isFinite(yaw) ? yaw : 0
}

class StepWriter {
  private nextId = 1
  private lines: string[] = []

  add(entity: string, args: string): number {
    const id = this.nextId++
    this.lines.push(`#${id}=${entity}(${args});`)
    return id
  }

  pt3(x: number, y: number, z: number): number {
    return this.add('IFCCARTESIANPOINT', `(${fmtNum(x)},${fmtNum(y)},${fmtNum(z)})`)
  }

  pt2(x: number, y: number): number {
    return this.add('IFCCARTESIANPOINT', `(${fmtNum(x)},${fmtNum(y)})`)
  }

  dir3(x: number, y: number, z: number): number {
    const n = normalize3([x, y, z])
    return this.add('IFCDIRECTION', `(${fmtNum(n[0])},${fmtNum(n[1])},${fmtNum(n[2])})`)
  }

  dir2(x: number, y: number): number {
    const len = Math.hypot(x, y)
    const nx = len > 1e-9 ? x / len : 1
    const ny = len > 1e-9 ? y / len : 0
    return this.add('IFCDIRECTION', `(${fmtNum(nx)},${fmtNum(ny)})`)
  }

  axis3d(
    origin: [number, number, number],
    axis: [number, number, number] = [0, 0, 1],
    refDir: [number, number, number] = [1, 0, 0],
  ): number {
    const o = this.pt3(origin[0], origin[1], origin[2])
    const a = this.dir3(axis[0], axis[1], axis[2])
    const r = this.dir3(refDir[0], refDir[1], refDir[2])
    return this.add('IFCAXIS2PLACEMENT3D', `#${o},#${a},#${r}`)
  }

  axis2d(origin: [number, number] = [0, 0], refDir: [number, number] = [1, 0]): number {
    const o = this.pt2(origin[0], origin[1])
    const r = this.dir2(refDir[0], refDir[1])
    return this.add('IFCAXIS2PLACEMENT2D', `#${o},#${r}`)
  }

  placement(
    relativeTo: number | null,
    origin: [number, number, number],
    axis: [number, number, number] = [0, 0, 1],
    refDir: [number, number, number] = [1, 0, 0],
  ): number {
    const ax = this.axis3d(origin, axis, refDir)
    return this.add('IFCLOCALPLACEMENT', `${relativeTo ? `#${relativeTo}` : '$'},#${ax}`)
  }

  extrudedBoxRep(
    bodyContextId: number,
    sizeX: number,
    sizeY: number,
    heightZ: number,
    localOrigin: [number, number, number] = [0, 0, 0],
  ): number {
    const sx = Math.max(0.005, sizeX)
    const sy = Math.max(0.005, sizeY)
    const sz = Math.max(0.005, heightZ)
    const profPos = this.axis2d([0, 0], [1, 0])
    const profile = this.add('IFCRECTANGLEPROFILEDEF', `.AREA.,$,#${profPos},${fmtNum(sx)},${fmtNum(sy)}`)
    const extPos = this.axis3d(localOrigin, [0, 0, 1], [1, 0, 0])
    const extDir = this.dir3(0, 0, 1)
    const solid = this.add('IFCEXTRUDEDAREASOLID', `#${profile},#${extPos},#${extDir},${fmtNum(sz)}`)
    const shapeRep = this.add('IFCSHAPEREPRESENTATION', `#${bodyContextId},'Body','SweptSolid',(#${solid})`)
    return this.add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(#${shapeRep})`)
  }

  extrudedCylinderRep(bodyContextId: number, radius: number, length: number): number {
    const r = Math.max(0.004, radius)
    const len = Math.max(0.005, length)
    const profPos = this.axis2d([0, 0], [1, 0])
    const profile = this.add('IFCCIRCLEPROFILEDEF', `.AREA.,$,#${profPos},${fmtNum(r)}`)
    const extPos = this.axis3d([0, 0, 0], [0, 0, 1], [1, 0, 0])
    const extDir = this.dir3(0, 0, 1)
    const solid = this.add('IFCEXTRUDEDAREASOLID', `#${profile},#${extPos},#${extDir},${fmtNum(len)}`)
    const shapeRep = this.add('IFCSHAPEREPRESENTATION', `#${bodyContextId},'Body','SweptSolid',(#${solid})`)
    return this.add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(#${shapeRep})`)
  }

  extrudedPolygonRep(
    bodyContextId: number,
    poly2D: [number, number][],
    thicknessZ: number,
    holes2D?: [number, number][][],
  ): number | null {
    const cleanRing = (ring: [number, number][]): [number, number][] => {
      const out: [number, number][] = []
      for (const pt of ring) {
        const prev = out[out.length - 1]
        if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-6) {
          out.push(pt)
        }
      }
      while (
        out.length > 1 &&
        Math.hypot(out[0]![0] - out[out.length - 1]![0], out[0]![1] - out[out.length - 1]![1]) <= 1e-6
      ) {
        out.pop()
      }
      return out
    }
    const cleanOuter = cleanRing(poly2D)
    if (cleanOuter.length < 3) return null
    const ptIds = cleanOuter.map(([x, y]) => this.pt2(x, y))
    // Close polyline explicitly for maximum Revit compatibility
    ptIds.push(ptIds[0]!)
    const polyline = this.add('IFCPOLYLINE', `(${ptIds.map((id) => `#${id}`).join(',')})`)
    const validHoles = (holes2D ?? [])
      .map((h) => (Array.isArray(h) ? cleanRing(h) : []))
      .filter((h) => h.length >= 3)
    let profile: number
    if (validHoles.length > 0) {
      const innerCurveIds = validHoles.map((hole) => {
        const hPts = hole.map(([x, y]) => this.pt2(x, y))
        hPts.push(hPts[0]!)
        return this.add('IFCPOLYLINE', `(${hPts.map((id) => `#${id}`).join(',')})`)
      })
      profile = this.add(
        'IFCARBITRARYPROFILEDEFWITHVOIDS',
        `.AREA.,$,#${polyline},(${innerCurveIds.map((id) => `#${id}`).join(',')})`,
      )
    } else {
      profile = this.add('IFCARBITRARYCLOSEDPROFILEDEF', `.AREA.,$,#${polyline}`)
    }
    const extPos = this.axis3d([0, 0, 0], [0, 0, 1], [1, 0, 0])
    const extDir = this.dir3(0, 0, 1)
    const solid = this.add('IFCEXTRUDEDAREASOLID', `#${profile},#${extPos},#${extDir},${fmtNum(Math.max(0.005, thicknessZ))}`)
    const shapeRep = this.add('IFCSHAPEREPRESENTATION', `#${bodyContextId},'Body','SweptSolid',(#${solid})`)
    return this.add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(#${shapeRep})`)
  }

  /** Emit a closed faceted B-Rep solid (e.g., hip/pyramid roof shell) from 3D vertices and face index loops. */
  facetedBrepRep(
    bodyContextId: number,
    vertices: [number, number, number][],
    faces: number[][],
  ): number | null {
    if (vertices.length < 4 || faces.length < 4) return null
    const ptIds = vertices.map(([x, y, z]) => this.pt3(x, y, z))
    const faceIds: number[] = []
    for (const f of faces) {
      if (f.length < 3) continue
      const refs = f.map((vi) => `#${ptIds[vi]!}`).join(',')
      const loop = this.add('IFCPOLYLOOP', `(${refs})`)
      const bound = this.add('IFCFACEOUTERBOUND', `#${loop},.T.`)
      faceIds.push(this.add('IFCFACE', `(#${bound})`))
    }
    if (faceIds.length < 4) return null
    const shell = this.add('IFCCLOSEDSHELL', `(${faceIds.map((id) => `#${id}`).join(',')})`)
    const brep = this.add('IFCFACETEDBREP', `#${shell}`)
    const shapeRep = this.add('IFCSHAPEREPRESENTATION', `#${bodyContextId},'Body','Brep',(#${brep})`)
    return this.add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(#${shapeRep})`)
  }

  attachProperties(
    ownerHistoryId: number,
    elementId: number,
    psetName: string,
    seed: string,
    props: Record<string, string | number | boolean | undefined>,
  ): void {
    const propIds: number[] = []
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === '') continue
      let valLit: string
      if (typeof v === 'boolean') {
        valLit = `IFCBOOLEAN(${v ? '.T.' : '.F.'})`
      } else if (typeof v === 'number') {
        if (!Number.isFinite(v)) continue
        valLit = `IFCREAL(${fmtNum(v)})`
      } else {
        valLit = `IFCLABEL(${encodeStepString(v)})`
      }
      propIds.push(this.add('IFCPROPERTYSINGLEVALUE', `${encodeStepString(k)},$,${valLit},$`))
    }
    if (propIds.length === 0) return
    const psetId = this.add(
      'IFCPROPERTYSET',
      `${encodeStepString(deterministicIfcGuid(`${seed}:pset:${psetName}`))},#${ownerHistoryId},${encodeStepString(psetName)},$,(${propIds.map((id) => `#${id}`).join(',')})`,
    )
    this.add(
      'IFCRELDEFINESBYPROPERTIES',
      `${encodeStepString(deterministicIfcGuid(`${seed}:reldef:${psetName}`))},#${ownerHistoryId},$,$,(#${elementId}),#${psetId}`,
    )
  }

  createTypedPset(
    ownerHistoryId: number,
    psetName: string,
    seed: string,
    entries: Array<{ name: string; ifcType: string; value: string | number | boolean }>,
  ): number | null {
    const propIds: number[] = []
    for (const entry of entries) {
      let valLit: string
      if (typeof entry.value === 'boolean') {
        valLit = `${entry.ifcType}(${entry.value ? '.T.' : '.F.'})`
      } else if (typeof entry.value === 'number') {
        if (!Number.isFinite(entry.value)) continue
        valLit = `${entry.ifcType}(${fmtNum(entry.value)})`
      } else {
        if (!entry.value) continue
        valLit = `${entry.ifcType}(${encodeStepString(entry.value)})`
      }
      propIds.push(this.add('IFCPROPERTYSINGLEVALUE', `${encodeStepString(entry.name)},$,${valLit},$`))
    }
    if (propIds.length === 0) return null
    return this.add(
      'IFCPROPERTYSET',
      `${encodeStepString(deterministicIfcGuid(`${seed}:pset:${psetName}`))},#${ownerHistoryId},${encodeStepString(psetName)},$,(${propIds.map((id) => `#${id}`).join(',')})`,
    )
  }

  attachTypedProperties(
    ownerHistoryId: number,
    elementId: number,
    psetName: string,
    seed: string,
    entries: Array<{ name: string; ifcType: string; value: string | number | boolean }>,
  ): void {
    const psetId = this.createTypedPset(ownerHistoryId, psetName, seed, entries)
    if (psetId === null) return
    this.add(
      'IFCRELDEFINESBYPROPERTIES',
      `${encodeStepString(deterministicIfcGuid(`${seed}:reldef:${psetName}`))},#${ownerHistoryId},$,$,(#${elementId}),#${psetId}`,
    )
  }

  get count(): number {
    return this.nextId - 1
  }

  render(
    projectName: string,
    author: string,
    organization: string,
    timestampIso?: string,
    schema: 'IFC4' | 'IFC4X3_ADD2' = 'IFC4',
  ): string {
    const isoNow = (timestampIso ?? new Date().toISOString()).replace(/\.\d+Z$/, '').replace(/Z$/, '')
    const header = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView_V1.0]'),'2;1');",
      `FILE_NAME(${encodeStepString(`${projectName}.ifc`)},${encodeStepString(isoNow)},(${encodeStepString(author)}),(${encodeStepString(organization)}),'@kruschdev/pascal-plugin-docs IFC Exporter','Pascal 3D BIM Suite','');`,
      `FILE_SCHEMA(('${schema}'));`,
      'ENDSEC;',
      'DATA;',
    ].join('\n')
    return `${header}\n${this.lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
  }
}

/**
 * Export a Pascal scene node map (`Record<string, AnyNode>`) to a standards-compliant IFC4 STEP file.
 */
export function exportSceneToIfc4(
  nodes: Record<string, AnyNode>,
  options: IfcExportOptions = {},
): IfcExportResult {
  const projectName = options.projectName ?? 'Pascal BIM Project'
  const siteAddress = options.siteAddress ?? ''
  const author = options.author ?? 'Pascal BIM'
  const organization = options.organization ?? 'Pascal BIM'
  const includeFurnishings = options.includeFurnishings ?? true
  const includeStructural = options.includeStructural ?? true
  const includeMep = options.includeMep ?? true

  const w = new StepWriter()
  const stats: IfcExportStats = {
    entityCount: 0,
    buildings: 0,
    storeys: 0,
    walls: 0,
    doors: 0,
    windows: 0,
    slabs: 0,
    roofs: 0,
    skylights: 0,
    chimneys: 0,
    roofFeatures: 0,
    ceilings: 0,
    spaces: 0,
    stairs: 0,
    fences: 0,
    structuralMembers: 0,
    pipes: 0,
    ducts: 0,
    conduits: 0,
    equipmentAndFixtures: 0,
    furnishings: 0,
  }

  // 1. OwnerHistory, Units (SI Metres), and 3D Geometric Context
  const personId = w.add('IFCPERSON', `$,${encodeStepString(author)},$,$,$,$,$,$`)
  const orgId = w.add('IFCORGANIZATION', `$,${encodeStepString(organization)},$,$,$`)
  const personOrgId = w.add('IFCPERSONANDORGANIZATION', `#${personId},#${orgId},$`)
  const appId = w.add('IFCAPPLICATION', `#${orgId},'0.1.0','@kruschdev/pascal-plugin-docs','PASCAL_DOCS'`)
  const epochSec = options.timestampIso
    ? Math.floor(Date.parse(options.timestampIso) / 1000) || 0
    : Math.floor(Date.now() / 1000)
  const ownerHistoryId = w.add('IFCOWNERHISTORY', `#${personOrgId},#${appId},$,.ADDED.,$,$,$,${epochSec}`)

  const bomSpec = options.bom && options.bom.lines.length > 0 ? buildIfcCostScheduleSpec(options.bom) : null
  const unitLength = w.add('IFCSIUNIT', '*,.LENGTHUNIT.,$,.METRE.')
  const unitArea = w.add('IFCSIUNIT', '*,.AREAUNIT.,$,.SQUARE_METRE.')
  const unitVolume = w.add('IFCSIUNIT', '*,.VOLUMEUNIT.,$,.CUBIC_METRE.')
  const unitAngle = w.add('IFCSIUNIT', '*,.PLANEANGLEUNIT.,$,.RADIAN.')
  const unitIds = [unitLength, unitArea, unitVolume, unitAngle]
  if (bomSpec) {
    const unitMoney = w.add('IFCMONETARYUNIT', `${encodeStepString(bomSpec.currency)}`)
    unitIds.push(unitMoney)
  }
  const unitAssignment = w.add('IFCUNITASSIGNMENT', `(${unitIds.map((id) => `#${id}`).join(',')})`)

  const worldOrigin = w.axis3d([0, 0, 0], [0, 0, 1], [1, 0, 0])
  const modelCtxId = w.add('IFCGEOMETRICREPRESENTATIONCONTEXT', `$,'Model',3,1.E-05,#${worldOrigin},$`)
  const bodyCtxId = w.add('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', `'Body','Model',*,*,*,*,#${modelCtxId},$,.MODEL_VIEW.,$`)

  // 2. Spatial Structure: Project -> Site -> Building(s) -> BuildingStorey(s)
  const projectId = w.add(
    'IFCPROJECT',
    `${encodeStepString(deterministicIfcGuid(`project:${projectName}`))},#${ownerHistoryId},${encodeStepString(projectName)},$,$,$,$,(#${modelCtxId}),#${unitAssignment}`,
  )
  const sitePlacement = w.placement(null, [0, 0, 0])
  const siteId = w.add(
    'IFCSITE',
    `${encodeStepString(deterministicIfcGuid(`site:${projectName}`))},#${ownerHistoryId},${encodeStepString(siteAddress || `${projectName} Site`)},$,$,#${sitePlacement},$,$,.ELEMENT.,$,$,$,$,$`,
  )
  w.add(
    'IFCRELAGGREGATES',
    `${encodeStepString(deterministicIfcGuid('rel:proj-site'))},#${ownerHistoryId},$,$,#${projectId},(#${siteId})`,
  )

  const allNodes = Object.values(nodes).filter(
    (n): n is AnyNode => Boolean(n && typeof n === 'object' && typeof n.id === 'string' && isNodeVisible(n, nodes)),
  )

  const rawSiteNode = allNodes.find((n) => n.type === 'site')
  if (rawSiteNode) {
    const rawPoly = Array.isArray(rawSiteNode.polygon)
      ? rawSiteNode.polygon.filter(isFiniteVec2)
      : rawSiteNode.polygon &&
          typeof rawSiteNode.polygon === 'object' &&
          Array.isArray((rawSiteNode.polygon as Record<string, unknown>).points)
        ? ((rawSiteNode.polygon as Record<string, unknown>).points as unknown[]).filter(isFiniteVec2)
        : []
    const sb =
      rawSiteNode.setbacks && typeof rawSiteNode.setbacks === 'object'
        ? (rawSiteNode.setbacks as Record<string, unknown>)
        : undefined
    const parcel =
      rawSiteNode.parcel && typeof rawSiteNode.parcel === 'object'
        ? (rawSiteNode.parcel as Record<string, unknown>)
        : undefined
    if (rawPoly.length >= 3 || sb || typeof rawSiteNode.zone === 'string') {
      const finOpt = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
      w.attachProperties(ownerHistoryId, siteId, 'Pset_PascalSite', String(rawSiteNode.id), {
        Zone: typeof rawSiteNode.zone === 'string' ? rawSiteNode.zone : undefined,
        Apn: typeof parcel?.apn === 'string' ? parcel.apn : undefined,
        FrontEdge: finOpt(rawSiteNode.frontEdge),
        SetbackFrontM: finOpt(sb?.front),
        SetbackRearM: finOpt(sb?.rear),
        SetbackSideM: finOpt(sb?.side),
        SetbackLeftM: finOpt(sb?.left),
        SetbackRightM: finOpt(sb?.right),
        PolygonJson: rawPoly.length >= 3 ? JSON.stringify(rawPoly) : undefined,
      })
    }
  }

  const buildingNodeMap = new Map<string, AnyNode>()
  for (const n of allNodes) {
    if (n.type === 'building') {
      buildingNodeMap.set(String(n.id), n)
    }
  }

  const levelNodes = allNodes.filter((n) => n.type === 'level')

  // Compute max wall height per level for cumulative story stacking (matching `extract.ts`)
  const levelWallHeightMap = new Map<string, number>()
  const levelIdsSet = new Set(levelNodes.map((l) => String(l.id)))
  const findLevelIdOfNode = (n: AnyNode): string | null => {
    let cur: AnyNode | undefined = n
    let depth = 0
    const seen = new Set<string>()
    while (cur && depth < 8) {
      const pid: string = typeof cur.parentId === 'string' ? cur.parentId : ''
      if (!pid || seen.has(pid)) break
      if (levelIdsSet.has(pid)) return pid
      seen.add(pid)
      cur = nodes[pid]
      depth++
    }
    return null
  }

  for (const n of allNodes) {
    if (n.type !== 'wall') continue
    const lid = findLevelIdOfNode(n)
    if (!lid) continue
    const h = num(n.height, 2.74)
    const prev = levelWallHeightMap.get(lid) ?? 0
    if (h > prev) levelWallHeightMap.set(lid, h)
  }

  // Group levels by building key (`parentId` pointing to a `building` node, else `'__default_building__'`),
  // seeding every visible `building` node so level-less buildings keep their transform & container.
  const buildingGroups = new Map<string, AnyNode[]>()
  for (const bId of buildingNodeMap.keys()) {
    buildingGroups.set(bId, [])
  }
  for (const lvl of levelNodes) {
    const pid = typeof lvl.parentId === 'string' ? lvl.parentId : ''
    const bKey = pid && buildingNodeMap.has(pid) ? pid : '__default_building__'
    const arr = buildingGroups.get(bKey) ?? []
    arr.push(lvl)
    buildingGroups.set(bKey, arr)
  }
  if (buildingGroups.size === 0) {
    buildingGroups.set('__default_building__', [])
  }

  type StoreyRecord = {
    key: string
    storeyId: number
    placementId: number
    elevation: number
    buildingKey: string
    elements: number[]
    spaces: number[]
  }

  const storeyMap = new Map<string, StoreyRecord>()
  const firstStoreyByBuilding = new Map<string, StoreyRecord>()
  const emittedBuildingIds: number[] = []

  for (const [bKey, bLevels] of buildingGroups.entries()) {
    const bNode = bKey !== '__default_building__' ? buildingNodeMap.get(bKey) : undefined
    const bName = typeof bNode?.name === 'string' && bNode.name.trim() ? bNode.name.trim() : projectName
    const bPos = isFiniteVec3(bNode?.position) ? toIfcPt(bNode.position) : ([0, 0, 0] as [number, number, number])
    const bYaw = bNode ? resolveYaw(bNode) : 0
    const bldgPlacement = w.placement(sitePlacement, bPos, [0, 0, 1], [Math.cos(bYaw), Math.sin(bYaw), 0])
    const bldgId = w.add(
      'IFCBUILDING',
      `${encodeStepString(deterministicIfcGuid(`building:${bKey}:${bName}`))},#${ownerHistoryId},${encodeStepString(bName)},$,$,#${bldgPlacement},$,$,.ELEMENT.,$,$,$`,
    )
    emittedBuildingIds.push(bldgId)
    stats.buildings++

    const isAdu = Boolean((bNode?.metadata as Record<string, unknown> | undefined)?.isAdu)
    if (bNode) {
      w.attachProperties(ownerHistoryId, bldgId, 'Pset_PascalBuilding', `bldg:${bKey}`, {
        PascalId: bKey,
        IsAdu: isAdu,
      })
    }

    const sortedLevels = [...bLevels].sort((a, b) =>
      compareLevelsVertically(
        a as unknown as Parameters<typeof compareLevelsVertically>[0],
        b as unknown as Parameters<typeof compareLevelsVertically>[1],
      ),
    )

    const buildingStoreyIds: number[] = []
    if (sortedLevels.length === 0) {
      const stPlace = w.placement(bldgPlacement, [0, 0, 0])
      const stId = w.add(
        'IFCBUILDINGSTOREY',
        `${encodeStepString(deterministicIfcGuid(`storey:default:${bKey}`))},#${ownerHistoryId},'Level 1',$,$,#${stPlace},$,$,.ELEMENT.,0.`,
      )
      const stRec: StoreyRecord = {
        key: `default:${bKey}`,
        storeyId: stId,
        placementId: stPlace,
        elevation: 0,
        buildingKey: bKey,
        elements: [],
        spaces: [],
      }
      storeyMap.set(`default:${bKey}`, stRec)
      if (!firstStoreyByBuilding.has(bKey)) firstStoreyByBuilding.set(bKey, stRec)
      buildingStoreyIds.push(stId)
      stats.storeys++
    } else {
      let prevResolvedY = readNodeBaseElevation(sortedLevels[0]) ?? 0
      for (let i = 0; i < sortedLevels.length; i++) {
        const lvl = sortedLevels[i]!
        const id = String(lvl.id)
        const rawBase = readNodeBaseElevation(lvl)
        let resolvedElev: number
        if (i === 0) {
          resolvedElev = rawBase ?? 0
        } else {
          const prevLvl = sortedLevels[i - 1]!
          const prevId = String(prevLvl.id)
          const explicitStoryH =
            typeof prevLvl.height === 'number' && Number.isFinite(prevLvl.height) && prevLvl.height > 0.5
              ? prevLvl.height
              : 0
          const wallH = levelWallHeightMap.get(prevId) ?? 2.74
          const stackedY = prevResolvedY + Math.max(explicitStoryH, wallH)
          resolvedElev = rawBase !== null && rawBase > stackedY - 0.5 ? rawBase : stackedY
        }
        prevResolvedY = resolvedElev

        const stPlace = w.placement(bldgPlacement, [0, 0, resolvedElev])
        const stId = w.add(
          'IFCBUILDINGSTOREY',
          `${encodeStepString(deterministicIfcGuid(`storey:${id}`))},#${ownerHistoryId},${encodeStepString(lvl.name ?? `Level ${i + 1}`)},$,$,#${stPlace},$,$,.ELEMENT.,${fmtNum(resolvedElev)}`,
        )
        const levelHeightM =
          typeof lvl.height === 'number' && Number.isFinite(lvl.height) && lvl.height > 0.5
            ? lvl.height
            : levelWallHeightMap.get(id) ?? 2.74
        w.attachProperties(ownerHistoryId, stId, 'Pset_PascalStorey', `storey:${id}`, {
          PascalId: id,
          LevelIndex: num(lvl.level, i),
          HeightM: levelHeightM,
          RawBaseElevationM: rawBase ?? 0,
          ResolvedElevationM: resolvedElev,
          BuildingPascalId: bKey !== '__default_building__' ? bKey : undefined,
        })
        const stRec: StoreyRecord = {
          key: id,
          storeyId: stId,
          placementId: stPlace,
          elevation: resolvedElev,
          buildingKey: bKey,
          elements: [],
          spaces: [],
        }
        storeyMap.set(id, stRec)
        if (!firstStoreyByBuilding.has(bKey)) firstStoreyByBuilding.set(bKey, stRec)
        buildingStoreyIds.push(stId)
        stats.storeys++
      }
    }

    w.add(
      'IFCRELAGGREGATES',
      `${encodeStepString(deterministicIfcGuid(`rel:bldg-storeys:${bKey}`))},#${ownerHistoryId},$,$,#${bldgId},(${buildingStoreyIds.map((id) => `#${id}`).join(',')})`,
    )
  }

  w.add(
    'IFCRELAGGREGATES',
    `${encodeStepString(deterministicIfcGuid('rel:site-bldgs'))},#${ownerHistoryId},$,$,#${siteId},(${emittedBuildingIds.map((id) => `#${id}`).join(',')})`,
  )

  const defaultStorey = [...storeyMap.values()][0]!

  const getStoreyForNode = (n: AnyNode): StoreyRecord => {
    let cur: AnyNode | undefined = n
    let depth = 0
    const seen = new Set<string>()
    while (cur && depth < 8) {
      const pid: string = typeof cur.parentId === 'string' ? cur.parentId : ''
      if (!pid || seen.has(pid)) break
      if (storeyMap.has(pid)) return storeyMap.get(pid)!
      if (firstStoreyByBuilding.has(pid)) return firstStoreyByBuilding.get(pid)!
      seen.add(pid)
      cur = nodes[pid]
      depth++
    }
    return defaultStorey
  }

  // Detect site grade elevation per building from lowest recessed/grade slab (e.g. -0.60m for raised crawlspace ADUs)
  const buildingSiteGradeZ = new Map<string, number>()
  for (const n of allNodes) {
    if (n.type === 'slab') {
      const st = getStoreyForNode(n)
      if (st.elevation > 0.5) continue
      const ev = num(n.elevation, 0)
      const prev = buildingSiteGradeZ.get(st.buildingKey) ?? 0
      if (ev < prev) buildingSiteGradeZ.set(st.buildingKey, ev)
    }
  }
  const getSiteGradeZ = (st: StoreyRecord) => buildingSiteGradeZ.get(st.buildingKey) ?? 0

  // Track walls so doors & windows can void/fill their host walls natively
  const wallInfo = new Map<
    string,
    { ifcWallId: number; placementId: number; thickness: number; length: number; height: number; storey: StoreyRecord }
  >()

  // 3. Architectural Walls (IFCWALL)
  for (const n of allNodes) {
    if (n.type !== 'wall') continue
    if (!isFiniteVec2(n.start) || !isFiniteVec2(n.end)) continue
    const p1 = toIfc2D(n.start)
    const p2 = toIfc2D(n.end)
    const dx = p2[0] - p1[0]
    const dy = p2[1] - p1[1]
    const len = Math.hypot(dx, dy)
    if (len < 0.01) continue
    const height = Math.max(0.1, num(n.height, 2.743))
    const thickness = Math.max(0.02, num(n.thickness, 0.127))
    const storey = getStoreyForNode(n)
    const refDir: [number, number, number] = [dx / len, dy / len, 0]
    const wallPlace = w.placement(storey.placementId, [p1[0], p1[1], 0], [0, 0, 1], refDir)
    // Extrude centered on wall centerline (local X: 0..len, local Y: -thickness/2..+thickness/2)
    const rep = w.extrudedBoxRep(bodyCtxId, len, thickness, height, [len / 2, 0, 0])
    const ifcWallId = w.add(
      'IFCWALL',
      `${encodeStepString(deterministicIfcGuid(`wall:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${wallPlace},#${rep},${encodeStepString(n.id)},.STANDARD.`,
    )
    storey.elements.push(ifcWallId)
    wallInfo.set(String(n.id), { ifcWallId, placementId: wallPlace, thickness, length: len, height, storey })
    w.attachProperties(ownerHistoryId, ifcWallId, 'Pset_PascalWall', String(n.id), {
      PascalId: String(n.id),
      LengthM: len,
      HeightM: height,
      ThicknessM: thickness,
      FrontSide: typeof n.frontSide === 'string' ? n.frontSide : undefined,
      BackSide: typeof n.backSide === 'string' ? n.backSide : undefined,
    })
    stats.walls++
  }

  // 4. Doors & Windows (IFCOPENINGELEMENT + IFCRELVOIDSELEMENT + IFCDOOR/IFCWINDOW + IFCRELFILLSELEMENT)
  for (const n of allNodes) {
    if (n.type !== 'door' && n.type !== 'window') continue
    const hostId = String(n.wallId ?? n.parentId ?? '')
    const host = wallInfo.get(hostId)
    if (!host) continue
    if (!isFiniteVec3(n.position)) continue
    const width = Math.max(0.15, num(n.width, n.type === 'door' ? 0.914 : 1.219))
    const height = Math.max(0.15, num(n.height, n.type === 'door' ? 2.032 : 1.219))
    const alongU = num(n.position[0], host.length / 2)
    const bottomZ = Math.max(0, num(n.position[1], height / 2) - height / 2)

    const openPlace = w.placement(host.placementId, [alongU, 0, bottomZ], [0, 0, 1], [1, 0, 0])
    const openRep = w.extrudedBoxRep(bodyCtxId, width, host.thickness + 0.04, height, [0, 0, 0])
    const openingId = w.add(
      'IFCOPENINGELEMENT',
      `${encodeStepString(deterministicIfcGuid(`open:${n.id}`))},#${ownerHistoryId},${encodeStepString(`${n.name ?? n.id} Opening`)},$,$,#${openPlace},#${openRep},$,.OPENING.`,
    )
    w.add(
      'IFCRELVOIDSELEMENT',
      `${encodeStepString(deterministicIfcGuid(`void:${n.id}`))},#${ownerHistoryId},$,$,#${host.ifcWallId},#${openingId}`,
    )

    const elemPlace = w.placement(openPlace, [0, 0, 0], [0, 0, 1], [1, 0, 0])
    const elemDepth = n.type === 'door' ? Math.max(0.045, num(n.frameDepth, 0.05)) : Math.max(0.075, num(n.frameDepth, 0.08))
    const elemRep = w.extrudedBoxRep(bodyCtxId, width, elemDepth, height, [0, 0, 0])

    if (n.type === 'door') {
      const doorId = w.add(
        'IFCDOOR',
        `${encodeStepString(deterministicIfcGuid(`door:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${elemPlace},#${elemRep},${encodeStepString(n.id)},${fmtNum(height)},${fmtNum(width)},.DOOR.,.NOTDEFINED.,$`,
      )
      w.add(
        'IFCRELFILLSELEMENT',
        `${encodeStepString(deterministicIfcGuid(`fill:${n.id}`))},#${ownerHistoryId},$,$,#${openingId},#${doorId}`,
      )
      host.storey.elements.push(doorId)
      w.attachProperties(ownerHistoryId, doorId, 'Pset_PascalDoor', String(n.id), {
        PascalId: String(n.id),
        DoorType: typeof n.doorType === 'string' ? n.doorType : undefined,
        DoorCategory: typeof n.doorCategory === 'string' ? n.doorCategory : undefined,
        LeafCount: typeof n.leafCount === 'number' ? n.leafCount : undefined,
        Side: typeof n.side === 'string' ? n.side : undefined,
        Mark: typeof n.mark === 'string' ? n.mark : undefined,
        WidthM: width,
        HeightM: height,
        AlongUM: alongU,
      })
      stats.doors++
    } else {
      const winId = w.add(
        'IFCWINDOW',
        `${encodeStepString(deterministicIfcGuid(`win:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${elemPlace},#${elemRep},${encodeStepString(n.id)},${fmtNum(height)},${fmtNum(width)},.WINDOW.,.NOTDEFINED.,$`,
      )
      w.add(
        'IFCRELFILLSELEMENT',
        `${encodeStepString(deterministicIfcGuid(`fill:${n.id}`))},#${ownerHistoryId},$,$,#${openingId},#${winId}`,
      )
      host.storey.elements.push(winId)
      w.attachProperties(ownerHistoryId, winId, 'Pset_PascalWindow', String(n.id), {
        PascalId: String(n.id),
        WindowType: typeof n.windowType === 'string' ? n.windowType : undefined,
        Mark: typeof n.mark === 'string' ? n.mark : undefined,
        WidthM: width,
        HeightM: height,
        SillHeightM: bottomZ,
        AlongUM: alongU,
      })
      stats.windows++
    }
  }

  // 5. Slabs (IFCSLAB) & Ceilings (IFCCOVERING) & Spaces/Rooms (IFCSPACE)
  for (const n of allNodes) {
    if (n.type === 'slab') {
      const rawPoly = Array.isArray(n.polygon) ? n.polygon.filter(isFiniteVec2) : []
      if (rawPoly.length < 3) continue
      const storey = getStoreyForNode(n)
      const elev = num(n.elevation, 0)
      const thick = Math.max(0.01, num(n.thickness, 0.1))
      const place = w.placement(storey.placementId, [0, 0, elev - thick])
      const holes = Array.isArray(n.holes)
        ? (n.holes as unknown[]).map((h) => (Array.isArray(h) ? h.filter(isFiniteVec2).map(toIfc2D) : []))
        : undefined
      const rep = w.extrudedPolygonRep(bodyCtxId, rawPoly.map(toIfc2D), thick, holes)
      if (!rep) continue
      const slabType = elev < -0.05 ? '.BASESLAB.' : '.FLOOR.'
      const slabId = w.add(
        'IFCSLAB',
        `${encodeStepString(deterministicIfcGuid(`slab:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},${slabType}`,
      )
      storey.elements.push(slabId)
      const meta = (n.metadata as Record<string, unknown> | undefined) ?? {}
      w.attachProperties(ownerHistoryId, slabId, 'Pset_PascalSlab', String(n.id), {
        PascalId: String(n.id),
        ElevationM: elev,
        ThicknessM: thick,
        IsOutdoor: typeof meta.isOutdoor === 'boolean' ? meta.isOutdoor : undefined,
        Recessed: typeof n.recessed === 'boolean' ? n.recessed : undefined,
      })
      stats.slabs++

      // Emit perimeter concrete foundation (IFCFOOTING) only on the lowest indoor slabbed storey (never duplicate above basements or on upper floors)
      const siteGradeZ = getSiteGradeZ(storey)
      const indoorSlabStoreyElevs = Object.values(nodes)
        .filter((cand) => {
          if (!cand || cand.type !== 'slab' || cand.visible === false || !Array.isArray(cand.polygon) || cand.polygon.length < 3) return false
          const cm = (cand.metadata ?? {}) as Record<string, unknown>
          return cm.isOutdoor !== true && !/porch|walkway|patio|yard|site|lot/i.test(String(cand.name ?? ''))
        })
        .map((cand) => getStoreyForNode(cand).elevation)
      const lowestSlabStoreyElev = indoorSlabStoreyElevs.length > 0 ? Math.min(...indoorSlabStoreyElevs) : storey.elevation
      const isLowestSlabbedStorey = storey.elevation <= lowestSlabStoreyElev + 0.05
      const explicitFdnAsm = isLowestSlabbedStorey
        ? (Object.values(nodes).find(
            (cand) =>
              cand &&
              cand.type === 'structural:assembly' &&
              cand.visible !== false &&
              getStoreyForNode(cand) === storey &&
              ((typeof cand.foundationSystem === 'string' && cand.foundationSystem !== 'auto') ||
                (cand.foundationConfig !== undefined &&
                  cand.foundationConfig !== null &&
                  typeof cand.foundationConfig === 'object')),
          ) as Record<string, unknown> | undefined)
        : undefined
      const fdnSystemName =
        typeof explicitFdnAsm?.foundationSystem === 'string' && explicitFdnAsm.foundationSystem !== 'auto'
          ? explicitFdnAsm.foundationSystem
          : explicitFdnAsm?.floorSystem === 'slab-on-grade'
            ? 'monolithic-slab'
            : 'stem-wall-crawlspace'
      const fdnCfg = (explicitFdnAsm?.foundationConfig as Record<string, unknown> | undefined) ?? {}
      const fdnDesign = (explicitFdnAsm?.designParams as Record<string, unknown> | undefined) ?? {}
      const fdnFrostIn = typeof fdnDesign.frostDepthIn === 'number' ? fdnDesign.frostDepthIn : 36
      const fdnFpsf = fdnCfg.frostProtectedShallow === true
      if (
        includeStructural &&
        isLowestSlabbedStorey &&
        elev >= -0.02 &&
        ((storey.elevation <= 0.5 && siteGradeZ < -0.15) || explicitFdnAsm !== undefined) &&
        meta.isOutdoor !== true &&
        !/porch|walkway|patio|yard|site|lot/i.test(String(n.name ?? ''))
      ) {
        const defaultMonolithicDepthIn = fdnFpsf ? 12 : Math.max(12, Math.min(fdnFrostIn, 48))
        const defaultCrawlStemIn = Math.max(24, fdnFrostIn)
        const stemH =
          siteGradeZ < -0.15
            ? elev - thick - siteGradeZ
            : fdnSystemName === 'monolithic-slab'
              ? (typeof fdnCfg.thickenedEdgeDepthIn === 'number' && fdnCfg.thickenedEdgeDepthIn > 0
                  ? fdnCfg.thickenedEdgeDepthIn
                  : defaultMonolithicDepthIn) * 0.0254
              : (typeof fdnCfg.stemWallHeightIn === 'number' && fdnCfg.stemWallHeightIn > 0
                  ? fdnCfg.stemWallHeightIn
                  : fdnSystemName === 'basement'
                    ? 96
                    : defaultCrawlStemIn) * 0.0254
        const fdnBaseZ = siteGradeZ < -0.15 ? siteGradeZ : elev - thick - stemH
        if (stemH > 0.1) {
          const ifcPts = rawPoly.map(toIfc2D)
          const stemThick =
            fdnSystemName === 'monolithic-slab'
              ? typeof fdnCfg.thickenedEdgeWidthIn === 'number' && fdnCfg.thickenedEdgeWidthIn > 0
                ? fdnCfg.thickenedEdgeWidthIn * 0.0254
                : 0.305
              : typeof fdnCfg.footingWidthIn === 'number' && fdnCfg.footingWidthIn > 0
                ? fdnCfg.footingWidthIn * 0.0254
                : 0.203 // 8" concrete stem wall
          for (let ei = 0; ei < ifcPts.length; ei++) {
            const pA = ifcPts[ei]!
            const pB = ifcPts[(ei + 1) % ifcPts.length]!
            const sdx = pB[0] - pA[0]
            const sdy = pB[1] - pA[1]
            const sLen = Math.hypot(sdx, sdy)
            if (sLen < 0.2) continue
            const sPlace = w.placement(storey.placementId, [pA[0], pA[1], fdnBaseZ], [0, 0, 1], [sdx / sLen, sdy / sLen, 0])
            const sRep = w.extrudedBoxRep(bodyCtxId, sLen, stemThick, stemH, [sLen / 2, 0, 0])
            const ftId = w.add(
              'IFCFOOTING',
              `${encodeStepString(deterministicIfcGuid(`stem:${n.id}:${ei}`))},#${ownerHistoryId},${encodeStepString(`Concrete Perimeter ${fdnSystemName === 'monolithic-slab' ? 'Thickened Edge' : 'Stem Wall'} #${ei + 1}`)},$,$,#${sPlace},#${sRep},$,.STRIP_FOOTING.`,
            )
            w.attachProperties(ownerHistoryId, ftId, 'Pset_PascalMeta', `stem:${n.id}:${ei}`, {
              Generated: true,
              SourceSlabId: String(n.id),
            })
            if (explicitFdnAsm) {
              w.attachProperties(ownerHistoryId, ftId, 'Pset_PascalFoundation', `fdn:${n.id}:${ei}`, {
                FoundationSystem: fdnSystemName,
                ConcretePsi: typeof fdnCfg.concretePsi === 'number' ? fdnCfg.concretePsi : 3000,
                FrostDepthIn: fdnFrostIn,
                SoilBearingPsf: typeof fdnDesign.soilBearingPsf === 'number' ? fdnDesign.soilBearingPsf : 1500,
                ...(typeof fdnDesign.seismicCategory === 'string' ? { SeismicCategory: fdnDesign.seismicCategory } : {}),
                ...(typeof fdnCfg.thickenedEdgeDepthIn === 'number' ? { ThickenedEdgeDepthIn: fdnCfg.thickenedEdgeDepthIn } : {}),
                ...(typeof fdnCfg.thickenedEdgeWidthIn === 'number' ? { ThickenedEdgeWidthIn: fdnCfg.thickenedEdgeWidthIn } : {}),
                ...(typeof fdnCfg.slabThicknessIn === 'number' ? { SlabThicknessIn: fdnCfg.slabThicknessIn } : {}),
                ...(typeof fdnCfg.footingWidthIn === 'number' ? { FootingWidthIn: fdnCfg.footingWidthIn } : {}),
                ...(typeof fdnCfg.stemWallHeightIn === 'number' ? { StemWallHeightIn: fdnCfg.stemWallHeightIn } : {}),
                ...(typeof fdnCfg.wallMaterial === 'string' ? { WallMaterial: fdnCfg.wallMaterial } : {}),
                ...(typeof fdnCfg.frostProtectedShallow === 'boolean' ? { FrostProtectedShallow: fdnCfg.frostProtectedShallow } : {}),
                ...(typeof fdnCfg.hasVaporRetarder === 'boolean' ? { HasVaporRetarder: fdnCfg.hasVaporRetarder } : {}),
              })
            }
            storey.elements.push(ftId)
            stats.structuralMembers++
          }
        }
      }
    } else if (n.type === 'ceiling') {
      const rawPoly = Array.isArray(n.polygon) ? n.polygon.filter(isFiniteVec2) : []
      if (rawPoly.length < 3) continue
      const storey = getStoreyForNode(n)
      const h = num(n.height, 2.743)
      const place = w.placement(storey.placementId, [0, 0, h])
      const holes = Array.isArray(n.holes)
        ? (n.holes as unknown[]).map((hPts) => (Array.isArray(hPts) ? hPts.filter(isFiniteVec2).map(toIfc2D) : []))
        : undefined
      const rep = w.extrudedPolygonRep(bodyCtxId, rawPoly.map(toIfc2D), 0.016, holes)
      if (!rep) continue
      const ceilId = w.add(
        'IFCCOVERING',
        `${encodeStepString(deterministicIfcGuid(`ceil:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.CEILING.`,
      )
      storey.elements.push(ceilId)
      w.attachProperties(ownerHistoryId, ceilId, 'Pset_PascalCeiling', String(n.id), {
        PascalId: String(n.id),
        HeightM: h,
      })
      stats.ceilings++
    } else if (n.type === 'zone') {
      const rawPoly = Array.isArray(n.polygon) ? n.polygon.filter(isFiniteVec2) : []
      if (rawPoly.length < 3) continue
      const storey = getStoreyForNode(n)
      const ch = Math.max(0.2, num(n.ceilingHeight, 3.048))
      const place = w.placement(storey.placementId, [0, 0, 0])
      const rep = w.extrudedPolygonRep(bodyCtxId, rawPoly.map(toIfc2D), ch)
      if (!rep) continue
      const roomName = String(n.name ?? n.id)
      const roomNum = String(n.roomNumber ?? '').trim() || roomName
      const spId = w.add(
        'IFCSPACE',
        `${encodeStepString(deterministicIfcGuid(`space:${n.id}`))},#${ownerHistoryId},${encodeStepString(roomNum)},$,$,#${place},#${rep},${encodeStepString(roomName)},.ELEMENT.,.INTERNAL.,0.`,
      )
      w.attachProperties(ownerHistoryId, spId, 'Pset_PascalSpace', String(n.id), {
        PascalId: String(n.id),
        RoomName: roomName,
        RoomNumber: String(n.roomNumber ?? '').trim() || undefined,
        CeilingHeightM: ch,
        Color: typeof n.color === 'string' ? n.color : undefined,
        WallFinish: typeof n.wallFinish === 'string' ? n.wallFinish : undefined,
        FloorFinish: typeof n.floorFinish === 'string' ? n.floorFinish : undefined,
        CeilingFinish: typeof n.ceilingFinish === 'string' ? n.ceilingFinish : undefined,
      })
      storey.spaces.push(spId)
      stats.spaces++
    }
  }

  // 6. Roof Segments (IFCROOF supporting all 7 canonical roof types)
  const roofInfo = new Map<
    string,
    {
      ifcRoofId: number
      placementId: number
      width: number
      depth: number
      rise: number
      deckThick: number
      storey: StoreyRecord
    }
  >()
  for (const n of allNodes) {
    if (n.type !== 'roof-segment') continue
    if (!isFiniteVec3(n.position)) continue
    const storey = getStoreyForNode(n)
    const width = Math.max(0.2, num(n.width, 6))
    const depth = Math.max(0.2, num(n.depth, 4))
    const pitchDeg = Math.max(0, Math.min(75, num(n.pitch, 26.5)))
    const pitchRad = (pitchDeg * Math.PI) / 180
    const rotY = resolveYaw(n)
    const deckThick = Math.max(0.12, num(n.deckThickness, 0.22))
    const overhang = Math.max(0, num(n.overhang, 0.28))
    const wallHeight = Math.max(0, num(n.wallHeight, 0.15))
    const roofType = String(n.roofType ?? 'gable').toLowerCase()
    const baseIfc = toIfcPt(n.position)
    const cosR = Math.cos(rotY)
    const sinR = Math.sin(rotY)

    const roofPlace = w.placement(storey.placementId, baseIfc, [0, 0, 1], [cosR, sinR, 0])
    const roofKindMap: Record<string, string> = {
      flat: '.FLAT_ROOF.',
      shed: '.SHED_ROOF.',
      gable: '.GABLE_ROOF.',
      hip: '.HIP_ROOF.',
      dutch: '.HIPPED_GABLE_ROOF.',
      mansard: '.MANSARD_ROOF.',
      conical: '.DOME_ROOF.',
    }
    const roofKind = roofKindMap[roofType] ?? '.GABLE_ROOF.'

    let emittedRoofId: number
    if (roofType === 'flat') {
      const rep = w.extrudedBoxRep(bodyCtxId, width, depth, deckThick, [0, 0, 0])
      emittedRoofId = w.add(
        'IFCROOF',
        `${encodeStepString(deterministicIfcGuid(`roof:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${roofPlace},#${rep},${encodeStepString(n.id)},${roofKind}`,
      )
      storey.elements.push(emittedRoofId)
    } else if (roofType === 'gable') {
      const halfDepth = depth / 2
      const slopeLen = halfDepth / Math.max(0.2, Math.cos(pitchRad))
      const rise = halfDepth * Math.tan(pitchRad)
      emittedRoofId = w.add(
        'IFCROOF',
        `${encodeStepString(deterministicIfcGuid(`roof:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${roofPlace},$,${encodeStepString(n.id)},${roofKind}`,
      )
      storey.elements.push(emittedRoofId)

      // North slope (+Y in IFC) and South slope (-Y in IFC)
      const slopes: Array<{ tag: string; midY: number; axis: [number, number, number] }> = [
        { tag: 'N', midY: halfDepth / 2, axis: [0, Math.sin(pitchRad), Math.cos(pitchRad)] },
        { tag: 'S', midY: -halfDepth / 2, axis: [0, -Math.sin(pitchRad), Math.cos(pitchRad)] },
      ]
      const childSlabs: number[] = []
      for (const sl of slopes) {
        const slPlace = w.placement(roofPlace, [0, sl.midY, rise / 2], sl.axis, [1, 0, 0])
        const slRep = w.extrudedBoxRep(bodyCtxId, width, slopeLen, deckThick, [0, 0, 0])
        const slId = w.add(
          'IFCSLAB',
          `${encodeStepString(deterministicIfcGuid(`roofslab:${n.id}:${sl.tag}`))},#${ownerHistoryId},${encodeStepString(`${n.name ?? n.id} (${sl.tag} Slope)`)},$,$,#${slPlace},#${slRep},$,.ROOF.`,
        )
        childSlabs.push(slId)
      }
      w.add(
        'IFCRELAGGREGATES',
        `${encodeStepString(deterministicIfcGuid(`rel:roof:${n.id}`))},#${ownerHistoryId},$,$,#${emittedRoofId},(${childSlabs.map((id) => `#${id}`).join(',')})`,
      )

      // Enclose the two triangular gable ends (East & West local X faces) so the attic isn't open
      const gableInset = Math.min(overhang, width * 0.15)
      const gableSpan = Math.max(0.2, width - gableInset * 2)
      const gableWallT = Math.max(0.12, num(n.wallThickness, 0.14))
      if (rise > 0.05) {
        const triPoly: [number, number][] = [
          [-halfDepth, 0],
          [halfDepth, 0],
          [0, rise],
        ]
        for (const sideSign of [-1, 1] as const) {
          const gx = sideSign * (gableSpan / 2)
          const gPlace = w.placement(roofPlace, [gx - (sideSign > 0 ? gableWallT : 0), 0, 0], [1, 0, 0], [0, 1, 0])
          const gRep = w.extrudedPolygonRep(bodyCtxId, triPoly, gableWallT)
          if (gRep) {
            const gWallId = w.add(
              'IFCWALL',
              `${encodeStepString(deterministicIfcGuid(`gable:${n.id}:${sideSign}`))},#${ownerHistoryId},${encodeStepString(`${n.name ?? n.id} Gable End`)},$,$,#${gPlace},#${gRep},$,.STANDARD.`,
            )
            w.attachProperties(ownerHistoryId, gWallId, 'Pset_PascalMeta', `gable:${n.id}:${sideSign}`, {
              Generated: true,
              SourceRoofId: String(n.id),
            })
            storey.elements.push(gWallId)
          }
        }
      }
    } else if (roofType === 'hip' || roofType === 'dutch' || roofType === 'mansard' || roofType === 'conical') {
      // Closed hipped prism / pyramid B-Rep shell so Revit/BlenderBIM render a watertight 3D roof
      const hw = width / 2
      const hd = depth / 2
      const minorHalf = Math.min(hw, hd)
      const rise = Math.max(deckThick, minorHalf * Math.tan(pitchRad))
      let brepRep: number | null = null
      if (roofType === 'conical') {
        const segs = 12
        const verts: [number, number, number][] = []
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2
          verts.push([Math.cos(a) * hw, Math.sin(a) * hd, 0])
        }
        const apexIdx = verts.length
        verts.push([0, 0, rise])
        const faces: number[][] = [Array.from({ length: segs }, (_, i) => segs - 1 - i)]
        for (let i = 0; i < segs; i++) {
          faces.push([i, (i + 1) % segs, apexIdx])
        }
        brepRep = w.facetedBrepRep(bodyCtxId, verts, faces)
      } else {
        const ridgeHalfX = hw >= hd ? Math.max(0.05, hw - hd) : 0
        const ridgeHalfY = hd > hw ? Math.max(0.05, hd - hw) : 0
        if (ridgeHalfX > 0.05 || ridgeHalfY > 0.05) {
          const verts: [number, number, number][] = [
            [-hw, -hd, 0], // 0
            [hw, -hd, 0],  // 1
            [hw, hd, 0],   // 2
            [-hw, hd, 0],  // 3
            [-ridgeHalfX, -ridgeHalfY, rise], // 4
            [ridgeHalfX, ridgeHalfY, rise],   // 5
          ]
          const faces =
            ridgeHalfX > 0.05
              ? [
                  [3, 2, 1, 0], // bottom
                  [0, 1, 5, 4], // south slope
                  [2, 3, 4, 5], // north slope
                  [1, 2, 5],    // east hip
                  [3, 0, 4],    // west hip
                ]
              : [
                  [3, 2, 1, 0], // bottom
                  [1, 2, 5, 4], // east slope
                  [3, 0, 4, 5], // west slope
                  [0, 1, 4],    // south hip
                  [2, 3, 5],    // north hip
                ]
          brepRep = w.facetedBrepRep(bodyCtxId, verts, faces)
        } else {
          // Square hip pyramid
          const verts: [number, number, number][] = [
            [-hw, -hd, 0],
            [hw, -hd, 0],
            [hw, hd, 0],
            [-hw, hd, 0],
            [0, 0, rise],
          ]
          brepRep = w.facetedBrepRep(bodyCtxId, verts, [
            [3, 2, 1, 0],
            [0, 1, 4],
            [1, 2, 4],
            [2, 3, 4],
            [3, 0, 4],
          ])
        }
      }
      const rep = brepRep ?? w.extrudedBoxRep(bodyCtxId, width, depth, deckThick, [0, 0, 0])
      emittedRoofId = w.add(
        'IFCROOF',
        `${encodeStepString(deterministicIfcGuid(`roof:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${roofPlace},#${rep},${encodeStepString(n.id)},${roofKind}`,
      )
      storey.elements.push(emittedRoofId)
    } else {
      // Shed roof (single sloped plane)
      const slopeLen = depth / Math.max(0.2, Math.cos(pitchRad))
      const rise = depth * Math.tan(pitchRad)
      const slPlace = w.placement(roofPlace, [0, 0, rise / 2], [0, -Math.sin(pitchRad), Math.cos(pitchRad)], [1, 0, 0])
      const slRep = w.extrudedBoxRep(bodyCtxId, width, slopeLen, deckThick, [0, 0, 0])
      emittedRoofId = w.add(
        'IFCROOF',
        `${encodeStepString(deterministicIfcGuid(`roof:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${slPlace},#${slRep},${encodeStepString(n.id)},${roofKind}`,
      )
      storey.elements.push(emittedRoofId)
    }

    const segRise =
      roofType === 'flat'
        ? 0
        : roofType === 'shed'
          ? depth * Math.tan(pitchRad)
          : (Math.min(width, depth) / 2) * Math.tan(pitchRad)
    roofInfo.set(String(n.id), {
      ifcRoofId: emittedRoofId,
      placementId: roofPlace,
      width,
      depth,
      rise: segRise,
      deckThick,
      storey,
    })

    w.attachProperties(ownerHistoryId, emittedRoofId, 'Pset_PascalRoof', String(n.id), {
      PascalId: String(n.id),
      RoofType: roofType,
      WidthM: width,
      DepthM: depth,
      PitchDeg: pitchDeg,
      OverhangM: overhang,
      DeckThicknessM: deckThick,
      WallHeightM: wallHeight,
      RotationRad: rotY,
      BasePosXM: n.position[0],
      BasePosYM: n.position[1],
      BasePosZM: n.position[2],
    })
    stats.roofs++
  }

  // 6b. Roof-Hosted Features: Skylights (IFCWINDOW.SKYLIGHT), Chimneys (IFCCHIMNEY), Hatches/Chases/Vents
  for (const n of allNodes) {
    if (
      n.type !== 'skylight' &&
      n.type !== 'roof-skylight' &&
      n.type !== 'chimney' &&
      n.type !== 'roof-hatch' &&
      n.type !== 'roof-chase' &&
      n.type !== 'box-vent' &&
      n.type !== 'turbine-vent'
    ) {
      continue
    }
    const hostRoofId =
      typeof n.roofSegmentId === 'string' && n.roofSegmentId
        ? n.roofSegmentId
        : typeof n.parentId === 'string' && roofInfo.has(n.parentId)
          ? n.parentId
          : ''
    const hostRoof = hostRoofId ? roofInfo.get(hostRoofId) : undefined
    const storey = hostRoof ? hostRoof.storey : getStoreyForNode(n)
    const rawPos = isFiniteVec3(n.position) ? n.position : ([0, 0, 0] as [number, number, number])
    const localYaw = resolveYaw(n)
    const refDir: [number, number, number] = [Math.cos(localYaw), Math.sin(localYaw), 0]

    if (n.type === 'skylight' || n.type === 'roof-skylight') {
      const widthM = Math.max(0.2, num(n.width, 0.9))
      const depthM = Math.max(0.2, num(n.depth, num(n.height, 1.2)))
      const curbH = n.curb === false ? 0 : Math.max(0, num(n.curbHeight, 0.08))
      const frameD = Math.max(0.04, num(n.frameDepth, 0.08))
      const lanternH = String(n.skylightType ?? 'flat') === 'lantern' ? Math.max(0.15, num(n.lanternHeight, 0.45)) : 0
      const totalH = Math.max(0.08, curbH + frameD + lanternH)
      const localZ = hostRoof ? hostRoof.rise * 0.5 : Math.max(0, rawPos[1])
      const place = hostRoof
        ? w.placement(hostRoof.placementId, [rawPos[0], -rawPos[2], localZ], [0, 0, 1], refDir)
        : w.placement(storey.placementId, [rawPos[0], -rawPos[2], localZ], [0, 0, 1], refDir)
      const rep = w.extrudedBoxRep(bodyCtxId, widthM, depthM, totalH, [0, 0, 0])

      let openId: number | null = null
      if (hostRoof) {
        const openRep = w.extrudedBoxRep(bodyCtxId, widthM, depthM, hostRoof.deckThick + 0.3, [0, 0, -0.15])
        openId = w.add(
          'IFCOPENINGELEMENT',
          `${encodeStepString(deterministicIfcGuid(`skyopen:${n.id}`))},#${ownerHistoryId},${encodeStepString(`${n.name ?? n.id} Roof Opening`)},$,$,#${place},#${openRep},$,.OPENING.`,
        )
        w.add(
          'IFCRELVOIDSELEMENT',
          `${encodeStepString(deterministicIfcGuid(`skyvoid:${n.id}`))},#${ownerHistoryId},$,$,#${hostRoof.ifcRoofId},#${openId}`,
        )
      }

      const skyPlace = openId !== null ? w.placement(place, [0, 0, 0], [0, 0, 1], [1, 0, 0]) : place
      const skyId = w.add(
        'IFCWINDOW',
        `${encodeStepString(deterministicIfcGuid(`skylight:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,${encodeStepString(String(n.skylightType ?? 'flat'))},#${skyPlace},#${rep},${encodeStepString(n.id)},${fmtNum(depthM)},${fmtNum(widthM)},.SKYLIGHT.,.NOTDEFINED.,$`,
      )
      if (openId !== null) {
        w.add(
          'IFCRELFILLSELEMENT',
          `${encodeStepString(deterministicIfcGuid(`skyfill:${n.id}`))},#${ownerHistoryId},$,$,#${openId},#${skyId}`,
        )
      }
      storey.elements.push(skyId)
      w.attachProperties(ownerHistoryId, skyId, 'Pset_PascalSkylight', String(n.id), {
        PascalId: String(n.id),
        RoofSegmentId: hostRoofId || undefined,
        SkylightType: typeof n.skylightType === 'string' ? n.skylightType : 'flat',
        WidthM: widthM,
        DepthM: depthM,
        CurbHeightM: curbH,
        FrameDepthM: frameD,
        LanternHeightM: lanternH,
        LocalPosXM: rawPos[0],
        LocalPosZM: rawPos[2],
        RotationRad: localYaw,
      })
      stats.skylights++
    } else if (n.type === 'chimney') {
      const widthM = Math.max(0.25, num(n.width, 0.65))
      const depthM = Math.max(0.25, num(n.depth, 0.65))
      const aboveRidge = Math.max(0.3, num(n.heightAboveRidge, 0.75))
      const totalH = (hostRoof ? hostRoof.rise : 1.0) + aboveRidge
      const place = hostRoof
        ? w.placement(hostRoof.placementId, [rawPos[0], -rawPos[2], 0], [0, 0, 1], refDir)
        : w.placement(storey.placementId, [rawPos[0], -rawPos[2], Math.max(0, rawPos[1])], [0, 0, 1], refDir)
      const rep = w.extrudedBoxRep(bodyCtxId, widthM, depthM, totalH, [0, 0, 0])
      const chId = w.add(
        'IFCCHIMNEY',
        `${encodeStepString(deterministicIfcGuid(`chimney:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.NOTDEFINED.`,
      )
      storey.elements.push(chId)
      w.attachProperties(ownerHistoryId, chId, 'Pset_PascalChimney', String(n.id), {
        PascalId: String(n.id),
        RoofSegmentId: hostRoofId || undefined,
        WidthM: widthM,
        DepthM: depthM,
        HeightAboveRidgeM: aboveRidge,
        BodyShape: n.bodyShape === 'round' ? 'round' : 'square',
        FlueCount: Math.max(0, Math.round(num(n.flueCount, 1))),
        Cap: n.cap !== false,
        LocalPosXM: rawPos[0],
        LocalPosZM: rawPos[2],
        RotationRad: localYaw,
      })
      stats.chimneys++
    } else {
      const widthM = Math.max(0.2, num(n.width, n.type === 'box-vent' || n.type === 'turbine-vent' ? 0.4 : 0.9))
      const depthM = Math.max(0.2, num(n.depth, n.type === 'box-vent' || n.type === 'turbine-vent' ? 0.4 : 0.9))
      const heightM = Math.max(0.1, num(n.height, n.type === 'box-vent' || n.type === 'turbine-vent' ? 0.18 : 0.45))
      const localZ = hostRoof ? hostRoof.rise * 0.5 : Math.max(0, rawPos[1])
      const place = hostRoof
        ? w.placement(hostRoof.placementId, [rawPos[0], -rawPos[2], localZ], [0, 0, 1], refDir)
        : w.placement(storey.placementId, [rawPos[0], -rawPos[2], localZ], [0, 0, 1], refDir)
      const rep = w.extrudedBoxRep(bodyCtxId, widthM, depthM, heightM, [0, 0, 0])
      const proxyId = w.add(
        'IFCBUILDINGELEMENTPROXY',
        `${encodeStepString(deterministicIfcGuid(`rooffeature:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,${encodeStepString(String(n.type))},#${place},#${rep},${encodeStepString(n.id)},.USERDEFINED.`,
      )
      storey.elements.push(proxyId)
      w.attachProperties(ownerHistoryId, proxyId, 'Pset_PascalRoofFeature', String(n.id), {
        PascalId: String(n.id),
        NodeType: String(n.type),
        RoofSegmentId: hostRoofId || undefined,
        WidthM: widthM,
        DepthM: depthM,
        HeightM: heightM,
        Style: typeof n.style === 'string' ? n.style : undefined,
        LocalPosXM: rawPos[0],
        LocalPosZM: rawPos[2],
        RotationRad: localYaw,
      })
      stats.roofFeatures++
    }
  }

  // 7. Stairs (IFCSTAIR) & Fences (IFCRAILING)
  for (const n of allNodes) {
    if (n.type === 'stair') {
      if (!isFiniteVec3(n.position)) continue
      const storey = getStoreyForNode(n)
      const width = Math.max(0.5, num(n.width, 1.2))
      const totalRise = Math.max(0.2, num(n.totalRise, 0.6))
      const steps = Math.max(1, Math.round(num(n.stepCount, 3)))
      const rotY = resolveYaw(n)
      const runLen = steps * 0.28
      const place = w.placement(storey.placementId, toIfcPt(n.position), [0, 0, 1], [Math.cos(rotY), Math.sin(rotY), 0])
      const rep = w.extrudedBoxRep(bodyCtxId, width, runLen, totalRise, [0, runLen / 2, 0])
      const stairId = w.add(
        'IFCSTAIR',
        `${encodeStepString(deterministicIfcGuid(`stair:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.STRAIGHT_RUN_STAIR.`,
      )
      w.attachProperties(ownerHistoryId, stairId, 'Pset_PascalStair', String(n.id), {
        PascalId: String(n.id),
        WidthM: width,
        TotalRiseM: totalRise,
        StepCount: steps,
        StairType: typeof n.stairType === 'string' ? n.stairType : 'straight',
        RailingMode: typeof n.railingMode === 'string' ? n.railingMode : undefined,
        RotationRad: rotY,
      })
      storey.elements.push(stairId)
      stats.stairs++
    } else if (n.type === 'fence') {
      if (!isFiniteVec2(n.start) || !isFiniteVec2(n.end)) continue
      const p1 = toIfc2D(n.start)
      const p2 = toIfc2D(n.end)
      const dx = p2[0] - p1[0]
      const dy = p2[1] - p1[1]
      const len = Math.hypot(dx, dy)
      if (len < 0.05) continue
      const storey = getStoreyForNode(n)
      const h = Math.max(0.2, num(n.height, 1.8))
      const t = Math.max(0.04, num(n.thickness, 0.05))
      const siteGradeZ = getSiteGradeZ(storey)
      const baseZ = storey.elevation <= 0.5 && siteGradeZ < -0.05 ? siteGradeZ : 0
      const place = w.placement(storey.placementId, [p1[0], p1[1], baseZ], [0, 0, 1], [dx / len, dy / len, 0])
      const rep = w.extrudedBoxRep(bodyCtxId, len, t, h, [len / 2, 0, 0])
      const railId = w.add(
        'IFCRAILING',
        `${encodeStepString(deterministicIfcGuid(`fence:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.BALUSTRADE.`,
      )
      w.attachProperties(ownerHistoryId, railId, 'Pset_PascalFence', String(n.id), {
        PascalId: String(n.id),
        LengthM: len,
        HeightM: h,
        ThicknessM: t,
      })
      storey.elements.push(railId)
      stats.fences++
    }
  }

  // 8. Structural Beams & Columns (IFCBEAM / IFCCOLUMN)
  if (includeStructural) {
    for (const n of allNodes) {
      if (n.type === 'structural:beam') {
        if (!isFiniteVec2(n.start) || !isFiniteVec2(n.end)) continue
        const p1 = toIfc2D(n.start)
        const p2 = toIfc2D(n.end)
        const dx = p2[0] - p1[0]
        const dy = p2[1] - p1[1]
        const len = Math.hypot(dx, dy)
        if (len < 0.02) continue
        const storey = getStoreyForNode(n)
        const elev = num(n.elevationY, 2.4)
        const widthIn = num(n.widthIn, 3.5)
        const depthIn = num(n.depthIn, 9.25)
        const widthM = Math.max(0.038, widthIn * INCH_TO_M)
        const depthM = Math.max(0.089, depthIn * INCH_TO_M)
        const ux = dx / len
        const uy = dy / len
        // Extrude horizontally along the beam's span axis (local Z = [ux, uy, 0], local X = [-uy, ux, 0], local Y = [0, 0, +1] upright)
        const place = w.placement(
          storey.placementId,
          [p1[0], p1[1], elev + depthM / 2],
          [ux, uy, 0],
          [-uy, ux, 0],
        )
        const rep = w.extrudedBoxRep(bodyCtxId, widthM, depthM, len, [0, 0, 0])
        const beamId = w.add(
          'IFCBEAM',
          `${encodeStepString(deterministicIfcGuid(`beam:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.BEAM.`,
        )
        storey.elements.push(beamId)
        w.attachProperties(ownerHistoryId, beamId, 'Pset_PascalStructural', String(n.id), {
          PascalId: String(n.id),
          Designation: String(n.designation ?? ''),
          Role: String(n.role ?? ''),
          Species: String(n.species ?? ''),
          WidthIn: widthIn,
          DepthIn: depthIn,
          ElevationYM: elev,
        })
        stats.structuralMembers++
      } else if (n.type === 'structural:column') {
        if (!isFiniteVec3(n.position)) continue
        const storey = getStoreyForNode(n)
        const rawBottomY = n.position[1]
        const rawHeightM = Math.max(0.15, num(n.heightM, 2.5))
        const rawTopY = rawBottomY + rawHeightM
        const siteGradeZ = getSiteGradeZ(storey)
        // Clamp crawlspace pier posts cleanly to grade footing depth when no basement storey exists in this building
        const minFootingY = siteGradeZ < -0.05 ? siteGradeZ - 0.15 : rawBottomY
        const hasBasement = [...storeyMap.values()].some(
          (s) => s.buildingKey === storey.buildingKey && s.elevation < -0.5,
        )
        const clampedBottomY = !hasBasement && rawBottomY < minFootingY ? minFootingY : rawBottomY
        const heightM = Math.max(0.15, rawTopY - clampedBottomY)
        const widthIn = num(n.widthIn, 5.5)
        const depthIn = num(n.depthIn, 5.5)
        const widthM = Math.max(0.089, widthIn * INCH_TO_M)
        const depthM = Math.max(0.089, depthIn * INCH_TO_M)
        const place = w.placement(storey.placementId, toIfcPt([n.position[0], clampedBottomY, n.position[2]]))
        const rep = w.extrudedBoxRep(bodyCtxId, widthM, depthM, heightM, [0, 0, 0])
        const colId = w.add(
          'IFCCOLUMN',
          `${encodeStepString(deterministicIfcGuid(`col:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.COLUMN.`,
        )
        storey.elements.push(colId)
        w.attachProperties(ownerHistoryId, colId, 'Pset_PascalStructural', String(n.id), {
          PascalId: String(n.id),
          Designation: String(n.designation ?? ''),
          AxialLoadLbs: num(n.axialLoadLbs, 0),
          WidthIn: widthIn,
          DepthIn: depthIn,
          HeightM: rawHeightM,
          RawBottomYM: rawBottomY,
        })
        stats.structuralMembers++
      }
    }
  }

  // 9. MEP Linear Runs (Pipes, Ducts, Conduits) + Equipment / Panels / Fixtures / Terminals
  const sharedTypeBuckets = new Map<
    string,
    {
      ifcTypeEntity: string
      typeName: string
      predefinedType: string
      isFurniture: boolean
      manufacturer?: string
      modelLabel?: string
      voltage?: number
      members: number[]
    }
  >()
  const registerSharedType = (
    key: string,
    ifcTypeEntity: string,
    typeName: string,
    predefinedType: string,
    elementId: number,
    opts?: { isFurniture?: boolean; manufacturer?: string; modelLabel?: string; voltage?: number },
  ): void => {
    let bucket = sharedTypeBuckets.get(key)
    if (!bucket) {
      bucket = {
        ifcTypeEntity,
        typeName,
        predefinedType,
        isFurniture: Boolean(opts?.isFurniture),
        manufacturer: opts?.manufacturer,
        modelLabel: opts?.modelLabel,
        voltage: opts?.voltage,
        members: [],
      }
      sharedTypeBuckets.set(key, bucket)
    } else {
      if (bucket.manufacturer !== opts?.manufacturer) bucket.manufacturer = undefined
      if (bucket.modelLabel !== opts?.modelLabel) bucket.modelLabel = undefined
      if (bucket.voltage !== opts?.voltage) bucket.voltage = undefined
    }
    bucket.members.push(elementId)
  }

  if (includeMep) {
    type DistributionSystemSpec = {
      key: string
      name: string
      predefinedType: string
      members: number[]
    }
    const distSystems = new Map<string, DistributionSystemSpec>()
    const assignToDistSystem = (key: string, name: string, predefinedType: string, elementId: number): void => {
      let sys = distSystems.get(key)
      if (!sys) {
        sys = { key, name, predefinedType, members: [] }
        distSystems.set(key, sys)
      }
      sys.members.push(elementId)
    }

    const materialBuckets = new Map<string, number[]>()
    const assignMaterial = (materialName: string, elementId: number): void => {
      let list = materialBuckets.get(materialName)
      if (!list) {
        list = []
        materialBuckets.set(materialName, list)
      }
      list.push(elementId)
    }

    const resolvePipeMaterialName = (raw: unknown, systemStr: string): string => {
      const m = String(raw ?? '').toLowerCase().trim()
      if (m.includes('pex')) return 'PEX'
      if (m.includes('cpvc')) return 'CPVC'
      if (m.includes('pvc')) return 'PVC'
      if (m.includes('abs')) return 'ABS'
      if (m.includes('copper')) return 'Copper'
      if (m.includes('cast')) return 'Cast Iron'
      if (m.includes('black')) return 'Black Steel'
      if (m.includes('galv')) return 'Galvanized'
      if (m.includes('csst')) return 'CSST'
      if (m.includes('steel')) return 'Steel'
      if (systemStr.includes('gas')) return 'Black Steel'
      if (systemStr.includes('refriger') || systemStr.includes('lineset')) return 'Copper'
      if (systemStr.includes('condensate') || systemStr.includes('drain') || systemStr.includes('dwv') || systemStr.includes('vent')) return 'PVC'
      return 'PEX'
    }

    const resolvePipeSystemSpec = (raw: unknown): { key: string; name: string; predefinedType: string } => {
      const s = String(raw ?? '').toLowerCase().trim()
      if (s.includes('hot')) return { key: 'pipe:dhw', name: 'Domestic Hot Water', predefinedType: '.DOMESTICHOTWATER.' }
      if (s.includes('cold')) return { key: 'pipe:dcw', name: 'Domestic Cold Water', predefinedType: '.DOMESTICCOLDWATER.' }
      if (s.includes('vent')) return { key: 'pipe:vent', name: 'Sanitary Vent', predefinedType: '.VENT.' }
      if (s.includes('gas')) return { key: 'pipe:gas', name: 'Fuel Gas', predefinedType: '.GAS.' }
      if (s.includes('refriger') || s.includes('lineset')) return { key: 'pipe:refrig', name: 'HVAC Refrigeration', predefinedType: '.REFRIGERATION.' }
      if (s.includes('condensate') || s.includes('drain') || s.includes('dwv') || s.includes('sewer') || s.includes('waste')) {
        return { key: 'pipe:waste', name: 'Sanitary Wastewater', predefinedType: '.WASTEWATER.' }
      }
      return { key: 'pipe:dcw', name: 'Domestic Cold Water', predefinedType: '.DOMESTICCOLDWATER.' }
    }

    const resolveDuctSystemSpec = (raw: unknown, nameStr: string): { key: string; name: string; predefinedType: string } => {
      const s = `${String(raw ?? '')} ${nameStr}`.toLowerCase()
      if (s.includes('exhaust') || s.includes('dryer')) return { key: 'duct:exhaust', name: 'HVAC Exhaust Air', predefinedType: '.EXHAUST.' }
      if (s.includes('fresh') || s.includes('erv') || s.includes('hrv') || s.includes('outdoor') || s.includes('ventil')) {
        return { key: 'duct:ventilation', name: 'HVAC Ventilation', predefinedType: '.VENTILATION.' }
      }
      if (s.includes('return')) return { key: 'duct:return', name: 'HVAC Return Air', predefinedType: '.AIRCONDITIONING.' }
      return { key: 'duct:supply', name: 'HVAC Supply Air', predefinedType: '.AIRCONDITIONING.' }
    }

    type PortEndpoint = {
      portId: number
      worldPt: [number, number, number]
      systemKey: string
      connected: boolean
    }
    const openPorts: PortEndpoint[] = []
    const connectedPairs = new Set<string>()
    const connectPorts = (aId: number, bId: number, seed: string): void => {
      const pairKey = aId < bId ? `${aId}:${bId}` : `${bId}:${aId}`
      if (connectedPairs.has(pairKey)) return
      connectedPairs.add(pairKey)
      w.add(
        'IFCRELCONNECTSPORTS',
        `${encodeStepString(deterministicIfcGuid(`rel:port:${seed}`))},#${ownerHistoryId},$,$,#${aId},#${bId},$`,
      )
    }

    const emitLinearRun = (
      n: AnyNode,
      ifcEntity: 'IFCPIPESEGMENT' | 'IFCDUCTSEGMENT' | 'IFCCABLECARRIERSEGMENT',
      predefinedType: string,
      profileKind: 'round' | 'rect',
      sizeA: number,
      sizeB: number,
      psetName: string,
      props: Record<string, string | number | boolean | undefined>,
      extra?: {
        systemSpec?: { key: string; name: string; predefinedType: string }
        materialName?: string
        nominalDiameterM?: number
      },
    ): number => {
      const pathPts = Array.isArray(n.path) ? n.path.filter(isFiniteVec3) : []
      if (pathPts.length < 2) return 0
      const storey = getStoreyForNode(n)
      let segCount = 0
      let prevEndPort: PortEndpoint | null = null
      const portDomain = ifcEntity === 'IFCPIPESEGMENT' ? '.PIPE.' : ifcEntity === 'IFCDUCTSEGMENT' ? '.DUCT.' : '.CABLE.'
      const portPset =
        ifcEntity === 'IFCPIPESEGMENT'
          ? 'Pset_DistributionPortTypePipe'
          : ifcEntity === 'IFCDUCTSEGMENT'
            ? 'Pset_DistributionPortTypeDuct'
            : 'Pset_DistributionPortTypeCable'
      for (let i = 1; i < pathPts.length; i++) {
        const a = toIfcPt(pathPts[i - 1]!)
        const b = toIfcPt(pathPts[i]!)
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const dz = b[2] - a[2]
        const len = Math.hypot(dx, dy, dz)
        if (len < 0.005) continue
        const axis = normalize3([dx, dy, dz])
        const refDir = refDirForAxis(axis)
        const place = w.placement(storey.placementId, a, axis, refDir)
        const rep =
          profileKind === 'rect'
            ? w.extrudedBoxRep(bodyCtxId, sizeA, sizeB, len, [0, 0, 0])
            : w.extrudedCylinderRep(bodyCtxId, sizeA / 2, len)
        const segSeed = `${n.id}:seg:${i}`
        const segId = w.add(
          ifcEntity,
          `${encodeStepString(deterministicIfcGuid(segSeed))},#${ownerHistoryId},${encodeStepString(`${n.name ?? n.id} #${i}`)},$,$,#${place},#${rep},${encodeStepString(n.id)},${predefinedType}`,
        )
        storey.elements.push(segId)
        if (extra?.systemSpec) {
          assignToDistSystem(extra.systemSpec.key, extra.systemSpec.name, extra.systemSpec.predefinedType, segId)
        }
        if (extra?.materialName) {
          assignMaterial(extra.materialName, segId)
        }
        if (ifcEntity === 'IFCPIPESEGMENT' && extra?.nominalDiameterM && extra.nominalDiameterM > 0) {
          w.attachTypedProperties(ownerHistoryId, segId, 'Pset_PipeSegmentTypeCommon', segSeed, [
            { name: 'NominalDiameter', ifcType: 'IFCPOSITIVELENGTHMEASURE', value: extra.nominalDiameterM },
          ])
        }
        if (ifcEntity === 'IFCPIPESEGMENT' || ifcEntity === 'IFCDUCTSEGMENT') {
          const p0Place = w.placement(place, [0, 0, 0], [0, 0, -1], [1, 0, 0])
          const p1Place = w.placement(place, [0, 0, len], [0, 0, 1], [1, 0, 0])
          const sysEnum = extra?.systemSpec?.predefinedType ?? '$'
          const p0Id = w.add(
            'IFCDISTRIBUTIONPORT',
            `${encodeStepString(deterministicIfcGuid(`${segSeed}:p0`))},#${ownerHistoryId},'Start',$,$,#${p0Place},$,.SINK.,${portDomain},${sysEnum}`,
          )
          const p1Id = w.add(
            'IFCDISTRIBUTIONPORT',
            `${encodeStepString(deterministicIfcGuid(`${segSeed}:p1`))},#${ownerHistoryId},'End',$,$,#${p1Place},$,.SOURCE.,${portDomain},${sysEnum}`,
          )
          w.add(
            'IFCRELNESTS',
            `${encodeStepString(deterministicIfcGuid(`${segSeed}:ports`))},#${ownerHistoryId},$,$,#${segId},(#${p0Id},#${p1Id})`,
          )
          const portEntries =
            ifcEntity === 'IFCPIPESEGMENT'
              ? [{ name: 'NominalDiameter', ifcType: 'IFCPOSITIVELENGTHMEASURE', value: extra?.nominalDiameterM ?? sizeA }]
              : profileKind === 'rect'
                ? [
                    { name: 'NominalWidth', ifcType: 'IFCPOSITIVELENGTHMEASURE', value: sizeA },
                    { name: 'NominalHeight', ifcType: 'IFCPOSITIVELENGTHMEASURE', value: sizeB },
                  ]
                : [{ name: 'NominalDiameter', ifcType: 'IFCPOSITIVELENGTHMEASURE', value: sizeA }]
          w.attachTypedProperties(ownerHistoryId, p0Id, portPset, `${segSeed}:p0`, portEntries)
          w.attachTypedProperties(ownerHistoryId, p1Id, portPset, `${segSeed}:p1`, portEntries)
          const worldA: [number, number, number] = [a[0], a[1], a[2] + storey.elevation]
          const worldB: [number, number, number] = [b[0], b[1], b[2] + storey.elevation]
          const sysKey = extra?.systemSpec?.key ?? ifcEntity
          if (prevEndPort !== null) {
            connectPorts(prevEndPort.portId, p0Id, `${segSeed}:chain`)
            prevEndPort.connected = true
            openPorts.push({ portId: p0Id, worldPt: worldA, systemKey: sysKey, connected: true })
          } else {
            openPorts.push({ portId: p0Id, worldPt: worldA, systemKey: sysKey, connected: false })
          }
          const endPort: PortEndpoint = {
            portId: p1Id,
            worldPt: worldB,
            systemKey: sysKey,
            connected: false,
          }
          openPorts.push(endPort)
          prevEndPort = endPort
        }
        if (segCount === 0) {
          w.attachProperties(ownerHistoryId, segId, psetName, segSeed, {
            ...props,
            RunName: String(n.name ?? n.id),
            SegmentIndex: i,
          })
        } else {
          w.attachProperties(ownerHistoryId, segId, psetName, segSeed, {
            PascalId: String(n.id),
            SegmentIndex: i,
          })
        }
        segCount++
      }
      return segCount
    }

    const panelIfcIds = new Map<string, number>()
    let primaryPanelIfcId: number | null = null
    const circuitDevices = new Map<
      string,
      { panelId: string | null; circuitNumber: number; members: number[] }
    >()

    for (const n of allNodes) {
      if (n.type === 'plumbing:pipe-run') {
        const sysStr = String(n.system ?? '').toLowerCase()
        const diaM = parseNominalInchesToM(n.nominalSize, 0.0508)
        if (sysStr.includes('dryer')) {
          stats.ducts += emitLinearRun(
            n,
            'IFCDUCTSEGMENT',
            '.RIGIDSEGMENT.',
            'round',
            diaM,
            diaM,
            'Pset_PascalPlumbing',
            {
              PascalId: String(n.id),
              NodeType: String(n.type),
              System: String(n.system ?? ''),
              Material: String(n.material ?? ''),
              NominalSize: String(n.nominalSize ?? ''),
            },
            { systemSpec: resolveDuctSystemSpec('exhaust', String(n.name ?? 'Dryer Exhaust')) },
          )
        } else {
          stats.pipes += emitLinearRun(
            n,
            'IFCPIPESEGMENT',
            '.RIGIDSEGMENT.',
            'round',
            diaM,
            diaM,
            'Pset_PascalPlumbing',
            {
              PascalId: String(n.id),
              NodeType: String(n.type),
              System: String(n.system ?? ''),
              Material: String(n.material ?? ''),
              NominalSize: String(n.nominalSize ?? ''),
              SlopeInPerFt: num(n.slopeInPerFt, 0),
            },
            {
              systemSpec: resolvePipeSystemSpec(n.system),
              materialName: resolvePipeMaterialName(n.material, sysStr),
              nominalDiameterM: diaM,
            },
          )
        }
      } else if (n.type === 'hvac:duct-run') {
        const sysStr = String(n.system ?? '').toLowerCase()
        const isRefrig = sysStr.includes('refriger') || sysStr.includes('lineset')
        const isCondensate = sysStr.includes('condensate')
        if (isRefrig || isCondensate) {
          const diaM = parseNominalInchesToM(n.nominalSize ?? (typeof n.diameter === 'number' ? `${n.diameter}"` : '3/4"'), 0.01905)
          stats.pipes += emitLinearRun(
            n,
            'IFCPIPESEGMENT',
            '.RIGIDSEGMENT.',
            'round',
            diaM,
            diaM,
            'Pset_PascalHvac',
            {
              PascalId: String(n.id),
              NodeType: String(n.type),
              System: String(n.system ?? ''),
              DiameterIn: Math.round((diaM / INCH_TO_M) * 1e4) / 1e4,
            },
            {
              systemSpec: isRefrig
                ? { key: 'pipe:refrig', name: 'HVAC Refrigeration', predefinedType: '.REFRIGERATION.' }
                : { key: 'pipe:waste', name: 'HVAC Condensate Drain', predefinedType: '.WASTEWATER.' },
              materialName: isRefrig ? 'Copper' : 'PVC',
              nominalDiameterM: diaM,
            },
          )
        } else {
          const isRect = String(n.shape ?? '').toLowerCase() === 'rectangular'
          const widthIn = num(n.width, 8)
          const heightIn = num(n.height, 8)
          const diameterIn = num(n.diameter, 8)
          const wM = Math.max(0.05, widthIn * INCH_TO_M)
          const hM = Math.max(0.05, heightIn * INCH_TO_M)
          const dM = Math.max(0.03, diameterIn * INCH_TO_M)
          stats.ducts += emitLinearRun(
            n,
            'IFCDUCTSEGMENT',
            '.RIGIDSEGMENT.',
            isRect ? 'rect' : 'round',
            isRect ? wM : dM,
            isRect ? hM : dM,
            'Pset_PascalHvac',
            {
              PascalId: String(n.id),
              System: String(n.system ?? ''),
              Shape: String(n.shape ?? ''),
              WidthIn: isRect ? widthIn : undefined,
              HeightIn: isRect ? heightIn : undefined,
              DiameterIn: !isRect ? diameterIn : undefined,
              AirflowCfm: num(n.airflowCfm, 0),
              InsulationR: num(n.insulationR, 0),
            },
            { systemSpec: resolveDuctSystemSpec(n.system, String(n.name ?? '')) },
          )
        }
      } else if (n.type === 'electrical:conduit-run') {
        const diaM = parseNominalInchesToM(n.tradeSize, 0.019)
        stats.conduits += emitLinearRun(
          n,
          'IFCCABLECARRIERSEGMENT',
          '.CONDUITSEGMENT.',
          'round',
          diaM,
          diaM,
          'Pset_PascalElectrical',
          {
            PascalId: String(n.id),
            CircuitNumber: num(n.circuitNumber, 0),
            RacewayType: String(n.racewayType ?? ''),
            TradeSize: String(n.tradeSize ?? ''),
            WireGauge: String(n.wireGauge ?? ''),
            Voltage: num(n.voltage, 120),
            LoadAmps: num(n.loadAmps, 0),
          },
        )
      } else if (n.type === 'electrical:panel') {
        if (!isFiniteVec3(n.position)) continue
        const storey = getStoreyForNode(n)
        const rotY = resolveYaw(n)
        const wM = Math.max(0.1, num(n.width, 0.38))
        const dM = Math.max(0.05, num(n.depth, 0.14))
        const hM = Math.max(0.2, num(n.height, 0.92))
        const place = w.placement(
          storey.placementId,
          toIfcPt([n.position[0], n.position[1] - hM / 2, n.position[2]]),
          [0, 0, 1],
          [Math.cos(rotY), Math.sin(rotY), 0],
        )
        const rep = w.extrudedBoxRep(bodyCtxId, wM, dM, hM, [0, 0, 0])
        const panelId = w.add(
          'IFCELECTRICDISTRIBUTIONBOARD',
          `${encodeStepString(deterministicIfcGuid(`panel:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},.DISTRIBUTIONBOARD.`,
        )
        storey.elements.push(panelId)
        panelIfcIds.set(String(n.id), panelId)
        if (primaryPanelIfcId === null) primaryPanelIfcId = panelId
        w.attachProperties(ownerHistoryId, panelId, 'Pset_PascalElectricalPanel', String(n.id), {
          PascalId: String(n.id),
          BusRatingAmps: num(n.busRatingAmps, 200),
          MainBreakerAmps: num(n.mainBreakerAmps, 200),
          Spaces: num(n.spaces, 40),
          NemaRating: String(n.nemaRating ?? ''),
          VoltageSystem: String(n.voltageSystem ?? ''),
          WidthM: wM,
          DepthM: dM,
          HeightM: hM,
          RotationRad: rotY,
        })
        w.attachTypedProperties(ownerHistoryId, panelId, 'Pset_ElectricalDeviceCommon', `panel:${n.id}`, [
          { name: 'RatedVoltage', ifcType: 'IFCELECTRICVOLTAGEMEASURE', value: 240 },
        ])
        stats.equipmentAndFixtures++
      } else if (
        n.type === 'electrical:device' ||
        n.type === 'hvac:equipment' ||
        n.type === 'hvac:plenum' ||
        n.type === 'hvac:terminal' ||
        n.type === 'plumbing:fixture' ||
        n.type === 'plumbing:equipment'
      ) {
        if (!isFiniteVec3(n.position)) continue
        const storey = getStoreyForNode(n)
        const rotY = resolveYaw(n)
        let ifcType = 'IFCBUILDINGELEMENTPROXY'
        let ifcTypeEntity = ''
        let typeFamilyKey = ''
        let typeLabel = ''
        let predefined = '.NOTDEFINED.'
        let sx = 0.25
        let sy = 0.25
        let sz = 0.25
        let ratedVoltage: number | undefined
        if (n.type === 'electrical:device') {
          const kind = String(n.deviceKind ?? 'receptacle').toLowerCase()
          ifcType = kind.includes('light') || kind.includes('recessed') ? 'IFCLIGHTFIXTURE' : kind.includes('switch') ? 'IFCSWITCHINGDEVICE' : 'IFCOUTLET'
          ifcTypeEntity = `${ifcType}TYPE`
          typeFamilyKey = `${ifcTypeEntity}:${kind}`
          typeLabel = `Electrical ${kind}`
          ratedVoltage = typeof n.voltage === 'number' && Number.isFinite(n.voltage) && n.voltage > 0 ? n.voltage : kind.includes('240') ? 240 : 120
          sx = 0.08
          sy = 0.06
          sz = 0.12
        } else if (n.type === 'hvac:equipment') {
          ifcType = 'IFCUNITARYEQUIPMENT'
          ifcTypeEntity = 'IFCUNITARYEQUIPMENTTYPE'
          const eqk = String(n.equipmentKind ?? 'hvac-unit').toLowerCase()
          typeFamilyKey = `${ifcTypeEntity}:${eqk}`
          typeLabel = `HVAC ${eqk}`
          sx = 0.65
          sy = 0.55
          sz = Math.max(0.2, num(n.heightM, 0.55))
        } else if (n.type === 'hvac:plenum') {
          ifcType = 'IFCDUCTFITTING'
          predefined = '.JUNCTION.'
          sx = Math.max(0.2, num(n.widthIn, 18) * INCH_TO_M)
          sy = Math.max(0.2, num(n.depthIn, 18) * INCH_TO_M)
          sz = Math.max(0.2, num(n.heightIn, 14) * INCH_TO_M)
        } else if (n.type === 'hvac:terminal') {
          ifcType = 'IFCAIRTERMINAL'
          ifcTypeEntity = 'IFCAIRTERMINALTYPE'
          predefined = '.REGISTER.'
          const tk = String(n.terminalType ?? 'register').toLowerCase()
          typeFamilyKey = `${ifcTypeEntity}:${tk}`
          typeLabel = `Air Terminal ${tk}`
          sx = 0.3
          sy = 0.2
          sz = 0.06
        } else if (n.type === 'plumbing:fixture') {
          ifcType = 'IFCSANITARYTERMINAL'
          ifcTypeEntity = 'IFCSANITARYTERMINALTYPE'
          const fk = String(n.fixtureType ?? 'fixture').toLowerCase()
          typeFamilyKey = `${ifcTypeEntity}:${fk}`
          typeLabel = `Plumbing ${fk}`
          sx = 0.55
          sy = 0.45
          sz = 0.4
        } else if (n.type === 'plumbing:equipment') {
          const eqKind = `${String(n.equipmentKind ?? '')} ${String(n.name ?? '')}`.toLowerCase()
          if (eqKind.includes('shutoff') || eqKind.includes('prv') || eqKind.includes('valve')) {
            ifcType = 'IFCVALVE'
            predefined = eqKind.includes('prv') ? '.PRESSUREREDUCING.' : '.ISOLATING.'
            sx = 0.22
            sy = 0.16
            sz = 0.22
          } else if (eqKind.includes('water-heater') || eqKind.includes('water heater') || eqKind.includes('boiler')) {
            ifcType = 'IFCBOILER'
            predefined = '.WATER.'
            sx = 0.45
            sy = 0.3
            sz = 0.68
          } else if (eqKind.includes('expansion') || eqKind.includes('tank')) {
            ifcType = 'IFCTANK'
            predefined = eqKind.includes('expansion') ? '.EXPANSION.' : '.STORAGE.'
            sx = 0.3
            sy = 0.3
            sz = 0.42
          } else if (eqKind.includes('meter')) {
            ifcType = 'IFCFLOWMETER'
            predefined = eqKind.includes('gas') ? '.GASMETER.' : '.WATERMETER.'
            sx = 0.32
            sy = 0.22
            sz = 0.34
          } else {
            ifcType = 'IFCFLOWTREATMENTDEVICE'
            predefined = '.NOTDEFINED.'
            sx = 0.4
            sy = 0.28
            sz = 0.45
          }
        }
        const place = w.placement(storey.placementId, toIfcPt(n.position), [0, 0, 1], [Math.cos(rotY), Math.sin(rotY), 0])
        const rep = w.extrudedBoxRep(bodyCtxId, sx, sy, sz, [0, 0, 0])
        const eqArgs =
          ifcType === 'IFCFLOWTREATMENTDEVICE'
            ? `${encodeStepString(deterministicIfcGuid(`mep:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)}`
            : `${encodeStepString(deterministicIfcGuid(`mep:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.id)},${predefined}`
        const eqId = w.add(ifcType, eqArgs)
        storey.elements.push(eqId)
        if (ifcTypeEntity && typeFamilyKey) {
          const mfrStr = typeof n.manufacturer === 'string' && n.manufacturer ? n.manufacturer : undefined
          const skuStr = typeof n.sku === 'string' && n.sku ? n.sku : undefined
          const disambiguatedTypeKey = [
            typeFamilyKey,
            ratedVoltage !== undefined ? `${ratedVoltage}V` : '',
            mfrStr ?? '',
            skuStr ?? '',
          ]
            .filter((part) => part.length > 0)
            .join(':')
          registerSharedType(disambiguatedTypeKey, ifcTypeEntity, skuStr ?? typeLabel, predefined, eqId, {
            manufacturer: mfrStr,
            modelLabel: skuStr ?? typeLabel,
            voltage: ratedVoltage,
          })
        }
        if (n.type === 'electrical:device') {
          if (ratedVoltage !== undefined) {
            w.attachTypedProperties(ownerHistoryId, eqId, 'Pset_ElectricalDeviceCommon', `mep:${n.id}`, [
              { name: 'RatedVoltage', ifcType: 'IFCELECTRICVOLTAGEMEASURE', value: ratedVoltage },
            ])
          }
          if (typeof n.circuitNumber === 'number' && Number.isFinite(n.circuitNumber) && n.circuitNumber > 0) {
            const explicitPanelId =
              typeof n.panelId === 'string' && n.panelId.length > 0 ? n.panelId : null
            const cKey = `${explicitPanelId ?? 'primary'}:ckt:${n.circuitNumber}`
            let ckt = circuitDevices.get(cKey)
            if (!ckt) {
              ckt = {
                panelId: explicitPanelId,
                circuitNumber: n.circuitNumber,
                members: [],
              }
              circuitDevices.set(cKey, ckt)
            }
            ckt.members.push(eqId)
          }
        }
        w.attachProperties(ownerHistoryId, eqId, 'Pset_PascalMepDevice', String(n.id), {
          PascalId: String(n.id),
          NodeType: String(n.type),
          RoomName: typeof n.roomName === 'string' ? n.roomName : undefined,
          DeviceKind: typeof n.deviceKind === 'string' ? n.deviceKind : undefined,
          EquipmentKind: typeof n.equipmentKind === 'string' ? n.equipmentKind : undefined,
          FixtureType: typeof n.fixtureType === 'string' ? n.fixtureType : undefined,
          TerminalType: typeof n.terminalType === 'string' ? n.terminalType : undefined,
          CircuitNumber: typeof n.circuitNumber === 'number' ? n.circuitNumber : undefined,
          AirflowCfm: typeof n.airflowCfm === 'number' ? n.airflowCfm : undefined,
          WidthIn: typeof n.widthIn === 'number' ? n.widthIn : undefined,
          DepthIn: typeof n.depthIn === 'number' ? n.depthIn : undefined,
          HeightIn: typeof n.heightIn === 'number' ? n.heightIn : undefined,
          HeightM: typeof n.heightM === 'number' ? n.heightM : undefined,
          RotationRad: rotY,
        })
        stats.equipmentAndFixtures++
      }
    }

    // Cross-run port connectivity for touching endpoints on the same system (within 25 mm)
    for (let i = 0; i < openPorts.length; i++) {
      const pa = openPorts[i]!
      if (pa.connected) continue
      for (let j = i + 1; j < openPorts.length; j++) {
        const pb = openPorts[j]!
        if (pb.connected || pa.systemKey !== pb.systemKey) continue
        const dist = Math.hypot(
          pa.worldPt[0] - pb.worldPt[0],
          pa.worldPt[1] - pb.worldPt[1],
          pa.worldPt[2] - pb.worldPt[2],
        )
        if (dist <= 0.025) {
          connectPorts(pa.portId, pb.portId, `touch:${pa.portId}:${pb.portId}`)
          pa.connected = true
          pb.connected = true
          break
        }
      }
    }

    // Emit IfcDistributionSystem groups + IfcRelAssignsToGroup for ducts & pipes
    for (const sys of distSystems.values()) {
      if (sys.members.length === 0) continue
      const sysId = w.add(
        'IFCDISTRIBUTIONSYSTEM',
        `${encodeStepString(deterministicIfcGuid(`distsys:${sys.key}`))},#${ownerHistoryId},${encodeStepString(sys.name)},$,$,${encodeStepString(sys.name)},${sys.predefinedType}`,
      )
      w.add(
        'IFCRELASSIGNSTOGROUP',
        `${encodeStepString(deterministicIfcGuid(`rel:distsys:${sys.key}`))},#${ownerHistoryId},$,$,(${sys.members.map((id) => `#${id}`).join(',')}),$,#${sysId}`,
      )
    }

    // Emit IfcMaterial + IfcRelAssociatesMaterial for pipes
    for (const [matName, members] of materialBuckets.entries()) {
      if (members.length === 0) continue
      const matId = w.add('IFCMATERIAL', `${encodeStepString(matName)},$,$`)
      w.add(
        'IFCRELASSOCIATESMATERIAL',
        `${encodeStepString(deterministicIfcGuid(`rel:mat:${matName}`))},#${ownerHistoryId},$,$,(${members.map((id) => `#${id}`).join(',')}),#${matId}`,
      )
    }

    // Emit IfcDistributionCircuit groups + IfcRelAssignsToGroup for electrical panel + served devices
    for (const [cKey, ckt] of circuitDevices.entries()) {
      const resolvedPanelIfcId =
        ckt.panelId !== null ? (panelIfcIds.get(ckt.panelId) ?? null) : primaryPanelIfcId
      const members =
        resolvedPanelIfcId !== null ? [resolvedPanelIfcId, ...ckt.members] : [...ckt.members]
      if (members.length === 0) continue
      const cktName = `Circuit ${ckt.circuitNumber}`
      const cktId = w.add(
        'IFCDISTRIBUTIONCIRCUIT',
        `${encodeStepString(deterministicIfcGuid(`ckt:${cKey}`))},#${ownerHistoryId},${encodeStepString(cktName)},$,$,${encodeStepString(cktName)},.ELECTRICAL.`,
      )
      w.add(
        'IFCRELASSIGNSTOGROUP',
        `${encodeStepString(deterministicIfcGuid(`rel:ckt:${cKey}`))},#${ownerHistoryId},$,$,(${members.map((id) => `#${id}`).join(',')}),$,#${cktId}`,
      )
    }
  }

  // 10. Furnishings, Countertops, Electronics, Catalog Hero SKUs (IFCFURNITURE)
  if (includeFurnishings) {
    for (const n of allNodes) {
      if (
        n.type !== 'furnishings:item' &&
        n.type !== 'furnishings:electronics' &&
        n.type !== 'catalog:sku-item' &&
        n.type !== 'surfaces:counter-slab'
      ) {
        continue
      }
      if (!isFiniteVec3(n.position)) continue
      const storey = getStoreyForNode(n)
      const rotY = resolveYaw(n)
      const sx = Math.max(0.05, num(n.widthM ?? n.lengthM, 0.8))
      const sy = Math.max(0.05, num(n.depthM, 0.55))
      const sz = n.type === 'surfaces:counter-slab' ? Math.max(0.03, num(n.thicknessCm, 3) / 100) : Math.max(0.05, num(n.heightM, 0.75))
      const place = w.placement(storey.placementId, toIfcPt(n.position), [0, 0, 1], [Math.cos(rotY), Math.sin(rotY), 0])
      const rep = w.extrudedBoxRep(bodyCtxId, sx, sy, sz, [0, 0, 0])
      const frnId = w.add(
        'IFCFURNITURE',
        `${encodeStepString(deterministicIfcGuid(`frn:${n.id}`))},#${ownerHistoryId},${encodeStepString(n.name ?? n.id)},$,$,#${place},#${rep},${encodeStepString(n.sku ?? n.id)},.NOTDEFINED.`,
      )
      const skuOrCat = typeof n.sku === 'string' && n.sku ? n.sku : typeof n.category === 'string' && n.category ? n.category : String(n.type)
      registerSharedType(`IFCFURNITURETYPE:${skuOrCat}`, 'IFCFURNITURETYPE', skuOrCat, '.NOTDEFINED.', frnId, {
        isFurniture: true,
        manufacturer: typeof n.manufacturer === 'string' ? n.manufacturer : undefined,
        modelLabel: typeof n.sku === 'string' ? n.sku : skuOrCat,
      })
      w.attachProperties(ownerHistoryId, frnId, 'Pset_PascalFurnishing', String(n.id), {
        PascalId: String(n.id),
        NodeType: String(n.type),
        Sku: typeof n.sku === 'string' ? n.sku : undefined,
        Category: typeof n.category === 'string' ? n.category : undefined,
        WidthM: sx,
        DepthM: sy,
        HeightM: sz,
        ThicknessCm: typeof n.thicknessCm === 'number' ? n.thicknessCm : undefined,
        RotationRad: rotY,
      })
      storey.elements.push(frnId)
      stats.furnishings++
    }
  }

  // Emit shared Ifc*Type definitions + IfcRelDefinesByType (collapsing repeated SKU/device families)
  for (const [key, bucket] of sharedTypeBuckets.entries()) {
    if (bucket.members.length === 0) continue
    const typePsets: number[] = []
    if (bucket.manufacturer || bucket.modelLabel) {
      const mfrEntries: Array<{ name: string; ifcType: string; value: string | number | boolean }> = []
      if (bucket.manufacturer) mfrEntries.push({ name: 'Manufacturer', ifcType: 'IFCLABEL', value: bucket.manufacturer })
      if (bucket.modelLabel) mfrEntries.push({ name: 'ModelLabel', ifcType: 'IFCLABEL', value: bucket.modelLabel })
      const mfrPset = w.createTypedPset(ownerHistoryId, 'Pset_ManufacturerTypeInformation', `type:${key}`, mfrEntries)
      if (mfrPset !== null) typePsets.push(mfrPset)
    }
    if (bucket.voltage !== undefined) {
      const elecPset = w.createTypedPset(ownerHistoryId, 'Pset_ElectricalDeviceCommon', `type:${key}`, [
        { name: 'RatedVoltage', ifcType: 'IFCELECTRICVOLTAGEMEASURE', value: bucket.voltage },
      ])
      if (elecPset !== null) typePsets.push(elecPset)
    }
    const psetArg = typePsets.length > 0 ? `(${typePsets.map((id) => `#${id}`).join(',')})` : '$'
    const typeArgs = bucket.isFurniture
      ? `${encodeStepString(deterministicIfcGuid(`type:${key}`))},#${ownerHistoryId},${encodeStepString(bucket.typeName)},$,$,${psetArg},$,$,$,.NOTDEFINED.,${bucket.predefinedType}`
      : `${encodeStepString(deterministicIfcGuid(`type:${key}`))},#${ownerHistoryId},${encodeStepString(bucket.typeName)},$,$,${psetArg},$,$,$,${bucket.predefinedType}`
    const typeId = w.add(bucket.ifcTypeEntity, typeArgs)
    w.add(
      'IFCRELDEFINESBYTYPE',
      `${encodeStepString(deterministicIfcGuid(`rel:type:${key}`))},#${ownerHistoryId},$,$,(${bucket.members.map((id) => `#${id}`).join(',')}),#${typeId}`,
    )
  }

  // 11. Spatial Containment & Space Aggregation per BuildingStorey
  for (const [lvlKey, st] of storeyMap.entries()) {
    if (st.elements.length > 0) {
      w.add(
        'IFCRELCONTAINEDINSPATIALSTRUCTURE',
        `${encodeStepString(deterministicIfcGuid(`rel:contain:${lvlKey}`))},#${ownerHistoryId},$,$,(${st.elements.map((id) => `#${id}`).join(',')}),#${st.storeyId}`,
      )
    }
    if (st.spaces.length > 0) {
      w.add(
        'IFCRELAGGREGATES',
        `${encodeStepString(deterministicIfcGuid(`rel:spaces:${lvlKey}`))},#${ownerHistoryId},$,$,#${st.storeyId},(${st.spaces.map((id) => `#${id}`).join(',')})`,
      )
    }
  }

  // 12. Optional IFC4 Cost Schedule (`IFCCOSTSCHEDULE` + CSI-grouped `IFCCOSTITEM` hierarchy)
  if (bomSpec && options.bom) {
    const spec = bomSpec
    const VALID_SCHEDULE_TYPES = new Set([
      'BUDGET',
      'COSTPLAN',
      'ESTIMATE',
      'TENDER',
      'PRICEDBILLOFQUANTITIES',
      'UNPRICEDBILLOFQUANTITIES',
      'SCHEDULEOFRATES',
      'USERDEFINED',
      'NOTDEFINED',
    ])
    const VALID_QTY_ENTITIES = new Set([
      'IFCQUANTITYLENGTH',
      'IFCQUANTITYAREA',
      'IFCQUANTITYVOLUME',
      'IFCQUANTITYCOUNT',
      'IFCQUANTITYWEIGHT',
      'IFCQUANTITYTIME',
    ])
    const rawSchedType = String(spec.predefinedType ?? 'ESTIMATE').toUpperCase()
    const safeSchedType = VALID_SCHEDULE_TYPES.has(rawSchedType) ? rawSchedType : 'ESTIMATE'
    const safeStatus = typeof spec.status === 'string' && spec.status.trim() ? encodeStepString(spec.status) : '$'
    const safeUpdate = typeof spec.updateDate === 'string' && spec.updateDate.trim() ? encodeStepString(spec.updateDate) : '$'
    const safeGrandTotal = Number.isFinite(spec.grandTotalUsd) ? spec.grandTotalUsd : 0
    const safeObjType = safeSchedType === 'USERDEFINED' ? encodeStepString('PASCAL_BOM') : '$'
    const scheduleId = w.add(
      'IFCCOSTSCHEDULE',
      `${encodeStepString(deterministicIfcGuid(`cost-schedule:${spec.name}`))},#${ownerHistoryId},${encodeStepString(spec.name)},${encodeStepString(`schema=${options.bom.schemaVersion}; total=$${safeGrandTotal.toFixed(2)}`)},${safeObjType},${encodeStepString('BOM-01')},.${safeSchedType}.,${safeStatus},${safeUpdate},${safeUpdate}`,
    )
    w.add(
      'IFCRELDECLARES',
      `${encodeStepString(deterministicIfcGuid(`rel:declare-bom:${spec.name}`))},#${ownerHistoryId},$,$,#${projectId},(#${scheduleId})`,
    )

    let costItemCount = 0
    const emitCostItem = (item: IfcCostItemSpec, pathSeed: string): number => {
      const valueIds: number[] = []
      for (const cv of item.costValues) {
        const safeValUsd = Number.isFinite(cv.appliedValueUsd) ? cv.appliedValueUsd : 0
        const cvId = w.add(
          'IFCCOSTVALUE',
          `${encodeStepString(cv.name)},${encodeStepString(item.csiMasterFormat)},IFCMONETARYMEASURE(${safeValUsd.toFixed(2)}),$,$,$,${encodeStepString(cv.name)},$,$,$`,
        )
        valueIds.push(cvId)
      }

      const qtyIds: number[] = []
      if (typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 0 && item.quantityKind) {
        const rawQ = String(item.quantityKind).toUpperCase()
        const qEntity = rawQ.startsWith('IFCQUANTITY') ? rawQ : `IFCQUANTITY${rawQ}`
        if (VALID_QTY_ENTITIES.has(qEntity)) {
          const qId = w.add(
            qEntity,
            `${encodeStepString(item.unit ?? 'ea')},${encodeStepString(item.csiMasterFormat)},$,${item.quantity.toFixed(3)},$`,
          )
          qtyIds.push(qId)
        }
      }

      const itemId = w.add(
        'IFCCOSTITEM',
        `${encodeStepString(deterministicIfcGuid(`cost-item:${pathSeed}`))},#${ownerHistoryId},${encodeStepString(item.name)},${item.description ? encodeStepString(item.description) : '$'},${encodeStepString(item.uniFormat ?? item.csiMasterFormat)},${encodeStepString(item.identification)},$,${valueIds.length > 0 ? `(${valueIds.map((id) => `#${id}`).join(',')})` : '$'},${qtyIds.length > 0 ? `(${qtyIds.map((id) => `#${id}`).join(',')})` : '$'}`,
      )
      costItemCount++

      if (item.children.length > 0) {
        const childIds = item.children.map((ch, idx) => emitCostItem(ch, `${pathSeed}/${idx}:${ch.identification}`))
        w.add(
          'IFCRELNESTS',
          `${encodeStepString(deterministicIfcGuid(`rel:nest:${pathSeed}`))},#${ownerHistoryId},$,$,#${itemId},(${childIds.map((id) => `#${id}`).join(',')})`,
        )
      }
      return itemId
    }

    const rootItemIds = spec.rootItems.map((root, idx) => emitCostItem(root, `root:${idx}:${root.identification}`))
    if (rootItemIds.length > 0) {
      w.add(
        'IFCRELASSIGNSTOCONTROL',
        `${encodeStepString(deterministicIfcGuid(`rel:ctrl:${spec.name}`))},#${ownerHistoryId},$,$,(${rootItemIds.map((id) => `#${id}`).join(',')}),$,#${scheduleId}`,
      )
    }
    stats.costItems = costItemCount
  }

  stats.entityCount = w.count
  return {
    ifc: w.render(projectName, author, organization, options.timestampIso, options.schema ?? 'IFC4'),
    stats,
  }
}
