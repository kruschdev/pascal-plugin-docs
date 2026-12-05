'use client'

/**
 * Isolated Zustand UI state store for `krusch:docs`.
 * Never mutates or extends Pascal's `useScene`, `useEditor`, or `useViewer` stores.
 */

import { create } from 'zustand'
import type { CadLayerId, PaperSizeId, PlotTheme, ScalePresetId, UnitSystem } from '../docs/types'

type DocsUiState = {
  activeSheetId: string
  theme: PlotTheme
  zoom: number
  panX: number
  panY: number
  unitSystemOverride: UnitSystem | null
  paperSizeOverride: PaperSizeId | null
  scalePresetOverride: ScalePresetId | null
  lastSceneSyncKey: string | null
  hiddenLayers: ReadonlyArray<CadLayerId>
  setActiveSheetId: (id: string) => void
  setTheme: (theme: PlotTheme) => void
  setZoom: (zoom: number) => void
  setPan: (x: number, y: number) => void
  resetView: () => void
  setUnitSystemOverride: (u: UnitSystem | null) => void
  setPaperSizeOverride: (p: PaperSizeId | null) => void
  setScalePresetOverride: (s: ScalePresetId | null) => void
  clearConfigOverrides: () => void
  syncSceneConfigKey: (key: string) => void
  toggleLayer: (layer: CadLayerId) => void
  clearHiddenLayers: () => void
}

export const useDocsUi = create<DocsUiState>((set) => ({
  activeSheetId: 'A1.01',
  theme: 'plot-white',
  zoom: 1,
  panX: 0,
  panY: 0,
  unitSystemOverride: null,
  paperSizeOverride: null,
  scalePresetOverride: null,
  lastSceneSyncKey: null,
  hiddenLayers: [],
  setActiveSheetId: (activeSheetId) => set({ activeSheetId, zoom: 1, panX: 0, panY: 0 }),
  setTheme: (theme) => set({ theme }),
  setZoom: (zoom) => set({ zoom: Math.max(0.4, Math.min(6, zoom)) }),
  setPan: (panX, panY) => set({ panX, panY }),
  resetView: () => set({ zoom: 1, panX: 0, panY: 0 }),
  setUnitSystemOverride: (unitSystemOverride) => set({ unitSystemOverride }),
  setPaperSizeOverride: (paperSizeOverride) => set({ paperSizeOverride }),
  setScalePresetOverride: (scalePresetOverride) => set({ scalePresetOverride }),
  clearConfigOverrides: () =>
    set({
      unitSystemOverride: null,
      paperSizeOverride: null,
      scalePresetOverride: null,
    }),
  syncSceneConfigKey: (key) =>
    set((s) => {
      if (s.lastSceneSyncKey === key) return s
      if (s.lastSceneSyncKey === null) return { lastSceneSyncKey: key }
      return {
        lastSceneSyncKey: key,
        unitSystemOverride: null,
        paperSizeOverride: null,
        scalePresetOverride: null,
      }
    }),
  toggleLayer: (layer) =>
    set((s) => ({
      hiddenLayers: s.hiddenLayers.includes(layer)
        ? s.hiddenLayers.filter((l) => l !== layer)
        : [...s.hiddenLayers, layer],
    })),
  clearHiddenLayers: () => set({ hiddenLayers: [] }),
}))
