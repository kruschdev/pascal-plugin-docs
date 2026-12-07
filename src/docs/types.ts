/**
 * Unified 2D Vector Sheet IR, AIA CAD Layers, and Multi-Trade Extraction Types (`src/docs/types.ts`).
 *
 * Pure framework-free TypeScript (`./docs` purity gate):
 * zero `three`, `react`, `@pascal-app/*`, `next`, or `node:*` imports.
 */

import type {
  CanonicalRoofSegment,
  CanonicalWall,
  CanonicalWallOpening,
  LevelFootprintModel,
  LevelRoofShell,
} from '@kruschdev/pascal-mep-kernel/anatomy'
import type { SceneNodeLike, Vec2, Vec3, XzBounds2D } from '@kruschdev/pascal-mep-kernel/types'
import type { DocumentSetDraftingAudit } from './drafting-lint'

export type { SceneNodeLike, Vec2, Vec3, XzBounds2D }

export type UnitSystem = 'imperial' | 'metric'

export type PaperSizeId = 'ARCH_D' | 'ARCH_C' | 'ANSI_B' | 'ISO_A1' | 'ISO_A3'

export type ScalePresetId =
  | 'auto'
  | '1/2"=1\'-0"'
  | '1/4"=1\'-0"'
  | '3/16"=1\'-0"'
  | '1/8"=1\'-0"'
  | '3/32"=1\'-0"'
  | '1/16"=1\'-0"'
  | '1:20'
  | '1:50'
  | '1:100'
  | '1:200'

export type SheetDiscipline = 'G' | 'A' | 'S' | 'M' | 'P' | 'E'

export type PlotTheme = 'plot-white' | 'blueprint'

export type LineStyle = 'solid' | 'dashed' | 'center' | 'hidden' | 'dotted'

/**
 * AIA CAD Layer Guidelines v5 / US National CAD Standard (NCS) layer codes.
 * Shared 1:1 across SVG, Vector PDF 1.4, and Layered AutoCAD DXF R12 outputs.
 */
export type CadLayerId =
  | 'G-ANNO-BDR'
  | 'A-ANNO-TTLB'
  | 'A-ANNO-TEXT'
  | 'A-AREA-IDEN'
  | 'A-ANNO-DIMS'
  | 'A-ANNO-SYMB'
  | 'A-ANNO-NOTE'
  | 'A-WALL'
  | 'A-WALL-PATT'
  | 'A-DOOR'
  | 'A-GLAZ'
  | 'A-FLOR-SLAB'
  | 'A-FLOR-STRS'
  | 'A-CLNG'
  | 'A-CASE'
  | 'A-ROOF'
  | 'A-FURN'
  | 'A-ELEV'
  | 'A-SECT'
  | 'A-DETL'
  | 'C-PROP'
  | 'C-PROP-SETB'
  | 'C-SITE'
  | 'C-GRAD'
  | 'C-GRAD-EXST'
  | 'C-STRM'
  | 'C-SSWR'
  | 'C-WATR'
  | 'C-ELEC'
  | 'C-GAS'
  | 'S-BEAM'
  | 'S-COLS'
  | 'S-CONN'
  | 'S-FIRE'
  | 'S-FNDN'
  | 'M-DUCT-SUPP'
  | 'M-DUCT-RETN'
  | 'M-EQPM'
  | 'P-SANR'
  | 'P-VENT'
  | 'P-DOMW'
  | 'P-GAS'
  | 'P-EQPM'
  | 'E-POWR'
  | 'E-LITE'
  | 'E-PANL'
  | 'E-CLRN'

export type CadLayerSpec = {
  readonly id: CadLayerId
  readonly description: string
  /** ISO / AIA pen weight in millimeters. */
  readonly lineweightMm: number
  /** Plot-white stroke color (hex). */
  readonly plotColor: string
  /** Blueprint-dark stroke color (hex). */
  readonly blueprintColor: string
  /** AutoCAD Color Index (ACI 1..255) for DXF R12 LAYER table. */
  readonly aciColor: number
  readonly defaultStyle: LineStyle
}

