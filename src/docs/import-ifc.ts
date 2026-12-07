/**
 * Zero-Dependency IFC4 & IFC2x3 (ISO-10303-21 STEP) 3D BIM Importer (`src/docs/import-ifc.ts`).
 *
 * Parses ISO-10303-21 STEP `.ifc` files directly in pure framework-free TypeScript (zero WASM,
 * zero `three`, `react`, `@pascal-app/*`, or `node:*` imports) and reconstructs a canonical Pascal
 * scene graph (`Record<string, AnyNode>`) suitable for:
 *  - Lossless round-trip of `@kruschdev/pascal-plugin-docs` IFC4 exports
 *  - Importing external Autodesk Revit, ArchiCAD, Vectorworks, BlenderBIM/Bonsai, FreeCAD, and
 *    IfcOpenShell IFC4 / IFC2x3 models (with automatic mm / cm / m / ft / in unit conversion)
 *  - Immediate 2D architectural drafting sheet compilation via `compileDocumentSet(imported.nodes)`
 *
 * Coordinate Transform (right-handed Z-up IFC -> right-handed Y-up Pascal):
 *   X_pascal =  X_ifc
 *   Y_pascal =  Z_ifc
 *   Z_pascal = -Y_ifc
 */

type AnyNode = Record<string, unknown>
type Vec2 = [number, number]
type Vec3 = [number, number, number]

export type StepValue =
  | null
  | number
  | string
  | { kind: 'ref'; id: number }
  | { kind: 'enum'; value: string }
  | { kind: 'typed'; type: string; value: StepValue }
  | StepValue[]

export type StepEntity = {
  id: number
  type: string
  args: StepValue[]
}

export type ParsedIfcHeader = {
  schema: string
  fileName: string
  timestamp: string
  author: string
  organization: string
  preprocessor: string
  originatingSystem: string
  description: string
}

export type ParsedIfcFile = {
  header: ParsedIfcHeader
  entities: Map<number, StepEntity>
  byType: Map<string, number[]>
  warnings: string[]
}

export type ParseIfcStepOptions = {
  /** Maximum STEP input length in UTF-16 characters / approx bytes (default: 64 MB). */
  maxLength?: number
  /** Maximum number of STEP entities to index (default: 500,000). */
  maxEntities?: number
}

export type IfcImportOptions = {
  /** Prefix applied to newly generated Pascal node IDs (default: 'ifc'). */
  idPrefix?: string
  /** Optional existing node IDs to avoid collisions when merging into a live scene. */
  existingIds?: ReadonlySet<string>
  /** Optional existing site node ID to parent imported buildings under instead of creating a new site. */
  targetSiteId?: string
  /** Include structural beams and columns (default: true). */
  includeStructural?: boolean
  /** Include MEP pipes, ducts, conduits, panels, devices, and equipment (default: true). */
  includeMep?: boolean
  /** Include furnishings, counters, and catalog SKUs (default: true). */
  includeFurnishings?: boolean
  /** Optional XZ translation offset in meters applied to all imported geometry (e.g., side-by-side merge). */
  offsetXZ?: [number, number]
  /** Maximum STEP file size in characters (default: 64 MB). */
  maxLength?: number
  /** Maximum STEP entities parsed (default: 500,000). */
  maxEntities?: number
}

export type IfcImportStats = {
  entityCount: number
  nodeCount: number
  lengthUnitToMeters: number
  buildings: number
  levels: number
  walls: number
  doors: number
  windows: number
  slabs: number
  ceilings: number
  zones: number
  roofs: number
  skylights: number
  chimneys: number
  roofFeatures: number
  stairs: number
  fences: number
  structuralMembers: number
  pipeRuns: number
  ductRuns: number
  conduitRuns: number
  equipmentAndFixtures: number
  furnishings: number
}

export type IfcImportResult = {
  schema: string
  projectInfo: {
    projectName: string
    siteAddress: string
    author: string
    organization: string
    originatingSystem: string
  }
  nodes: Record<string, AnyNode>
  /** Parent-before-child ordered list of all created nodes (`{ node, parentId }`). */
  entries: Array<{ node: AnyNode; parentId: string | null }>
  rootIds: string[]
  buildingIds: string[]
  levelIds: string[]
  stats: IfcImportStats
  warnings: string[]
}

const DEFAULT_MAX_LENGTH = 64 * 1024 * 1024
const DEFAULT_MAX_ENTITIES = 500_000
const MAX_NEST_DEPTH = 48
const INCH_TO_M = 0.0254
const M_TO_INCH = 1 / INCH_TO_M

function round4(n: number): number {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-7) return 0
  return Number(n.toFixed(4))
}

function round3(n: number): number {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return 0
  return Number(n.toFixed(3))
}

function matPreset(color: string, roughness = 0.85, metalness = 0.02) {
  return { color, roughness, metalness }
}

/** Decode ISO-10303-21 STEP string escapes (`''`, `\\`, `\X2\...\X0\`, `\X4\...\X0\`, `\X\XX`, `\S\c`). */
export function decodeStepString(raw: string): string {
  if (!raw.includes("'") && !raw.includes('\\')) return raw
  let out = ''
  let noX0 = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (ch === "'" && raw[i + 1] === "'") {
      out += "'"
      i++
      continue
    }
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = raw[i + 1]
    if (next === '\\') {
      out += '\\'
      i++
    } else if (next === 'N' && raw[i + 2] === '\\') {
      out += '\n'
      i += 2
    } else if (next === 'S' && raw[i + 2] === '\\' && i + 3 < raw.length) {
      out += String.fromCharCode((raw.charCodeAt(i + 3) + 128) & 0xff)
      if (
        (raw[i + 3] === "'" && raw[i + 4] === "'") ||
        (raw[i + 3] === '\\' && raw[i + 4] === '\\')
      ) {
        i += 4
      } else {
        i += 3
      }
    } else if (next === 'X' && raw[i + 2] === '\\' && i + 4 < raw.length) {
      const hex = raw.slice(i + 3, i + 5)
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        out += String.fromCharCode(Number.parseInt(hex, 16))
        i += 4
      } else {
        out += ch
      }
    } else if (next === 'X' && (raw[i + 2] === '2' || raw[i + 2] === '4') && raw[i + 3] === '\\') {
      const width = raw[i + 2] === '2' ? 4 : 8
      const end = noX0 ? -1 : raw.indexOf('\\X0\\', i + 4)
      if (end < 0) {
        noX0 = true
        out += ch
      } else {
        const hex = raw.slice(i + 4, end)
        const hexRe = width === 4 ? /^[0-9A-Fa-f]{4}$/ : /^[0-9A-Fa-f]{8}$/
        for (let h = 0; h + width <= hex.length; h += width) {
          const chunk = hex.slice(h, h + width)
          if (!hexRe.test(chunk)) continue
          const cp = Number.parseInt(chunk, 16)
          if (cp >= 0 && cp <= 0x10ffff) {
            out += width === 4 ? String.fromCharCode(cp) : String.fromCodePoint(cp)
          }
        }
        i = end + 3
      }
    } else {
      out += ch
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Single-Pass ISO-10303-21 STEP Parser
// ---------------------------------------------------------------------------

class StepScanner {
  pos = 0
  readonly len: number

  constructor(readonly src: string) {
    this.len = src.length
    if (this.len > 0 && src.charCodeAt(0) === 0xfeff) {
      this.pos = 1
    }
  }

  skipWsAndComments(): void {
    const s = this.src
    const n = this.len
    while (this.pos < n) {
      const c = s.charCodeAt(this.pos)
      if (c === 32 || c === 9 || c === 10 || c === 13) {
        this.pos++
        continue
      }
      if (c === 47 && this.pos + 1 < n && s.charCodeAt(this.pos + 1) === 42) {
        // /* ... */
        const end = s.indexOf('*/', this.pos + 2)
        if (end < 0) {
          this.pos = n
        } else {
          this.pos = end + 2
        }
        continue
      }
      break
    }
  }

  readIdent(): string {
    const start = this.pos
    const s = this.src
    const n = this.len
    while (this.pos < n) {
      const c = s.charCodeAt(this.pos)
      if (
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57) ||
        c === 95 ||
        c === 45
      ) {
        this.pos++
      } else {
        break
      }
    }
    return s.slice(start, this.pos)
  }

  readString(): string {
    // Assumes current char is '\''
    this.pos++
    const s = this.src
    const n = this.len
    const start = this.pos
    while (this.pos < n) {
      const ch = s.charCodeAt(this.pos)
      if (ch === 92) {
        // Skip '\\' and ISO-10303-21 '\S\<char>' (including '\S\'' for §) so an escaped quote never closes the literal
        if (this.pos + 1 < n && s.charCodeAt(this.pos + 1) === 92) {
          this.pos += 2
          continue
        }
        if (
          this.pos + 3 < n &&
          s.charCodeAt(this.pos + 1) === 83 && // 'S'
          s.charCodeAt(this.pos + 2) === 92
        ) {
          if (
            (s.charCodeAt(this.pos + 3) === 39 &&
              this.pos + 4 < n &&
              s.charCodeAt(this.pos + 4) === 39) ||
            (s.charCodeAt(this.pos + 3) === 92 &&
              this.pos + 4 < n &&
              s.charCodeAt(this.pos + 4) === 92)
          ) {
            this.pos += 5
          } else {
            this.pos += 4
          }
          continue
        }
      }
      if (ch === 39) {
        if (this.pos + 1 < n && s.charCodeAt(this.pos + 1) === 39) {
          this.pos += 2
          continue
        }
        const raw = s.slice(start, this.pos)
        this.pos++
        return decodeStepString(raw)
      }
      this.pos++
    }
    return decodeStepString(s.slice(start, this.pos))
  }

  readValue(depth = 0): StepValue {
    this.skipWsAndComments()
    if (this.pos >= this.len || depth > MAX_NEST_DEPTH) return null
    const s = this.src
    const c = s.charCodeAt(this.pos)

    // $ or * (null / derived)
    if (c === 36 || c === 42) {
      this.pos++
      return null
    }
    // Single-quoted string
    if (c === 39) {
      return this.readString()
    }
    // Entity reference #123
    if (c === 35) {
      this.pos++
      const start = this.pos
      while (this.pos < this.len) {
        const d = s.charCodeAt(this.pos)
        if (d >= 48 && d <= 57) this.pos++
        else break
      }
      const id = Number.parseInt(s.slice(start, this.pos), 10)
      return Number.isFinite(id) ? { kind: 'ref', id } : null
    }
    // Enum .FOO.
    if (c === 46) {
      const next = this.pos + 1 < this.len ? s.charCodeAt(this.pos + 1) : 0
      if ((next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 95) {
        this.pos++
        const start = this.pos
        while (this.pos < this.len && s.charCodeAt(this.pos) !== 46) {
          this.pos++
        }
        const val = s.slice(start, this.pos).toUpperCase()
        if (this.pos < this.len && s.charCodeAt(this.pos) === 46) this.pos++
        return { kind: 'enum', value: val }
      }
    }
    // List (...)
    if (c === 40) {
      return this.readArgList(depth + 1)
    }
    // Number (+, -, digit, or leading '.')
    if (c === 43 || c === 45 || (c >= 48 && c <= 57) || c === 46) {
      const start = this.pos
      if (c === 43 || c === 45) this.pos++
      while (this.pos < this.len) {
        const ch = s.charCodeAt(this.pos)
        if (
          (ch >= 48 && ch <= 57) ||
          ch === 46 ||
          ch === 69 ||
          ch === 101 ||
          ((ch === 43 || ch === 45) &&
            (s.charCodeAt(this.pos - 1) === 69 || s.charCodeAt(this.pos - 1) === 101))
        ) {
          this.pos++
        } else {
          break
        }
      }
      const raw = s.slice(start, this.pos)
      const parsed = Number.parseFloat(raw)
      return Number.isFinite(parsed) ? parsed : 0
    }
    // Typed parameter e.g. IFCLABEL('foo') or IFCREAL(1.5)
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      const typeName = this.readIdent().toUpperCase()
      this.skipWsAndComments()
      if (this.pos < this.len && s.charCodeAt(this.pos) === 40) {
        const inner = this.readArgList(depth + 1)
        return { kind: 'typed', type: typeName, value: inner.length === 1 ? inner[0]! : inner }
      }
      return typeName
    }
    // Binary literal "..."
    if (c === 34) {
      this.pos++
      const start = this.pos
      while (this.pos < this.len && s.charCodeAt(this.pos) !== 34) this.pos++
      const raw = s.slice(start, this.pos)
      if (this.pos < this.len) this.pos++
      return raw
    }

    // Unexpected char — skip 1 to guarantee forward progress
    this.pos++
    return null
  }

  readArgList(depth = 0): StepValue[] {
    // Assumes current char is '('
    this.pos++
    const items: StepValue[] = []
    if (depth > MAX_NEST_DEPTH) {
      this.skipToMatchingParen()
      return items
    }
    const s = this.src
    while (this.pos < this.len) {
      this.skipWsAndComments()
      if (this.pos >= this.len) break
      if (s.charCodeAt(this.pos) === 41) {
        this.pos++
        break
      }
      items.push(this.readValue(depth + 1))
      this.skipWsAndComments()
      if (this.pos < this.len && s.charCodeAt(this.pos) === 44) {
        this.pos++
      } else if (this.pos < this.len && s.charCodeAt(this.pos) === 41) {
        this.pos++
        break
      } else {
        // Recover from stray token until ',' or ')'
        while (this.pos < this.len) {
          const ch = s.charCodeAt(this.pos)
          if (ch === 44) {
            this.pos++
            break
          }
          if (ch === 41) break
          if (ch === 59) return items
          this.pos++
        }
      }
    }
    return items
  }

  skipToMatchingParen(): void {
    let depth = 1
    const s = this.src
    while (this.pos < this.len && depth > 0) {
      const c = s.charCodeAt(this.pos)
      if (c === 39) {
        this.readString()
        continue
      }
      if (c === 40) depth++
      else if (c === 41) depth--
      this.pos++
    }
  }

  skipToSemicolon(): void {
    const s = this.src
    while (this.pos < this.len) {
      const c = s.charCodeAt(this.pos)
      if (c === 39) {
        this.readString()
        continue
      }
      if (c === 47 && this.pos + 1 < this.len && s.charCodeAt(this.pos + 1) === 42) {
        this.skipWsAndComments()
        continue
      }
      this.pos++
      if (c === 59) return
    }
  }
}

/**
 * Parse an ISO-10303-21 STEP `.ifc` file into an indexed entity map.
 */
export function parseIfcStep(ifcText: string, options: ParseIfcStepOptions = {}): ParsedIfcFile {
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH
  const maxEntities = options.maxEntities ?? DEFAULT_MAX_ENTITIES
  if (typeof ifcText !== 'string' || ifcText.trim().length === 0) {
    throw new Error('IFC input is empty.')
  }
  if (ifcText.length > maxLength) {
    throw new Error(`IFC input exceeds maximum allowed size (${maxLength.toLocaleString('en-US')} bytes).`)
  }

  const header: ParsedIfcHeader = {
    schema: '',
    fileName: '',
    timestamp: '',
    author: '',
    organization: '',
    preprocessor: '',
    originatingSystem: '',
    description: '',
  }
  const entities = new Map<number, StepEntity>()
  const byType = new Map<string, number[]>()
  const warnings: string[] = []

  const sc = new StepScanner(ifcText)
  sc.skipWsAndComments()
  const magic = sc.readIdent().toUpperCase()
  if (magic !== 'ISO-10303-21') {
    throw new Error('Invalid IFC file: missing ISO-10303-21 STEP header.')
  }
  sc.skipToSemicolon()

  let section: 'none' | 'header' | 'data' = 'none'
  let sawData = false
  let entityOverflowWarned = false

  while (sc.pos < sc.len) {
    sc.skipWsAndComments()
    if (sc.pos >= sc.len) break
    const ch = sc.src.charCodeAt(sc.pos)

    if (section === 'data' && ch === 35) {
      // #id = ENTITY(...);
      sc.pos++
      const idStart = sc.pos
      while (sc.pos < sc.len) {
        const d = sc.src.charCodeAt(sc.pos)
        if (d >= 48 && d <= 57) sc.pos++
        else break
      }
      const id = Number.parseInt(sc.src.slice(idStart, sc.pos), 10)
      sc.skipWsAndComments()
      if (sc.pos < sc.len && sc.src.charCodeAt(sc.pos) === 61) {
        sc.pos++
      } else {
        sc.skipToSemicolon()
        continue
      }
      sc.skipWsAndComments()
      const typeName = sc.readIdent().toUpperCase()
      sc.skipWsAndComments()
      let args: StepValue[] = []
      if (sc.pos < sc.len && sc.src.charCodeAt(sc.pos) === 40) {
        args = sc.readArgList(0)
      }
      sc.skipToSemicolon()

      if (Number.isFinite(id) && typeName) {
        if (entities.size >= maxEntities) {
          if (!entityOverflowWarned) {
            warnings.push(`Reached max entity cap (${maxEntities}); remaining STEP entities skipped.`)
            entityOverflowWarned = true
          }
          continue
        }
        entities.set(id, { id, type: typeName, args })
        let bucket = byType.get(typeName)
        if (!bucket) {
          bucket = []
          byType.set(typeName, bucket)
        }
        bucket.push(id)
      }
      continue
    }

    const kw = sc.readIdent().toUpperCase()
    if (!kw) {
      sc.pos++
      continue
    }
    if (kw === 'HEADER') {
      section = 'header'
      sc.skipToSemicolon()
      continue
    }
    if (kw === 'DATA') {
      section = 'data'
      sawData = true
      sc.skipToSemicolon()
      continue
    }
    if (kw === 'ENDSEC') {
      section = 'none'
      sc.skipToSemicolon()
      continue
    }
    if (kw === 'END-ISO-10303-21') {
      break
    }

    if (section === 'header') {
      sc.skipWsAndComments()
      const args = sc.pos < sc.len && sc.src.charCodeAt(sc.pos) === 40 ? sc.readArgList(0) : []
      sc.skipToSemicolon()
      if (kw === 'FILE_SCHEMA') {
        const list = Array.isArray(args[0]) ? args[0] : [args[0]]
        const first = list.find((v) => typeof v === 'string' && v.trim().length > 0)
        if (typeof first === 'string') header.schema = first.trim().toUpperCase()
      } else if (kw === 'FILE_DESCRIPTION') {
        const list = Array.isArray(args[0]) ? args[0] : []
        header.description = list.filter((v): v is string => typeof v === 'string').join(' | ')
      } else if (kw === 'FILE_NAME') {
        header.fileName = typeof args[0] === 'string' ? args[0] : ''
        header.timestamp = typeof args[1] === 'string' ? args[1] : ''
        const authors = Array.isArray(args[2]) ? args[2].filter((v): v is string => typeof v === 'string' && v.length > 0) : []
        const orgs = Array.isArray(args[3]) ? args[3].filter((v): v is string => typeof v === 'string' && v.length > 0) : []
        header.author = authors.join(', ')
        header.organization = orgs.join(', ')
        header.preprocessor = typeof args[4] === 'string' ? args[4] : ''
        header.originatingSystem = typeof args[5] === 'string' ? args[5] : ''
      }
      continue
    }

    sc.skipToSemicolon()
  }

  if (!sawData) {
    throw new Error('Invalid IFC file: missing DATA section.')
  }
  if (!header.schema) {
    warnings.push('FILE_SCHEMA missing in HEADER; assuming IFC4.')
    header.schema = 'IFC4'
  }

  return { header, entities, byType, warnings }
}

