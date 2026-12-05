/**
 * Pure Zod-Only Agent Tool Contracts (`@kruschdev/pascal-plugin-blueprints/agent-tools`).
 * Conforms to Pascal DECISIONS.md E-016: zero `three`, `react`, `@pascal-app/*` runtime, `node:*`, or `bun:*` imports.
 */

import type { PluginAgentTools } from '@pascal-app/core/agent-tools'
import { z } from 'zod'

const Point2Schema = z.tuple([z.number().finite(), z.number().finite()])
const Point3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])
const AffineRow3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])
const AffineMatrix3x3Schema = z.tuple([AffineRow3Schema, AffineRow3Schema, AffineRow3Schema])
const SurfaceOrFurnishingPlanSchema = z.record(z.string(), z.unknown())

const ScaleCalibrationSchema = z.object({
  pointAPx: Point2Schema,
  pointBPx: Point2Schema,
  realDistanceM: z.number().finite().positive(),
  metersPerPixel: z.number().finite().positive(),
  originWorldXZ: Point2Schema,
  rotationRad: z.number().finite(),
  scaleLabel: z.string(),
  worldXZFromPixel: AffineMatrix3x3Schema.optional(),
  pixelFromWorldXZ: AffineMatrix3x3Schema.optional(),
  pixelCenterOffset: z.union([z.literal(0), z.literal(0.5)]).optional(),
  metersPerPixelXZ: Point2Schema.optional(),
  cutHeightY: z.number().finite().optional(),
  rawImageUrl: z.string().optional(),
  displayImageUrl: z.string().optional(),
})

const OpeningSchema = z.object({
  id: z.string().optional(),
  tag: z.string().optional(),
  kind: z.enum(['door', 'window']),
  name: z.string().optional(),
  offsetM: z.number().finite().min(0),
  widthM: z.number().finite().positive(),
  heightM: z.number().finite().positive(),
  sillHeightM: z.number().finite().min(0).optional(),
  doorType: z.enum(['hinged', 'double', 'french', 'sliding', 'pocket', 'garage-sectional']).optional(),
  windowType: z.enum(['fixed', 'casement', 'sliding', 'awning', 'double-hung']).optional(),
  leafCount: z
    .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(6), z.literal(8)])
    .optional(),
  color: z.string().optional(),
})

const WallSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  start: Point2Schema,
  end: Point2Schema,
  heightM: z.number().finite().positive().optional(),
  thicknessM: z.number().finite().positive().optional(),
  isExterior: z.boolean(),
  exteriorColor: z.string().optional(),
  interiorColor: z.string().optional(),
  openings: z.array(OpeningSchema).optional(),
  surfacePlan: SurfaceOrFurnishingPlanSchema.optional(),
})

const SlabSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  polygon: z.array(Point2Schema).min(3),
  holes: z.array(z.array(Point2Schema).min(3)).optional(),
  elevationM: z.number().finite().optional(),
  thicknessM: z.number().finite().positive().optional(),
  color: z.string().optional(),
  isOutdoor: z.boolean().optional(),
})

const RoofSegSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  roofType: z.enum(['gable', 'hip', 'flat', 'shed', 'dutch', 'mansard', 'conical']),
  position: Point3Schema,
  widthM: z.number().finite().positive(),
  depthM: z.number().finite().positive(),
  pitchDeg: z.number().finite().min(0).max(75),
  rotationRad: z.number().finite().optional(),
  overhangM: z.number().finite().min(0).optional(),
  wallHeightM: z.number().finite().min(0).optional(),
  topColor: z.string().optional(),
  wallColor: z.string().optional(),
  edgeColor: z.string().optional(),
  surfacePlan: SurfaceOrFurnishingPlanSchema.optional(),
})

const StairSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  position: Point3Schema,
  rotationRad: z.number().finite().optional(),
  widthM: z.number().finite().positive(),
  totalRiseM: z.number().finite().positive(),
  lengthM: z.number().finite().positive(),
  stepCount: z.number().int().min(2).max(40),
  color: z.string().optional(),
})

const FenceSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  start: Point2Schema,
  end: Point2Schema,
  heightM: z.number().finite().positive(),
  color: z.string().optional(),
})

const ZoneSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  polygon: z.array(Point2Schema).min(3),
  color: z.string().optional(),
  ceilingHeightM: z.number().finite().min(0.1).optional(),
  finishSpec: z
    .object({
      wallPaint: z.string().optional(),
      wallFinish: z.string().optional(),
      floorMaterial: z.string().optional(),
      floorFinish: z.string().optional(),
      ceilingFinish: z.string().optional(),
      countertopOrAccent: z.string().optional(),
      plumbingFinish: z.string().optional(),
      deckRef: z.string().optional(),
      deckPages: z.string().optional(),
    })
    .optional(),
  surfacePlan: SurfaceOrFurnishingPlanSchema.optional(),
  furnishingPlan: SurfaceOrFurnishingPlanSchema.optional(),
})

