/**
 * CAP-230 · Prueba g (work/021 §7): la barra con filtros fijados en un navegador de verdad.
 *
 * Renderiza las specs de prueba A, B y C con sus fijados y las abre en Chromium headless a 375×812
 * (teléfono) y 1280×800 (escritorio). Pasa si, en cada caso:
 *   - no hay scroll horizontal (`scrollWidth ≤ clientWidth`), ni en el documento ni en la barra (un
 *     ancestro con `overflow` recorta el desborde de la barra y el del documento no lo ve);
 *   - la barra mide como máximo 2 filas a 375 px y 1 fila a 1280 px;
 *   - el popover de cada fijado, abierto, queda dentro de la pantalla;
 *   - a 375 px la barra con fijados no es `sticky`.
 * Controles negativos, a 375 px, cada uno tiene que hacer FALLAR la prueba en al menos un caso:
 *   - `escritorio`: el layout de escritorio en el teléfono (sin la regla móvil del fijado), el que
 *     midió tres filas antes de construirla. Ejerce el conteo de filas.
 *   - `escritorio+nowrap`: además, una sola línea sin comprimir (`flex-wrap:nowrap` + `flex-shrink:0`).
 *     Ejerce la medida de desborde. (Con el layout móvil, `nowrap` solo no desborda: los ítems apilados
 *     de estas specs caben en una línea, medido.)
 * Si un negativo no falla en ningún caso, el instrumento no ve lo que dice medir y sale con rc 3.
 *
 * El Producto no trae navegador como dependencia: el arnés usa el Playwright que se le indique.
 *
 *   PLAYWRIGHT_MODULE=/ruta/a/node_modules/playwright npx tsx scripts/fijados-navegador.ts [dir-capturas]
 *
 * rc 0 = todo pasa y el negativo falla · rc 1 = algún caso falla · rc 2 = no pude medir (sin
 * Playwright o sin navegador) · rc 3 = el control negativo no falló.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderFijado, type SpecId } from '../tests/fijados-fixtures'

const mod = process.env['PLAYWRIGHT_MODULE']
if (!mod) {
  console.error('NO PUDE MEDIR: falta PLAYWRIGHT_MODULE (ruta al paquete playwright).')
  process.exit(2)
}
let chromium: { launch: (o?: object) => Promise<any> }
try {
  chromium = (await import(mod)).chromium
} catch (e) {
  console.error(`NO PUDE MEDIR: no cargó Playwright desde ${mod}: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(2)
}

const capturas = process.argv[2]
if (capturas) mkdirSync(capturas, { recursive: true })

const CASOS: { id: SpecId; query: string; refs: string[] }[] = [
  // Con selección en los dos fijados: el valor más largo que pinta el fijado («2 de 31», un rótulo).
  { id: 'A', query: '?page=resumen&flt.zona=Z1&flt.local=L01&flt.local=L02', refs: ['flt:zona', 'flt:local'] },
  { id: 'B', query: '?flt.region=Norte', refs: ['flt:region', 'flt:comuna'] },
  { id: 'C', query: '?flt.umbral=Alto', refs: ['flt:umbral'] },
]
const VIEWPORTS = [
  { w: 375, h: 812, maxFilas: 2 },
  { w: 1280, h: 800, maxFilas: 1 },
]
const ESCRITORIO = '.vctxbar.vctx-haspin .vctx-item{flex-direction:row!important;align-items:center!important}.vctxbar .vctx-pins{display:inline-flex!important}.vctxbar.vctx-haspin{gap:14px!important}'
const NEGATIVOS: Record<string, string> = {
  escritorio: ESCRITORIO,
  'escritorio+nowrap': ESCRITORIO + '.vctxbar,.vctxbar .vctx-pins{flex-wrap:nowrap!important}.vctxbar .vctx-item,.vctxbar .vctx-pins{flex-shrink:0!important}',
}

interface Medida {
  scrollW: number
  clientW: number
  /** Desborde de la PROPIA barra: un ancestro con `overflow` recorta el del documento y lo esconde. */
  barScrollW: number
  barClientW: number
  filas: number
  posicion: string
  popovers: { id: string; left: number; right: number }[]
}

/**
 * Lo que corre DENTRO del navegador. Va como texto (JavaScript plano) porque el typecheck del repo no
 * carga los tipos del DOM, y meterlos para todo el proyecto por un arnés escondería errores en el resto.
 */