export const CAD_LAYER_SPECS: Readonly<Record<CadLayerId, CadLayerSpec>> = {
  'G-ANNO-BDR': {
    id: 'G-ANNO-BDR',
    description: 'Sheet Border & Frame',
    lineweightMm: 0.7,
    plotColor: '#0f172a',
    blueprintColor: '#e2e8f0',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-ANNO-TTLB': {
    id: 'A-ANNO-TTLB',
    description: 'Title Block Linework & Stamps',
    lineweightMm: 0.35,
    plotColor: '#1e293b',
    blueprintColor: '#cbd5e1',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-ANNO-TEXT': {
    id: 'A-ANNO-TEXT',
    description: 'General Text, Room Labels & Schedules',
    lineweightMm: 0.2,
    plotColor: '#0f172a',
    blueprintColor: '#f1f5f9',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-AREA-IDEN': {
    id: 'A-AREA-IDEN',
    description: 'Room & Space Identification Tags',
    lineweightMm: 0.2,
    plotColor: '#0f172a',
    blueprintColor: '#f1f5f9',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-ANNO-DIMS': {
    id: 'A-ANNO-DIMS',
    description: 'Architectural Dimension Chains',
    lineweightMm: 0.18,
    plotColor: '#334155',
    blueprintColor: '#93c5fd',
    aciColor: 4,
    defaultStyle: 'solid',
  },
  'A-ANNO-SYMB': {
    id: 'A-ANNO-SYMB',
    description: 'North Arrow, Scale Bar, Section & Elevation Markers',
    lineweightMm: 0.25,
    plotColor: '#0f172a',
    blueprintColor: '#38bdf8',
    aciColor: 5,
    defaultStyle: 'solid',
  },
  'A-ANNO-NOTE': {
    id: 'A-ANNO-NOTE',
    description: 'Keynotes, Callout Leaders & Revision Clouds',
    lineweightMm: 0.22,
    plotColor: '#b45309',
    blueprintColor: '#fbbf24',
    aciColor: 2,
    defaultStyle: 'solid',
  },
  'A-WALL': {
    id: 'A-WALL',
    description: 'Architectural Cut Walls',
    lineweightMm: 0.5,
    plotColor: '#09090b',
    blueprintColor: '#ffffff',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-WALL-PATT': {
    id: 'A-WALL-PATT',
    description: 'Wall Poche & Hatching',
    lineweightMm: 0.13,
    plotColor: '#94a3b8',
    blueprintColor: '#475569',
    aciColor: 8,
    defaultStyle: 'solid',
  },
  'A-DOOR': {
    id: 'A-DOOR',
    description: 'Doors, Frames & Swing Arcs',
    lineweightMm: 0.25,
    plotColor: '#1e293b',
    blueprintColor: '#bae6fd',
    aciColor: 3,
    defaultStyle: 'solid',
  },
  'A-GLAZ': {
    id: 'A-GLAZ',
    description: 'Windows, Glazing & Mullions',
    lineweightMm: 0.25,
    plotColor: '#0369a1',
    blueprintColor: '#7dd3fc',
    aciColor: 4,
    defaultStyle: 'solid',
  },
  'A-FLOR-SLAB': {
    id: 'A-FLOR-SLAB',
    description: 'Floor Slabs, Porches & Site Footprints',
    lineweightMm: 0.18,
    plotColor: '#64748b',
    blueprintColor: '#64748b',
    aciColor: 8,
    defaultStyle: 'solid',
  },
  'A-FLOR-STRS': {
    id: 'A-FLOR-STRS',
    description: 'Stairs, Treads & Handrails',
    lineweightMm: 0.25,
    plotColor: '#1e293b',
    blueprintColor: '#e2e8f0',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-CLNG': {
    id: 'A-CLNG',
    description: 'Reflected Ceiling Planes, Soffits & Ceiling Openings',
    lineweightMm: 0.22,
    plotColor: '#0f766e',
    blueprintColor: '#5eead4',
    aciColor: 4,
    defaultStyle: 'solid',
  },
  'A-CASE': {
    id: 'A-CASE',
    description: 'Interior Casework, Cabinetry, Countertops & Vanities',
    lineweightMm: 0.25,
    plotColor: '#1e293b',
    blueprintColor: '#cbd5e1',
    aciColor: 3,
    defaultStyle: 'solid',
  },
  'A-ROOF': {
    id: 'A-ROOF',
    description: 'Roof Outlines, Ridges, Hips & Overhangs',
    lineweightMm: 0.25,
    plotColor: '#475569',
    blueprintColor: '#94a3b8',
    aciColor: 8,
    defaultStyle: 'dashed',
  },
  'A-FURN': {
    id: 'A-FURN',
    description: 'Furnishings & Equipment Underlay',
    lineweightMm: 0.13,
    plotColor: '#94a3b8',
    blueprintColor: '#475569',
    aciColor: 9,
    defaultStyle: 'solid',
  },
  'A-ELEV': {
    id: 'A-ELEV',
    description: 'Exterior Elevation Linework',
    lineweightMm: 0.35,
    plotColor: '#0f172a',
    blueprintColor: '#f8fafc',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-SECT': {
    id: 'A-SECT',
    description: 'Building Cross-Section Cut Profile',
    lineweightMm: 0.5,
    plotColor: '#09090b',
    blueprintColor: '#ffffff',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'A-DETL': {
    id: 'A-DETL',
    description: 'Wall, Floor & Roof Assembly Details',
    lineweightMm: 0.25,
    plotColor: '#1e293b',
    blueprintColor: '#e2e8f0',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'C-PROP': {
    id: 'C-PROP',
    description: 'Property & Parcel Boundary Lines',
    lineweightMm: 0.55,
    plotColor: '#0f172a',
    blueprintColor: '#f8fafc',
    aciColor: 7,
    defaultStyle: 'center',
  },
  'C-PROP-SETB': {
    id: 'C-PROP-SETB',
    description: 'Zoning Setback Envelope Lines',
    lineweightMm: 0.22,
    plotColor: '#dc2626',
    blueprintColor: '#f87171',
    aciColor: 1,
    defaultStyle: 'dashed',
  },
  'C-SITE': {
    id: 'C-SITE',
    description: 'Site Hardscape, Driveways, Fences & Yard Features',
    lineweightMm: 0.25,
    plotColor: '#475569',
    blueprintColor: '#94a3b8',
    aciColor: 8,
    defaultStyle: 'solid',
  },
  'C-GRAD': {
    id: 'C-GRAD',
    description: 'Proposed Site Grading Contours, Flowlines & Curbs',
    lineweightMm: 0.3,
    plotColor: '#334155',
    blueprintColor: '#cbd5e1',
    aciColor: 7,
    defaultStyle: 'solid',
  },
  'C-GRAD-EXST': {
    id: 'C-GRAD-EXST',
    description: 'Existing Site Grading Contours (Screened)',
    lineweightMm: 0.15,
    plotColor: '#94a3b8',
    blueprintColor: '#64748b',
    aciColor: 9,
    defaultStyle: 'dashed',
  },
  'C-STRM': {
    id: 'C-STRM',
    description: 'Civil Storm Drain Pipes, Catch Basins & Infiltration (SD)',
    lineweightMm: 0.35,
    plotColor: '#0284c7',
    blueprintColor: '#38bdf8',
    aciColor: 4,
    defaultStyle: 'solid',
  },
  'C-SSWR': {
    id: 'C-SSWR',
    description: 'Civil Sanitary Sewer Lines & Manholes (SS)',
    lineweightMm: 0.3,
    plotColor: '#15803d',
    blueprintColor: '#4ade80',
    aciColor: 3,
    defaultStyle: 'dashed',
  },
  'C-WATR': {
    id: 'C-WATR',
    description: 'Civil Domestic, Fire & Reclaimed Water Lines (W/FW/RW)',
    lineweightMm: 0.3,
    plotColor: '#1d4ed8',
    blueprintColor: '#60a5fa',
    aciColor: 5,
    defaultStyle: 'solid',
  },
  'C-ELEC': {
    id: 'C-ELEC',
    description: 'Underground Site Electrical Ductbanks & Conduits (E)',
    lineweightMm: 0.28,
    plotColor: '#dc2626',
    blueprintColor: '#f87171',
    aciColor: 1,
    defaultStyle: 'dashed',
  },
  'C-GAS': {
    id: 'C-GAS',
    description: 'Underground Site Gas Mains & Services (G)',
    lineweightMm: 0.28,
    plotColor: '#d97706',
    blueprintColor: '#fbbf24',
    aciColor: 2,
    defaultStyle: 'dashed',
  },
  'S-BEAM': {
    id: 'S-BEAM',
    description: 'Structural Beams, Headers & Girders',
    lineweightMm: 0.45,
    plotColor: '#b45309',
    blueprintColor: '#f59e0b',
    aciColor: 30,
    defaultStyle: 'solid',
  },
  'S-COLS': {
    id: 'S-COLS',
    description: 'Structural Columns, Posts & Footings',
    lineweightMm: 0.4,
    plotColor: '#92400e',
    blueprintColor: '#fbbf24',
    aciColor: 40,
    defaultStyle: 'solid',
  },
  'S-CONN': {
    id: 'S-CONN',
    description: 'Structural Hardware & Simpson-Class Connectors',
    lineweightMm: 0.22,
    plotColor: '#0369a1',
    blueprintColor: '#38bdf8',
    aciColor: 4,
    defaultStyle: 'solid',
  },
  'S-FIRE': {
    id: 'S-FIRE',
    description: 'IRC R302.11 Fire Blocking & Draftstopping',
    lineweightMm: 0.25,
    plotColor: '#dc2626',
    blueprintColor: '#f87171',
    aciColor: 1,
    defaultStyle: 'dashed',
  },
  'S-FNDN': {
    id: 'S-FNDN',
    description: 'Structural Foundations, Continuous Footings & Stem Walls',
    lineweightMm: 0.35,
    plotColor: '#334155',
    blueprintColor: '#94a3b8',
    aciColor: 8,
    defaultStyle: 'dashed',
  },
  'M-DUCT-SUPP': {
    id: 'M-DUCT-SUPP',
    description: 'HVAC Supply Ductwork & Diffusers',
    lineweightMm: 0.35,
    plotColor: '#0284c7',
    blueprintColor: '#38bdf8',
    aciColor: 5,
    defaultStyle: 'solid',
  },
  'M-DUCT-RETN': {
    id: 'M-DUCT-RETN',
    description: 'HVAC Return & Exhaust Ductwork',
    lineweightMm: 0.3,
    plotColor: '#9333ea',
    blueprintColor: '#c084fc',
    aciColor: 6,
    defaultStyle: 'dashed',
  },
  'M-EQPM': {
    id: 'M-EQPM',
    description: 'HVAC Equipment (AHU, Heat Pump, ERV, Plenums)',
    lineweightMm: 0.35,
    plotColor: '#0369a1',
    blueprintColor: '#7dd3fc',
    aciColor: 4,
    defaultStyle: 'solid',
  },
  'P-SANR': {
    id: 'P-SANR',
    description: 'Sanitary DWV Drainage Runs',
    lineweightMm: 0.35,
    plotColor: '#15803d',
    blueprintColor: '#4ade80',
    aciColor: 3,
    defaultStyle: 'solid',
  },
  'P-VENT': {
    id: 'P-VENT',
    description: 'Plumbing Dry & Wet Venting',
    lineweightMm: 0.25,
    plotColor: '#0d9488',
    blueprintColor: '#2dd4bf',
    aciColor: 4,
    defaultStyle: 'dashed',
  },
  'P-DOMW': {
    id: 'P-DOMW',
    description: 'Domestic Hot & Cold Water Supply',
    lineweightMm: 0.25,
    plotColor: '#2563eb',
    blueprintColor: '#60a5fa',
    aciColor: 5,
    defaultStyle: 'solid',
  },
  'P-GAS': {
    id: 'P-GAS',
    description: 'Fuel Gas Piping',
    lineweightMm: 0.3,
    plotColor: '#ca8a04',
    blueprintColor: '#facc15',
    aciColor: 2,
    defaultStyle: 'center',
  },
  'P-EQPM': {
    id: 'P-EQPM',
    description: 'Plumbing Fixtures, Manifolds & Water Heaters',
    lineweightMm: 0.3,
    plotColor: '#0f766e',
    blueprintColor: '#5eead4',
    aciColor: 3,
    defaultStyle: 'solid',
  },
  'E-POWR': {
    id: 'E-POWR',
    description: 'Electrical Power Receptacles & Branch Circuits',
    lineweightMm: 0.3,
    plotColor: '#dc2626',
    blueprintColor: '#fb7185',
    aciColor: 1,
    defaultStyle: 'solid',
  },
  'E-LITE': {
    id: 'E-LITE',
    description: 'Lighting Luminaires, Switches & Smoke/CO',
    lineweightMm: 0.25,
    plotColor: '#d97706',
    blueprintColor: '#fbbf24',
    aciColor: 2,
    defaultStyle: 'dashed',
  },
  'E-PANL': {
    id: 'E-PANL',
    description: 'Electrical Panels, Feeders & Transformers',
    lineweightMm: 0.4,
    plotColor: '#991b1b',
    blueprintColor: '#f87171',
    aciColor: 1,
    defaultStyle: 'solid',
  },
  'E-CLRN': {
    id: 'E-CLRN',
    description: 'NEC 110.26 Working Clearance Zones',
    lineweightMm: 0.18,
    plotColor: '#ef4444',
    blueprintColor: '#fca5a5',
    aciColor: 1,
    defaultStyle: 'dashed',
  },
}

// ---------------------------------------------------------------------------
// Unified Vector Primitives (sheet coordinates in mm, top-left origin)
// ---------------------------------------------------------------------------

export type PrimitiveStyle = {
  readonly layer: CadLayerId
  readonly stroke?: string | 'none'
  readonly fill?: string | 'none'
  readonly fillOpacity?: number
  readonly strokeWidthMm?: number
  readonly lineStyle?: LineStyle
  readonly opacity?: number
}

export type LinePrimitive = PrimitiveStyle & {
  readonly kind: 'line'
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

export type PolylinePrimitive = PrimitiveStyle & {
  readonly kind: 'polyline'
  readonly points: readonly (readonly [number, number])[]
  readonly closed?: boolean
}

export type RectPrimitive = PrimitiveStyle & {
  readonly kind: 'rect'
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type CirclePrimitive = PrimitiveStyle & {
  readonly kind: 'circle'
  readonly cx: number
  readonly cy: number
  readonly r: number
}

export type ArcPrimitive = PrimitiveStyle & {
  readonly kind: 'arc'
  readonly cx: number
  readonly cy: number
  readonly r: number
  /** Start angle in radians (sheet coords: 0 = +X right, +PI/2 = +Y down). */
  readonly startRad: number
  /** End angle in radians (sweeps counter-clockwise in standard math if endRad > startRad; we sample in increasing order from startRad to endRad). */
  readonly endRad: number
}

export type TextPrimitive = {
  readonly kind: 'text'
  readonly layer: CadLayerId
  readonly x: number
  readonly y: number
  readonly text: string
  readonly fontSizeMm: number
  readonly fontWeight?: 'normal' | 'bold'
  readonly fontFamily?: 'sans' | 'mono'
  readonly align?: 'left' | 'center' | 'right'
  readonly baseline?: 'top' | 'middle' | 'bottom'
  /** Rotation in degrees counter-clockwise in visual paper space (e.g., 90 = reading bottom-to-top). */
  readonly rotationDeg?: number
  readonly color?: string
  readonly opacity?: number
}

export type SheetPrimitive =
  | LinePrimitive
  | PolylinePrimitive
  | RectPrimitive
  | CirclePrimitive
  | ArcPrimitive
  | TextPrimitive

export type SheetViewportRect = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type SheetDocument = {
  readonly sheetId: string
  readonly discipline: SheetDiscipline
  readonly title: string
  readonly subtitle: string
  readonly scaleLabel: string
  readonly scaleRatio: number | null
  readonly paperSize: PaperSizeId
  readonly widthMm: number
  readonly heightMm: number
  readonly unitSystem: UnitSystem
  readonly levelId?: string
  readonly levelName?: string
  readonly primitives: readonly SheetPrimitive[]
  readonly layersUsed: readonly CadLayerId[]
  readonly notes: readonly string[]
}

// ---------------------------------------------------------------------------
// Document Set Configuration & Metadata
// ---------------------------------------------------------------------------

export type RevisionEntry = {
  readonly rev: string
  readonly date: string
  readonly description: string
  readonly by: string
}

export type SheetVisibilityFlags = {
  readonly cover: boolean
  readonly sitePlan: boolean
  readonly floorPlans: boolean
  readonly reflectedCeilingPlans: boolean
  readonly roofPlan: boolean
  readonly elevations: boolean
  readonly sections: boolean
  readonly schedules: boolean
  readonly paintMap?: boolean
  readonly masonryMap?: boolean
  readonly interiorElevations: boolean
  readonly foundationPlan: boolean
  readonly structural: boolean
  readonly mechanical: boolean
  readonly plumbing: boolean
  readonly electrical: boolean
  readonly furnishingsUnderlay: boolean
}

export type DocumentSetConfig = {
  readonly projectName: string
  readonly projectNumber: string
  readonly projectAddress: string
  readonly parcelApn: string
  readonly ownerName: string
  readonly designerName: string
  readonly codeCycle: string
  readonly occupancyGroup: string
  readonly constructionType: string
  readonly unitSystem: UnitSystem
  readonly paperSize: PaperSizeId
  readonly scalePreset: ScalePresetId
  readonly northAngleDeg: number
  readonly issueDate: string
  readonly disclaimerText: string
  readonly sheets: SheetVisibilityFlags
  readonly revisions: readonly RevisionEntry[]
}

export type DocumentSetConfigOverrides = Omit<Partial<DocumentSetConfig>, 'sheets'> & {
  readonly sheets?: Partial<SheetVisibilityFlags>
}

export const PRELIMINARY_DISCLAIMER_TEXT =
  'PRELIMINARY ARCHITECTURAL DRAFT - NOT FOR CONSTRUCTION - LICENSED ARCHITECT / PE REVIEW & STAMP REQUIRED'

export const DEFAULT_SHEET_VISIBILITY: SheetVisibilityFlags = {
  cover: true,
  sitePlan: true,
  floorPlans: true,
  reflectedCeilingPlans: true,
  roofPlan: true,
  elevations: true,
  sections: true,
  schedules: true,
  paintMap: false,
  masonryMap: false,
  interiorElevations: true,
  foundationPlan: true,
  structural: true,
  mechanical: true,
  plumbing: true,
  electrical: true,
  furnishingsUnderlay: true,
}

export const DEFAULT_DOCUMENT_CONFIG: DocumentSetConfig = {
  projectName: 'Untitled Residential Project',
  projectNumber: 'PRJ-001',
  projectAddress: 'TBD Project Address',
  parcelApn: 'TBD',
  ownerName: 'Property Owner',
  designerName: 'Pascal Architectural Draft',
  codeCycle: '2024 IRC / IECC / NEC / IPC / IMC',
  occupancyGroup: 'IRC R-3 (One- and Two-Family Dwelling)',
  constructionType: 'Type V-B Wood Frame',
  unitSystem: 'imperial',
  paperSize: 'ARCH_D',
  scalePreset: 'auto',
  northAngleDeg: 0,
  issueDate: '2026-11-30',
  disclaimerText: PRELIMINARY_DISCLAIMER_TEXT,
  sheets: DEFAULT_SHEET_VISIBILITY,
  revisions: [
    {
      rev: '0',
      date: '2026-11-30',
      description: 'Preliminary Permit-Draft Issue',
      by: 'PASCAL',
    },
  ],
}

// ---------------------------------------------------------------------------
// Extracted Building & Cross-Trade Scene Model
// ---------------------------------------------------------------------------

export type ExtractedOpening = CanonicalWallOpening & {
  readonly mark: string
  readonly levelId: string
  readonly levelName: string
  readonly roomId: string | null
  readonly roomName: string
  readonly openingSubType: string
  readonly swingSide: 'front' | 'back'
  readonly leafCount: number
  readonly isExterior: boolean
  readonly columnSplits: number
  readonly rowSplits: number
  readonly egressCompliant: boolean | null
  readonly egressReason: string
}

export type ExtractedRoom = {
  readonly id: string
  readonly levelId: string
  readonly name: string
  readonly roomNumber: string
  readonly polygon: readonly Vec2[]
  readonly areaM2: number
  readonly centroid: Vec2
  readonly ceilingHeightM: number
  readonly floorFinish: string
  readonly wallFinish: string
  readonly ceilingFinish: string
  readonly insulationSpec: string
  readonly isOutdoor: boolean
  readonly isConditioned: boolean
}

export type ExtractedStair = {
  readonly id: string
  readonly levelId: string
  readonly name: string
  readonly position: Vec3
  readonly rotation: number
  readonly widthM: number
  readonly lengthM: number
  readonly totalRiseM: number
  readonly stepCount: number
}

export type ExtractedSlab = {
  readonly id: string
  readonly levelId: string
  readonly name: string
  readonly polygon: readonly Vec2[]
  readonly elevationM: number
  readonly thicknessM: number
  readonly isOutdoor: boolean
}

export type ExtractedColumn = {
  readonly id: string
  readonly levelId: string
  readonly name: string
  readonly position: Vec3
  readonly rotation: number
  readonly widthM: number
  readonly depthM: number
  readonly heightM: number
  readonly crossSection: 'square' | 'round'
}

export type ExtractedSectionCut = {
  readonly id: string
  readonly label: string
  readonly sheetRef: string
  readonly start: Vec2
  readonly end: Vec2
  readonly lookDirection: 1 | -1
  readonly autoGenerated: boolean
}

export type ExtractedCalloutNote = {
  readonly id: string
  readonly levelId: string | null
  readonly code: string
  readonly text: string
  readonly position: Vec2
  readonly targetPosition: Vec2
  readonly discipline: SheetDiscipline
}

export type ExtractedElevationMarker = {
  readonly id: string
  readonly levelId: string | null
  readonly label: string
  readonly sheetRef: string
  readonly position: Vec2
  readonly directionRad: number
}

export type RoofFeatureKind =
  | 'skylight'
  | 'chimney'
  | 'roof-hatch'
  | 'roof-chase'
  | 'roof-vent'
  | 'rooftop-unit'

export type ExtractedRoofFeature = {
  readonly id: string
  readonly mark: string
  readonly kind: RoofFeatureKind
  readonly subType: string
  readonly name: string
  readonly levelId: string
  readonly roofSegmentId: string | null
  readonly worldX: number
  readonly worldZ: number
  readonly baseElevationM: number
  /** Elevation above level base where feature meets the roof surface. */
  readonly surfaceYM: number
  /** Elevation above level base at the top of the feature (cap/curb/lantern peak). */
  readonly topYM: number
  readonly widthM: number
  readonly depthM: number
  readonly heightM: number
  readonly rotationRad: number
  readonly bodyShape: 'square' | 'round'
  readonly curbHeightM: number
  readonly lanternHeightM: number
  readonly flueCount: number
  readonly hasCap: boolean
}

export type ExtractedSiteSetbacks = {
  readonly front: number
  readonly rear: number
  readonly side: number
  readonly left: number
  readonly right: number
  readonly streetSide?: number
  readonly source?: string
}

export type ExtractedFence = {
  readonly id: string
  readonly levelId: string
  readonly name: string
  readonly start: Vec2
  readonly end: Vec2
  readonly heightM: number
  readonly style: string
  readonly isGroundLevel: boolean
}

export type ExtractedSiteModel = {
  readonly id: string
  readonly name: string
  readonly polygon: readonly Vec2[]
  readonly areaM2: number
  readonly centroid: Vec2
  readonly frontEdgeIndex: number
  readonly zoningDistrict: string
  readonly apn: string
  readonly setbacks: ExtractedSiteSetbacks | null
  readonly setbackPolygon: readonly Vec2[]
  readonly providedSetbacksM: {
    readonly front: number | null
    readonly rear: number | null
    readonly left: number | null
    readonly right: number | null
  }
  readonly buildingFootprintM2: number
  readonly lotCoveragePct: number
  readonly far: number
  readonly fences: readonly ExtractedFence[]
  readonly northRotationDeg: number | null
  readonly synthetic?: boolean
}

export type ExtractedCeiling = {
  readonly id: string
  readonly levelId: string
  readonly name: string
  readonly polygon: readonly Vec2[]
  readonly holes: readonly (readonly Vec2[])[]
  readonly heightM: number
  readonly finish: string
}

export type ExtractedCounterSlab = {
  readonly id: string
  readonly levelId: string | null
  readonly name: string
  readonly roomName: string
  readonly application: string
  readonly slabKind: string
  readonly position: Vec3
  readonly rotation: number
  readonly lengthM: number
  readonly depthM: number
  readonly thicknessM: number
  readonly includeBacksplash: boolean
  readonly backsplashHeightM: number
  readonly edgeProfile: string
  readonly cutoutCount: number
}

export type ExtractedGutter = {
  readonly id: string
  readonly levelId: string | null
  readonly kind: 'gutter' | 'downspout'
  readonly start: Vec2
  readonly end: Vec2
  readonly position: Vec3
  readonly sizeIn: number
}

export type ExtractedLevel = {
  readonly id: string
  readonly name: string
  readonly levelIndex: number
  readonly baseElevationM: number
  readonly heightM: number
  readonly walls: readonly CanonicalWall[]
  readonly doors: readonly ExtractedOpening[]
  readonly windows: readonly ExtractedOpening[]
  readonly rooms: readonly ExtractedRoom[]
  readonly stairs: readonly ExtractedStair[]
  readonly slabs: readonly ExtractedSlab[]
  readonly ceilings: readonly ExtractedCeiling[]
  readonly columns: readonly ExtractedColumn[]
  readonly roofFeatures: readonly ExtractedRoofFeature[]
  readonly footprint: LevelFootprintModel
  readonly roofShell: LevelRoofShell
  readonly grossAreaM2: number
  readonly conditionedAreaM2: number
}

// Duck-typed sibling plugin records (zero hard runtime dependency on sibling plugins)

export type ExtractedStructuralBeam = {
  readonly id: string
  readonly levelId: string | null
  readonly start: Vec2
  readonly end: Vec2
  readonly elevationY: number
  readonly role: string
  readonly beamType: string
  readonly designation: string
  readonly widthIn: number
  readonly depthIn: number
  readonly spanM: number
  readonly jackStudsEachEnd: number
  readonly endReactionLbs: number
}

export type ExtractedStructuralColumn = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly rotation: number
  readonly designation: string
  readonly columnType: string
  readonly heightM: number
  readonly axialLoadLbs: number
  readonly footingWidthIn: number
  readonly footingDepthIn: number
  readonly footingRebar: string
}

export type ExtractedStructuralConnector = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly sku: string
  readonly category: string
  readonly quantity: number
  readonly fastenerSpec: string
  readonly upliftCapacityLbs: number
}

export type ExtractedStructuralFirestop = {
  readonly id: string
  readonly levelId: string | null
  readonly start: Vec2
  readonly end: Vec2
  readonly elevationY: number
  readonly firestopKind: string
  readonly material: string
  readonly codeRef: string
}

export type ExtractedStructuralAssembly = {
  readonly studSize: string
  readonly studSpacing: string
  readonly floorSystem: string
  readonly joistDepthIn: number
  readonly foundationSystem?: string
  readonly hasExplicitFoundation?: boolean
  readonly frostDepthIn?: number
  readonly soilBearingPsf?: number
  readonly seismicCategory?: string
  readonly foundationConfig?: Readonly<Record<string, unknown>>
}

export type ExtractedHvacDuct = {
  readonly id: string
  readonly levelId: string | null
  readonly path: readonly Vec3[]
  readonly system: string
  readonly shape: string
  readonly material: string
  readonly diameterIn: number
  readonly widthIn: number
  readonly heightIn: number
  readonly airflowCfm: number
  readonly insulationR: number
}

export type ExtractedHvacEquipment = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly rotation: number
  readonly equipmentKind: string
  readonly roomName: string
  readonly coolingTons: number
  readonly heatingBtuh: number
  readonly airflowCfm: number
  readonly seer2: number
  readonly refrigerant: string
}

export type ExtractedHvacTerminal = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly terminalKind: string
  readonly roomName: string
  readonly designCfm: number
  readonly neckSizeIn: number
}

