/**
 * Pure Zod-only Agent Tool Contracts (`@kruschdev/pascal-plugin-docs/agent-tools`).
 * Conforms to Pascal DECISIONS.md E-016: zero Three.js, React, viewer, or editor imports.
 */

import type { PluginAgentTools } from '@pascal-app/core/agent-tools'
import { z } from 'zod'
import { BlueprintSpecZodSchema, blueprintsAgentTools } from './blueprint-agent-tools'

export { BlueprintSpecZodSchema, blueprintsAgentTools }

const Vec2 = z.tuple([z.number().finite(), z.number().finite()])
const Vec3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])

const UnitSystem = z.enum(['imperial', 'metric'])
const PaperSize = z.enum(['ARCH_D', 'ARCH_C', 'ANSI_B', 'ISO_A1', 'ISO_A3'])
const ScalePreset = z.enum([
  'auto',
  '1/2"=1\'-0"',
  '1/4"=1\'-0"',
  '3/16"=1\'-0"',
  '1/8"=1\'-0"',
  '3/32"=1\'-0"',
  '1/16"=1\'-0"',
  '1:20',
  '1:50',
  '1:100',
  '1:200',
])
const Discipline = z.enum(['G', 'A', 'S', 'M', 'P', 'E'])
const PlotTheme = z.enum(['plot-white', 'blueprint'])

