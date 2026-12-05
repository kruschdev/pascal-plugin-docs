/**
 * `docs:callout-note` — Architectural keynote & leader annotation node.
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
import { Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three'
import { z } from 'zod'

export const DisciplineEnum = z.enum(['G', 'A', 'S', 'M', 'P', 'E'])

export const DocsCalloutNoteNode = BaseNode.extend({
  id: objectId('docnote'),
  type: nodeType('docs:callout-note'),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0, 0]),
  rotation: z.number().finite().default(0),
  targetPosition: z.tuple([z.number().finite(), z.number().finite()]).default([1.2, -1.2]),
  code: z.string().min(1).max(10).default('KN-01'),
  text: z.string().min(1).max(240).default('VERIFY FIELD CONDITIONS PRIOR TO FRAMING'),
  discipline: DisciplineEnum.default('A'),
  showMarker3D: z.boolean().default(true),
})

export type DocsCalloutNoteNode = z.infer<typeof DocsCalloutNoteNode>

export function getDocsCalloutNotePorts(node: DocsCalloutNoteNode): NodePort[] {
  const [p0 = 0, p1 = 0, p2 = 0] = Array.isArray(node.position) ? node.position : [0, 0, 0]
  const px = Number.isFinite(p0) ? p0 : 0
  const py = Number.isFinite(p1) ? p1 : 0
  const pz = Number.isFinite(p2) ? p2 : 0
  return [
    {
      id: 'anchor',
      position: [px, py, pz],
      direction: [0, 1, 0],
      diameter: 0.12,
      system: 'docs',
    },
  ]
}

export function buildDocsCalloutNoteGeometry(
  node: DocsCalloutNoteNode,
  _ctx: GeometryContext,
): Group {
  // Local-space geometry only (ParametricNodeRenderer applies node.position)
  const group = new Group()
  group.name = `docs-callout-note-${node.id}`
  if (!node.showMarker3D) return group

  const pin = new Mesh(
    new SphereGeometry(0.09, 14, 14),
    new MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.15 }),
  )
  pin.position.set(0, 0.1, 0)
  group.add(pin)
  return group
}

export function buildDocsCalloutNoteFloorplan(
  node: DocsCalloutNoteNode,
  _ctx: GeometryContext,
): FloorplanGeometry {
  const x = Number.isFinite(node.position?.[0]) ? node.position[0] : 0
  const z = Number.isFinite(node.position?.[2]) ? node.position[2] : 0
  const tx = Number.isFinite(node.targetPosition?.[0]) ? node.targetPosition[0] : x + 1
  const tz = Number.isFinite(node.targetPosition?.[1]) ? node.targetPosition[1] : z - 1

  return {
    kind: 'group',
    children: [
      {
        kind: 'polyline',
        points: [
          [x, z],
          [tx, tz],
        ],
        stroke: '#d97706',
        strokeWidth: 0.025,
      },
      {
        kind: 'polyline',
        points: [
          [tx - 0.25, tz - 0.14],
          [tx + 0.25, tz - 0.14],
          [tx + 0.25, tz + 0.14],
          [tx - 0.25, tz + 0.14],
          [tx - 0.25, tz - 0.14],
        ],
        stroke: '#d97706',
        strokeWidth: 0.03,
      },
    ],
  }
}

export const docsCalloutNoteRenderDefinition: NodeDefinition<typeof DocsCalloutNoteNode> = {
  kind: 'docs:callout-note',
  schemaVersion: 1,
  schema: DocsCalloutNoteNode,
  category: 'utility',
  defaults: () => {
    const { id: _id, type: _type, ...rest } = DocsCalloutNoteNode.parse({
      id: 'docnote_default',
      type: 'docs:callout-note',
      name: 'KN-01: Verify Field Conditions',
    })
    return rest
  },
  capabilities: {
    selectable: { hitVolume: 'bbox' },
    movable: { axes: ['x', 'z'], gridSnap: true },
    duplicable: true,
    deletable: true,
  },
  geometry: buildDocsCalloutNoteGeometry,
  geometryKey: (node: DocsCalloutNoteNode) => `${node.showMarker3D ? 1 : 0}`,
  floorplan: buildDocsCalloutNoteFloorplan,
  ports: getDocsCalloutNotePorts,
  presentation: {
    label: 'Keynote Callout',
    description: 'Architectural or MEP discipline keynote bubble and leader line.',
    icon: { kind: 'iconify', name: 'lucide:message-square-plus' },
  },
}