export type ExtractedHvacPlenum = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly rotation: number
  readonly plenumKind: string
  readonly widthIn: number
  readonly heightIn: number
  readonly depthIn: number
  readonly airflowCfm: number
  readonly insulationR: number
}

export type ExtractedPlumbingPipe = {
  readonly id: string
  readonly levelId: string | null
  readonly path: readonly Vec3[]
  readonly system: string
  readonly material: string
  readonly nominalSize: string
  readonly slopeInPerFt: number
  readonly dfuLoad: number
}

export type ExtractedPlumbingFixture = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly fixtureKind: string
  readonly roomName: string
  readonly dfu: number
  readonly wsfuTotal: number
  readonly drainSize: string
  readonly supplySize: string
}

export type ExtractedPlumbingEquipment = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly equipmentKind: string
  readonly roomName: string
  readonly capacityGal: number
  readonly watts: number
  readonly gasBtuh: number
}

export type ExtractedPlumbingManifold = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly manifoldKind: string
  readonly portCount: number
  readonly supplyMaterial: string
}

export type ExtractedElectricalPanel = {
  readonly id: string
  readonly levelId: string | null
  readonly name: string
  readonly position: Vec3
  readonly rotation: number
  readonly voltageSystem: string
  readonly busRatingAmps: number
  readonly mainBreakerAmps: number
  readonly spaces: number
  readonly nemaRating: string
}

