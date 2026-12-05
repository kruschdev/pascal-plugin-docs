/**
 * Visual Preview Renderer (`scripts/render-sample-previews.mjs`).
 *
 * Uses `@krusch/toolkit/browser` `launchBrowser()` with guaranteed `try/finally` teardown
 * to render the generated architectural SVG sheets from `out/samples/modern-farmhouse-2story/`
 * into crisp PNG previews for visual inspection.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from '../../../lib/browser.js'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const sampleDir = path.join(rootDir, 'out', 'samples', 'modern-farmhouse-2story')

const targets = [
  'G0.01.svg',
  'A1.01.svg',
  'A1.01-blueprint.svg',
  'A2.01.svg',
  'A3.01.svg',
  'A4.01.svg',
]

let browser
try {
  browser = await launchBrowser({ headless: true })
  const page = await browser.newPage()
  await page.setViewport({ width: 1800, height: 1200, deviceScaleFactor: 1 })

  for (const file of targets) {
    const svgPath = path.join(sampleDir, file)
    if (!fs.existsSync(svgPath)) continue
    const svg = fs.readFileSync(svgPath, 'utf8')
    const html = `<!doctype html><html><head><style>html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#111;}svg{width:100vw;height:100vh;display:block;}</style></head><body>${svg}</body></html>`
    await page.setContent(html, { waitUntil: 'load' })
    const outPng = path.join(sampleDir, file.replace(/\.svg$/, '.png'))
    await page.screenshot({ path: outPng, type: 'png' })
    console.log(`[PNG] ${path.relative(rootDir, outPng)}`)
  }
} finally {
  if (browser) {
    await browser.close().catch(() => {})
    browser.process()?.kill('SIGKILL')
  }
}
