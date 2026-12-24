// Draws docs/images/banner.png with the mold from the start screen: node assets/banner.mjs
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { Mold } from '../src/mold.ts'

const root = resolve(import.meta.dirname, '..')
const [width, height] = [1280, 420]
// The same mold every time.
let seed = 11
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const mold = new Mold(width, height, 42_000, random)
for (let i = 0; i < 230; i++) mold.step()
const pixels = new Uint8ClampedArray(width * height * 4)
mold.shade(pixels)
const alpha = Buffer.from(pixels.filter((_, i) => i % 4 === 3)).toString('base64')
const logo = readFileSync(join(root, 'src/components/Icon.tsx'), 'utf8').match(/<g fill="none"[^]*?strokeWidth="62" \/>/)[0].replaceAll('strokeWidth', 'stroke-width').replaceAll('strokeLinecap', 'stroke-linecap')

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1.5 })
await page.setContent(`<style>
  body { margin: 0; background: #0c0f0d; color: #e2e7e4; font-family: 'Segoe UI Variable Display', 'Segoe UI'; overflow: hidden }
  canvas { position: absolute; inset: 0; opacity: .62; mask: linear-gradient(90deg, #0001 0, #0003 40%, #000 74%) }
  main { position: absolute; left: 72px; top: 0; height: 100%; display: flex; flex-direction: column; justify-content: center }
  h1 { display: flex; align-items: center; gap: 22px; margin: 0; font-size: 76px; font-weight: 650; letter-spacing: -.025em }
  svg { width: 78px; color: #f2c14e } p { margin: 16px 0 0; font-size: 27px; color: #b9c4be }
</style><canvas width="${width}" height="${height}"></canvas>
<main><h1><svg viewBox="170 120 720 780">${logo}</svg>Physarum</h1><p>Many coding agents. One place to lead them.</p></main>
<script>
  const a = Uint8Array.from(atob('${alpha}'), (c) => c.charCodeAt(0)), x = document.querySelector('canvas').getContext('2d'), d = x.createImageData(${width}, ${height})
  for (let i = 0; i < a.length; i++) d.data.set([242, 193, 78, a[i]], i * 4)
  x.putImageData(d, 0, 0)
</script>`)
await page.screenshot({ path: join(root, 'docs/images/banner.png') })
await browser.close()