// ---------------------------------------------------------------------------
// Step Value Helpers & 4x4 Rigid/Affine Matrix Math
// ---------------------------------------------------------------------------

function asRef(v: StepValue | undefined): number | null {
  return v && typeof v === 'object' && !Array.isArray(v) && v.kind === 'ref' ? v.id : null
}

function asEnum(v: StepValue | undefined): string | null {
  return v && typeof v === 'object' && !Array.isArray(v) && v.kind === 'enum' ? v.value : null
}

function asStr(v: StepValue | undefined, fallback = ''): string {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && !Array.isArray(v) && v.kind === 'typed') {
    return asStr(v.value, fallback)
  }
  return fallback
}

function asNum(v: StepValue | undefined, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (v && typeof v === 'object' && !Array.isArray(v) && v.kind === 'typed') {
    return asNum(v.value, fallback)
  }
  return fallback
}

function asPrimitive(v: StepValue | undefined): string | number | boolean | undefined {
  if (v === null || v === undefined) return undefined
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') return v
  if (typeof v === 'object' && !Array.isArray(v)) {
    if (v.kind === 'enum') {
      if (v.value === 'T' || v.value === 'TRUE') return true
      if (v.value === 'F' || v.value === 'FALSE') return false
      return v.value
    }
    if (v.kind === 'typed') {
      return asPrimitive(v.value)
    }
  }
  return undefined
}

function asRefList(v: StepValue | undefined): number[] {
  if (!Array.isArray(v)) return []
  const out: number[] = []
  for (const item of v) {
    const id = asRef(item)
    if (id !== null) out.push(id)
  }
  return out
}

// Row-major 4x4 matrix (last row always [0, 0, 0, 1])
type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
]

const MAT4_IDENTITY: Mat4 = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
]

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  return [
    a[0] * b[0] + a[1] * b[4] + a[2] * b[8],
    a[0] * b[1] + a[1] * b[5] + a[2] * b[9],
    a[0] * b[2] + a[1] * b[6] + a[2] * b[10],
    a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3],

    a[4] * b[0] + a[5] * b[4] + a[6] * b[8],
    a[4] * b[1] + a[5] * b[5] + a[6] * b[9],
    a[4] * b[2] + a[5] * b[6] + a[6] * b[10],
    a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7],

    a[8] * b[0] + a[9] * b[4] + a[10] * b[8],
    a[8] * b[1] + a[9] * b[5] + a[10] * b[9],
    a[8] * b[2] + a[9] * b[6] + a[10] * b[10],
    a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11],
  ]
}

function mat4Pt(m: Mat4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ]
}

function mat4Dir(m: Mat4, d: Vec3): Vec3 {
  return [
    m[0] * d[0] + m[1] * d[1] + m[2] * d[2],
    m[4] * d[0] + m[5] * d[1] + m[6] * d[2],
    m[8] * d[0] + m[9] * d[1] + m[10] * d[2],
  ]
}

function norm3(v: Vec3, fallback: Vec3 = [0, 0, 1]): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2])
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : fallback
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function basisMat4(origin: Vec3, zAxisRaw: Vec3, xRefRaw: Vec3, scaleVec: Vec3 = [1, 1, 1]): Mat4 {
  const z = norm3(zAxisRaw, [0, 0, 1])
  const proj = dot3(xRefRaw, z)
  let xCand: Vec3 = [xRefRaw[0] - proj * z[0], xRefRaw[1] - proj * z[1], xRefRaw[2] - proj * z[2]]
  if (Math.hypot(xCand[0], xCand[1], xCand[2]) < 1e-6) {
    const alt: Vec3 = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    const p2 = dot3(alt, z)
    xCand = [alt[0] - p2 * z[0], alt[1] - p2 * z[1], alt[2] - p2 * z[2]]
  }
  const x = norm3(xCand, [1, 0, 0])
  const y = norm3(cross3(z, x), [0, 1, 0])
  return [
    x[0] * scaleVec[0], y[0] * scaleVec[1], z[0] * scaleVec[2], origin[0],
    x[1] * scaleVec[0], y[1] * scaleVec[1], z[1] * scaleVec[2], origin[1],
    x[2] * scaleVec[0], y[2] * scaleVec[1], z[2] * scaleVec[2], origin[2],
  ]
}

/** Inverse of `toIfcPt`: IFC Z-up `[x, y, z]` -> Pascal Y-up `[x, z, -y]`. */
function ifcToPascal3(p: Vec3, offsetXZ: Vec2): Vec3 {
  return [round3(p[0] + offsetXZ[0]), round3(p[2]), round3(-p[1] + offsetXZ[1])]
}

function ifcToPascal2(p: Vec2, offsetXZ: Vec2): Vec2 {
  return [round3(p[0] + offsetXZ[0]), round3(-p[1] + offsetXZ[1])]
}

function dedupePolygon(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = []
  for (const pt of pts) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) {
      out.push(pt)
    }
  }
  while (out.length > 2) {
    const first = out[0]!
    const last = out[out.length - 1]!
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) {
      out.pop()
    } else {
      break
    }
  }
  return out
}

function polygonAreaAbs(poly: Vec2[]): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i]!
    const p2 = poly[(i + 1) % poly.length]!
    a += p1[0] * p2[1] - p2[0] * p1[1]
  }
  return Math.abs(a) * 0.5
}

function convexHull2D(points: Vec2[]): Vec2[] {
  if (points.length < 3) return points
  const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]))
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: Vec2[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Vec2[] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return dedupePolygon([...lower, ...upper])
}

// ---------------------------------------------------------------------------
// Units & Geometry Extraction Context
// ---------------------------------------------------------------------------

type ExtractedSolid = {
  kind: 'extruded' | 'brep'
  profileKind?: 'rect' | 'circle' | 'polygon'
  rect?: { xDim: number; yDim: number }
  circle?: { radius: number }
  /** Outer polygon in the element's local XY plane (meters). */
  outerPoly?: Vec2[]
  /** Inner void polygons in the element's local XY plane (meters). */
  holePolys?: Vec2[][]
  depth?: number
  extrudeDir?: Vec3
  /** Transform from solid-local coordinates into the owning product's local placement frame. */
  localMat: Mat4
  /** Local AABB in the owning product's local placement frame (meters). */
  localMin: Vec3
  localMax: Vec3
}

class IfcExtractor {
  readonly lengthScale: number
  private readonly placementCache = new Map<number, Mat4>()
  readonly psets = new Map<number, Map<string, Record<string, string | number | boolean>>>()
  readonly quantities = new Map<number, Record<string, number>>()

  constructor(readonly file: ParsedIfcFile) {
    this.lengthScale = this.resolveLengthScaleToMeters()
    this.indexProperties()
  }

  private resolveSiScale(ent: StepEntity): number {
    const prefix = asEnum(ent.args[2])
    switch (prefix) {
      case 'MILLI': return 0.001
      case 'CENTI': return 0.01
      case 'DECI': return 0.1
      case 'DECA': return 10
      case 'HECTO': return 100
      case 'KILO': return 1000
      case 'MICRO': return 1e-6
      default: return 1
    }
  }

  private resolveLengthUnitScale(unit: StepEntity | undefined, depth = 0): number {
    if (!unit || depth > 8) return 1
    if (unit.type === 'IFCSIUNIT') return this.resolveSiScale(unit)
    if (unit.type === 'IFCCONVERSIONBASEDUNIT') {
      const factorRef = asRef(unit.args[3])
      const mwu = factorRef !== null ? this.file.entities.get(factorRef) : undefined
      if (mwu && mwu.type === 'IFCMEASUREWITHUNIT') {
        const val = asNum(mwu.args[0], 0)
        const baseRef = asRef(mwu.args[1])
        const baseEnt = baseRef !== null ? this.file.entities.get(baseRef) : undefined
        if (val > 0) return val * this.resolveLengthUnitScale(baseEnt, depth + 1)
      }
      const name = asStr(unit.args[2]).toUpperCase()
      if (name.includes('FOOT') || name.includes('FEET')) return 0.3048
      if (name.includes('INCH')) return 0.0254
    }
    return 1
  }

  private resolveLengthScaleToMeters(): number {
    const projects = this.file.byType.get('IFCPROJECT') ?? []
    for (const pid of projects) {
      const proj = this.file.entities.get(pid)
      const assignId = asRef(proj?.args[8])
      if (assignId === null) continue
      const assign = this.file.entities.get(assignId)
      const unitRefs = asRefList(assign?.args[0])
      for (const uid of unitRefs) {
        const unit = this.file.entities.get(uid)
        if (!unit) continue
        if (
          (unit.type === 'IFCSIUNIT' || unit.type === 'IFCCONVERSIONBASEDUNIT') &&
          asEnum(unit.args[1]) === 'LENGTHUNIT'
        ) {
          return this.resolveLengthUnitScale(unit)
        }
      }
    }
    // Fallback: inspect standalone IFCSIUNIT(.LENGTHUNIT.)
    for (const uid of this.file.byType.get('IFCSIUNIT') ?? []) {
      const unit = this.file.entities.get(uid)
      if (unit && asEnum(unit.args[1]) === 'LENGTHUNIT') {
        return this.resolveSiScale(unit)
      }
    }
    return 1
  }

  private indexProperties(): void {
    const attachPset = (targetId: number, psetId: number) => {
      const pset = this.file.entities.get(psetId)
      if (!pset) return
      if (pset.type === 'IFCPROPERTYSET') {
        const psetName = asStr(pset.args[2])
        if (!psetName) return
        const propIds = asRefList(pset.args[4])
        const rec: Record<string, string | number | boolean> = {}
        for (const pid of propIds) {
          const prop = this.file.entities.get(pid)
          if (!prop || prop.type !== 'IFCPROPERTYSINGLEVALUE') continue
          const k = asStr(prop.args[0])
          const val = asPrimitive(prop.args[2])
          if (k && val !== undefined) rec[k] = val
        }
        if (Object.keys(rec).length === 0) return
        let targetMap = this.psets.get(targetId)
        if (!targetMap) {
          targetMap = new Map()
          this.psets.set(targetId, targetMap)
        }
        const existing = targetMap.get(psetName)
        targetMap.set(psetName, existing ? { ...rec, ...existing } : rec)
      } else if (pset.type === 'IFCELEMENTQUANTITY') {
        const qIds = asRefList(pset.args[5])
        let qMap = this.quantities.get(targetId)
        for (const qid of qIds) {
          const q = this.file.entities.get(qid)
          if (!q) continue
          const qName = asStr(q.args[0])
          if (!qName) continue
          if (q.type === 'IFCQUANTITYLENGTH') {
            const val = asNum(q.args[3], NaN)
            if (Number.isFinite(val)) {
              if (!qMap) { qMap = {}; this.quantities.set(targetId, qMap) }
              qMap[qName] = val * this.lengthScale
            }
          } else if (q.type === 'IFCQUANTITYAREA' || q.type === 'IFCQUANTITYVOLUME') {
            const val = asNum(q.args[3], NaN)
            if (Number.isFinite(val)) {
              if (!qMap) { qMap = {}; this.quantities.set(targetId, qMap) }
              qMap[qName] = val
            }
          }
        }
      }
    }

    // Direct property sets
    for (const relId of this.file.byType.get('IFCRELDEFINESBYPROPERTIES') ?? []) {
      const rel = this.file.entities.get(relId)
      if (!rel) continue
      const targets = asRefList(rel.args[4])
      const propDef = asRef(rel.args[5])
      if (propDef === null) continue
      for (const tid of targets) attachPset(tid, propDef)
    }

    // Type-inherited property sets (common in Revit exports)
    for (const relId of this.file.byType.get('IFCRELDEFINESBYTYPE') ?? []) {
      const rel = this.file.entities.get(relId)
      if (!rel) continue
      const targets = asRefList(rel.args[4])
      const typeId = asRef(rel.args[5])
      if (typeId === null) continue
      const typeEnt = this.file.entities.get(typeId)
      if (!typeEnt) continue
      const typePsets = asRefList(typeEnt.args[5])
      for (const tid of targets) {
        for (const psid of typePsets) attachPset(tid, psid)
      }
    }
  }

  getPset(entityId: number, psetName: string): Record<string, string | number | boolean> | undefined {
    return this.psets.get(entityId)?.get(psetName)
  }

  isGeneratedSynthetic(entityId: number): boolean {
    return this.getPset(entityId, 'Pset_PascalMeta')?.Generated === true
  }

  readPoint3(ref: StepValue | undefined): Vec3 {
    const id = asRef(ref)
    if (id === null) return [0, 0, 0]
    const ent = this.file.entities.get(id)
    if (!ent || ent.type !== 'IFCCARTESIANPOINT' || !Array.isArray(ent.args[0])) return [0, 0, 0]
    const coords = ent.args[0]
    return [
      asNum(coords[0], 0) * this.lengthScale,
      asNum(coords[1], 0) * this.lengthScale,
      asNum(coords[2], 0) * this.lengthScale,
    ]
  }

  readPoint2(ref: StepValue | undefined): Vec2 {
    const id = asRef(ref)
    if (id === null) return [0, 0]
    const ent = this.file.entities.get(id)
    if (!ent || ent.type !== 'IFCCARTESIANPOINT' || !Array.isArray(ent.args[0])) return [0, 0]
    const coords = ent.args[0]
    return [asNum(coords[0], 0) * this.lengthScale, asNum(coords[1], 0) * this.lengthScale]
  }

  readDir3(ref: StepValue | undefined, fallback: Vec3): Vec3 {
    const id = asRef(ref)
    if (id === null) return fallback
    const ent = this.file.entities.get(id)
    if (!ent || ent.type !== 'IFCDIRECTION' || !Array.isArray(ent.args[0])) return fallback
    const ratios = ent.args[0]
    return norm3(
      [asNum(ratios[0], fallback[0]), asNum(ratios[1], fallback[1]), asNum(ratios[2], fallback[2])],
      fallback,
    )
  }

  readDir2(ref: StepValue | undefined, fallback: Vec2 = [1, 0]): Vec2 {
    const id = asRef(ref)
    if (id === null) return fallback
    const ent = this.file.entities.get(id)
    if (!ent || ent.type !== 'IFCDIRECTION' || !Array.isArray(ent.args[0])) return fallback
    const ratios = ent.args[0]
    const x = asNum(ratios[0], fallback[0])
    const y = asNum(ratios[1], fallback[1])
    const len = Math.hypot(x, y)
    return len > 1e-9 ? [x / len, y / len] : fallback
  }

  evalAxisPlacement(ref: StepValue | undefined): Mat4 {
    const id = asRef(ref)
    if (id === null) return MAT4_IDENTITY
    const ent = this.file.entities.get(id)
    if (!ent) return MAT4_IDENTITY
    if (ent.type === 'IFCAXIS2PLACEMENT3D') {
      const origin = this.readPoint3(ent.args[0])
      const axis = this.readDir3(ent.args[1], [0, 0, 1])
      const refDir = this.readDir3(ent.args[2], [1, 0, 0])
      return basisMat4(origin, axis, refDir)
    }
    if (ent.type === 'IFCAXIS2PLACEMENT2D') {
      const o2 = this.readPoint2(ent.args[0])
      const d2 = this.readDir2(ent.args[1], [1, 0])
      return basisMat4([o2[0], o2[1], 0], [0, 0, 1], [d2[0], d2[1], 0])
    }
    return MAT4_IDENTITY
  }

  evalCartesianTransform(ref: StepValue | undefined): Mat4 {
    const id = asRef(ref)
    if (id === null) return MAT4_IDENTITY
    const ent = this.file.entities.get(id)
    if (!ent) return MAT4_IDENTITY
    if (
      ent.type === 'IFCCARTESIANTRANSFORMATIONOPERATOR3D' ||
      ent.type === 'IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM'
    ) {
      const xAxis = this.readDir3(ent.args[0], [1, 0, 0])
      const yAxis = this.readDir3(ent.args[1], [0, 1, 0])
      const origin = this.readPoint3(ent.args[2])
      const s1 = asNum(ent.args[3], 1)
      const zAxis = this.readDir3(ent.args[4], norm3(cross3(xAxis, yAxis), [0, 0, 1]))
      const s2 = ent.type.endsWith('NONUNIFORM') ? asNum(ent.args[5], s1) : s1
      const s3 = ent.type.endsWith('NONUNIFORM') ? asNum(ent.args[6], s1) : s1
      return basisMat4(origin, zAxis, xAxis, [s1, s2, s3])
    }
    return MAT4_IDENTITY
  }

  evalPlacement(ref: StepValue | undefined, visiting = new Set<number>()): Mat4 {
    const id = asRef(ref)
    if (id === null) return MAT4_IDENTITY
    const cached = this.placementCache.get(id)
    if (cached) return cached
    if (visiting.has(id)) {
      this.file.warnings.push(`Cycle detected in IFCLOCALPLACEMENT #${id}; breaking cycle at identity.`)
      return MAT4_IDENTITY
    }
    const ent = this.file.entities.get(id)
    if (!ent || ent.type !== 'IFCLOCALPLACEMENT') return MAT4_IDENTITY
    visiting.add(id)
    const parentMat = this.evalPlacement(ent.args[0], visiting)
    visiting.delete(id)
    const relMat = this.evalAxisPlacement(ent.args[1])
    const combined = mat4Mul(parentMat, relMat)
    this.placementCache.set(id, combined)
    return combined
  }

  extractCurve2D(ref: StepValue | undefined, depth = 0): Vec2[] {
    if (depth > 8) return []
    const id = asRef(ref)
    if (id === null) return []
    const ent = this.file.entities.get(id)
    if (!ent) return []

    if (ent.type === 'IFCPOLYLINE') {
      const ptRefs = asRefList(ent.args[0])
      return dedupePolygon(ptRefs.map((pid) => this.readPoint2({ kind: 'ref', id: pid })))
    }
    if (ent.type === 'IFCCOMPOSITECURVE') {
      const segRefs = asRefList(ent.args[0])
      const pts: Vec2[] = []
      for (const sid of segRefs) {
        const seg = this.file.entities.get(sid)
        if (!seg || seg.type !== 'IFCCOMPOSITECURVESEGMENT') continue
        const segPts = this.extractCurve2D(seg.args[2], depth + 1)
        const sameSense = asEnum(seg.args[1]) !== 'F'
        const ordered = sameSense ? segPts : [...segPts].reverse()
        pts.push(...ordered)
      }
      return dedupePolygon(pts)
    }
    if (ent.type === 'IFCTRIMMEDCURVE') {
      const trim1 = Array.isArray(ent.args[1]) ? ent.args[1] : []
      const trim2 = Array.isArray(ent.args[2]) ? ent.args[2] : []
      const p1Ref = trim1.find((x) => asRef(x) !== null)
      const p2Ref = trim2.find((x) => asRef(x) !== null)
      if (p1Ref && p2Ref) {
        return [this.readPoint2(p1Ref), this.readPoint2(p2Ref)]
      }
      return []
    }
    if (ent.type === 'IFCINDEXEDPOLYCURVE') {
      const plId = asRef(ent.args[0])
      const pl = plId !== null ? this.file.entities.get(plId) : undefined
      if (!pl || !Array.isArray(pl.args[0])) return []
      const allPts: Vec2[] = []
      for (const tuple of pl.args[0]) {
        if (Array.isArray(tuple)) {
          allPts.push([asNum(tuple[0], 0) * this.lengthScale, asNum(tuple[1], 0) * this.lengthScale])
        }
      }
      const segs = Array.isArray(ent.args[1]) ? ent.args[1] : null
      if (!segs || segs.length === 0) return dedupePolygon(allPts)
      const out: Vec2[] = []
      for (const seg of segs) {
        if (seg && typeof seg === 'object' && !Array.isArray(seg) && seg.kind === 'typed' && Array.isArray(seg.value)) {
          for (const idxVal of seg.value) {
            const idx = asNum(idxVal, 0) - 1
            if (idx >= 0 && idx < allPts.length) out.push(allPts[idx]!)
          }
        }
      }
      return dedupePolygon(out.length >= 3 ? out : allPts)
    }
    return []
  }

