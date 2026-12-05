/**
 * Multimodal Vision Extraction Prompt Builder (`src/ingest/prompts.ts`).
 * Generates a strict JSON extraction prompt for feeding architectural permit PDFs
 * (`T1.0`–`A5.1`) and Canva interior design decks (`P1`–`P44`) into `gemini-4-argon`
 * or any multimodal vision model, emitting a `BlueprintSpec` validated by Zod.
 */

export function buildVisionExtractionPrompt(params: {
  readonly projectName?: string
  readonly sheetHints?: readonly string[]
  readonly includeDesignDeck?: boolean
  readonly includeLightingPlan?: boolean
}): string {
  const projectLine = params.projectName ? `Target project: ${params.projectName}\n` : ''
  const hintsLine =
    params.sheetHints && params.sheetHints.length > 0
      ? `Prioritize sheets: ${params.sheetHints.join(', ')}\n`
      : ''

  return [
    'You are an Architectural BIM Digitizer extracting exact 3D spatial geometry for @kruschdev/pascal-plugin-blueprints.',
    projectLine + hintsLine,
    'RULES:',
    '1. Convert every architectural dimension (e.g. 30\'-8", 54\'-6", 9\'-10") to meters (1 ft = 0.3048 m, 3 decimal places).',
    '2. Verify left-side vs right-side and front vs rear dimension chains close to <= 0.03 m before emitting JSON.',
    '3. Keep detached structures (e.g. ADU, detached garage) as separate entries in `buildings[]` under the same lot.',
    '4. Never combine a kitchen and living room into one zone name containing "Kitchen" if an HVAC return grille belongs in the living area (use separate "Living Room" and "Kitchen" zones per IMC 601.5).',
    '5. Extract exact door/window tags (`D01`, `W01`), widths, heights, sill heights, and wall offsets from Schedule sheets (e.g. A5.1). Use ONLY allowed `doorType` ("hinged"|"double"|"french"|"sliding"|"pocket"|"garage-sectional"), `windowType` ("fixed"|"casement"|"sliding"|"awning"|"double-hung"), and `leafCount` (1|2|3|4|6|8) values.',
    '6. Extract vertical datums (`T.O. Slab`, `T.O. Plate`, `2F Subfloor`, `Roof Ridge`, roof pitch in degrees) from Elevations & Sections (A4.1–A4.3). Use ONLY allowed `roofType` ("gable"|"hip"|"flat"|"shed"|"dutch"|"mansard"|"conical").',
    params.includeDesignDeck
      ? '7. From the Interior Design Deck, attach per-room `finishSpec` (`wallPaint`, `wallFinish`, `floorMaterial`, `floorFinish`, `ceilingFinish`, `countertopOrAccent`, `plumbingFinish`, `deckRef`, `deckPages`).'
      : '',
    params.includeLightingPlan
      ? '8. From Electrical/Lighting sheets, populate `lightingPlan[]` with `{ room, floor, code: "R"|"LV"|"S"|"C"|"P"|"CS"|"DC"|"F", label, position: [x,y,z], switchCircuit }`.'
      : '',
    '',
    'Return ONLY valid JSON matching `BlueprintSpec`:',
    '{',
    '  "projectName": string,',
    '  "sourceKind": "pdf-vision" | "hybrid",',
    '  "units": "imperial" | "metric",',
    '  "lotPolygon": [[x, z], ...],',
    '  "buildings": [{',
    '    "name": string, "isAdu": boolean,',
    '    "levels": [{',
    '      "name": string, "levelIndex": number, "stackHeightM": number, "wallHeightM": number,',
    '      "walls": [{ "name": string, "start": [x,z], "end": [x,z], "thicknessM": number, "isExterior": boolean, "openings": [{ "tag": string, "kind": "door"|"window", "offsetM": number, "widthM": number, "heightM": number, "sillHeightM": number, "doorType": "hinged"|"double"|"french"|"sliding"|"pocket"|"garage-sectional", "windowType": "fixed"|"casement"|"sliding"|"awning"|"double-hung", "leafCount": 1|2|3|4|6|8 }] }],',
    '      "slabs": [{ "name": string, "polygon": [[x,z],...], "holes": [[[x,z],...]], "elevationM": number, "thicknessM": number, "color": "#hex" }],',
    '      "zones": [{ "name": string, "polygon": [[x,z],...], "ceilingHeightM": number, "finishSpec": { "wallPaint": string, "wallFinish": string, "floorMaterial": string, "floorFinish": string, "ceilingFinish": string, "countertopOrAccent": string, "plumbingFinish": string, "deckRef": string, "deckPages": string } }],',
    '      "roofs": [{ "name": string, "roofType": "gable"|"hip"|"flat"|"shed"|"dutch"|"mansard"|"conical", "position": [x,y,z], "widthM": number, "depthM": number, "pitchDeg": number }],',
    '      "stairs": [{ "name": string, "position": [x,y,z], "rotationRad": number, "widthM": number, "totalRiseM": number, "lengthM": number, "stepCount": number }]',
    '    }]',
    '  }],',
    '  "lightingPlan": [{ "room": string, "floor": string, "code": "R"|"LV"|"S"|"C"|"P"|"CS"|"DC"|"F", "label": string, "position": [x,y,z], "switchCircuit": string }]',
    '}',
  ]
    .filter(Boolean)
    .join('\n')
}