export const docsAgentTools: PluginAgentTools = {
  pluginId: 'krusch:docs',
  apiVersion: 1,
  version: '0.2.0',
  instructions:
    'Bidirectional Architectural Construction Document & Blueprint Ingestion plugin for Pascal Editor. Generates NCS/AIA Sheet Sets (G0 Cover, A0 Site Plan, A1 Dimensioned Floor Plans, A1.5x Reflected Ceiling Plans, A1.90 Roof Plan, A2 4-Side Elevations, A3 Cross-Sections & Assembly Details, A4 Door/Window/Finish Schedules & Graphical Opening Legends, A5 Kitchen & Bath Interior Elevations, plus auto-included S1/M1/P1/E1 Structural & MEP sheets) with zero-dependency to-scale Vector PDF, SVG, Layered AutoCAD DXF, and bidirectional IFC4 3D BIM export/import — AND ingests AutoCAD DXF plans, calibrated 2D tracing underlays, A5.1 schedules, and multimodal BlueprintSpec JSON directly into live 3D Pascal scenes. Every outgoing drawing carries a Preliminary Draft / Not for Construction stamp.',
  skills: [
    {
      name: 'architectural-permit-drafts',
      summary:
        'Generate preliminary NCS/AIA architectural construction document sets, run IRC R310 egress & title-block readiness audits, export to-scale Vector PDF/SVG/DXF/IFC4, and import IFC4/IFC2x3 STEP BIM models into Pascal',
      body: [
        '1. Call `docs_import_ifc` when starting from an external Revit, ArchiCAD, BlenderBIM, FreeCAD, or Pascal `.ifc` STEP model to reconstruct buildings, levels, walls, openings, slabs, rooms, roofs, stairs, and MEP into the scene.',
        '2. Call `docs_init_sheet_set` with the project name, address, unit system (imperial/metric), and paper size (ARCH_D, ARCH_C, ANSI_B, ISO_A1, ISO_A3) to stamp title block metadata and place Section Cut A.',
        '3. Optionally call `docs_place_section_cut` and `docs_place_callout_note` to customize Sheet A3.01 cut locations and floorplan keynotes.',
        '4. Call `docs_audit_readiness` to flag missing room names, IRC R310.1 bedroom egress window violations, or incomplete title blocks.',
        '5. Call `docs_compile_sheet_set` and `docs_export_sheet` (`pdf`, `svg`, `dxf`, `ifc`, or `schedules-csv`) to produce ready-to-review architectural document drafts and Revit-ready IFC4 3D BIM models.',
      ].join('\n'),
    },
    ...(blueprintsAgentTools.skills ?? []),
  ],
  tools: [
    {
      name: 'docs_init_sheet_set',
      title: 'Initialize architectural sheet set & title block',
      description:
        'Create or update the scene `docs:sheet-set` metadata (title block, address, code cycle, imperial/metric units, ARCH D/C/11x17/A1/A3 paper size, scale) and optionally place a default Section A cut line.',
      runsIn: 'operation',
      input: {
        levelId: z.string().trim().min(1).optional(),
        projectName: z.string().trim().min(1).optional(),
        projectNumber: z.string().trim().min(1).optional(),
        projectAddress: z.string().trim().min(1).optional(),
        parcelApn: z.string().trim().optional(),
        ownerName: z.string().trim().optional(),
        designerName: z.string().trim().optional(),
        codeCycle: z.string().trim().optional(),
        occupancyGroup: z.string().trim().optional(),
        constructionType: z.string().trim().optional(),
        unitSystem: UnitSystem.optional(),
        paperSize: PaperSize.optional(),
        scalePreset: ScalePreset.optional(),
        northAngleDeg: z.number().finite().min(-180).max(180).optional(),
        issueDate: z.string().trim().optional(),
        sitePlan: z.boolean().optional(),
        reflectedCeilingPlans: z.boolean().optional(),
        roofPlan: z.boolean().optional(),
        interiorElevations: z.boolean().optional(),
        paintMap: z.boolean().optional(),
        autoPlaceSectionCut: z.boolean().optional().default(true),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_place_section_cut',
      title: 'Place architectural section cut line',
      description:
        'Place an interactive 2D/3D building cross-section cut line (`docs:section-cut`) driving Sheet A3.01.',
      runsIn: 'operation',
      input: {
        levelId: z.string().trim().min(1).optional(),
        start: Vec2,
        end: Vec2,
        label: z.string().trim().min(1).max(4).optional().default('A'),
        sheetRef: z.string().trim().min(1).max(12).optional().default('A3.01'),
        lookDirection: z.union([z.literal(1), z.literal(-1)]).optional().default(1),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_place_callout_note',
      title: 'Place architectural keynote callout',
      description:
        'Place an architectural keynote bubble with leader line (`docs:callout-note`) on a level.',
      runsIn: 'operation',
      input: {
        levelId: z.string().trim().min(1).optional(),
        position: Vec3,
        targetPosition: Vec2.optional(),
        code: z.string().trim().min(1).max(10).optional(),
        text: z.string().trim().min(1).max(240),
        discipline: Discipline.optional().default('A'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_compile_sheet_set',
      title: 'Compile complete NCS/AIA architectural draft set',
      description:
        'Compile G0 Cover, A1 Dimensioned Floor Plans, A2 4-Side Elevations, A3 Cross-Sections & Details, A4 Schedules, and auto-included S1/M1/P1/E1 sheets.',
      runsIn: 'operation',
      input: {
        unitSystem: UnitSystem.optional(),
        paperSize: PaperSize.optional(),
        scalePreset: ScalePreset.optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_export_sheet',
      title: 'Export architectural sheet(s) to PDF, SVG, DXF, IFC4, or CSV',
      description:
        'Export a compiled sheet (or entire set) as to-scale Vector PDF (base64), standalone SVG, Layered AutoCAD DXF R12 (AIA layers), Revit-ready 3D BIM IFC4 STEP (.ifc), or Schedules CSV.',
      runsIn: 'operation',
      input: {
        format: z.enum(['svg', 'pdf', 'dxf', 'ifc', 'schedules-csv']),
        sheetId: z.string().optional(),
        theme: PlotTheme.optional().default('plot-white'),
        unitSystem: UnitSystem.optional(),
        paperSize: PaperSize.optional(),
        scalePreset: ScalePreset.optional(),
        hiddenLayers: z.array(z.string().trim().min(1)).optional(),
        includeStructural: z.boolean().optional(),
        includeMep: z.boolean().optional(),
        includeFurnishings: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_import_ifc',
      title: 'Import IFC4 / IFC2x3 3D BIM STEP model into Pascal scene',
      description:
        'Parse an ISO-10303-21 STEP `.ifc` file (Revit, ArchiCAD, BlenderBIM, FreeCAD, IfcOpenShell, or Pascal IFC4 export) in zero-dependency pure TypeScript and create canonical Pascal buildings, levels, walls, doors, windows, slabs, ceilings, rooms, roofs, stairs, fences, structural framing, MEP runs/equipment, and furnishings in a single undo step.',
      runsIn: 'operation',
      input: {
        ifcContent: z.string().min(1),
        mode: z.enum(['merge', 'replace']).optional().default('merge'),
        targetSiteId: z.string().trim().min(1).optional(),
        includeStructural: z.boolean().optional().default(true),
        includeMep: z.boolean().optional().default(true),
        includeFurnishings: z.boolean().optional().default(true),
        initSheetSet: z.boolean().optional().default(false),
        offsetXZ: Vec2.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_audit_readiness',
      title: 'Audit architectural permit-draft readiness',
      description:
        'Check title block metadata, enclosed rooms, IRC R310.1 bedroom egress windows, exterior exit doors, section cuts, and multi-trade coordination.',
      runsIn: 'operation',
      input: {
        unitSystem: UnitSystem.optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'docs_add_revision',
      title: 'Append title-block revision log entry',
      description: 'Log a numbered revision entry into the scene `docs:sheet-set` title block.',
      runsIn: 'operation',
      input: {
        rev: z.string().trim().min(1).optional(),
        date: z.string().trim().min(1).optional(),
        description: z.string().trim().min(1).max(120),
        by: z.string().trim().min(1).max(16).optional().default('PASCAL'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ...blueprintsAgentTools.tools,
  ],
}

export default docsAgentTools