  private extractSolidItem(itemId: number, parentMat: Mat4, out: ExtractedSolid[], depth = 0): void {
    if (depth > 10) return
    const ent = this.file.entities.get(itemId)
    if (!ent) return

    if (ent.type === 'IFCMAPPEDITEM') {
      const srcId = asRef(ent.args[0])
      const src = srcId !== null ? this.file.entities.get(srcId) : undefined
      if (!src || src.type !== 'IFCREPRESENTATIONMAP') return
      const originMat = this.evalAxisPlacement(src.args[0])
      const targetMat = this.evalCartesianTransform(ent.args[1])
      const repId = asRef(src.args[1])
      const rep = repId !== null ? this.file.entities.get(repId) : undefined
      if (!rep || rep.type !== 'IFCSHAPEREPRESENTATION') return
      const mappedMat = mat4Mul(parentMat, mat4Mul(targetMat, originMat))
      for (const childId of asRefList(rep.args[3])) {
        this.extractSolidItem(childId, mappedMat, out, depth + 1)
      }
      return
    }

    if (ent.type === 'IFCBOOLEANCLIPPINGRESULT' || ent.type === 'IFCBOOLEANRESULT') {
      const firstId = asRef(ent.args[1])
      if (firstId !== null) this.extractSolidItem(firstId, parentMat, out, depth + 1)
      return
    }

    if (ent.type === 'IFCEXTRUDEDAREASOLID') {
      const profId = asRef(ent.args[0])
      const prof = profId !== null ? this.file.entities.get(profId) : undefined
      if (!prof) return
      const posMat = this.evalAxisPlacement(ent.args[1])
      const solidMat = mat4Mul(parentMat, posMat)
      const extrudeDir = this.readDir3(ent.args[2], [0, 0, 1])
      const depthM = asNum(ent.args[3], 0) * this.lengthScale
      if (depthM <= 1e-5) return

      const corners: Vec3[] = []
      const pushExtruded2D = (poly: Vec2[]) => {
        for (const [x, y] of poly) {
          corners.push(mat4Pt(solidMat, [x, y, 0]))
          corners.push(
            mat4Pt(solidMat, [
              x + extrudeDir[0] * depthM,
              y + extrudeDir[1] * depthM,
              extrudeDir[2] * depthM,
            ]),
          )
        }
      }

      if (prof.type === 'IFCRECTANGLEPROFILEDEF' || prof.type === 'IFCRECTANGLEHOLLOWPROFILEDEF') {
        const profMat = this.evalAxisPlacement(prof.args[2])
        const combinedMat = mat4Mul(solidMat, profMat)
        const xDim = asNum(prof.args[3], 0) * this.lengthScale
        const yDim = asNum(prof.args[4], 0) * this.lengthScale
        if (xDim <= 1e-5 || yDim <= 1e-5) return
        const hx = xDim / 2
        const hy = yDim / 2
        const rectPts: Vec2[] = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]
        for (const [x, y] of rectPts) {
          corners.push(mat4Pt(combinedMat, [x, y, 0]))
          corners.push(
            mat4Pt(combinedMat, [
              x + extrudeDir[0] * depthM,
              y + extrudeDir[1] * depthM,
              extrudeDir[2] * depthM,
            ]),
          )
        }
        const [localMin, localMax] = computeBounds3(corners)
        out.push({
          kind: 'extruded',
          profileKind: 'rect',
          rect: { xDim, yDim },
          outerPoly: rectPts,
          depth: depthM,
          extrudeDir,
          localMat: combinedMat,
          localMin,
          localMax,
        })
        return
      }

      if (prof.type === 'IFCCIRCLEPROFILEDEF' || prof.type === 'IFCCIRCLEHOLLOWPROFILEDEF') {
        const profMat = this.evalAxisPlacement(prof.args[2])
        const combinedMat = mat4Mul(solidMat, profMat)
        const r = asNum(prof.args[3], 0) * this.lengthScale
        if (r <= 1e-5) return
        const ring: Vec2[] = [[-r, -r], [r, -r], [r, r], [-r, r]]
        for (const [x, y] of ring) {
          corners.push(mat4Pt(combinedMat, [x, y, 0]))
          corners.push(
            mat4Pt(combinedMat, [
              x + extrudeDir[0] * depthM,
              y + extrudeDir[1] * depthM,
              extrudeDir[2] * depthM,
            ]),
          )
        }
        const [localMin, localMax] = computeBounds3(corners)
        out.push({
          kind: 'extruded',
          profileKind: 'circle',
          circle: { radius: r },
          depth: depthM,
          extrudeDir,
          localMat: combinedMat,
          localMin,
          localMax,
        })
        return
      }

      if (prof.type === 'IFCARBITRARYCLOSEDPROFILEDEF' || prof.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS') {
        const outer = this.extractCurve2D(prof.args[2])
        if (outer.length < 3) return
        const holes: Vec2[][] = []
        if (prof.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS') {
          for (const hid of asRefList(prof.args[3])) {
            const hPoly = this.extractCurve2D({ kind: 'ref', id: hid })
            if (hPoly.length >= 3) holes.push(hPoly)
          }
        }
        pushExtruded2D(outer)
        const [localMin, localMax] = computeBounds3(corners)
        out.push({
          kind: 'extruded',
          profileKind: 'polygon',
          outerPoly: outer,
          holePolys: holes,
          depth: depthM,
          extrudeDir,
          localMat: solidMat,
          localMin,
          localMax,
        })
        return
      }
      return
    }

    if (
      ent.type === 'IFCFACETEDBREP' ||
      ent.type === 'IFCSHELLBASEDSURFACEMODEL' ||
      ent.type === 'IFCFACEBASEDSURFACEMODEL' ||
      ent.type === 'IFCTRIANGULATEDFACESET' ||
      ent.type === 'IFCPOLYGONALFACESET'
    ) {
      const verts: Vec3[] = []
      if (ent.type === 'IFCTRIANGULATEDFACESET' || ent.type === 'IFCPOLYGONALFACESET') {
        const listId = asRef(ent.args[0])
        const listEnt = listId !== null ? this.file.entities.get(listId) : undefined
        if (listEnt && Array.isArray(listEnt.args[0])) {
          for (const tuple of listEnt.args[0]) {
            if (Array.isArray(tuple)) {
              verts.push(
                mat4Pt(parentMat, [
                  asNum(tuple[0], 0) * this.lengthScale,
                  asNum(tuple[1], 0) * this.lengthScale,
                  asNum(tuple[2], 0) * this.lengthScale,
                ]),
              )
            }
          }
        }
      } else {
        const shellIds =
          ent.type === 'IFCFACETEDBREP'
            ? [asRef(ent.args[0])].filter((x): x is number => x !== null)
            : asRefList(ent.args[0])
        for (const shId of shellIds) {
          const sh = this.file.entities.get(shId)
          if (!sh) continue
          for (const faceId of asRefList(sh.args[0])) {
            const face = this.file.entities.get(faceId)
            if (!face) continue
            for (const bId of asRefList(face.args[0])) {
              const bound = this.file.entities.get(bId)
              if (!bound) continue
              const loopId = asRef(bound.args[0])
              const loop = loopId !== null ? this.file.entities.get(loopId) : undefined
              if (!loop || loop.type !== 'IFCPOLYLOOP') continue
              for (const pId of asRefList(loop.args[0])) {
                verts.push(mat4Pt(parentMat, this.readPoint3({ kind: 'ref', id: pId })))
              }
            }
          }
        }
      }
      if (verts.length < 3) return
      const [localMin, localMax] = computeBounds3(verts)
      const bottomTol = localMin[2] + Math.max(0.05, (localMax[2] - localMin[2]) * 0.08)
      const bottom2D: Vec2[] = verts.filter((v) => v[2] <= bottomTol).map((v) => [v[0], v[1]])
      const hull = convexHull2D(bottom2D.length >= 3 ? bottom2D : verts.map((v) => [v[0], v[1]]))
      out.push({
        kind: 'brep',
        outerPoly: hull.length >= 3 ? hull : undefined,
        localMat: MAT4_IDENTITY,
        localMin,
        localMax,
      })
    }
  }

  extractProductSolids(product: StepEntity): { solids: ExtractedSolid[]; axis2D: [Vec2, Vec2] | null } {
    const repId = asRef(product.args[6])
    if (repId === null) return { solids: [], axis2D: null }
    const pds = this.file.entities.get(repId)
    if (!pds || pds.type !== 'IFCPRODUCTDEFINITIONSHAPE') return { solids: [], axis2D: null }

    const repIds = asRefList(pds.args[2])
    const solids: ExtractedSolid[] = []
    let axis2D: [Vec2, Vec2] | null = null

    for (const rid of repIds) {
      const sr = this.file.entities.get(rid)
      if (!sr || sr.type !== 'IFCSHAPEREPRESENTATION') continue
      const ident = asStr(sr.args[1]).toLowerCase()
      const items = asRefList(sr.args[3])
      if (ident === 'axis') {
        for (const itemId of items) {
          const pts = this.extractCurve2D({ kind: 'ref', id: itemId })
          if (pts.length >= 2) {
            axis2D = [pts[0]!, pts[pts.length - 1]!]
            break
          }
        }
        continue
      }
      if (ident === 'footprint' || ident === 'box') continue
      for (const itemId of items) {
        this.extractSolidItem(itemId, MAT4_IDENTITY, solids, 0)
      }
    }
    return { solids, axis2D }
  }
}

function computeBounds3(pts: Vec3[]): [Vec3, Vec3] {
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (const [x, y, z] of pts) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  return [
    [Number.isFinite(minX) ? minX : 0, Number.isFinite(minY) ? minY : 0, Number.isFinite(minZ) ? minZ : 0],
    [Number.isFinite(maxX) ? maxX : 0, Number.isFinite(maxY) ? maxY : 0, Number.isFinite(maxZ) ? maxZ : 0],
  ]
}

function combineSolidsBounds(solids: ExtractedSolid[]): [Vec3, Vec3] | null {
  if (solids.length === 0) return null
  const pts: Vec3[] = []
  for (const s of solids) {
    pts.push(s.localMin, s.localMax)
  }
  return computeBounds3(pts)
}

function transformBoxCorners(mat: Mat4, min: Vec3, max: Vec3): Vec3[] {
  const xs = [min[0], max[0]]
  const ys = [min[1], max[1]]
  const zs = [min[2], max[2]]
  const pts: Vec3[] = []
  for (const x of xs) for (const y of ys) for (const z of zs) pts.push(mat4Pt(mat, [x, y, z]))
  return pts
}

// ---------------------------------------------------------------------------
// Main IFC4 -> Pascal Scene Reconstructor
// ---------------------------------------------------------------------------

/**
 * Parse an ISO-10303-21 STEP IFC4/IFC2x3 string and reconstruct a canonical Pascal scene graph.
 */