export type ExtractedElectricalDevice = {
  readonly id: string
  readonly levelId: string | null
  readonly position: Vec3
  readonly deviceKind: string
  readonly panelId: string
  readonly circuitNumber: number
  readonly poles: number
  readonly breakerAmps: number
  readonly loadVa: number
  readonly gfciProtected: boolean
  readonly afciProtected: boolean
}

export type ExtractedElectricalRun = {
  readonly id: string
  readonly levelId: string | null
  readonly path: readonly Vec3[]
  readonly racewayType: string
  readonly tradeSize: string
  readonly wireGauge: string
  readonly circuitNumber: number
  readonly panelId: string
}

export type ExtractedElectricalTransformer = {
  readonly id: string
  readonly levelId: string | null
  readonly name: string
  readonly position: Vec3
  readonly rotation: number
  readonly kvaRating: number
  readonly primaryVoltage: number
  readonly secondaryVoltage: number
  readonly fedFromPanelId: string
  readonly nemaRating: string
  readonly widthM: number
  readonly depthM: number
  readonly showClearanceZone: boolean
}

export type ExtractedSurfaceEnvelope = {
  readonly climateZone: string
  readonly drywallFinishLevel: number
  readonly exteriorSheathing: string
  readonly exteriorSiding: string
  readonly roofMaterial: string
  readonly wallInsulationKind: string
  readonly atticInsulationKind: string
  readonly vaporBarrier: string
  readonly studSize: string
  readonly studSpacing: string
}

