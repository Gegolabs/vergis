/**
 * Arnés de punta a punta del GESTO DE ANOTAR dentro de un reporte (`/reportes/<id>`), en un navegador
 * real: servidor HTTP real, handler real, store SQLite real, render real del congelado (con el runtime
 * de tabla) y Chromium headless que hace clic como una persona.
 *
 * Lo que mide, por la interfaz:
 *  0. «Anotar el reporte completo» es el gesto primero: está a la vista sin elegir nada, se llama así,
 *     guarda la anotación general y el panel la dice «sobre el reporte completo».
 *  1. Con la tabla REORDENADA en el navegador (la fila de la factura 762 queda arriba), clic en su
 *     celda y «Anotar» guarda una anotación de FILA con la posición de esa fila en el congelado
 *     (`fila: 1`), no la posición en pantalla. Tras recargar, el panel dice «sobre la fila 2 · 762» y la
 *     fila queda marcada.
 *  2. Clic en una celda y elegir «la celda» guarda una anotación de CELDA con su columna.
 *  3. Clic en el total del pie guarda un AGREGADO de esa columna; clic en el indicador, un AGREGADO
 *     del indicador.
 *
 * Control negativo (corre siempre, después): la misma secuencia contra la vista con el script de
 * antes del gesto (que siempre anotaba el reporte completo). Tiene que fallar en 1–3 (el paso 0 sigue
 * en pie: no depende del gesto); si no falla, el arnés no ve lo que dice medir.
 *
 * El Producto no trae navegador como dependencia: el arnés usa el Playwright que se le indique.
 *
 *   PLAYWRIGHT_MODULE=/ruta/a/node_modules/playwright [PLAYWRIGHT_BROWSERS_PATH=…] npx tsx scripts/arnes-reportes-anotar.ts
 *
 * rc 0 = todo pasa y el negativo falla · rc 1 = algún caso falla · rc 2 = no pude medir (sin
 * Playwright o sin navegador) · rc 3 = el control negativo no falló.
 */
import { createServer, type Server } from 'node:http'
import { createNotas } from '../server/notas'
import { csrfFactory } from '../server/ui'
import { GESTO_REPORTE_SOURCE } from '../server/reporte-objetivo'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'