export function importIfc4ToScene(ifcText: string, options: IfcImportOptions = {}): IfcImportResult {
  const parsed = parseIfcStep(ifcText, {
    maxLength: options.maxLength,
    maxEntities: options.maxEntities,
  })
  const ex = new IfcExtractor(parsed)
  const warnings = parsed.warnings

  const idPrefix = (options.idPrefix ?? 'ifc').replace(/[^a-zA-Z0-9_-]/g, '') || 'ifc'
  const usedIds = new Set<string>(options.existingIds ?? [])
  if (options.targetSiteId) usedIds.add(options.targetSiteId)
  const counters = new Map<string, number>()
  const nextId = (kind: string, preferred?: string): string => {
    const cleanPref =
      preferred &&
      /^[a-zA-Z0-9_:-]{1,64}$/.test(preferred) &&
      !(preferred in Object.prototype) &&
      !usedIds.has(preferred)
        ? preferred
        : null
    if (cleanPref) {
      usedIds.add(cleanPref)
      return cleanPref
    }
    let idx = (counters.get(kind) ?? 0) + 1
    let candidate = `${idPrefix}_${kind}_${idx}`
    while (usedIds.has(candidate) || candidate in Object.prototype) {
      idx++
      candidate = `${idPrefix}_${kind}_${idx}`
    }
    counters.set(kind, idx)
    usedIds.add(candidate)
    return candidate
  }

  const offsetXZ: Vec2 = options.offsetXZ ?? [0, 0]
  const includeStructural = options.includeStructural ?? true
  const includeMep = options.includeMep ?? true
  const includeFurnishings = options.includeFurnishings ?? true

  const nodes: Record<string, AnyNode> = {}
  const entries: Array<{ node: AnyNode; parentId: string | null }> = []
  const registerNode = (node: AnyNode, parentId: string | null): void => {
    const id = String(node.id)
    nodes[id] = node
    entries.push({ node, parentId })
    if (parentId && parentId !== id && Object.hasOwn(nodes, parentId)) {
      const parent = nodes[parentId]!
      if (Array.isArray(parent.children)) {
        ;(parent.children as string[]).push(id)
      }
    }
  }

  // 1. Index spatial relations: IFCRELAGGREGATES & IFCRELCONTAINEDINSPATIALSTRUCTURE & Void/Fill
  const aggChildren = new Map<number, number[]>()
  const aggParent = new Map<number, number>()
  for (const relId of parsed.byType.get('IFCRELAGGREGATES') ?? []) {
    const rel = parsed.entities.get(relId)
    if (!rel) continue
    const parentId = asRef(rel.args[4])
    const kids = asRefList(rel.args[5])
    if (parentId === null) continue
    const arr = aggChildren.get(parentId) ?? []
    for (const k of kids) {
      arr.push(k)
      aggParent.set(k, parentId)
    }
    aggChildren.set(parentId, arr)
  }

  const storeyContains = new Map<number, number[]>()
  const elemToStorey = new Map<number, number>()
  for (const relId of parsed.byType.get('IFCRELCONTAINEDINSPATIALSTRUCTURE') ?? []) {
    const rel = parsed.entities.get(relId)
    if (!rel) continue
    const elems = asRefList(rel.args[4])
    const structId = asRef(rel.args[5])
    if (structId === null) continue
    const arr = storeyContains.get(structId) ?? []
    for (const eid of elems) {
      arr.push(eid)
      elemToStorey.set(eid, structId)
    }
    storeyContains.set(structId, arr)
  }

  // Wall <-> Opening <-> Door/Window hosting
  const openingToWall = new Map<number, number>()
  for (const relId of parsed.byType.get('IFCRELVOIDSELEMENT') ?? []) {
    const rel = parsed.entities.get(relId)
    if (!rel) continue
    const wallId = asRef(rel.args[4])
    const openId = asRef(rel.args[5])
    if (wallId !== null && openId !== null) openingToWall.set(openId, wallId)
  }
  const fillToOpening = new Map<number, number>()
  for (const relId of parsed.byType.get('IFCRELFILLSELEMENT') ?? []) {
    const rel = parsed.entities.get(relId)
    if (!rel) continue
    const openId = asRef(rel.args[4])
    const fillId = asRef(rel.args[5])
    if (openId !== null && fillId !== null) fillToOpening.set(fillId, openId)
  }

  // Roof-aggregated child slabs (so we don't duplicate roof planes as floor slabs)
  const roofChildSlabs = new Set<number>()
  for (const roofId of parsed.byType.get('IFCROOF') ?? []) {
    for (const kid of aggChildren.get(roofId) ?? []) {
      roofChildSlabs.add(kid)
    }
  }

  // 2. Project, Site, Building(s), Storey(s)
  const projectEnt = (parsed.byType.get('IFCPROJECT') ?? [])
    .map((id) => parsed.entities.get(id))
    .find(Boolean)
  const siteEnt = (parsed.byType.get('IFCSITE') ?? [])
    .map((id) => parsed.entities.get(id))
    .find(Boolean)

  const projectName = asStr(projectEnt?.args[2]) || parsed.header.fileName.replace(/\.ifc$/i, '') || 'Imported IFC Project'
  const siteAddress = asStr(siteEnt?.args[2]) || ''

  const rootIds: string[] = []
  let sitePascalId: string
  if (options.targetSiteId) {
    sitePascalId = options.targetSiteId
  } else {
    sitePascalId = nextId('site', 'site_1')
    const sitePset = siteEnt ? ex.getPset(siteEnt.id, 'Pset_PascalSite') : undefined
    let restoredSitePoly: { type: 'polygon'; points: Vec2[] } | undefined
    if (typeof sitePset?.PolygonJson === 'string') {
      try {
        const parsedPoly = JSON.parse(sitePset.PolygonJson)
        if (Array.isArray(parsedPoly) && parsedPoly.length >= 3) {
          const pts: Vec2[] = []
          for (const p of parsedPoly) {
            if (
              Array.isArray(p) &&
              p.length === 2 &&
              typeof p[0] === 'number' &&
              Number.isFinite(p[0]) &&
              typeof p[1] === 'number' &&
              Number.isFinite(p[1])
            ) {
              pts.push([round3(p[0] + offsetXZ[0]), round3(p[1] + offsetXZ[1])])
            }
          }
          if (pts.length >= 3) restoredSitePoly = { type: 'polygon', points: pts }
        }
      } catch {
        // ignore malformed polygon JSON
      }
    }
    const hasSbFront = typeof sitePset?.SetbackFrontM === 'number' && Number.isFinite(sitePset.SetbackFrontM)
    const hasSbRear = typeof sitePset?.SetbackRearM === 'number' && Number.isFinite(sitePset.SetbackRearM)
    const hasSbSide = typeof sitePset?.SetbackSideM === 'number' && Number.isFinite(sitePset.SetbackSideM)
    const hasSbLeft = typeof sitePset?.SetbackLeftM === 'number' && Number.isFinite(sitePset.SetbackLeftM)
    const hasSbRight = typeof sitePset?.SetbackRightM === 'number' && Number.isFinite(sitePset.SetbackRightM)
    const restoredSetbacks =
      hasSbFront || hasSbRear || hasSbSide || hasSbLeft || hasSbRight
        ? {
            front: hasSbFront ? Math.max(0, sitePset!.SetbackFrontM as number) : 0,
            rear: hasSbRear ? Math.max(0, sitePset!.SetbackRearM as number) : 0,
            side: hasSbSide
              ? Math.max(0, sitePset!.SetbackSideM as number)
              : hasSbLeft && hasSbRight
                ? Math.max(0, Math.min(sitePset!.SetbackLeftM as number, sitePset!.SetbackRightM as number))
                : hasSbLeft
                  ? Math.max(0, sitePset!.SetbackLeftM as number)
                  : hasSbRight
                    ? Math.max(0, sitePset!.SetbackRightM as number)
                    : 1.524,
            ...(hasSbLeft ? { left: Math.max(0, sitePset!.SetbackLeftM as number) } : {}),
            ...(hasSbRight ? { right: Math.max(0, sitePset!.SetbackRightM as number) } : {}),
          }
        : undefined
    registerNode(
      {
        object: 'node',
        id: sitePascalId,
        type: 'site',
        name: siteAddress || projectName,
        parentId: null,
        visible: true,
        children: [],
        ...(restoredSitePoly ? { polygon: restoredSitePoly } : {}),
        ...(restoredSetbacks ? { setbacks: restoredSetbacks } : {}),
        ...(typeof sitePset?.Zone === 'string' ? { zone: sitePset.Zone } : {}),
        ...(typeof sitePset?.FrontEdge === 'number' && Number.isFinite(sitePset.FrontEdge)
          ? { frontEdge: Math.max(0, Math.round(sitePset.FrontEdge)) }
          : {}),
        ...(typeof sitePset?.Apn === 'string' ? { parcel: { apn: sitePset.Apn } } : {}),
        metadata: { ifcSchema: parsed.header.schema },
      },
      null,
    )
    rootIds.push(sitePascalId)
  }

  const buildingEntIds = parsed.byType.get('IFCBUILDING') ?? []
  const storeyEntIds = parsed.byType.get('IFCBUILDINGSTOREY') ?? []

  // Group IFCBUILDINGSTOREY by owning IFCBUILDING
  const storeysByBldg = new Map<number, number[]>()
  for (const sid of storeyEntIds) {
    let bId = aggParent.get(sid) ?? -1
    if (bId !== -1 && parsed.entities.get(bId)?.type !== 'IFCBUILDING') {
      bId = buildingEntIds[0] ?? -1
    }
    if (bId === -1 && buildingEntIds.length > 0) bId = buildingEntIds[0]!
    const arr = storeysByBldg.get(bId) ?? []
    arr.push(sid)
    storeysByBldg.set(bId, arr)
  }
  if (buildingEntIds.length === 0 && storeysByBldg.size === 0) {
    storeysByBldg.set(-1, [])
  } else {
    for (const bid of buildingEntIds) {
      if (!storeysByBldg.has(bid)) storeysByBldg.set(bid, [])
    }
  }

  type StoreyCtx = {
    ifcStoreyId: number
    pascalLevelId: string
    buildingPascalId: string
    worldZBase: number
    buildingWorldMat: Mat4
    buildingWorldOrigin: Vec3
    buildingYaw: number
    levelHeight: number
  }

  const storeyCtxByIfcId = new Map<number, StoreyCtx>()
  const storeyCtxByBldgIfcId = new Map<number, StoreyCtx>()
  const allStoreyCtxs: StoreyCtx[] = []
  const buildingIds: string[] = []
  const levelIds: string[] = []
  const stats: IfcImportStats = {
    entityCount: parsed.entities.size,
    nodeCount: 0,
    lengthUnitToMeters: ex.lengthScale,
    buildings: 0,
    levels: 0,
    walls: 0,
    doors: 0,
    windows: 0,
    slabs: 0,
    ceilings: 0,
    zones: 0,
    roofs: 0,
    skylights: 0,
    chimneys: 0,
    roofFeatures: 0,
    stairs: 0,
    fences: 0,
    structuralMembers: 0,
    pipeRuns: 0,
    ductRuns: 0,
    conduitRuns: 0,
    equipmentAndFixtures: 0,
    furnishings: 0,
  }

  for (const [bIfcId, sIds] of storeysByBldg.entries()) {
    const bEnt = bIfcId >= 0 ? parsed.entities.get(bIfcId) : undefined
    const bPset = bIfcId >= 0 ? ex.getPset(bIfcId, 'Pset_PascalBuilding') : undefined
    const bMat = bEnt ? ex.evalPlacement(bEnt.args[5]) : MAT4_IDENTITY
    const bOriginIfc: Vec3 = [bMat[3], bMat[7], bMat[11]]
    const bYaw = Math.atan2(bMat[4], bMat[0])
    const bPascalId = nextId('building', typeof bPset?.PascalId === 'string' ? bPset.PascalId : undefined)
    const bName = asStr(bEnt?.args[2]) || projectName
    registerNode(
      {
        object: 'node',
        id: bPascalId,
        type: 'building',
        name: bName,
        parentId: sitePascalId,
        visible: true,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        children: [],
        metadata: {
          ...(bPset?.IsAdu === true ? { isAdu: true } : {}),
          ...(bEnt ? { ifcGlobalId: asStr(bEnt.args[0]) } : {}),
        },
      },
      sitePascalId,
    )
    buildingIds.push(bPascalId)
    if (options.targetSiteId) rootIds.push(bPascalId)
    stats.buildings++

    // Compute storey elevations & sort ascending
    const storeyInfos = sIds.map((sid) => {
      const sEnt = parsed.entities.get(sid)
      const hasPlacement = Boolean(sEnt && asRef(sEnt.args[5]) !== null)
      const sMat = hasPlacement ? ex.evalPlacement(sEnt!.args[5]) : MAT4_IDENTITY
      const attrElev = sEnt && sEnt.args[9] !== null ? asNum(sEnt.args[9], NaN) * ex.lengthScale : NaN
      const zWorld =
        hasPlacement && Number.isFinite(sMat[11])
          ? sMat[11]
          : Number.isFinite(attrElev)
            ? attrElev
            : 0
      return { sid, sEnt, zWorld }
    })
    storeyInfos.sort((a, b) => a.zWorld - b.zWorld || a.sid - b.sid)

    if (storeyInfos.length === 0) {
      const lvlId = nextId('level')
      registerNode(
        {
          object: 'node',
          id: lvlId,
          type: 'level',
          name: 'Level 1',
          level: 0,
          height: 2.8,
          baseElevation: 0,
          parentId: bPascalId,
          visible: true,
          children: [],
          metadata: {},
        },
        bPascalId,
      )
      levelIds.push(lvlId)
      stats.levels++
      const stCtx: StoreyCtx = {
        ifcStoreyId: -1,
        pascalLevelId: lvlId,
        buildingPascalId: bPascalId,
        worldZBase: bOriginIfc[2],
        buildingWorldMat: bMat,
        buildingWorldOrigin: bOriginIfc,
        buildingYaw: bYaw,
        levelHeight: 2.8,
      }
      allStoreyCtxs.push(stCtx)
      if (bIfcId >= 0) storeyCtxByBldgIfcId.set(bIfcId, stCtx)
    } else {
      for (let i = 0; i < storeyInfos.length; i++) {
        const info = storeyInfos[i]!
        const sPset = ex.getPset(info.sid, 'Pset_PascalStorey')
        const nextInfo = storeyInfos[i + 1]
        const inferredH =
          typeof sPset?.HeightM === 'number' && sPset.HeightM > 0.5
            ? sPset.HeightM
            : nextInfo && nextInfo.zWorld - info.zWorld >= 2.0 && nextInfo.zWorld - info.zWorld <= 8.0
              ? nextInfo.zWorld - info.zWorld
              : 2.8
        const lvlIdx = typeof sPset?.LevelIndex === 'number' ? Math.round(sPset.LevelIndex) : i
        const lvlId = nextId('level', typeof sPset?.PascalId === 'string' ? sPset.PascalId : undefined)
        registerNode(
          {
            object: 'node',
            id: lvlId,
            type: 'level',
            name: asStr(info.sEnt?.args[2]) || `Level ${i + 1}`,
            level: lvlIdx,
            height: round3(inferredH),
            baseElevation: round3(info.zWorld),
            parentId: bPascalId,
            visible: true,
            children: [],
            metadata: {
              ...(info.sEnt ? { ifcGlobalId: asStr(info.sEnt.args[0]) } : {}),
            },
          },
          bPascalId,
        )
        levelIds.push(lvlId)
        stats.levels++
        const stCtx: StoreyCtx = {
          ifcStoreyId: info.sid,
          pascalLevelId: lvlId,
          buildingPascalId: bPascalId,
          worldZBase: info.zWorld,
          buildingWorldMat: bMat,
          buildingWorldOrigin: bOriginIfc,
          buildingYaw: bYaw,
          levelHeight: inferredH,
        }
        storeyCtxByIfcId.set(info.sid, stCtx)
        allStoreyCtxs.push(stCtx)
        if (bIfcId >= 0 && !storeyCtxByBldgIfcId.has(bIfcId)) {
          storeyCtxByBldgIfcId.set(bIfcId, stCtx)
        }
      }
    }
  }

  const defaultStoreyCtx = allStoreyCtxs[0]!
  const resolveStoreyCtx = (entityId: number): StoreyCtx => {
    let cur: number | undefined = entityId
    const seen = new Set<number>()
    for (let depth = 0; depth < 8 && cur !== undefined; depth++) {
      const parent: number | undefined = elemToStorey.get(cur) ?? aggParent.get(cur)
      if (parent === undefined || seen.has(parent)) break
      if (storeyCtxByIfcId.has(parent)) return storeyCtxByIfcId.get(parent)!
      if (storeyCtxByBldgIfcId.has(parent)) return storeyCtxByBldgIfcId.get(parent)!
      seen.add(parent)
      cur = parent
    }
    return defaultStoreyCtx
  }

  // Track reconstructed walls so doors & windows can bind to their host wall
  type WallBasis = {
    pascalWallId: string
    storey: StoreyCtx
    p1Ifc: Vec2
    p2Ifc: Vec2
    dirIfc: Vec2
    length: number
    thickness: number
    height: number
  }
  const wallBasisByIfcId = new Map<number, WallBasis>()
  const wallBasesByLevelId = new Map<string, WallBasis[]>()

  // 3. Reconstruct Walls (IFCWALL / IFCWALLSTANDARDCASE / IFCCURTAINWALL)
  const wallEntityIds = [
    ...(parsed.byType.get('IFCWALL') ?? []),
    ...(parsed.byType.get('IFCWALLSTANDARDCASE') ?? []),
    ...(parsed.byType.get('IFCCURTAINWALL') ?? []),
  ]
  for (const wid of wallEntityIds) {
    if (ex.isGeneratedSynthetic(wid)) continue
    const ent = parsed.entities.get(wid)
    if (!ent) continue
    const storey = resolveStoreyCtx(wid)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids, axis2D } = ex.extractProductSolids(ent)
    const pset = ex.getPset(wid, 'Pset_PascalWall')
    const bounds = combineSolidsBounds(solids)

    let p1Ifc: Vec2 | null = null
    let p2Ifc: Vec2 | null = null
    let thickness = typeof pset?.ThicknessM === 'number' ? pset.ThicknessM : 0.15
    let height = typeof pset?.HeightM === 'number' ? pset.HeightM : storey.levelHeight

    if (axis2D && Math.hypot(axis2D[1][0] - axis2D[0][0], axis2D[1][1] - axis2D[0][1]) >= 0.05) {
      const adx = axis2D[1][0] - axis2D[0][0]
      const ady = axis2D[1][1] - axis2D[0][1]
      const alen = Math.hypot(adx, ady)
      const wA = mat4Pt(worldMat, [axis2D[0][0], axis2D[0][1], 0])
      const wB = mat4Pt(worldMat, [axis2D[1][0], axis2D[1][1], 0])
      p1Ifc = [wA[0], wA[1]]
      p2Ifc = [wB[0], wB[1]]
      if (bounds) {
        const spanZ = bounds[1][2] - bounds[0][2]
        if (spanZ > 0.1 && typeof pset?.HeightM !== 'number') height = spanZ
        const spanY = bounds[1][1] - bounds[0][1]
        const spanX = bounds[1][0] - bounds[0][0]
        const nx = -ady / alen
        const ny = adx / alen
        let perpSpan: number | null = null
        if (solids[0]?.outerPoly && solids[0].outerPoly.length >= 3) {
          let pMin = Infinity
          let pMax = -Infinity
          for (const [px, py] of solids[0].outerPoly) {
            const lp = mat4Pt(solids[0].localMat, [px, py, 0])
            const proj = lp[0] * nx + lp[1] * ny
            if (proj < pMin) pMin = proj
            if (proj > pMax) pMax = proj
          }
          perpSpan = pMax - pMin
        } else if (Math.abs(adx) > 0.98 * alen) {
          perpSpan = spanY
        } else if (Math.abs(ady) > 0.98 * alen) {
          perpSpan = spanX
        }
        if (perpSpan !== null && perpSpan >= 0.03 && perpSpan <= 1.2 && typeof pset?.ThicknessM !== 'number') {
          thickness = perpSpan
        }
      }
    } else if (
      solids.length === 1 &&
      solids[0]!.profileKind === 'polygon' &&
      solids[0]!.outerPoly?.length === 4 &&
      bounds
    ) {
      // Handle arbitrary-angle rectangular polygon-profile walls (common in ArchiCAD/FreeCAD)
      const s0 = solids[0]!
      const worldZAxis = mat4Dir(worldMat, [0, 0, 1])
      if (Math.abs(worldZAxis[2]) < 0.5 && !pset) continue
      const spanZ = bounds[1][2] - bounds[0][2]
      if (spanZ < 0.15) continue
      if (typeof pset?.HeightM !== 'number') height = spanZ
      const comb = mat4Mul(worldMat, s0.localMat)
      const q = s0.outerPoly!.map(([x, y]) => {
        const wp = mat4Pt(comb, [x, y, 0])
        return [wp[0], wp[1]] as Vec2
      })
      const e01 = Math.hypot(q[1]![0] - q[0]![0], q[1]![1] - q[0]![1])
      const e12 = Math.hypot(q[2]![0] - q[1]![0], q[2]![1] - q[1]![1])
      if (e01 >= e12) {
        p1Ifc = [(q[0]![0] + q[3]![0]) / 2, (q[0]![1] + q[3]![1]) / 2]
        p2Ifc = [(q[1]![0] + q[2]![0]) / 2, (q[1]![1] + q[2]![1]) / 2]
        if (typeof pset?.ThicknessM !== 'number') thickness = Math.max(0.05, Math.min(1.2, e12))
      } else {
        p1Ifc = [(q[0]![0] + q[1]![0]) / 2, (q[0]![1] + q[1]![1]) / 2]
        p2Ifc = [(q[3]![0] + q[2]![0]) / 2, (q[3]![1] + q[2]![1]) / 2]
        if (typeof pset?.ThicknessM !== 'number') thickness = Math.max(0.05, Math.min(1.2, e01))
      }
    } else if (bounds) {
      const spanX = bounds[1][0] - bounds[0][0]
      const spanY = bounds[1][1] - bounds[0][1]
      const spanZ = bounds[1][2] - bounds[0][2]
      // Skip non-vertical gable infill triangles (extruded horizontally along local X/Y)
      const worldZAxis = mat4Dir(worldMat, [0, 0, 1])
      if (Math.abs(worldZAxis[2]) < 0.5 && !pset) continue
      if (spanZ < 0.15) continue
      if (typeof pset?.HeightM !== 'number') height = spanZ

      if (spanX >= spanY) {
        const midY = (bounds[0][1] + bounds[1][1]) / 2
        const wA = mat4Pt(worldMat, [bounds[0][0], midY, bounds[0][2]])
        const wB = mat4Pt(worldMat, [bounds[1][0], midY, bounds[0][2]])
        p1Ifc = [wA[0], wA[1]]
        p2Ifc = [wB[0], wB[1]]
        if (typeof pset?.ThicknessM !== 'number') thickness = Math.max(0.05, Math.min(1.2, spanY))
      } else {
        const midX = (bounds[0][0] + bounds[1][0]) / 2
        const wA = mat4Pt(worldMat, [midX, bounds[0][1], bounds[0][2]])
        const wB = mat4Pt(worldMat, [midX, bounds[1][1], bounds[0][2]])
        p1Ifc = [wA[0], wA[1]]
        p2Ifc = [wB[0], wB[1]]
        if (typeof pset?.ThicknessM !== 'number') thickness = Math.max(0.05, Math.min(1.2, spanX))
      }
    }

    if (!p1Ifc || !p2Ifc) continue
    const dx = p2Ifc[0] - p1Ifc[0]
    const dy = p2Ifc[1] - p1Ifc[1]
    const len = Math.hypot(dx, dy)
    if (len < 0.05) continue

    const wallCommon = ex.getPset(wid, 'Pset_WallCommon')
    const isExt = wallCommon?.IsExternal === true
    const frontSide =
      typeof pset?.FrontSide === 'string' ? pset.FrontSide : isExt ? 'exterior' : 'interior'
    const backSide = typeof pset?.BackSide === 'string' ? pset.BackSide : 'interior'

    height = Math.max(0.2, height)
    thickness = Math.max(0.05, thickness)

    const pascalWallId = nextId('wall', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    registerNode(
      {
        object: 'node',
        id: pascalWallId,
        type: 'wall',
        name: asStr(ent.args[2]) || `Wall ${stats.walls + 1}`,
        parentId: storey.pascalLevelId,
        visible: true,
        start: ifcToPascal2(p1Ifc, offsetXZ),
        end: ifcToPascal2(p2Ifc, offsetXZ),
        height: round3(height),
        thickness: round3(thickness),
        frontSide,
        backSide,
        exteriorMaterial: matPreset(frontSide === 'exterior' ? '#D8CEC2' : '#E2DFD8', 0.86, 0.02),
        interiorMaterial: matPreset('#E2DFD8', 0.9, 0.0),
        children: [],
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      storey.pascalLevelId,
    )

    const basis: WallBasis = {
      pascalWallId,
      storey,
      p1Ifc,
      p2Ifc,
      dirIfc: [dx / len, dy / len],
      length: len,
      thickness,
      height,
    }
    wallBasisByIfcId.set(wid, basis)
    const lvlArr = wallBasesByLevelId.get(storey.pascalLevelId) ?? []
    lvlArr.push(basis)
    wallBasesByLevelId.set(storey.pascalLevelId, lvlArr)
    stats.walls++
  }

  // 4. Reconstruct Doors & Windows (IFCDOOR / IFCWINDOW), deferring roof-hosted skylights to Section 6b
  const deferredSkylights: Array<{
    eid: number
    ent: StepEntity
    worldMat: Mat4
    worldCenter: Vec3
    localSpanX: number
    localSpanY: number
    hostIfcRoofId: number | null
  }> = []

  const openingProducts = [
    ...(parsed.byType.get('IFCDOOR') ?? []).map((id) => ({ id, kind: 'door' as const })),
    ...(parsed.byType.get('IFCWINDOW') ?? []).map((id) => ({ id, kind: 'window' as const })),
  ]
  for (const { id: eid, kind } of openingProducts) {
    const ent = parsed.entities.get(eid)
    if (!ent) continue
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const bounds = combineSolidsBounds(solids)

    const openId = fillToOpening.get(eid)
    const hostIfcWallId = openId !== undefined ? openingToWall.get(openId) : undefined
    let host = hostIfcWallId !== undefined ? wallBasisByIfcId.get(hostIfcWallId) : undefined

    // Compute world center & minZ of opening (prefer IFCOPENINGELEMENT bounds if present, else element bounds)
    const openEnt = openId !== undefined ? parsed.entities.get(openId) : undefined
    const openSolids = openEnt ? ex.extractProductSolids(openEnt).solids : []
    const openBounds = combineSolidsBounds(openSolids)
    const geomMat = openBounds && openEnt ? ex.evalPlacement(openEnt.args[5]) : worldMat
    const activeBounds = openBounds ?? bounds

    let worldCenter: Vec3 = [geomMat[3], geomMat[7], geomMat[11]]
    let worldMinZ = geomMat[11]
    let geomSpanX = 0
    let geomSpanZ = 0
    let openingWorldCorners: Vec3[] | null = null
    if (activeBounds) {
      openingWorldCorners = transformBoxCorners(geomMat, activeBounds[0], activeBounds[1])
      const [wMin, wMax] = computeBounds3(openingWorldCorners)
      worldCenter = [(wMin[0] + wMax[0]) / 2, (wMin[1] + wMax[1]) / 2, (wMin[2] + wMax[2]) / 2]
      worldMinZ = wMin[2]
      geomSpanZ = wMax[2] - wMin[2]
      geomSpanX = Math.max(wMax[0] - wMin[0], wMax[1] - wMin[1])
    }

    // Detect roof-hosted skylights (`IFCWINDOW.SKYLIGHT`, `Pset_PascalSkylight`, roof-voiding opening, or unhosted skylight name)
    if (kind === 'window') {
      const hostEnt = hostIfcWallId !== undefined ? parsed.entities.get(hostIfcWallId) : undefined
      const isRoofVoidHost =
        hostEnt !== undefined &&
        (hostEnt.type === 'IFCROOF' || (hostEnt.type === 'IFCSLAB' && asEnum(hostEnt.args[8]) === 'ROOF'))
      const skyPset = ex.getPset(eid, 'Pset_PascalSkylight')
      const winPredef = asEnum(ent.args[10])
      const nameAndType = `${asStr(ent.args[2])} ${asStr(ent.args[4])}`
      const isExplicitSkylight =
        winPredef === 'SKYLIGHT' ||
        skyPset !== undefined ||
        isRoofVoidHost ||
        (!host && /(?:skylight|rooflight|roof[\s_-]*window)/i.test(nameAndType))
      if (isExplicitSkylight) {
        const resolvedRoofId = isRoofVoidHost
          ? hostEnt.type === 'IFCROOF'
            ? hostEnt.id
            : aggParent.get(hostEnt.id) ?? hostEnt.id
          : null
        // Pre-rotation local solid spans scaled by geomMat X/Y column norms prevent 45/90-deg AABB inflation (`P2-BUG-08`)
        const scaleX = Math.hypot(geomMat[0], geomMat[4], geomMat[8]) || 1
        const scaleY = Math.hypot(geomMat[1], geomMat[5], geomMat[9]) || 1
        const localSpanX = activeBounds ? (activeBounds[1][0] - activeBounds[0][0]) * scaleX : 0
        const localSpanY = activeBounds ? (activeBounds[1][1] - activeBounds[0][1]) * scaleY : 0
        deferredSkylights.push({
          eid,
          ent,
          worldMat,
          worldCenter,
          localSpanX,
          localSpanY,
          hostIfcRoofId: resolvedRoofId,
        })
        continue
      }
    }

    // Proximity fallback if external IFC omitted IFCRELFILLSELEMENT
    if (!host) {
      const storey = resolveStoreyCtx(eid)
      const candidates = wallBasesByLevelId.get(storey.pascalLevelId) ?? []
      let bestDist = Infinity
      for (const wb of candidates) {
        const rx = worldCenter[0] - wb.p1Ifc[0]
        const ry = worldCenter[1] - wb.p1Ifc[1]
        const u = rx * wb.dirIfc[0] + ry * wb.dirIfc[1]
        if (u < -0.25 || u > wb.length + 0.25) continue
        const perp = Math.abs(rx * -wb.dirIfc[1] + ry * wb.dirIfc[0])
        if (perp <= Math.max(wb.thickness + 0.35, 0.5) && perp < bestDist) {
          bestDist = perp
          host = wb
        }
      }
    }
    if (!host) {
      warnings.push(`Skipped unhosted ${kind.toUpperCase()} #${eid} (${asStr(ent.args[2]) || eid}).`)
      continue
    }

    // Project opening world corners onto the host wall's tangent direction so horizontally-extruded
    // openings recover exact opening width regardless of local axis rotation
    if (openingWorldCorners) {
      let uMin = Infinity
      let uMax = -Infinity
      for (const c of openingWorldCorners) {
        const u = (c[0] - host.p1Ifc[0]) * host.dirIfc[0] + (c[1] - host.p1Ifc[1]) * host.dirIfc[1]
        if (u < uMin) uMin = u
        if (u > uMax) uMax = u
      }
      if (Number.isFinite(uMin) && Number.isFinite(uMax) && uMax - uMin > 0.05) {
        geomSpanX = uMax - uMin
      }
    }

    const pset = ex.getPset(eid, kind === 'door' ? 'Pset_PascalDoor' : 'Pset_PascalWindow')
    const attrHeight = ent.args[8] !== null ? asNum(ent.args[8], 0) * ex.lengthScale : 0
    const attrWidth = ent.args[9] !== null ? asNum(ent.args[9], 0) * ex.lengthScale : 0
    const width =
      typeof pset?.WidthM === 'number' && pset.WidthM > 0.1
        ? pset.WidthM
        : attrWidth > 0.1
          ? attrWidth
          : geomSpanX > 0.1
            ? geomSpanX
            : kind === 'door'
              ? 0.914
              : 1.219
    const height =
      typeof pset?.HeightM === 'number' && pset.HeightM > 0.1
        ? pset.HeightM
        : attrHeight > 0.1
          ? attrHeight
          : geomSpanZ > 0.1
            ? geomSpanZ
            : kind === 'door'
              ? 2.032
              : 1.219

    const rawU =
      typeof pset?.AlongUM === 'number'
        ? pset.AlongUM
        : (worldCenter[0] - host.p1Ifc[0]) * host.dirIfc[0] +
          (worldCenter[1] - host.p1Ifc[1]) * host.dirIfc[1]
    const safeW = Math.min(width, Math.max(0.2, host.length - 0.04))
    const alongU = Math.max(safeW / 2 + 0.01, Math.min(host.length - safeW / 2 - 0.01, rawU))
    const sillZ =
      typeof pset?.SillHeightM === 'number'
        ? Math.max(0, pset.SillHeightM)
        : Math.max(0, worldMinZ - host.storey.worldZBase)
    const centerY = sillZ + height / 2

    if (kind === 'door') {
      const doorType = typeof pset?.DoorType === 'string' && pset.DoorType ? pset.DoorType : 'hinged'
      const doorId = nextId('door', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
      const isGarage = doorType === 'garage-sectional'
      const isGlass = doorType === 'sliding' || doorType === 'french'
      registerNode(
        {
          object: 'node',
          id: doorId,
          type: 'door',
          name: asStr(ent.args[2]) || `Door ${stats.doors + 1}`,
          ...(typeof pset?.Mark === 'string' ? { mark: pset.Mark } : {}),
          parentId: host.pascalWallId,
          wallId: host.pascalWallId,
          visible: true,
          position: [round3(alongU), round3(centerY), 0],
          rotation: [0, 0, 0],
          width: round3(safeW),
          height: round3(height),
          side: typeof pset?.Side === 'string' ? pset.Side : 'front',
          doorType,
          doorCategory: typeof pset?.DoorCategory === 'string' ? pset.DoorCategory : isGarage ? 'garage' : 'interior',
          openingShape: 'rectangle',
          leafCount: typeof pset?.LeafCount === 'number' ? pset.LeafCount : isGlass || doorType === 'double' ? 2 : 1,
          garagePanelCount: 4,
          handle: !isGarage,
          segments: isGlass
            ? [{ type: 'glass', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.015, panelInset: 0.03 }]
            : [{ type: 'panel', heightRatio: 1, columnRatios: [1], dividerThickness: 0.02, panelDepth: 0.01, panelInset: 0.025 }],
          material: matPreset(isGlass ? '#3D3834' : '#E6E3DC', 0.6, isGlass ? 0.15 : 0.05),
          metadata: { ifcGlobalId: asStr(ent.args[0]) },
        },
        host.pascalWallId,
      )
      stats.doors++
    } else {
      const windowType = typeof pset?.WindowType === 'string' && pset.WindowType ? pset.WindowType : 'casement'
      const winId = nextId('window', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
      registerNode(
        {
          object: 'node',
          id: winId,
          type: 'window',
          name: asStr(ent.args[2]) || `Window ${stats.windows + 1}`,
          ...(typeof pset?.Mark === 'string' ? { mark: pset.Mark } : {}),
          parentId: host.pascalWallId,
          wallId: host.pascalWallId,
          visible: true,
          position: [round3(alongU), round3(centerY), 0],
          rotation: [0, 0, 0],
          width: round3(safeW),
          height: round3(height),
          sillHeight: round3(sillZ),
          windowType,
          openingShape: 'rectangle',
          columnRatios: safeW >= 1.5 ? [0.5, 0.5] : [1],
          rowRatios: height >= 1.5 ? [0.5, 0.5] : [1],
          sill: sillZ > 0,
          shutters: 'none',
          material: matPreset('#3D3834', 0.45, 0.18),
          metadata: { ifcGlobalId: asStr(ent.args[0]), sillHeightM: round3(sillZ) },
        },
        host.pascalWallId,
      )
      stats.windows++
    }
  }

  // Helper: extract 2D world polygon + holes from an entity's extruded solid or B-Rep
  const extractPolygonInPascalXZ = (
    worldMat: Mat4,
    solids: ExtractedSolid[],
  ): { outer: Vec2[]; holes: Vec2[][]; minZ: number; maxZ: number } | null => {
    if (solids.length === 0) return null
    const primary = solids.find((s) => s.outerPoly && s.outerPoly.length >= 3) ?? solids[0]!
    const combMat = mat4Mul(worldMat, primary.localMat)
    const worldCorners = transformBoxCorners(worldMat, primary.localMin, primary.localMax)
    const [wMin, wMax] = computeBounds3(worldCorners)

    if (primary.outerPoly && primary.outerPoly.length >= 3) {
      const outer = dedupePolygon(
        primary.outerPoly.map(([x, y]) => {
          const wp = mat4Pt(combMat, [x, y, 0])
          return ifcToPascal2([wp[0], wp[1]], offsetXZ)
        }),
      )
      const holes = (primary.holePolys ?? [])
        .map((h) =>
          dedupePolygon(
            h.map(([x, y]) => {
              const wp = mat4Pt(combMat, [x, y, 0])
              return ifcToPascal2([wp[0], wp[1]], offsetXZ)
            }),
          ),
        )
        .filter((h) => h.length >= 3)
      if (outer.length >= 3 && polygonAreaAbs(outer) > 1e-4) {
        return { outer, holes, minZ: wMin[2], maxZ: wMax[2] }
      }
    }
    // Fallback rectangle from world AABB
    if (wMax[0] - wMin[0] > 0.05 && wMax[1] - wMin[1] > 0.05) {
      const outer: Vec2[] = [
        ifcToPascal2([wMin[0], wMin[1]], offsetXZ),
        ifcToPascal2([wMax[0], wMin[1]], offsetXZ),
        ifcToPascal2([wMax[0], wMax[1]], offsetXZ),
        ifcToPascal2([wMin[0], wMax[1]], offsetXZ),
      ]
      return { outer, holes: [], minZ: wMin[2], maxZ: wMax[2] }
    }
    return null
  }

  // 5. Reconstruct Slabs (IFCSLAB), Ceilings (IFCCOVERING), Spaces/Rooms (IFCSPACE)
  for (const sid of parsed.byType.get('IFCSLAB') ?? []) {
    if (roofChildSlabs.has(sid) || ex.isGeneratedSynthetic(sid)) continue
    const ent = parsed.entities.get(sid)
    if (!ent) continue
    if (asEnum(ent.args[8]) === 'ROOF') continue
    const storey = resolveStoreyCtx(sid)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const polyData = extractPolygonInPascalXZ(worldMat, solids)
    if (!polyData) continue

    const pset = ex.getPset(sid, 'Pset_PascalSlab')
    const thick =
      typeof pset?.ThicknessM === 'number'
        ? pset.ThicknessM
        : Math.max(0.02, polyData.maxZ - polyData.minZ)
    const elev =
      typeof pset?.ElevationM === 'number'
        ? pset.ElevationM
        : polyData.maxZ - storey.worldZBase
    const slabId = nextId('slab', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    registerNode(
      {
        object: 'node',
        id: slabId,
        type: 'slab',
        name: asStr(ent.args[2]) || `Slab ${stats.slabs + 1}`,
        parentId: storey.pascalLevelId,
        visible: true,
        polygon: polyData.outer,
        holes: polyData.holes,
        elevation: round3(elev),
        thickness: round3(thick),
        recessed: pset?.Recessed === true,
        autoFromWalls: false,
        material: matPreset('#CBBAA2', 0.78, 0.02),
        metadata: {
          ...(typeof pset?.IsOutdoor === 'boolean' ? { isOutdoor: pset.IsOutdoor } : {}),
          ifcGlobalId: asStr(ent.args[0]),
        },
      },
      storey.pascalLevelId,
    )
    stats.slabs++
  }

  for (const cid of parsed.byType.get('IFCCOVERING') ?? []) {
    const ent = parsed.entities.get(cid)
    if (!ent) continue
    const pset = ex.getPset(cid, 'Pset_PascalCeiling')
    const predefined = asEnum(ent.args[8])
    if (!pset && predefined !== 'CEILING') continue
    const storey = resolveStoreyCtx(cid)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const polyData = extractPolygonInPascalXZ(worldMat, solids)
    if (!polyData) continue

    const height =
      typeof pset?.HeightM === 'number'
        ? pset.HeightM
        : Math.max(1.5, polyData.minZ - storey.worldZBase)
    const ceilId = nextId('ceiling', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    registerNode(
      {
        object: 'node',
        id: ceilId,
        type: 'ceiling',
        name: asStr(ent.args[2]) || `Ceiling ${stats.ceilings + 1}`,
        parentId: storey.pascalLevelId,
        visible: true,
        polygon: polyData.outer,
        holes: polyData.holes,
        height: round3(height),
        autoFromWalls: false,
        children: [],
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      storey.pascalLevelId,
    )
    stats.ceilings++
  }

  for (const spId of parsed.byType.get('IFCSPACE') ?? []) {
    const ent = parsed.entities.get(spId)
    if (!ent) continue
    const storey = resolveStoreyCtx(spId)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const polyData = extractPolygonInPascalXZ(worldMat, solids)
    if (!polyData) continue

    const pset = ex.getPset(spId, 'Pset_PascalSpace')
    const rawName = asStr(ent.args[2])
    const longName = asStr(ent.args[7])
    const roomName =
      typeof pset?.RoomName === 'string' && pset.RoomName
        ? pset.RoomName
        : longName || rawName || `Room ${stats.zones + 1}`
    const roomNumber =
      typeof pset?.RoomNumber === 'string'
        ? pset.RoomNumber
        : longName && rawName && rawName !== longName
          ? rawName
          : ''
    const ceilH =
      typeof pset?.CeilingHeightM === 'number'
        ? pset.CeilingHeightM
        : Math.max(1.8, polyData.maxZ - polyData.minZ || storey.levelHeight)
    const zoneId = nextId('zone', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    registerNode(
      {
        object: 'node',
        id: zoneId,
        type: 'zone',
        name: roomName,
        ...(roomNumber ? { roomNumber } : {}),
        parentId: storey.pascalLevelId,
        visible: true,
        spaceRole: 'room',
        polygon: polyData.outer,
        color: typeof pset?.Color === 'string' ? pset.Color : '#D8CFC2',
        ceilingHeight: round3(ceilH),
        wallFinish: typeof pset?.WallFinish === 'string' ? pset.WallFinish : '',
        floorFinish: typeof pset?.FloorFinish === 'string' ? pset.FloorFinish : '',
        ceilingFinish: typeof pset?.CeilingFinish === 'string' ? pset.CeilingFinish : '',
        autoFromWalls: false,
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      storey.pascalLevelId,
    )
    stats.zones++
  }

  // 6. Reconstruct Roofs (IFCROOF)
  const roofParentByLevel = new Map<string, string>()
  const ensureRoofParent = (storey: StoreyCtx): string => {
    const existing = roofParentByLevel.get(storey.pascalLevelId)
    if (existing) return existing
    const rid = nextId('roof')
    registerNode(
      {
        object: 'node',
        id: rid,
        type: 'roof',
        name: 'Roof Assembly',
        parentId: storey.pascalLevelId,
        visible: true,
        position: [0, 0, 0],
        rotation: 0,
        children: [],
        metadata: {},
      },
      storey.pascalLevelId,
    )
    roofParentByLevel.set(storey.pascalLevelId, rid)
    return rid
  }

  const roofTypeFromEnum = (raw: string | null): string => {
    switch (raw) {
      case 'FLAT_ROOF': return 'flat'
      case 'SHED_ROOF': return 'shed'
      case 'HIP_ROOF': return 'hip'
      case 'HIPPED_GABLE_ROOF': return 'dutch'
      case 'MANSARD_ROOF': return 'mansard'
      case 'DOME_ROOF': return 'conical'
      default: return 'gable'
    }
  }

  type ImportedRoofSegRec = {
    ifcRoofId: number
    pascalId: string
    storey: StoreyCtx
    posPascal: Vec3
    rotY: number
    width: number
    depth: number
  }
  const roofSegRecords: ImportedRoofSegRec[] = []
  const roofSegByIfcId = new Map<number, ImportedRoofSegRec>()
  const roofSegByPascalId = new Map<string, ImportedRoofSegRec>()
  const roofSegBySourcePascalId = new Map<string, ImportedRoofSegRec>()

  for (const rid of parsed.byType.get('IFCROOF') ?? []) {
    const ent = parsed.entities.get(rid)
    if (!ent) continue
    const storey = resolveStoreyCtx(rid)
    const pset = ex.getPset(rid, 'Pset_PascalRoof')
    const worldMat = ex.evalPlacement(ent.args[5])

    let roofType = typeof pset?.RoofType === 'string' ? pset.RoofType : roofTypeFromEnum(asEnum(ent.args[8]))
    let width = typeof pset?.WidthM === 'number' ? pset.WidthM : 0
    let depth = typeof pset?.DepthM === 'number' ? pset.DepthM : 0
    let pitch = typeof pset?.PitchDeg === 'number' ? pset.PitchDeg : 26.5
    let rotY = typeof pset?.RotationRad === 'number' ? pset.RotationRad : Math.atan2(worldMat[4], worldMat[0])
    const overhang = typeof pset?.OverhangM === 'number' ? pset.OverhangM : 0.28
    const deckThickness = typeof pset?.DeckThicknessM === 'number' ? pset.DeckThicknessM : 0.22
    const wallHeight = typeof pset?.WallHeightM === 'number' ? pset.WallHeightM : 0.15

    let posPascal: Vec3
    if (
      typeof pset?.BasePosXM === 'number' &&
      typeof pset?.BasePosYM === 'number' &&
      typeof pset?.BasePosZM === 'number'
    ) {
      const worldIfc = mat4Pt(storey.buildingWorldMat, [pset.BasePosXM, -pset.BasePosZM, pset.BasePosYM])
      posPascal = [
        round3(worldIfc[0] + offsetXZ[0]),
        round3(pset.BasePosYM),
        round3(-worldIfc[1] + offsetXZ[1]),
      ]
      rotY = (typeof pset.RotationRad === 'number' ? pset.RotationRad : 0) + storey.buildingYaw
    } else {
      // Derive from own solids or aggregated child roof slabs
      const worldPts: Vec3[] = []
      const own = ex.extractProductSolids(ent).solids
      for (const s of own) worldPts.push(...transformBoxCorners(worldMat, s.localMin, s.localMax))
      for (const kidId of aggChildren.get(rid) ?? []) {
        const kid = parsed.entities.get(kidId)
        if (!kid) continue
        const kMat = ex.evalPlacement(kid.args[5])
        for (const s of ex.extractProductSolids(kid).solids) {
          worldPts.push(...transformBoxCorners(kMat, s.localMin, s.localMax))
        }
      }
      if (worldPts.length > 0) {
        const [wMin, wMax] = computeBounds3(worldPts)
        if (width <= 0.1) width = Math.max(0.5, wMax[0] - wMin[0])
        if (depth <= 0.1) depth = Math.max(0.5, wMax[1] - wMin[1])
        const rise = Math.max(0, wMax[2] - wMin[2] - deckThickness)
        if (typeof pset?.PitchDeg !== 'number') {
          if (roofType === 'flat' || rise < 0.15) {
            roofType = 'flat'
            pitch = 0
          } else {
            const halfSpan = Math.max(0.25, depth / 2)
            pitch = Math.min(60, Math.max(2, (Math.atan2(rise, halfSpan) * 180) / Math.PI))
          }
        }
        posPascal = [
          round3((wMin[0] + wMax[0]) / 2 + offsetXZ[0]),
          round3(wMin[2] - storey.worldZBase),
          round3(-(wMin[1] + wMax[1]) / 2 + offsetXZ[1]),
        ]
        rotY = typeof pset?.RotationRad === 'number' ? pset.RotationRad : 0
      } else {
        posPascal = ifcToPascal3([worldMat[3], worldMat[7], worldMat[11] - storey.worldZBase], offsetXZ)
        if (width <= 0.1) width = 6
        if (depth <= 0.1) depth = 4
      }
    }

    const parentRoofId = ensureRoofParent(storey)
    const rsegId = nextId('rseg', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    registerNode(
      {
        object: 'node',
        id: rsegId,
        type: 'roof-segment',
        name: asStr(ent.args[2]) || `Roof Segment ${stats.roofs + 1}`,
        parentId: parentRoofId,
        visible: true,
        roofType,
        position: posPascal,
        rotation: round4(rotY),
        width: round3(Math.max(0.5, width)),
        depth: round3(Math.max(0.5, depth)),
        pitch: Number(Math.max(0, Math.min(75, pitch)).toFixed(2)),
        overhang: round3(overhang),
        wallHeight: round3(wallHeight),
        deckThickness: round3(deckThickness),
        shingleThickness: 0.05,
        topMaterial: matPreset('#4E5156', 0.78, 0.08),
        wallMaterial: matPreset('#D8CEC2', 0.86, 0.02),
        edgeMaterial: matPreset('#484440', 0.65, 0.15),
        children: [],
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      parentRoofId,
    )
    const rec: ImportedRoofSegRec = {
      ifcRoofId: rid,
      pascalId: rsegId,
      storey,
      posPascal,
      rotY,
      width: Math.max(0.5, width),
      depth: Math.max(0.5, depth),
    }
    roofSegRecords.push(rec)
    roofSegByIfcId.set(rid, rec)
    roofSegByPascalId.set(rsegId, rec)
    if (typeof pset?.PascalId === 'string' && pset.PascalId) {
      roofSegBySourcePascalId.set(pset.PascalId, rec)
    }
    stats.roofs++
  }

  // Standalone `IFCSLAB.ROOF` slabs not aggregated under an `IFCROOF` become flat `roof-segment`s so roof-hosted skylights/chimneys attach cleanly (`P2-BUG-07`)
  for (const sid of parsed.byType.get('IFCSLAB') ?? []) {
    if (roofChildSlabs.has(sid) || ex.isGeneratedSynthetic(sid)) continue
    const ent = parsed.entities.get(sid)
    if (!ent || asEnum(ent.args[8]) !== 'ROOF') continue
    const storey = resolveStoreyCtx(sid)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const bounds = combineSolidsBounds(solids)
    if (!bounds) continue
    const [wMin, wMax] = computeBounds3(transformBoxCorners(worldMat, bounds[0], bounds[1]))
    const scaleX = Math.hypot(worldMat[0], worldMat[4], worldMat[8]) || 1
    const scaleY = Math.hypot(worldMat[1], worldMat[5], worldMat[9]) || 1
    const width = Math.max(0.5, (bounds[1][0] - bounds[0][0]) * scaleX)
    const depth = Math.max(0.5, (bounds[1][1] - bounds[0][1]) * scaleY)
    const deckThickness = Math.max(0.08, wMax[2] - wMin[2])
    const rotY = Math.atan2(worldMat[4], worldMat[0])
    const posPascal: Vec3 = [
      round3((wMin[0] + wMax[0]) / 2 + offsetXZ[0]),
      round3(wMin[2] - storey.worldZBase),
      round3(-(wMin[1] + wMax[1]) / 2 + offsetXZ[1]),
    ]
    const parentRoofId = ensureRoofParent(storey)
    const rsegId = nextId('rseg')
    registerNode(
      {
        object: 'node',
        id: rsegId,
        type: 'roof-segment',
        name: asStr(ent.args[2]) || `Roof Slab ${stats.roofs + 1}`,
        parentId: parentRoofId,
        visible: true,
        roofType: 'flat',
        position: posPascal,
        rotation: round4(rotY),
        width: round3(width),
        depth: round3(depth),
        pitch: 0,
        overhang: 0.15,
        wallHeight: 0,
        deckThickness: round3(deckThickness),
        shingleThickness: 0.05,
        topMaterial: matPreset('#4E5156', 0.78, 0.08),
        wallMaterial: matPreset('#D8CEC2', 0.86, 0.02),
        edgeMaterial: matPreset('#484440', 0.65, 0.15),
        children: [],
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      parentRoofId,
    )
    const rec: ImportedRoofSegRec = {
      ifcRoofId: sid,
      pascalId: rsegId,
      storey,
      posPascal,
      rotY,
      width,
      depth,
    }
    roofSegRecords.push(rec)
    roofSegByIfcId.set(sid, rec)
    roofSegByPascalId.set(rsegId, rec)
    stats.roofs++
  }

  // 6b. Reconstruct Roof-Hosted Skylights, Chimneys (IFCCHIMNEY) & Mechanical Roof Features
  const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

  const matchRoofSegmentForPoint = (
    preferredPascalSegId: string | undefined,
    preferredIfcRoofId: number | null,
    storey: StoreyCtx,
    worldPascalX: number,
    worldPascalZ: number,
  ): ImportedRoofSegRec | null => {
    if (preferredPascalSegId && roofSegBySourcePascalId.has(preferredPascalSegId)) {
      return roofSegBySourcePascalId.get(preferredPascalSegId)!
    }
    if (preferredPascalSegId && roofSegByPascalId.has(preferredPascalSegId)) {
      return roofSegByPascalId.get(preferredPascalSegId)!
    }
    if (preferredIfcRoofId !== null && roofSegByIfcId.has(preferredIfcRoofId)) {
      return roofSegByIfcId.get(preferredIfcRoofId)!
    }
    let best: ImportedRoofSegRec | null = null
    let bestScore = Infinity
    for (const seg of roofSegRecords) {
      const dx = worldPascalX - seg.posPascal[0]
      const dz = worldPascalZ - seg.posPascal[2]
      const c = Math.cos(seg.rotY)
      const s = Math.sin(seg.rotY)
      // Inverse Three.js +Y yaw transform: world delta -> segment-local (lx, lz)
      const lx = dx * c - dz * s
      const lz = dx * s + dz * c
      const halfW = seg.width / 2 + 1.0
      const halfD = seg.depth / 2 + 1.0
      if (Math.abs(lx) <= halfW && Math.abs(lz) <= halfD) {
        const storeyPenalty = seg.storey.pascalLevelId === storey.pascalLevelId ? 0 : 100
        const dist = Math.hypot(lx, lz) + storeyPenalty
        if (dist < bestScore) {
          bestScore = dist
          best = seg
        }
      }
    }
    return best
  }

  const worldToRoofLocalXZ = (seg: ImportedRoofSegRec, wx: number, wz: number): [number, number] => {
    const dx = wx - seg.posPascal[0]
    const dz = wz - seg.posPascal[2]
    const c = Math.cos(seg.rotY)
    const s = Math.sin(seg.rotY)
    return [round3(dx * c - dz * s), round3(dx * s + dz * c)]
  }

  for (const item of deferredSkylights) {
    const { eid, ent, worldMat, worldCenter, localSpanX, localSpanY, hostIfcRoofId } = item
    const storey = resolveStoreyCtx(eid)
    const pset = ex.getPset(eid, 'Pset_PascalSkylight')
    const worldPascal = ifcToPascal3(
      [worldCenter[0], worldCenter[1], worldCenter[2] - storey.worldZBase],
      offsetXZ,
    )
    const seg = matchRoofSegmentForPoint(
      typeof pset?.RoofSegmentId === 'string' ? pset.RoofSegmentId : undefined,
      hostIfcRoofId,
      storey,
      worldPascal[0],
      worldPascal[2],
    )

    const attrH = ent.args[8] !== null ? asNum(ent.args[8], 0) * ex.lengthScale : 0
    const attrW = ent.args[9] !== null ? asNum(ent.args[9], 0) * ex.lengthScale : 0
    const widthM =
      isFin(pset?.WidthM) && pset.WidthM > 0.1
        ? pset.WidthM
        : localSpanX > 0.15
          ? localSpanX
          : attrW > 0.15
            ? attrW
            : 0.9
    const depthM =
      isFin(pset?.DepthM) && pset.DepthM > 0.1
        ? pset.DepthM
        : localSpanY > 0.15
          ? localSpanY
          : attrH > 0.15
            ? attrH
            : 1.2

    const hasExactLocal =
      seg !== null &&
      isFin(pset?.LocalPosXM) &&
      isFin(pset?.LocalPosZM)
    const [posX, posZ] = hasExactLocal
      ? [round3(pset!.LocalPosXM as number), round3(pset!.LocalPosZM as number)]
      : seg
        ? worldToRoofLocalXZ(seg, worldPascal[0], worldPascal[2])
        : [worldPascal[0], worldPascal[2]]
    const worldYaw = Math.atan2(worldMat[4], worldMat[0])
    const localRot =
      isFin(pset?.RotationRad)
        ? pset.RotationRad
        : seg
          ? worldYaw - seg.rotY
          : worldYaw

    const skyId = nextId('skylight', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    const parentId = seg ? seg.pascalId : storey.pascalLevelId
    const clampedW = round3(Math.max(0.2, widthM))
    const clampedD = round3(Math.max(0.2, depthM))
    const skyType = typeof pset?.SkylightType === 'string' ? pset.SkylightType : 'flat'
    registerNode(
      {
        object: 'node',
        id: skyId,
        type: 'skylight',
        name: asStr(ent.args[2]) || `Skylight ${stats.skylights + 1}`,
        parentId,
        ...(seg ? { roofSegmentId: seg.pascalId } : {}),
        visible: true,
        position: [posX, seg ? 0 : Math.max(0, worldPascal[1]), posZ],
        rotation: round4(localRot),
        width: clampedW,
        depth: clampedD,
        height: clampedD,
        skylightType: skyType,
        curb: isFin(pset?.CurbHeightM) ? pset.CurbHeightM > 0.005 : true,
        curbHeight: isFin(pset?.CurbHeightM) ? round3(Math.max(0, pset.CurbHeightM)) : 0.08,
        frameDepth: isFin(pset?.FrameDepthM) ? round3(Math.max(0.02, pset.FrameDepthM)) : 0.08,
        lanternHeight: isFin(pset?.LanternHeightM)
          ? round3(Math.max(0, pset.LanternHeightM))
          : skyType === 'lantern'
            ? 0.45
            : 0,
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      parentId,
    )
    stats.skylights++
  }

  for (const chId of parsed.byType.get('IFCCHIMNEY') ?? []) {
    const ent = parsed.entities.get(chId)
    if (!ent) continue
    const storey = resolveStoreyCtx(chId)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const bounds = combineSolidsBounds(solids)
    const pset = ex.getPset(chId, 'Pset_PascalChimney')

    let wCenter: Vec3 = [worldMat[3], worldMat[7], worldMat[11]]
    let spanX = 0.65
    let spanY = 0.65
    let spanZ = 1.2
    if (bounds) {
      const [wMin, wMax] = computeBounds3(transformBoxCorners(worldMat, bounds[0], bounds[1]))
      wCenter = [(wMin[0] + wMax[0]) / 2, (wMin[1] + wMax[1]) / 2, wMin[2]]
      // Pre-rotation local spans prevent 45/90-deg AABB inflation (`P2-BUG-08`)
      const scX = Math.hypot(worldMat[0], worldMat[4], worldMat[8]) || 1
      const scY = Math.hypot(worldMat[1], worldMat[5], worldMat[9]) || 1
      spanX = Math.max(0.25, (bounds[1][0] - bounds[0][0]) * scX)
      spanY = Math.max(0.25, (bounds[1][1] - bounds[0][1]) * scY)
      spanZ = Math.max(0.5, wMax[2] - wMin[2])
    }

    const worldPascal = ifcToPascal3([wCenter[0], wCenter[1], wCenter[2] - storey.worldZBase], offsetXZ)
    const seg = matchRoofSegmentForPoint(
      typeof pset?.RoofSegmentId === 'string' ? pset.RoofSegmentId : undefined,
      null,
      storey,
      worldPascal[0],
      worldPascal[2],
    )
    const hasExactLocal =
      seg !== null &&
      isFin(pset?.LocalPosXM) &&
      isFin(pset?.LocalPosZM)
    const [posX, posZ] = hasExactLocal
      ? [round3(pset!.LocalPosXM as number), round3(pset!.LocalPosZM as number)]
      : seg
        ? worldToRoofLocalXZ(seg, worldPascal[0], worldPascal[2])
        : [worldPascal[0], worldPascal[2]]
    const worldYaw = Math.atan2(worldMat[4], worldMat[0])
    const localRot =
      isFin(pset?.RotationRad)
        ? pset.RotationRad
        : seg
          ? worldYaw - seg.rotY
          : worldYaw

    const pascalChId = nextId('chimney', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    const parentId = seg ? seg.pascalId : storey.pascalLevelId
    const chWidth = isFin(pset?.WidthM) && pset.WidthM > 0.1 ? pset.WidthM : spanX
    const chDepth = isFin(pset?.DepthM) && pset.DepthM > 0.1 ? pset.DepthM : spanY
    const chAboveRidge =
      isFin(pset?.HeightAboveRidgeM) && pset.HeightAboveRidgeM > 0.05
        ? pset.HeightAboveRidgeM
        : Math.max(0.5, spanZ * 0.45)
    registerNode(
      {
        object: 'node',
        id: pascalChId,
        type: 'chimney',
        name: asStr(ent.args[2]) || `Chimney ${stats.chimneys + 1}`,
        parentId,
        ...(seg ? { roofSegmentId: seg.pascalId } : {}),
        visible: true,
        position: [posX, seg ? 0 : Math.max(0, worldPascal[1]), posZ],
        rotation: round4(localRot),
        width: round3(Math.max(0.25, chWidth)),
        depth: round3(Math.max(0.25, chDepth)),
        heightAboveRidge: round3(Math.max(0.3, chAboveRidge)),
        bodyShape: pset?.BodyShape === 'round' ? 'round' : 'square',
        flueCount: isFin(pset?.FlueCount) ? Math.max(0, Math.min(4, Math.round(pset.FlueCount))) : 1,
        cap: pset?.Cap !== false,
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      parentId,
    )
    stats.chimneys++
  }

  for (const pid of parsed.byType.get('IFCBUILDINGELEMENTPROXY') ?? []) {
    const pset = ex.getPset(pid, 'Pset_PascalRoofFeature')
    if (!pset) continue
    const ent = parsed.entities.get(pid)
    if (!ent) continue
    const storey = resolveStoreyCtx(pid)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const bounds = combineSolidsBounds(solids)
    let wCenter: Vec3 = [worldMat[3], worldMat[7], worldMat[11]]
    let spanX = 0.8
    let spanY = 0.8
    let spanZ = 0.45
    if (bounds) {
      const [wMin, wMax] = computeBounds3(transformBoxCorners(worldMat, bounds[0], bounds[1]))
      wCenter = [(wMin[0] + wMax[0]) / 2, (wMin[1] + wMax[1]) / 2, wMin[2]]
      const scX = Math.hypot(worldMat[0], worldMat[4], worldMat[8]) || 1
      const scY = Math.hypot(worldMat[1], worldMat[5], worldMat[9]) || 1
      spanX = Math.max(0.2, (bounds[1][0] - bounds[0][0]) * scX)
      spanY = Math.max(0.2, (bounds[1][1] - bounds[0][1]) * scY)
      spanZ = Math.max(0.1, wMax[2] - wMin[2])
    }
    const worldPascal = ifcToPascal3([wCenter[0], wCenter[1], wCenter[2] - storey.worldZBase], offsetXZ)
    const seg = matchRoofSegmentForPoint(
      typeof pset.RoofSegmentId === 'string' ? pset.RoofSegmentId : undefined,
      null,
      storey,
      worldPascal[0],
      worldPascal[2],
    )
    const hasExactLocal =
      seg !== null &&
      isFin(pset.LocalPosXM) &&
      isFin(pset.LocalPosZM)
    const [posX, posZ] = hasExactLocal
      ? [round3(pset.LocalPosXM as number), round3(pset.LocalPosZM as number)]
      : seg
        ? worldToRoofLocalXZ(seg, worldPascal[0], worldPascal[2])
        : [worldPascal[0], worldPascal[2]]
    const worldYaw = Math.atan2(worldMat[4], worldMat[0])
    const localRot = isFin(pset.RotationRad) ? pset.RotationRad : seg ? worldYaw - seg.rotY : worldYaw
    const nodeType =
      typeof pset.NodeType === 'string' &&
      ['roof-hatch', 'roof-chase', 'box-vent', 'turbine-vent'].includes(pset.NodeType)
        ? pset.NodeType
        : 'roof-hatch'
    const featId = nextId('rfeat', typeof pset.PascalId === 'string' ? pset.PascalId : undefined)
    const parentId = seg ? seg.pascalId : storey.pascalLevelId
    const rfWidth = isFin(pset.WidthM) && pset.WidthM > 0.1 ? pset.WidthM : spanX
    const rfDepth = isFin(pset.DepthM) && pset.DepthM > 0.1 ? pset.DepthM : spanY
    const rfHeight = isFin(pset.HeightM) && pset.HeightM > 0.05 ? pset.HeightM : spanZ
    registerNode(
      {
        object: 'node',
        id: featId,
        type: nodeType,
        name: asStr(ent.args[2]) || `Roof Feature ${stats.roofFeatures + 1}`,
        parentId,
        ...(seg ? { roofSegmentId: seg.pascalId } : {}),
        visible: true,
        position: [posX, seg ? 0 : Math.max(0, worldPascal[1]), posZ],
        rotation: round4(localRot),
        width: round3(Math.max(0.2, rfWidth)),
        depth: round3(Math.max(0.2, rfDepth)),
        height: round3(Math.max(0.1, rfHeight)),
        ...(typeof pset.Style === 'string' ? { style: pset.Style } : {}),
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      parentId,
    )
    stats.roofFeatures++
  }

  // 7. Reconstruct Stairs (IFCSTAIR) & Fences (IFCRAILING)
  for (const stId of parsed.byType.get('IFCSTAIR') ?? []) {
    const ent = parsed.entities.get(stId)
    if (!ent) continue
    const storey = resolveStoreyCtx(stId)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const bounds = combineSolidsBounds(solids)
    const pset = ex.getPset(stId, 'Pset_PascalStair')

    const width =
      typeof pset?.WidthM === 'number'
        ? pset.WidthM
        : bounds
          ? Math.max(0.6, Math.min(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1]))
          : 1.2
    const totalRise =
      typeof pset?.TotalRiseM === 'number'
        ? pset.TotalRiseM
        : bounds
          ? Math.max(0.2, bounds[1][2] - bounds[0][2])
          : 2.8
    const stepCount =
      typeof pset?.StepCount === 'number'
        ? Math.max(1, Math.round(pset.StepCount))
        : Math.max(2, Math.round(totalRise / 0.18))
    const rotY = typeof pset?.RotationRad === 'number' ? pset.RotationRad : Math.atan2(worldMat[4], worldMat[0])

    const stairId = nextId('stair', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    const pos = ifcToPascal3([worldMat[3], worldMat[7], worldMat[11] - storey.worldZBase], offsetXZ)
    registerNode(
      {
        object: 'node',
        id: stairId,
        type: 'stair',
        name: asStr(ent.args[2]) || `Stair ${stats.stairs + 1}`,
        parentId: storey.pascalLevelId,
        fromLevelId: storey.pascalLevelId,
        toLevelId: null,
        visible: true,
        position: pos,
        rotation: round4(rotY),
        stairType: typeof pset?.StairType === 'string' ? pset.StairType : 'straight',
        width: round3(width),
        totalRise: round3(totalRise),
        stepCount,
        railingMode: typeof pset?.RailingMode === 'string' ? pset.RailingMode : 'both',
        material: matPreset('#BFA98B', 0.72, 0.05),
        children: [],
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      storey.pascalLevelId,
    )
    stats.stairs++
  }

  for (const rlId of parsed.byType.get('IFCRAILING') ?? []) {
    const ent = parsed.entities.get(rlId)
    if (!ent) continue
    const storey = resolveStoreyCtx(rlId)
    const worldMat = ex.evalPlacement(ent.args[5])
    const { solids } = ex.extractProductSolids(ent)
    const bounds = combineSolidsBounds(solids)
    const pset = ex.getPset(rlId, 'Pset_PascalFence')
    if (!bounds && typeof pset?.LengthM !== 'number') continue

    const spanX = bounds ? bounds[1][0] - bounds[0][0] : 0
    const spanY = bounds ? bounds[1][1] - bounds[0][1] : 0
    const alongY = typeof pset?.LengthM !== 'number' && bounds !== null && spanY > spanX
    const len = typeof pset?.LengthM === 'number' ? pset.LengthM : alongY ? spanY : spanX
    if (len < 0.05) continue
    const p1W = alongY
      ? mat4Pt(worldMat, [(bounds![0][0] + bounds![1][0]) / 2, bounds![0][1], 0])
      : mat4Pt(worldMat, [bounds ? bounds[0][0] : 0, bounds ? (bounds[0][1] + bounds[1][1]) / 2 : 0, 0])
    const p2W = alongY
      ? mat4Pt(worldMat, [(bounds![0][0] + bounds![1][0]) / 2, bounds![1][1], 0])
      : mat4Pt(worldMat, [bounds ? bounds[1][0] : len, bounds ? (bounds[0][1] + bounds[1][1]) / 2 : 0, 0])
    const h = typeof pset?.HeightM === 'number' ? pset.HeightM : bounds ? Math.max(0.2, bounds[1][2] - bounds[0][2]) : 1.1
    const t =
      typeof pset?.ThicknessM === 'number'
        ? pset.ThicknessM
        : bounds
          ? Math.max(0.04, alongY ? spanX : spanY)
          : 0.05
    const fenceId = nextId('fence', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
    registerNode(
      {
        object: 'node',
        id: fenceId,
        type: 'fence',
        name: asStr(ent.args[2]) || `Fence ${stats.fences + 1}`,
        parentId: storey.pascalLevelId,
        visible: true,
        start: ifcToPascal2([p1W[0], p1W[1]], offsetXZ),
        end: ifcToPascal2([p2W[0], p2W[1]], offsetXZ),
        height: round3(h),
        thickness: round3(t),
        metadata: { ifcGlobalId: asStr(ent.args[0]) },
      },
      storey.pascalLevelId,
    )
    stats.fences++
  }

  // 8. Reconstruct Structural Beams & Columns (IFCBEAM / IFCCOLUMN)
  if (includeStructural) {
    for (const bid of parsed.byType.get('IFCBEAM') ?? []) {
      const ent = parsed.entities.get(bid)
      if (!ent) continue
      const storey = resolveStoreyCtx(bid)
      const worldMat = ex.evalPlacement(ent.args[5])
      const { solids } = ex.extractProductSolids(ent)
      const bounds = combineSolidsBounds(solids)
      const pset = ex.getPset(bid, 'Pset_PascalStructural')
      if (!bounds) continue

      const s0 = solids[0]
      const combMat = s0 ? mat4Mul(worldMat, s0.localMat) : worldMat
      const extDir = s0?.extrudeDir ?? [0, 0, 1]
      const extW = mat4Dir(combMat, extDir)
      const spanX = bounds[1][0] - bounds[0][0]
      const spanY = bounds[1][1] - bounds[0][1]
      const spanZ = bounds[1][2] - bounds[0][2]
      let wA: Vec3
      let wB: Vec3
      let rawWidthM: number
      let rawDepthM: number
      if (
        s0 &&
        (s0.rect || (s0.outerPoly && s0.outerPoly.length >= 3)) &&
        s0.depth &&
        s0.depth >= 0.05 &&
        Math.abs(extW[2]) < 0.707
      ) {
        // Standard IFC4 IfcBeamStandardCase / diagonal beam extruded horizontally along local Z
        let xDim: number
        let yDim: number
        let cx = 0
        let cy = 0
        if (s0.rect) {
          xDim = s0.rect.xDim
          yDim = s0.rect.yDim
        } else {
          let minX = Infinity
          let maxX = -Infinity
          let minY = Infinity
          let maxY = -Infinity
          for (const [px, py] of s0.outerPoly!) {
            if (px < minX) minX = px
            if (px > maxX) maxX = px
            if (py < minY) minY = py
            if (py > maxY) maxY = py
          }
          xDim = maxX - minX
          yDim = maxY - minY
          cx = (minX + maxX) / 2
          cy = (minY + maxY) / 2
        }
        wA = mat4Pt(combMat, [cx, cy, 0])
        wB = mat4Pt(combMat, [cx + extDir[0] * s0.depth, cy + extDir[1] * s0.depth, extDir[2] * s0.depth])
        const ux = mat4Dir(combMat, [1, 0, 0])
        rawWidthM = Math.abs(ux[2]) < 0.707 ? xDim : yDim
        rawDepthM = Math.abs(ux[2]) < 0.707 ? yDim : xDim
        const halfD = rawDepthM / 2
        wA = [wA[0], wA[1], wA[2] - halfD]
        wB = [wB[0], wB[1], wB[2] - halfD]
      } else {
        const alongX = spanX >= spanY
        wA = alongX
          ? mat4Pt(worldMat, [bounds[0][0], (bounds[0][1] + bounds[1][1]) / 2, bounds[0][2]])
          : mat4Pt(worldMat, [(bounds[0][0] + bounds[1][0]) / 2, bounds[0][1], bounds[0][2]])
        wB = alongX
          ? mat4Pt(worldMat, [bounds[1][0], (bounds[0][1] + bounds[1][1]) / 2, bounds[0][2]])
          : mat4Pt(worldMat, [(bounds[0][0] + bounds[1][0]) / 2, bounds[1][1], bounds[0][2]])
        rawWidthM = alongX ? spanY : spanX
        rawDepthM = spanZ
      }
      if (Math.hypot(wB[0] - wA[0], wB[1] - wA[1]) < 0.05) continue

      const widthIn = typeof pset?.WidthIn === 'number' ? pset.WidthIn : round3(rawWidthM * M_TO_INCH)
      const depthIn = typeof pset?.DepthIn === 'number' ? pset.DepthIn : round3(rawDepthM * M_TO_INCH)
      const elevY =
        typeof pset?.ElevationYM === 'number' ? pset.ElevationYM : round3(wA[2] - storey.worldZBase)
      const beamId = nextId('beam', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
      registerNode(
        {
          object: 'node',
          id: beamId,
          type: 'structural:beam',
          name: asStr(ent.args[2]) || `Beam ${stats.structuralMembers + 1}`,
          parentId: storey.pascalLevelId,
          visible: true,
          start: ifcToPascal2([wA[0], wA[1]], offsetXZ),
          end: ifcToPascal2([wB[0], wB[1]], offsetXZ),
          elevationY: elevY,
          widthIn: Math.max(1.5, widthIn),
          depthIn: Math.max(3.5, depthIn),
          designation: typeof pset?.Designation === 'string' ? pset.Designation : '',
          role: typeof pset?.Role === 'string' ? pset.Role : 'beam',
          species: typeof pset?.Species === 'string' ? pset.Species : '',
          metadata: { ifcGlobalId: asStr(ent.args[0]) },
        },
        storey.pascalLevelId,
      )
      stats.structuralMembers++
    }

    for (const cid of parsed.byType.get('IFCCOLUMN') ?? []) {
      const ent = parsed.entities.get(cid)
      if (!ent) continue
      const storey = resolveStoreyCtx(cid)
      const worldMat = ex.evalPlacement(ent.args[5])
      const { solids } = ex.extractProductSolids(ent)
      const bounds = combineSolidsBounds(solids)
      const pset = ex.getPset(cid, 'Pset_PascalStructural')

      const bottomY =
        typeof pset?.RawBottomYM === 'number'
          ? pset.RawBottomYM
          : (bounds ? mat4Pt(worldMat, [0, 0, bounds[0][2]])[2] : worldMat[11]) - storey.worldZBase
      const heightM =
        typeof pset?.HeightM === 'number'
          ? pset.HeightM
          : bounds
            ? Math.max(0.15, bounds[1][2] - bounds[0][2])
            : storey.levelHeight
      const widthIn =
        typeof pset?.WidthIn === 'number'
          ? pset.WidthIn
          : bounds
            ? Math.max(3.5, round3((bounds[1][0] - bounds[0][0]) * M_TO_INCH))
            : 5.5
      const depthIn =
        typeof pset?.DepthIn === 'number'
          ? pset.DepthIn
          : bounds
            ? Math.max(3.5, round3((bounds[1][1] - bounds[0][1]) * M_TO_INCH))
            : 5.5
      const colId = nextId('col', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
      registerNode(
        {
          object: 'node',
          id: colId,
          type: 'structural:column',
          name: asStr(ent.args[2]) || `Column ${stats.structuralMembers + 1}`,
          parentId: storey.pascalLevelId,
          visible: true,
          position: ifcToPascal3([worldMat[3], worldMat[7], bottomY], offsetXZ),
          heightM: round3(heightM),
          widthIn,
          depthIn,
          designation: typeof pset?.Designation === 'string' ? pset.Designation : '',
          axialLoadLbs: typeof pset?.AxialLoadLbs === 'number' ? pset.AxialLoadLbs : 0,
          metadata: { ifcGlobalId: asStr(ent.args[0]) },
        },
        storey.pascalLevelId,
      )
      stats.structuralMembers++
    }
  }

  // 9. Reconstruct MEP Linear Runs (stitched multi-segment polylines) & Devices/Panels/Equipment
  if (includeMep) {
    type LinearSeg = {
      entityId: number
      storey: StoreyCtx
      a: Vec3
      b: Vec3
      segIndex: number
      name: string
      pset: Record<string, string | number | boolean>
      radiusM?: number
      rectSizeM?: [number, number]
    }

    const collectLinearRuns = (
      ifcType: 'IFCPIPESEGMENT' | 'IFCDUCTSEGMENT' | 'IFCCABLECARRIERSEGMENT',
      psetName: string,
    ): Map<string, LinearSeg[]> => {
      const groups = new Map<string, LinearSeg[]>()
      for (const sid of parsed.byType.get(ifcType) ?? []) {
        const ent = parsed.entities.get(sid)
        if (!ent) continue
        const storey = resolveStoreyCtx(sid)
        const worldMat = ex.evalPlacement(ent.args[5])
        const { solids } = ex.extractProductSolids(ent)
        const solid = solids[0]
        if (!solid) continue
        const combMat = mat4Mul(worldMat, solid.localMat)
        const depth = solid.depth ?? Math.max(solid.localMax[2] - solid.localMin[2], 0.05)
        const dir = solid.extrudeDir ?? [0, 0, 1]
        const wA = mat4Pt(combMat, [0, 0, 0])
        const wB = mat4Pt(combMat, [dir[0] * depth, dir[1] * depth, dir[2] * depth])
        const fallbackPsetName =
          psetName === 'Pset_PascalPlumbing'
            ? 'Pset_PascalHvac'
            : psetName === 'Pset_PascalHvac'
              ? 'Pset_PascalPlumbing'
              : ''
        const pset =
          ex.getPset(sid, psetName) ??
          (fallbackPsetName ? ex.getPset(sid, fallbackPsetName) : undefined) ??
          {}
        const tag = asStr(ent.args[7])
        const runKey = `${storey.pascalLevelId}::${typeof pset.PascalId === 'string' ? pset.PascalId : tag || `seg_${sid}`}`
        const arr = groups.get(runKey) ?? []
        arr.push({
          entityId: sid,
          storey,
          a: ifcToPascal3([wA[0], wA[1], wA[2] - storey.worldZBase], offsetXZ),
          b: ifcToPascal3([wB[0], wB[1], wB[2] - storey.worldZBase], offsetXZ),
          segIndex: typeof pset.SegmentIndex === 'number' ? pset.SegmentIndex : arr.length + 1,
          name: asStr(ent.args[2]),
          pset,
          radiusM: solid.circle?.radius,
          rectSizeM: solid.rect ? [solid.rect.xDim, solid.rect.yDim] : undefined,
        })
        groups.set(runKey, arr)
      }
      return groups
    }

    const stitchSegments = (segs: LinearSeg[]): { path: Vec3[]; mergedPset: Record<string, string | number | boolean> } => {
      const sorted = [...segs].sort((x, y) => x.segIndex - y.segIndex || x.entityId - y.entityId)
      const mergedPset: Record<string, string | number | boolean> = {}
      for (const s of sorted) {
        for (const [k, v] of Object.entries(s.pset)) {
          if (mergedPset[k] === undefined && v !== '') mergedPset[k] = v
        }
      }
      const dist3 = (u: Vec3, v: Vec3) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])
      const path: Vec3[] = []
      for (const s of sorted) {
        if (path.length === 0) {
          path.push(s.a, s.b)
        } else {
          const last = path[path.length - 1]!
          if (dist3(s.a, last) <= 0.05) {
            path.push(s.b)
          } else if (dist3(s.b, last) <= 0.05) {
            path.push(s.a)
          } else if (path.length === 2 && dist3(s.a, path[0]!) <= 0.05) {
            path.reverse()
            path.push(s.b)
          } else if (path.length === 2 && dist3(s.b, path[0]!) <= 0.05) {
            path.reverse()
            path.push(s.a)
          } else {
            path.push(s.a, s.b)
          }
        }
      }
      return { path, mergedPset }
    }

    for (const [, segs] of collectLinearRuns('IFCPIPESEGMENT', 'Pset_PascalPlumbing')) {
      const { path, mergedPset } = stitchSegments(segs)
      if (path.length < 2) continue
      const first = segs[0]!
      const diaIn = first.radiusM ? Number((first.radiusM * 2 * M_TO_INCH).toFixed(2)) : 2
      if (mergedPset.NodeType === 'hvac:duct-run') {
        const ductId = nextId('duct', typeof mergedPset.PascalId === 'string' ? mergedPset.PascalId : undefined)
        const baseName =
          typeof mergedPset.RunName === 'string' && mergedPset.RunName
            ? mergedPset.RunName
            : first.name.replace(/\s+#\d+$/, '') || `Duct Run ${stats.ductRuns + 1}`
        registerNode(
          {
            object: 'node',
            id: ductId,
            type: 'hvac:duct-run',
            name: baseName,
            parentId: first.storey.pascalLevelId,
            visible: true,
            system: typeof mergedPset.System === 'string' && mergedPset.System ? mergedPset.System : 'refrigerant-lineset',
            shape: 'round',
            diameter: typeof mergedPset.DiameterIn === 'number' ? mergedPset.DiameterIn : diaIn,
            airflowCfm: 0,
            insulationR: 0,
            path,
            metadata: {},
          },
          first.storey.pascalLevelId,
        )
        stats.ductRuns++
        continue
      }
      const pipeId = nextId('pipe', typeof mergedPset.PascalId === 'string' ? mergedPset.PascalId : undefined)
      const baseName =
        typeof mergedPset.RunName === 'string' && mergedPset.RunName
          ? mergedPset.RunName
          : first.name.replace(/\s+#\d+$/, '') || `Pipe Run ${stats.pipeRuns + 1}`
      registerNode(
        {
          object: 'node',
          id: pipeId,
          type: 'plumbing:pipe-run',
          name: baseName,
          parentId: first.storey.pascalLevelId,
          visible: true,
          system: typeof mergedPset.System === 'string' && mergedPset.System ? mergedPset.System : 'cold-water',
          material: typeof mergedPset.Material === 'string' ? mergedPset.Material : '',
          nominalSize:
            typeof mergedPset.NominalSize === 'string' && mergedPset.NominalSize
              ? mergedPset.NominalSize
              : `${diaIn}"`,
          slopeInPerFt: typeof mergedPset.SlopeInPerFt === 'number' ? mergedPset.SlopeInPerFt : 0,
          path,
          metadata: {},
        },
        first.storey.pascalLevelId,
      )
      stats.pipeRuns++
    }

    for (const [, segs] of collectLinearRuns('IFCDUCTSEGMENT', 'Pset_PascalHvac')) {
      const { path, mergedPset } = stitchSegments(segs)
      if (path.length < 2) continue
      const first = segs[0]!
      if (mergedPset.NodeType === 'plumbing:pipe-run') {
        const diaIn = first.radiusM ? Number((first.radiusM * 2 * M_TO_INCH).toFixed(2)) : 4
        const pipeId = nextId('pipe', typeof mergedPset.PascalId === 'string' ? mergedPset.PascalId : undefined)
        const baseName =
          typeof mergedPset.RunName === 'string' && mergedPset.RunName
            ? mergedPset.RunName
            : first.name.replace(/\s+#\d+$/, '') || `Pipe Run ${stats.pipeRuns + 1}`
        registerNode(
          {
            object: 'node',
            id: pipeId,
            type: 'plumbing:pipe-run',
            name: baseName,
            parentId: first.storey.pascalLevelId,
            visible: true,
            system: typeof mergedPset.System === 'string' && mergedPset.System ? mergedPset.System : 'dryer-vent',
            material: typeof mergedPset.Material === 'string' ? mergedPset.Material : '',
            nominalSize:
              typeof mergedPset.NominalSize === 'string' && mergedPset.NominalSize
                ? mergedPset.NominalSize
                : `${diaIn}"`,
            slopeInPerFt: 0,
            path,
            metadata: {},
          },
          first.storey.pascalLevelId,
        )
        stats.pipeRuns++
        continue
      }
      const isRect =
        typeof mergedPset.Shape === 'string'
          ? mergedPset.Shape.toLowerCase() === 'rectangular'
          : Boolean(first.rectSizeM)
      const ductId = nextId('duct', typeof mergedPset.PascalId === 'string' ? mergedPset.PascalId : undefined)
      const baseName =
        typeof mergedPset.RunName === 'string' && mergedPset.RunName
          ? mergedPset.RunName
          : first.name.replace(/\s+#\d+$/, '') || `Duct Run ${stats.ductRuns + 1}`
      registerNode(
        {
          object: 'node',
          id: ductId,
          type: 'hvac:duct-run',
          name: baseName,
          parentId: first.storey.pascalLevelId,
          visible: true,
          system: typeof mergedPset.System === 'string' && mergedPset.System ? mergedPset.System : 'supply',
          shape: isRect ? 'rectangular' : 'round',
          ...(isRect
            ? {
                width:
                  typeof mergedPset.WidthIn === 'number'
                    ? mergedPset.WidthIn
                    : round3((first.rectSizeM?.[0] ?? 0.2) * M_TO_INCH),
                height:
                  typeof mergedPset.HeightIn === 'number'
                    ? mergedPset.HeightIn
                    : round3((first.rectSizeM?.[1] ?? 0.2) * M_TO_INCH),
              }
            : {
                diameter:
                  typeof mergedPset.DiameterIn === 'number'
                    ? mergedPset.DiameterIn
                    : round3((first.radiusM ?? 0.1) * 2 * M_TO_INCH),
              }),
          airflowCfm: typeof mergedPset.AirflowCfm === 'number' ? mergedPset.AirflowCfm : 0,
          insulationR: typeof mergedPset.InsulationR === 'number' ? mergedPset.InsulationR : 0,
          path,
          metadata: {},
        },
        first.storey.pascalLevelId,
      )
      stats.ductRuns++
    }

    for (const [, segs] of collectLinearRuns('IFCCABLECARRIERSEGMENT', 'Pset_PascalElectrical')) {
      const { path, mergedPset } = stitchSegments(segs)
      if (path.length < 2) continue
      const first = segs[0]!
      const condId = nextId('cond', typeof mergedPset.PascalId === 'string' ? mergedPset.PascalId : undefined)
      const baseName =
        typeof mergedPset.RunName === 'string' && mergedPset.RunName
          ? mergedPset.RunName
          : first.name.replace(/\s+#\d+$/, '') || `Conduit Run ${stats.conduitRuns + 1}`
      registerNode(
        {
          object: 'node',
          id: condId,
          type: 'electrical:conduit-run',
          name: baseName,
          parentId: first.storey.pascalLevelId,
          visible: true,
          circuitNumber: typeof mergedPset.CircuitNumber === 'number' ? Math.round(mergedPset.CircuitNumber) : 1,
          racewayType: typeof mergedPset.RacewayType === 'string' ? mergedPset.RacewayType : 'emt',
          tradeSize: typeof mergedPset.TradeSize === 'string' && mergedPset.TradeSize ? mergedPset.TradeSize : '3/4"',
          wireGauge: typeof mergedPset.WireGauge === 'string' ? mergedPset.WireGauge : '12 AWG',
          voltage: typeof mergedPset.Voltage === 'number' ? mergedPset.Voltage : 120,
          loadAmps: typeof mergedPset.LoadAmps === 'number' ? mergedPset.LoadAmps : 0,
          path,
          metadata: {},
        },
        first.storey.pascalLevelId,
      )
      stats.conduitRuns++
    }

    // Electrical Panels
    for (const pid of parsed.byType.get('IFCELECTRICDISTRIBUTIONBOARD') ?? []) {
      const ent = parsed.entities.get(pid)
      if (!ent) continue
      const storey = resolveStoreyCtx(pid)
      const worldMat = ex.evalPlacement(ent.args[5])
      const { solids } = ex.extractProductSolids(ent)
      const bounds = combineSolidsBounds(solids)
      const pset = ex.getPset(pid, 'Pset_PascalElectricalPanel')
      const hM = typeof pset?.HeightM === 'number' ? pset.HeightM : bounds ? Math.max(0.2, bounds[1][2] - bounds[0][2]) : 0.92
      const wM = typeof pset?.WidthM === 'number' ? pset.WidthM : bounds ? Math.max(0.15, bounds[1][0] - bounds[0][0]) : 0.38
      const dM = typeof pset?.DepthM === 'number' ? pset.DepthM : bounds ? Math.max(0.08, bounds[1][1] - bounds[0][1]) : 0.14
      const rotY = typeof pset?.RotationRad === 'number' ? pset.RotationRad : Math.atan2(worldMat[4], worldMat[0])
      const panelId = nextId('panel', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
      // Export placed bottom at pos[1] - hM/2, so center Y is worldZ + hM/2
      const pos = ifcToPascal3([worldMat[3], worldMat[7], worldMat[11] - storey.worldZBase + hM / 2], offsetXZ)
      registerNode(
        {
          object: 'node',
          id: panelId,
          type: 'electrical:panel',
          name: asStr(ent.args[2]) || 'Main Panel',
          parentId: storey.pascalLevelId,
          visible: true,
          position: pos,
          rotation: round4(rotY),
          width: round3(wM),
          depth: round3(dM),
          height: round3(hM),
          busRatingAmps: typeof pset?.BusRatingAmps === 'number' ? pset.BusRatingAmps : 200,
          mainBreakerAmps: typeof pset?.MainBreakerAmps === 'number' ? pset.MainBreakerAmps : 200,
          spaces: typeof pset?.Spaces === 'number' ? pset.Spaces : 40,
          nemaRating: typeof pset?.NemaRating === 'string' ? pset.NemaRating : 'NEMA 1',
          voltageSystem: typeof pset?.VoltageSystem === 'string' ? pset.VoltageSystem : '120/240V 1PH',
          metadata: { ifcGlobalId: asStr(ent.args[0]) },
        },
        storey.pascalLevelId,
      )
      stats.equipmentAndFixtures++
    }

    // Other MEP devices / fixtures / equipment
    const mepDeviceIfcTypes: Array<{ ifcType: string; defaultNodeType: string; defaultSubKind?: Record<string, string> }> = [
      { ifcType: 'IFCLIGHTFIXTURE', defaultNodeType: 'electrical:device', defaultSubKind: { deviceKind: 'recessed-light' } },
      { ifcType: 'IFCSWITCHINGDEVICE', defaultNodeType: 'electrical:device', defaultSubKind: { deviceKind: 'switch' } },
      { ifcType: 'IFCOUTLET', defaultNodeType: 'electrical:device', defaultSubKind: { deviceKind: 'receptacle' } },
      { ifcType: 'IFCUNITARYEQUIPMENT', defaultNodeType: 'hvac:equipment' },
      { ifcType: 'IFCDUCTFITTING', defaultNodeType: 'hvac:plenum' },
      { ifcType: 'IFCAIRTERMINAL', defaultNodeType: 'hvac:terminal' },
      { ifcType: 'IFCSANITARYTERMINAL', defaultNodeType: 'plumbing:fixture' },
      { ifcType: 'IFCVALVE', defaultNodeType: 'plumbing:equipment', defaultSubKind: { equipmentKind: 'shutoff-prv' } },
      { ifcType: 'IFCBOILER', defaultNodeType: 'plumbing:equipment', defaultSubKind: { equipmentKind: 'water-heater' } },
      { ifcType: 'IFCTANK', defaultNodeType: 'plumbing:equipment', defaultSubKind: { equipmentKind: 'expansion-tank' } },
      { ifcType: 'IFCFLOWMETER', defaultNodeType: 'plumbing:equipment', defaultSubKind: { equipmentKind: 'gas-meter' } },
      { ifcType: 'IFCFLOWTREATMENTDEVICE', defaultNodeType: 'plumbing:equipment' },
    ]
    for (const spec of mepDeviceIfcTypes) {
      for (const did of parsed.byType.get(spec.ifcType) ?? []) {
        const ent = parsed.entities.get(did)
        if (!ent) continue
        const storey = resolveStoreyCtx(did)
        const worldMat = ex.evalPlacement(ent.args[5])
        const pset = ex.getPset(did, 'Pset_PascalMepDevice')
        const nodeType = typeof pset?.NodeType === 'string' && pset.NodeType ? pset.NodeType : spec.defaultNodeType
        const rotY = typeof pset?.RotationRad === 'number' ? pset.RotationRad : Math.atan2(worldMat[4], worldMat[0])
        const devId = nextId('mep', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
        const pos = ifcToPascal3([worldMat[3], worldMat[7], worldMat[11] - storey.worldZBase], offsetXZ)
        const predefinedToken = (asEnum(ent.args[8]) ?? '').replace(/^\.|\.$/g, '').toUpperCase()
        const inferredSubKind: Record<string, string> = { ...(spec.defaultSubKind ?? {}) }
        if (spec.ifcType === 'IFCTANK' && predefinedToken === 'STORAGE') {
          inferredSubKind.equipmentKind = 'storage-tank'
        } else if (spec.ifcType === 'IFCFLOWMETER' && predefinedToken === 'WATERMETER') {
          inferredSubKind.equipmentKind = 'water-meter'
        } else if (spec.ifcType === 'IFCVALVE' && predefinedToken === 'ISOLATING') {
          inferredSubKind.equipmentKind = 'shutoff-valve'
        }
        registerNode(
          {
            object: 'node',
            id: devId,
            type: nodeType,
            name: asStr(ent.args[2]) || `${nodeType} ${stats.equipmentAndFixtures + 1}`,
            parentId: storey.pascalLevelId,
            visible: true,
            position: pos,
            rotation: round4(rotY),
            ...inferredSubKind,
            ...(typeof pset?.RoomName === 'string' ? { roomName: pset.RoomName } : {}),
            ...(typeof pset?.DeviceKind === 'string' ? { deviceKind: pset.DeviceKind } : {}),
            ...(typeof pset?.EquipmentKind === 'string' ? { equipmentKind: pset.EquipmentKind } : {}),
            ...(typeof pset?.FixtureType === 'string' ? { fixtureType: pset.FixtureType } : {}),
            ...(typeof pset?.TerminalType === 'string' ? { terminalType: pset.TerminalType } : {}),
            ...(typeof pset?.CircuitNumber === 'number' ? { circuitNumber: pset.CircuitNumber } : {}),
            ...(typeof pset?.AirflowCfm === 'number' ? { airflowCfm: pset.AirflowCfm } : {}),
            ...(typeof pset?.WidthIn === 'number' ? { widthIn: pset.WidthIn } : {}),
            ...(typeof pset?.DepthIn === 'number' ? { depthIn: pset.DepthIn } : {}),
            ...(typeof pset?.HeightIn === 'number' ? { heightIn: pset.HeightIn } : {}),
            ...(typeof pset?.HeightM === 'number' ? { heightM: pset.HeightM } : {}),
            metadata: { ifcGlobalId: asStr(ent.args[0]) },
          },
          storey.pascalLevelId,
        )
        stats.equipmentAndFixtures++
      }
    }
  }

  // 10. Reconstruct Furnishings (IFCFURNISHINGELEMENT / IFCFURNITURE)
  if (includeFurnishings) {
    const furnIds = [
      ...(parsed.byType.get('IFCFURNISHINGELEMENT') ?? []),
      ...(parsed.byType.get('IFCFURNITURE') ?? []),
    ]
    for (const fid of furnIds) {
      const ent = parsed.entities.get(fid)
      if (!ent) continue
      const storey = resolveStoreyCtx(fid)
      const worldMat = ex.evalPlacement(ent.args[5])
      const { solids } = ex.extractProductSolids(ent)
      const bounds = combineSolidsBounds(solids)
      const pset = ex.getPset(fid, 'Pset_PascalFurnishing')
      const nodeType = typeof pset?.NodeType === 'string' && pset.NodeType ? pset.NodeType : 'furnishings:item'
      const rotY = typeof pset?.RotationRad === 'number' ? pset.RotationRad : Math.atan2(worldMat[4], worldMat[0])
      const widthM =
        typeof pset?.WidthM === 'number'
          ? pset.WidthM
          : bounds
            ? Math.max(0.1, bounds[1][0] - bounds[0][0])
            : 0.8
      const depthM =
        typeof pset?.DepthM === 'number'
          ? pset.DepthM
          : bounds
            ? Math.max(0.1, bounds[1][1] - bounds[0][1])
            : 0.55
      const heightM =
        typeof pset?.HeightM === 'number'
          ? pset.HeightM
          : bounds
            ? Math.max(0.05, bounds[1][2] - bounds[0][2])
            : 0.75
      const frnId = nextId('furn', typeof pset?.PascalId === 'string' ? pset.PascalId : undefined)
      const pos = ifcToPascal3([worldMat[3], worldMat[7], worldMat[11] - storey.worldZBase], offsetXZ)
      registerNode(
        {
          object: 'node',
          id: frnId,
          type: nodeType,
          name: asStr(ent.args[2]) || `Furnishing ${stats.furnishings + 1}`,
          parentId: storey.pascalLevelId,
          visible: true,
          position: pos,
          rotation: round4(rotY),
          widthM: round3(widthM),
          depthM: round3(depthM),
          heightM: round3(heightM),
          ...(typeof pset?.Sku === 'string' ? { sku: pset.Sku } : {}),
          ...(typeof pset?.Category === 'string' ? { category: pset.Category } : {}),
          ...(typeof pset?.ThicknessCm === 'number' ? { thicknessCm: pset.ThicknessCm } : {}),
          metadata: { ifcGlobalId: asStr(ent.args[0]) },
        },
        storey.pascalLevelId,
      )
      stats.furnishings++
    }
  }

  // Reconstruct IFCFOOTING (`Pset_PascalFoundation`) onto the matching storey's `structural:assembly`
  const footingIds = parsed.byType.get('IFCFOOTING') ?? []
  if (footingIds.length > 0) {
    let fdnSystem: string | undefined
    const parsedCfg: Record<string, unknown> = {}
    const parsedDesign: Record<string, unknown> = {}
    let targetStoreyId: string | null = null
    for (const ftId of footingIds) {
      const fdnPset = ex.getPset(ftId, 'Pset_PascalFoundation')
      if (!fdnPset) continue
      targetStoreyId = resolveStoreyCtx(ftId).pascalLevelId
      if (typeof fdnPset.FoundationSystem === 'string' && fdnPset.FoundationSystem) {
        fdnSystem = fdnPset.FoundationSystem
      }
      if (typeof fdnPset.ConcretePsi === 'number') parsedCfg.concretePsi = fdnPset.ConcretePsi
      if (typeof fdnPset.ThickenedEdgeDepthIn === 'number') parsedCfg.thickenedEdgeDepthIn = fdnPset.ThickenedEdgeDepthIn
      if (typeof fdnPset.ThickenedEdgeWidthIn === 'number') parsedCfg.thickenedEdgeWidthIn = fdnPset.ThickenedEdgeWidthIn
      if (typeof fdnPset.SlabThicknessIn === 'number') parsedCfg.slabThicknessIn = fdnPset.SlabThicknessIn
      if (typeof fdnPset.FootingWidthIn === 'number') parsedCfg.footingWidthIn = fdnPset.FootingWidthIn
      if (typeof fdnPset.StemWallHeightIn === 'number') parsedCfg.stemWallHeightIn = fdnPset.StemWallHeightIn
      if (typeof fdnPset.WallMaterial === 'string') parsedCfg.wallMaterial = fdnPset.WallMaterial
      if (typeof fdnPset.FrostProtectedShallow === 'boolean') parsedCfg.frostProtectedShallow = fdnPset.FrostProtectedShallow
      if (typeof fdnPset.HasVaporRetarder === 'boolean') parsedCfg.hasVaporRetarder = fdnPset.HasVaporRetarder
      if (typeof fdnPset.FrostDepthIn === 'number') parsedDesign.frostDepthIn = fdnPset.FrostDepthIn
      if (typeof fdnPset.SoilBearingPsf === 'number') parsedDesign.soilBearingPsf = fdnPset.SoilBearingPsf
      if (typeof fdnPset.SeismicCategory === 'string') parsedDesign.seismicCategory = fdnPset.SeismicCategory
      break
    }
    if (fdnSystem) {
      const existingAsm = (Object.values(nodes).find(
        (n) => n.type === 'structural:assembly' && (!targetStoreyId || n.parentId === targetStoreyId),
      ) ?? Object.values(nodes).find((n) => n.type === 'structural:assembly')) as
        | Record<string, unknown>
        | undefined
      const hasCfg = Object.keys(parsedCfg).length > 0
      const hasDesign = Object.keys(parsedDesign).length > 0
      if (existingAsm) {
        existingAsm.foundationSystem = fdnSystem
        if (hasCfg) {
          existingAsm.foundationConfig = {
            ...((existingAsm.foundationConfig as Record<string, unknown> | undefined) ?? {}),
            ...parsedCfg,
          }
        }
        if (hasDesign) {
          existingAsm.designParams = {
            ...((existingAsm.designParams as Record<string, unknown> | undefined) ?? {}),
            ...parsedDesign,
          }
        }
      } else if (targetStoreyId) {
        const asmId = nextId('strasm', 'strasm_ifc_fdn')
        registerNode(
          {
            object: 'node',
            id: asmId,
            type: 'structural:assembly',
            name: `Foundation Assembly (${fdnSystem})`,
            parentId: targetStoreyId,
            visible: true,
            assemblyKind: 'foundation-system',
            foundationSystem: fdnSystem,
            ...(hasCfg ? { foundationConfig: parsedCfg } : {}),
            ...(hasDesign ? { designParams: parsedDesign } : {}),
            metadata: { ifcFootingCount: footingIds.length },
          },
          targetStoreyId,
        )
      }
    }
  }

  stats.nodeCount = entries.length

  return {
    schema: parsed.header.schema,
    projectInfo: {
      projectName,
      siteAddress,
      author: parsed.header.author,
      organization: parsed.header.organization,
      originatingSystem: parsed.header.originatingSystem,
    },
    nodes,
    entries,
    rootIds,
    buildingIds,
    levelIds,
    stats,
    warnings,
  }
}