const LevelSchema = z.object({
  name: z.string().min(1),
  levelIndex: z.number().int().min(0),
  stackHeightM: z.number().finite().positive(),
  wallHeightM: z.number().finite().positive(),
  walls: z.array(WallSchema),
  slabs: z.array(SlabSchema).optional(),
  ceilings: z.array(z.array(Point2Schema).min(3)).optional(),
  zones: z.array(ZoneSchema).optional(),
  roofs: z.array(RoofSegSchema).optional(),
  stairs: z.array(StairSchema).optional(),
  fences: z.array(FenceSchema).optional(),
})

const BuildingSchema = z.object({
  name: z.string().min(1),
  isAdu: z.boolean().optional(),
  surfacePlan: SurfaceOrFurnishingPlanSchema.optional(),
  levels: z.array(LevelSchema).min(1),
})

export const BlueprintSpecZodSchema = z.object({
  projectName: z.string().min(1),
  sourceKind: z.enum(['dxf', 'pdf-vision', 'design-deck', 'hybrid', 'manual']),
  units: z.enum(['imperial', 'metric']).optional(),
  architect: z.string().optional(),
  interiorDesigner: z.string().optional(),
  lotPolygon: z.array(Point2Schema).min(3).optional(),
  buildings: z.array(BuildingSchema).min(1),
  lightingPlan: z
    .array(
      z.object({
        id: z.string().optional(),
        room: z.string(),
        floor: z.string(),
        code: z.enum(['R', 'LV', 'S', 'C', 'P', 'CS', 'DC', 'F']),
        label: z.string(),
        position: Point3Schema,
        switchCircuit: z.string().optional(),
      }),
    )
    .optional(),
  calibration: ScaleCalibrationSchema.optional(),
  surfacePlan: SurfaceOrFurnishingPlanSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export const blueprintsAgentTools: PluginAgentTools = {
  pluginId: 'krusch:docs',
  apiVersion: 1,
  version: '0.2.0',
  instructions:
    'Blueprint, AutoCAD DXF & Interior Design Deck Ingestion module of `@kruschdev/pascal-plugin-docs`. Place calibrated 2D tracing underlays, parse ASCII AutoCAD DXF floorplans and A5.1 door/window/finish schedules deterministically ($0 LLM), audit blueprint geometry & IMC 601.5 zone naming before compilation, and compile verified BlueprintSpecs directly into live @pascal-app/core 3D scenes ready for multi-trade MEP stamping.',
  skills: [
    {
      name: 'blueprint-and-design-deck-to-3d',
      summary: 'Ingest architectural permit sets (PDF/DXF), A5.1 schedules, and interior design decks into validated 3D Pascal scenes',
      body: [
        '1. Have an AutoCAD `.dxf` floorplan? Call `blueprint_parse_dxf` to extract walls, openings, slabs, and room zones at $0 LLM cost.',
        '2. Working from permit PDFs or Canva design decks? Place a calibrated sheet underlay with `blueprint_place_underlay` + `blueprint_calibrate_scale`, and fetch the canonical extraction prompt via `blueprint_get_extraction_prompt`.',
        '3. Parse door/window (`A5.1`) and finish tables deterministically using `blueprint_parse_schedules`.',
        '4. Always run `blueprint_audit_spec` before compiling to catch non-closing wall chains, overlapping openings, datum mismatches, or IMC 601.5 combined kitchen/living zone names.',
        '5. Call `blueprint_compile_scene` to atomically create all `@pascal-app/core` buildings, levels, walls, doors, windows, slabs, roofs, stairs, and zones in a single undo step.',
        '6. Iteratively editing an existing `BlueprintSpec`? Assign explicit semantic `id`s (e.g. `w_north`, `r_bath`) to preserved elements and call `blueprint_check_locks` to verify zero unintended geometric or cross-storey drift.',
      ].join('\n'),
    },
  ],
  tools: [
    {
      name: 'blueprint_place_underlay',
      title: 'Place a calibrated 2D blueprint tracing underlay in 3D',
      description: 'Create a `docs:blueprint-underlay` tracing sheet on a Pascal level with real-world meter width/depth and opacity.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: {
        levelId: z.string().optional(),
        sheetId: z.string().default('A1.0'),
        sheetTitle: z.string().default('Floor Plan Underlay'),
        sheetKind: z
          .enum(['site-plan', 'floor-plan', 'roof-plan', 'elevation', 'section', 'door-window-schedule', 'lighting-plan', 'finish-deck', 'structural', 'mep', 'unknown'])
          .default('floor-plan'),
        widthM: z.number().finite().positive().default(18),
        depthM: z.number().finite().positive().default(12),
        position: Point3Schema.optional(),
        rotationRad: z.number().finite().default(0),
        opacity: z.number().min(0.05).max(1).default(0.65),
        scaleLabel: z.string().default('1/4" = 1\'-0"'),
        metersPerPixel: z.number().finite().positive().optional(),
        imageUrl: z.string().default(''),
        rawImageUrl: z.string().optional(),
        displayImageUrl: z.string().optional(),
        cutHeightY: z.number().finite().optional(),
      },
    },
    {
      name: 'blueprint_calibrate_scale',
      title: 'Calibrate blueprint underlay scale via 2 points, sheet scale, or 3x3 affine transform',
      description: 'Compute exact meters-per-pixel calibration from 2 pixel points + real-world dimension (e.g. "30\'-8\\""), standard architectural sheet scale + DPI, or a 3x3 homogeneous affine matrix (`worldXZFromPixel`) with optional `rawImageUrl`/`displayImageUrl`, and optionally resize an existing `docs:blueprint-underlay` node.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: {
        underlayNodeId: z.string().optional(),
        pointAPx: Point2Schema.optional(),
        pointBPx: Point2Schema.optional(),
        realDistance: z.union([z.string(), z.number()]).optional(),
        scaleKey: z
          .enum(['1/4"=1\'-0"', '3/16"=1\'-0"', '1/8"=1\'-0"', '3/32"=1\'-0"', '1/2"=1\'-0"', '1"=10\'-0"', '1:50', '1:100', '1:200'])
          .optional(),
        renderDpi: z.number().finite().positive().optional(),
        worldXZFromPixel: AffineMatrix3x3Schema.optional(),
        pixelFromWorldXZ: AffineMatrix3x3Schema.optional(),
        pixelCenterOffset: z.union([z.literal(0), z.literal(0.5)]).optional(),
        cutHeightY: z.number().finite().optional(),
        rawImageUrl: z.string().optional(),
        displayImageUrl: z.string().optional(),
        imageWidthPx: z.number().finite().positive().optional(),
        imageHeightPx: z.number().finite().positive().optional(),
      },
    },
    {
      name: 'blueprint_parse_dxf',
      title: 'Parse ASCII AutoCAD DXF floorplan into a BlueprintSpec',
      description: 'Deterministically parse an ASCII AutoCAD DXF (LINE, ARC, LWPOLYLINE, R12 POLYLINE/VERTEX, INSERT, TEXT/MTEXT across AIA layers) into a validated BlueprintSpec.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: {
        dxfText: z.string().min(20),
        projectName: z.string().optional(),
        levelName: z.string().optional(),
        dxfUnits: z.enum(['meters', 'millimeters', 'centimeters', 'feet', 'inches']).optional(),
        paperScaleFactor: z.number().finite().positive().optional(),
        wallHeightM: z.number().finite().positive().optional(),
        stackHeightM: z.number().finite().positive().optional(),
      },
    },
    {
      name: 'blueprint_parse_schedules',
      title: 'Parse A5.1 Door/Window & Design Deck Finish schedules',
      description: 'Deterministically parse Markdown or RFC-4180 CSV door schedules, window schedules, and room finish tables into metric-normalized structured rows.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: {
        doorScheduleText: z.string().optional(),
        windowScheduleText: z.string().optional(),
        finishScheduleText: z.string().optional(),
      },
    },
    {
      name: 'blueprint_audit_spec',
      title: 'Audit a BlueprintSpec before compiling to 3D',
      description: 'Run pre-compile geometric closure, opening containment/overlap, vertical datum, and IMC 601.5 zone-naming checks on a BlueprintSpec.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: {
        spec: BlueprintSpecZodSchema,
      },
    },
    {
      name: 'blueprint_compile_scene',
      title: 'Compile a BlueprintSpec into live 3D Pascal scene nodes',
      description: 'Compile a multi-building, multi-story BlueprintSpec directly into @pascal-app/core Zod-validated 3D scene nodes (buildings, levels, walls, doors, windows, slabs, roofs, stairs, zones, fences) in one atomic undoable step.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: {
        spec: BlueprintSpecZodSchema,
        slugPrefix: z.string().optional(),
        snapToleranceM: z.number().finite().min(0).max(0.25).default(0.04),
        replaceExistingGeometry: z.boolean().default(false),
      },
    },
    {
      name: 'blueprint_get_extraction_prompt',
      title: 'Get canonical multimodal PDF/Design-Deck extraction prompt',
      description: 'Return the strict JSON BlueprintSpec extraction prompt for feeding architectural permit PDFs and interior design decks to a vision model.',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: {
        projectName: z.string().optional(),
        sheetHints: z.array(z.string()).optional(),
        includeDesignDeck: z.boolean().default(true),
        includeLightingPlan: z.boolean().default(true),
      },
    },
    {
      name: 'blueprint_check_locks',
      title: 'Diff two BlueprintSpecs and verify geometric invariance locks across all storeys',
      description: 'Compare `before` and `after` BlueprintSpecs across all buildings and storeys, returning structured impact changes and verifying that explicitly named `--lock` element IDs did not move, resize, rehost, rethicken, change attributes, vanish, or appear (refusing positional/unauthored IDs with BP-LOCK-UNNAMED).',
      runsIn: 'operation',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: {
        before: BlueprintSpecZodSchema,
        after: BlueprintSpecZodSchema,
        lock: z.union([
          z.string().regex(/[^,\s]/, 'Must contain at least one lock ID'),
          z.array(z.string().regex(/[^,\s]/, 'Must contain at least one lock ID')).min(1),
        ]),
        toleranceM: z.number().finite().min(0).max(0.5).default(0.001),
        angleToleranceDeg: z.number().finite().min(0).max(15).default(0.05),
      },
    },
  ],
}
