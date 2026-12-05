/**
 * Auto-derived Pascal Inspector Parametrics for all 4 `docs:*` node kinds (`src/nodes/parametrics.ts`).
 */

import type { ParametricDescriptor } from '@pascal-app/core'
import { DisciplineEnum, type DocsCalloutNoteNode } from './callout-note'
import type { DocsElevationMarkerNode } from './elevation-marker'
import type { DocsSectionCutNode } from './section-cut'
import {
  type DocsSheetSetNode,
  PaperSizeEnum,
  ScalePresetEnum,
  UnitSystemEnum,
} from './sheet-set'

export const docsSheetSetParametrics: ParametricDescriptor<DocsSheetSetNode> = {
  groups: [
    {
      label: 'Drawing Standards & Sheet Size',
      fields: [
        { key: 'unitSystem', kind: 'enum', label: 'Unit System', options: [...UnitSystemEnum.options] },
        { key: 'paperSize', kind: 'enum', label: 'Paper Size', options: [...PaperSizeEnum.options] },
        { key: 'scalePreset', kind: 'enum', label: 'Scale Preset', options: [...ScalePresetEnum.options] },
        { key: 'northAngleDeg', kind: 'number', label: 'North Rotation', unit: 'deg', min: -180, max: 180, step: 5 },
        { key: 'showMarker3D', kind: 'boolean', label: 'Show 3D Origin Marker' },
      ],
    },
  ],
}

export const docsSectionCutParametrics: ParametricDescriptor<DocsSectionCutNode> = {
  groups: [
    {
      label: 'Section Cut Plane',
      fields: [
        { key: 'planeHeightM', kind: 'number', label: '3D Ribbon Height', unit: 'm', min: 1, max: 20, step: 0.2 },
        { key: 'showCutPlane3D', kind: 'boolean', label: 'Show 3D Cut Plane' },
      ],
    },
  ],
}

export const docsElevationMarkerParametrics: ParametricDescriptor<DocsElevationMarkerNode> = {
  groups: [
    {
      label: 'Elevation Callout',
      fields: [
        { key: 'directionRad', kind: 'number', label: 'View Angle (rad)', min: -3.14, max: 3.14, step: 0.1 },
        { key: 'showMarker3D', kind: 'boolean', label: 'Show 3D Marker' },
      ],
    },
  ],
}

export const docsCalloutNoteParametrics: ParametricDescriptor<DocsCalloutNoteNode> = {
  groups: [
    {
      label: 'Keynote Annotation',
      fields: [
        { key: 'discipline', kind: 'enum', label: 'Discipline', options: [...DisciplineEnum.options] },
        { key: 'showMarker3D', kind: 'boolean', label: 'Show 3D Pin' },
      ],
    },
  ],
}