export type ExtractedSkuItem = {
  readonly id: string
  readonly levelId: string | null
  readonly source: 'catalog' | 'furnishings'
  readonly sku: string
  readonly label: string
  readonly brand: string
  readonly csiDivision: string
  readonly roomName: string
  readonly quantity: number
  readonly position: Vec3
  readonly rotation: number
  readonly widthM: number
  readonly heightM: number
  readonly depthM: number
  readonly unitPriceUsd: number | null
  readonly isPlant?: boolean
}

export type ExtractedTradeData = {
  readonly structural: {
    readonly beams: readonly ExtractedStructuralBeam[]
    readonly columns: readonly ExtractedStructuralColumn[]
    readonly connectors: readonly ExtractedStructuralConnector[]
    readonly firestops: readonly ExtractedStructuralFirestop[]
    readonly assembly?: ExtractedStructuralAssembly | null
  }
  readonly hvac: {
    readonly ducts: readonly ExtractedHvacDuct[]
    readonly equipment: readonly ExtractedHvacEquipment[]
    readonly terminals: readonly ExtractedHvacTerminal[]
    readonly plenums: readonly ExtractedHvacPlenum[]
  }
  readonly plumbing: {
    readonly pipes: readonly ExtractedPlumbingPipe[]
    readonly fixtures: readonly ExtractedPlumbingFixture[]
    readonly equipment: readonly ExtractedPlumbingEquipment[]
    readonly manifolds: readonly ExtractedPlumbingManifold[]
  }
  readonly electrical: {
    readonly panels: readonly ExtractedElectricalPanel[]
    readonly devices: readonly ExtractedElectricalDevice[]
    readonly runs: readonly ExtractedElectricalRun[]
    readonly transformers: readonly ExtractedElectricalTransformer[]
  }
  readonly surfaces: {
    readonly nodeCount: number
    readonly envelope: ExtractedSurfaceEnvelope | null
    readonly roomOverrides: Readonly<
      Record<string, { floor?: string; wall?: string; ceiling?: string; insulation?: string }>
    >
    readonly counterSlabs: readonly ExtractedCounterSlab[]
  }
  readonly catalogAndFurnishings: readonly ExtractedSkuItem[]
}

