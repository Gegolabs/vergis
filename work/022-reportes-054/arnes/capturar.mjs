// Captura PNG de páginas HTML locales con el Chromium de Playwright (fuera de CI; el Producto no trae
// navegador). Uso: [CHROMIUM_PATH=/ruta/chrome] PLAYWRIGHT_MODULE=/ruta/node_modules/playwright node capturar.mjs salida.png entrada.html [ancho] [alto] [fullPage] [hover-selector]
import { pathToFileURL } from 'node:url'
const mod = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const pw = mod.chromium ? mod : mod.default
const [out, html, w = '1440', h = '900', full = '1', hover = ''] = process.argv.slice(2)
const browser = await pw.chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(html).href)
if (hover) { await page.hover(hover); await page.waitForTimeout(150) }
await page.screenshot({ path: out, fullPage: full === '1' })
await browser.close()
console.log(`ok ${out}`)