const mod = process.env['PLAYWRIGHT_MODULE']
if (!mod) {
  console.error('NO PUDE MEDIR: falta PLAYWRIGHT_MODULE (ruta al paquete playwright).')
  process.exit(2)
}
let chromium: { launch: (o?: object) => Promise<any> }
try {
  const m = (await import(mod)) as {
    chromium?: typeof chromium
    default?: { chromium: typeof chromium }
  }
  chromium = (m.chromium ?? m.default?.chromium) as typeof chromium
} catch (e) {
  console.error(`NO PUDE MEDIR: no cargó Playwright desde ${mod}: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(2)
}

const SECRET = 'arnes-secret'
const csrf = csrfFactory(SECRET)
const USER = 'ana@x.com'

const ROBLE: ResolvedNode = {
  type: 'layout',
  layout: 'stack',
  elements: [
    { type: 'kpi', label: 'Ventas', value: 150 },
    {
      type: 'table',
      dataset: 'facturas',
      interactive: true,
      columnsSpec: [
        { field: 'factura', label: 'Factura', sortable: true },
        { field: 'monto', label: 'Monto', total: 'sum', sortable: true },
      ],
      rows: [
        { factura: '761', monto: 50 },
        { factura: '762', monto: 100 },
        { factura: '760', monto: 10 },
      ],
    },
  ],
}

/** El script de la vista ANTES del gesto: siempre anotaba la vista entera. Es el control negativo. */
const SCRIPT_ANTERIOR = `(function(){
var CFG=JSON.parse(document.getElementById('reporte-gesto').textContent);
function enviar(contenido, parentId, btn){
  btn.disabled=true;
  fetch(CFG.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({_csrf:CFG.csrf,contenido:contenido,parentId:parentId,objetivo:{tipo:'impresion'}})})
    .then(function(r){ if(!r.ok) throw new Error('no se pudo guardar'); location.reload(); });
}
var nueva=document.getElementById('nota-nueva');
nueva.querySelector('button').addEventListener('click', function(){ var t=nueva.querySelector('textarea').value.trim(); if(t) enviar(t, null, this); });
})();`

interface Corrida {
  fallos: string[]
  pasos: number
}

async function correr(browser: any, control: boolean): Promise<Corrida> {
  const store = await SqliteNotasStore.open(null)
  const SPEC = {
    mira_version: '1.0',
    identity: {
      id: 'pi-16',
      display_name: 'Facturas',
      classification: 'internal',
    },
    data: {},
    quality: {},
    delivery: {},
  } as unknown as MiraSpec
  const notas = createNotas({
    store,
    resolve: (slug) => (slug === 'pi-16' ? { code: 'PI-16', name: 'Facturas', slug, spec: SPEC } : undefined),
    identityOf: (h) => ({
      user: String((h as Record<string, unknown>)['x-test-user'] ?? ''),
    }),
    canOpenPi: async () => true,
    congelar: async (slug, page, ctx, h) => ({
      piSlug: slug,
      piName: 'Facturas',
      title: 'Facturas',
      page,
      ctx,
      watermark: '2026-11-30T03:00:00.000Z',
      autor: String((h as Record<string, unknown>)['x-test-user'] ?? ''),
      resolved: ROBLE,
    }),
    renderCongelado: async (f) =>
      ((await renderHtmlPiece.execute({ piece: f.resolved, title: f.title }, { agent: 'arnes' })) as { html: string }).html,
    avatarFor: async () => '',
    audit: () => {},
    secret: SECRET,
  })
  const server: Server = createServer((req, res) => {
    void notas.tryHandle(req, res).then((ok) => {
      if (!ok) {
        res.writeHead(404)
        res.end()
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const crear = await fetch(`${base}/pi-16/reporte`, {
    method: 'POST',
    headers: { 'x-test-user': USER, 'content-type': 'application/json' },
    body: JSON.stringify({ _csrf: csrf(USER) }),
  })
  const id = String(((await crear.json()) as { id: string }).id)

  const r: Corrida = { fallos: [], pasos: 0 }
  const ok = (cond: boolean, msg: string): void => {
    r.pasos += 1
    if (!cond) r.fallos.push(msg)
    console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  }
  const ultima = async (): Promise<{
    tipo?: string
    obj: Record<string, unknown>
  }> => {
    const ns = await store.notasDe(id)
    const n = ns[ns.length - 1]
    return {
      tipo: n?.objetivoTipo,
      obj: JSON.parse(n?.objetivoJson ?? '{}') as Record<string, unknown>,
    }
  }

  const ctx = await browser.newContext({
    extraHTTPHeaders: { 'x-test-user': USER },
  })
  // `__name` lo inyecta tsx (keepNames) en las funciones que el runtime de tabla serializa: es un
  // artefacto de correr el arnés con tsx, no del bundle de producción (mismo arreglo que arnes-45).
  await ctx.addInitScript('window.__name = function (f) { return f }')
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  if (process.env['ARNES_DEBUG']) page.on('console', (m: any) => console.log('    [consola]', m.type(), m.text())), page.on('pageerror', (e: any) => console.log('    [pageerror]', String(e)))
  if (control) {
    await page.route(`${base}/reportes/${id}`, async (route: any) => {
      const resp = await route.fetch()
      const body = (await resp.text()).replace(GESTO_REPORTE_SOURCE, SCRIPT_ANTERIOR)
      await route.fulfill({ response: resp, body })
    })
  }
  /** «Anotar la selección» (lo elegido en el reporte) o «Anotar el reporte completo». */
  const anotar = async (texto: string, boton = '#anotar-seleccion'): Promise<void> => {
    await page.fill('#nota-nueva textarea', texto)
    await Promise.all([page.waitForEvent('load'), page.click(boton)])
  }
  /** Un paso que no se puede ni ejecutar (p. ej. no aparece el control) cuenta como fallo, no aborta. */
  const paso = async (nombre: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
    } catch (e) {
      ok(false, `${nombre}: no se pudo ejecutar (${(e instanceof Error ? e.message : String(e)).split('\n')[0]})`)
      await page.goto(`${base}/reportes/${id}`)
    }
  }
  await page.goto(`${base}/reportes/${id}`)

  // 0 · La anotación general: el gesto primero y siempre a la vista, nombrada como del reporte completo.
  await paso('reporte completo', async () => {
    const general = page.locator('#anotar-reporte')
    ok(await general.isVisible(), '«Anotar el reporte completo» está a la vista sin elegir nada')
    ok((await general.innerText()).trim() === 'Anotar el reporte completo', 'y se llama «Anotar el reporte completo»')
    ok(!(await page.locator('#anotar-seleccion').isVisible()), '«Anotar la selección» no aparece mientras no hay nada elegido')
    await anotar('todo el reporte', '#anotar-reporte')
    const v = await ultima()
    ok(v.tipo === 'impresion', `se guarda la anotación del reporte completo (guardó ${v.tipo})`)
    ok((await page.locator('ul.notas').innerText()).includes('sobre el reporte completo'), 'el panel la dice «sobre el reporte completo»')
  })

  // 1 · Fila, con la tabla reordenada en el navegador.
  await paso('fila', async () => {
    const th = page.locator('.imp-cuerpo th[data-field="monto"] .vt-th-label')
    await th.click()
    await th.click()
    const primera = (await page.locator('.imp-cuerpo tbody tr').first().innerText()).trim()
    ok(primera.startsWith('762'), `la tabla quedó reordenada en pantalla (primera fila: «${primera.replace(/\s+/g, ' ')}»)`)
    await page.locator('.imp-cuerpo tbody tr', { hasText: '762' }).locator('td').first().click()
    await anotar('la factura 762 no cuadra')
    const u = await ultima()
    ok(
      u.tipo === 'fila' && u.obj['tabla'] === 0 && u.obj['fila'] === 1,
      `«Anotar» sobre la fila de la 762 guarda {fila, tabla 0, fila 1} (guardó ${u.tipo} ${JSON.stringify(u.obj)})`,
    )
    ok(
      (await page.locator('ul.notas').innerText()).includes('sobre la fila 2 · 762'),
      'tras recargar, el panel dice «sobre la fila 2 · 762»',
    )
    ok((await page.locator('.imp-cuerpo tr.anotada', { hasText: '762' }).count()) === 1, 'y la fila de la 762 queda marcada como anotada')
  })

  // 2 · Celda.
  await paso('celda', async () => {
    await page.locator('.imp-cuerpo tbody tr', { hasText: '761' }).locator('td').nth(1).click()
    await page.locator('#nota-objetivo input[name=obj][value="1"]').check()
    await anotar('este monto')
    const u = await ultima()
    ok(
      u.tipo === 'celda' && u.obj['fila'] === 0 && u.obj['campo'] === 'monto',
      `elegir la celda guarda {celda, fila 0, monto} (guardó ${u.tipo} ${JSON.stringify(u.obj)})`,
    )
  })

  // 3 · Agregados: el total del pie y el indicador.
  await paso('agregados', async () => {
    await page.locator('.imp-cuerpo tfoot td.vt-total[data-total-field="monto"]').click()
    await anotar('el total')
    let u = await ultima()
    ok(
      u.tipo === 'agregado' && u.obj['campo'] === 'monto' && u.obj['tabla'] === 0,
      `el total del pie guarda {agregado, tabla 0, monto} (guardó ${u.tipo} ${JSON.stringify(u.obj)})`,
    )
    await page.locator('.imp-cuerpo section.kpi').first().click()
    await anotar('el indicador')
    u = await ultima()
    ok(u.tipo === 'agregado' && u.obj['kpi'] === 0, `el indicador guarda {agregado, kpi 0} (guardó ${u.tipo} ${JSON.stringify(u.obj)})`)
  })

  await ctx.close()
  server.close()
  await store.close()
  return r
}

let browser: any
try {
  browser = await chromium.launch()
} catch (e) {
  console.error(`NO PUDE MEDIR: no arrancó Chromium: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(2)
}
try {
  console.log('\n── El gesto de anotar dentro del reporte ──')
  const real = await correr(browser, false)
  console.log('\n── Control negativo: la vista con el script de antes del gesto ──')
  const neg = await correr(browser, true)
  await browser.close()
  console.log(
    `\nResultado: ${real.pasos - real.fallos.length}/${real.pasos} con el gesto · el control negativo falla ${neg.fallos.length} de ${neg.pasos}`,
  )
  if (real.fallos.length) process.exit(1)
  if (neg.fallos.length === 0) {
    console.error('El control negativo NO falló: el arnés no ve lo que dice medir.')
    process.exit(3)
  }
  process.exit(0)
} catch (e) {
  await browser.close()
  console.error(`Falló la corrida: ${e instanceof Error ? e.stack : String(e)}`)
  process.exit(1)
}