export type ExtractedBuildingModel = {
  readonly config: DocumentSetConfig
  readonly site: ExtractedSiteModel | null
  readonly levels: readonly ExtractedLevel[]
  readonly allRoofSegments: readonly CanonicalRoofSegment[]
  readonly allRoofFeatures: readonly ExtractedRoofFeature[]
  readonly gutters: readonly ExtractedGutter[]
  readonly overallBounds: XzBounds2D
  readonly totalGrossAreaM2: number
  readonly totalConditionedAreaM2: number
  readonly maxRidgeHeightM: number
  readonly totalDoors: number
  readonly totalWindows: number
  readonly sectionCuts: readonly ExtractedSectionCut[]
  readonly calloutNotes: readonly ExtractedCalloutNote[]
  readonly elevationMarkers: readonly ExtractedElevationMarker[]
  readonly trades: ExtractedTradeData
  readonly detectedPlugins: readonly string[]
}

// ---------------------------------------------------------------------------
// Schedules & Readiness Audit Types
// ---------------------------------------------------------------------------

export type DoorScheduleRow = {
  readonly mark: string
  readonly level: string
  readonly room: string
  readonly widthM: number
  readonly heightM: number
  readonly roughWidthM: number
  readonly roughHeightM: number
  readonly doorType: string
  readonly location: 'Exterior' | 'Interior'
  readonly notes: string
}

