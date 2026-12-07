/**
 * `docs:sheet-set` — Persistent architectural document set & title-block metadata node.
 * Render-safe module: zero `@pascal-app/editor` imports.
 */

import {
  BaseNode,
  type FloorplanGeometry,
  type GeometryContext,
  type NodeDefinition,
  type NodePort,
  nodeType,
  objectId,
} from '@pascal-app/core'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { z } from 'zod'

export const UnitSystemEnum = z.enum(['imperial', 'metric'])
export const PaperSizeEnum = z.enum(['ARCH_D', 'ARCH_C', 'ANSI_B', 'ISO_A1', 'ISO_A3'])
export const ScalePresetEnum = z.enum([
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

export const RevisionEntrySchema = z.object({
  rev: z.string().min(1),
  date: z.string().min(1),
  description: z.string().min(1),
  by: z.string().default('PASCAL'),
})

export const SheetVisibilitySchema = z.object({
  cover: z.boolean().default(true),
  sitePlan: z.boolean().default(true),
  floorPlans: z.boolean().default(true),
  reflectedCeilingPlans: z.boolean().default(true),
  roofPlan: z.boolean().default(true),
  elevations: z.boolean().default(true),
  sections: z.boolean().default(true),
  schedules: z.boolean().default(true),
  interiorElevations: z.boolean().default(true),
  paintMap: z.boolean().default(false),
  foundationPlan: z.boolean().default(true),
  structural: z.boolean().default(true),
  mechanical: z.boolean().default(true),
  plumbing: z.boolean().default(true),
  electrical: z.boolean().default(true),
  furnishingsUnderlay: z.boolean().default(true),
})

export const DEFAULT_SHEET_VISIBILITY_OBJ = {
  cover: true,
  sitePlan: true,
  floorPlans: true,
  reflectedCeilingPlans: true,
  roofPlan: true,
  elevations: true,
  sections: true,
  schedules: true,
  interiorElevations: true,
  paintMap: false,
  foundationPlan: true,
  structural: true,
  mechanical: true,
  plumbing: true,
  electrical: true,
  furnishingsUnderlay: true,
}

export const DocsSheetSetNode = BaseNode.extend({
  id: objectId('docset'),
  type: nodeType('docs:sheet-set'),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0, 0]),
  rotation: z.number().finite().default(0),
  projectName: z.string().default('Untitled Residential Project'),
  projectNumber: z.string().default('PRJ-001'),
  projectAddress: z.string().default('TBD Project Address'),
  parcelApn: z.string().default('TBD'),
  ownerName: z.string().default('Property Owner'),
  designerName: z.string().default('Pascal Architectural Draft'),
  codeCycle: z.string().default('2024 IRC / IECC / NEC / IPC / IMC'),
  occupancyGroup: z.string().default('IRC R-3 (One- and Two-Family Dwelling)'),
  constructionType: z.string().default('Type V-B Wood Frame'),
  unitSystem: UnitSystemEnum.default('imperial'),
  paperSize: PaperSizeEnum.default('ARCH_D'),
  scalePreset: ScalePresetEnum.default('auto'),
  northAngleDeg: z.number().finite().min(-180).max(180).default(0),
  issueDate: z.string().default('2026-11-30'),
  sheets: SheetVisibilitySchema.default(DEFAULT_SHEET_VISIBILITY_OBJ),
  revisions: z
    .array(RevisionEntrySchema)
    .default([
      {
        rev: '0',
        date: '2026-11-30',
        description: 'Preliminary Permit-Draft Issue',
        by: 'PASCAL',
      },
    ]),
  showMarker3D: z.boolean().default(false),
})

export type DocsSheetSetNode = z.infer<typeof DocsSheetSetNode>

export function getDocsSheetSetPorts(node: DocsSheetSetNode): NodePort[] {
  const [p0 = 0, p1 = 0, p2 = 0] = Array.isArray(node.position) ? node.position : [0, 0, 0]
  const px = Number.isFinite(p0) ? p0 : 0
  const py = Number.isFinite(p1) ? p1 : 0
  const pz = Number.isFinite(p2) ? p2 : 0
  return [
    {
      id: 'origin',
      position: [px, py, pz],
      direction: [0, 1, 0],
      diameter: 0.1,
      system: 'docs',
    },
  ]
}

export function buildDocsSheetSetGeometry(
  node: DocsSheetSetNode,
  _ctx: GeometryContext,
): Group {
  const group = new Group()
  group.name = `docs-sheet-set-${node.id}`
  if (!node.showMarker3D) return group

  const boardGeo = new BoxGeometry(0.45, 0.03, 0.32)
  const boardMat = new MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45, metalness: 0.1 })
  const mesh = new Mesh(boardGeo, boardMat)
  mesh.position.set(0, 0.02, 0)
  group.add(mesh)
  return group
}

export function buildDocsSheetSetFloorplan(
  _node: DocsSheetSetNode,
  _ctx: GeometryContext,
): FloorplanGeometry {
  return { kind: 'group', children: [] }
}

export const docsSheetSetRenderDefinition: NodeDefinition<typeof DocsSheetSetNode> = {
  kind: 'docs:sheet-set',
  schemaVersion: 1,
  schema: DocsSheetSetNode,
  category: 'utility',
  defaults: () => {
    const { id: _id, type: _type, ...rest } = DocsSheetSetNode.parse({
      id: 'docset_default',
      type: 'docs:sheet-set',
      name: 'Architectural Sheet Set',
    })
    return rest
  },
  capabilities: {
    selectable: { hitVolume: 'bbox' },
    movable: { axes: ['x', 'z'], gridSnap: true },
    duplicable: true,
    deletable: true,
  },
  geometry: buildDocsSheetSetGeometry,
  geometryKey: (node: DocsSheetSetNode) => `${node.showMarker3D ? 1 : 0}`,
  floorplan: buildDocsSheetSetFloorplan,
  ports: getDocsSheetSetPorts,
  presentation: {
    label: 'Architectural Sheet Set',
    description:
      'Persistent NCS/AIA title-block metadata, paper/scale standards, and revision log for architectural permit-draft sets.',
    icon: { kind: 'iconify', name: 'lucide:file-spreadsheet' },
  },
}