const MEDIR_EN_PAGINA = `(() => {
  const bar = document.querySelector('.vctxbar');
  // Filas = grupos de ítems que se solapan en vertical. No sirve contar \`top\` distintos: con
  // align-items:center, un <select> y un <summary> de alto distinto en la MISMA fila tienen \`top\`
  // distintos, y el conteo inflaría las filas.
  const cajas = [...bar.querySelectorAll('.vctx-item')].map((el) => el.getBoundingClientRect()).sort((x, y) => x.top - y.top);
  const filas = [];
  for (const r of cajas) {
    const f = filas.find((x) => r.top < x.bottom && r.bottom > x.top);
    if (f) { f.top = Math.min(f.top, r.top); f.bottom = Math.max(f.bottom, r.bottom); }
    else filas.push({ top: r.top, bottom: r.bottom });
  }
  const popovers = [];
  for (const d of bar.querySelectorAll('.vctx-pin details')) {
    d.open = true;
    const r = d.querySelector('.vctx-pinpop').getBoundingClientRect();
    popovers.push({ id: d.closest('.vctx-pin').dataset.pin || '?', left: r.left, right: r.right });
    d.open = false;
  }
  return {
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    barScrollW: bar.scrollWidth,
    barClientW: bar.clientWidth,
    filas: filas.length,
    posicion: getComputedStyle(bar).position,
    popovers,
  };
})()`
const ABRIR_PRIMER_FIJADO = `(() => { const d = document.querySelector('.vctx-pin details'); if (d) d.open = true; })()`

async function medir(page: any): Promise<Medida> {
  return page.evaluate(MEDIR_EN_PAGINA)
}

function veredicto(m: Medida, vp: { w: number; maxFilas: number }): string[] {
  const fallas: string[] = []
  if (m.scrollW > m.clientW) fallas.push(`scroll horizontal (${m.scrollW} > ${m.clientW})`)
  if (m.barScrollW > m.barClientW) fallas.push(`la barra desborda (${m.barScrollW} > ${m.barClientW})`)
  if (m.filas > vp.maxFilas) fallas.push(`la barra mide ${m.filas} filas (máx ${vp.maxFilas})`)
  for (const p of m.popovers) if (p.left < 0 || p.right > vp.w) fallas.push(`popover de ${p.id} fuera de la pantalla (${Math.round(p.left)}..${Math.round(p.right)})`)
  if (vp.w < 640 && m.posicion === 'sticky') fallas.push('la barra con fijados sigue sticky en móvil')
  return fallas
}

let browser: any
try {
  browser = await chromium.launch()
} catch (e) {
  console.error(`NO PUDE MEDIR: Chromium no arrancó: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(2)
}
let rc = 0
const negativoFallo: Record<string, boolean> = Object.fromEntries(Object.keys(NEGATIVOS).map((k) => [k, false]))
try {
  for (const c of CASOS) {
    const { html } = await renderFijado(c.id, { query: c.query, pins: { refs: c.refs } })
    for (const vp of VIEWPORTS) {
      const page = await browser.newPage({ viewport: { width: vp.w, height: vp.h } })
      await page.setContent(html, { waitUntil: 'load' })
      const m = await medir(page)
      const fallas = veredicto(m, vp)
      console.log(`${fallas.length ? 'FALLA' : 'OK   '} ${c.id} ${vp.w}×${vp.h} · filas=${m.filas} scroll=${m.scrollW}/${m.clientW} barra=${m.barScrollW}/${m.barClientW} pos=${m.posicion} popovers=${m.popovers.map((p) => `${p.id}:${Math.round(p.left)}..${Math.round(p.right)}`).join(' ')}${fallas.length ? ' · ' + fallas.join('; ') : ''}`)
      if (fallas.length) rc = 1
      if (capturas) {
        await page.screenshot({ path: join(capturas, `${c.id}-${vp.w}.png`), clip: { x: 0, y: 0, width: vp.w, height: Math.min(vp.h, 260) } })
        await page.evaluate(ABRIR_PRIMER_FIJADO)
        await page.screenshot({ path: join(capturas, `${c.id}-${vp.w}-abierto.png`), clip: { x: 0, y: 0, width: vp.w, height: Math.min(vp.h, 520) } })
      }
      await page.close()
      // Controles negativos, a 375, cada uno en una página limpia.
      if (vp.w === 375) {
        for (const [nombre, css] of Object.entries(NEGATIVOS)) {
          const neg = await browser.newPage({ viewport: { width: vp.w, height: vp.h } })
          await neg.setContent(html, { waitUntil: 'load' })
          await neg.addStyleTag({ content: css })
          const n = veredicto(await medir(neg), vp)
          console.log(`  negativo (${nombre}) ${c.id} 375: ${n.length ? 'falla, como debe · ' + n.join('; ') : 'no falló en este caso'}`)
          if (n.length) negativoFallo[nombre] = true
          await neg.close()
        }
      }
    }
  }
} finally {
  await browser.close()
}
if (capturas) writeFileSync(join(capturas, 'LEEME.txt'), 'Capturas de scripts/fijados-navegador.ts (CAP-230).\n')
const ciegos = Object.entries(negativoFallo).filter(([, f]) => !f).map(([k]) => k)
if (ciegos.length) {
  console.error(`CONTROL NEGATIVO SIN FALLAR (${ciegos.join(', ')}): el instrumento no ve lo que dice medir.`)
  process.exit(3)
}
process.exit(rc)