export type WindowScheduleRow = {
  readonly mark: string
  readonly level: string
  readonly room: string
  readonly widthM: number
  readonly heightM: number
  readonly sillM: number
  readonly headM: number
  readonly glazingAreaM2: number
  readonly windowType: string
  readonly egressStatus: 'PASS' | 'FAIL' | 'N/A'
  readonly notes: string
}

export type RoomFinishScheduleRow = {
  readonly number: string
  readonly name: string
  readonly level: string
  readonly areaM2: number
  readonly ceilingHeightM: number
  readonly floorFinish: string
  readonly wallFinish: string
  readonly ceilingFinish: string
  readonly insulation: string
}

export type SkuScheduleRow = {
  readonly sku: string
  readonly description: string
  readonly brand: string
  readonly csiDivision: string
  readonly rooms: string
  readonly quantity: number
  readonly source: 'catalog' | 'furnishings'
}

export type DocumentSchedules = {
  readonly doors: readonly DoorScheduleRow[]
  readonly windows: readonly WindowScheduleRow[]
  readonly rooms: readonly RoomFinishScheduleRow[]
  readonly skus: readonly SkuScheduleRow[]
}

export type AuditSeverity = 'error' | 'warning' | 'info'

export type DocumentAuditFinding = {
  readonly id: string
  readonly code: string
  readonly severity: AuditSeverity
  readonly category: 'titleblock' | 'architecture' | 'egress' | 'sections' | 'coordination'
  readonly message: string
  readonly levelId?: string
  readonly nodeId?: string
  readonly recommendation: string
}

export type DocumentReadinessAudit = {
  readonly passed: boolean
  readonly scorePct: number
  readonly errorCount: number
  readonly warningCount: number
  readonly infoCount: number
  readonly findings: readonly DocumentAuditFinding[]
}

export type CompiledDocumentSet = {
  readonly model: ExtractedBuildingModel
  readonly schedules: DocumentSchedules
  readonly audit: DocumentReadinessAudit
  readonly draftingAudit: DocumentSetDraftingAudit
  readonly sheets: readonly SheetDocument[]
  readonly sheetIndex: ReadonlyArray<{
    readonly sheetId: string
    readonly discipline: SheetDiscipline
    readonly title: string
    readonly scaleLabel: string
  }>
}
