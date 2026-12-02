/**
 * Arnés de punta a punta de la VISTA DEL REPORTE y de sus ANOTACIONES EN EL LUGAR (`/reportes/<id>`,
 * #75 · #76 · #77, 0.54.0), en un navegador real: servidor HTTP real, handler real, store SQLite real,
 * render real del congelado (con el runtime de tabla y la barra) y Chromium sin interfaz que hace clic
 * como una persona. Datos sintéticos.
 *
 * Lo que mide, por la interfaz:
 *  B. La barra de la plataforma sigue arriba tras hacer scroll (posición medida), y la identificación
 *     del reporte, que no es fija, sí se va (control de que la página se movió).
 *  0. La franja «Sobre el reporte completo» está arriba del cuerpo; su botón abre el campo y la
 *     anotación queda en la franja.
 *  1. Con la tabla REORDENADA, clic en la fila de la factura 762 abre el GLOBO ahí mismo; «Anotar»
 *     guarda la fila por su posición en el congelado (`fila: 1`). Tras recargar, la MARCA está en la
 *     ÚLTIMA celda de esa fila y en ninguna otra, y dice «1».
 *  2. Clic en la marca abre el globo con el texto; una segunda anotación sobre la misma fila hace que
 *     la marca diga «2». Reordenada otra vez, la marca sigue a su fila.
 *  3. Celda (esquina en la celda), total del pie (esquina y marca al final del pie) e indicador (marca).
 *  4. El índice de la bandeja va en el orden del documento y su clic abre el globo de lo anotado.
 *  5. Editar y borrar desde el globo, por su autor.
 *  6. (#77) Shift + clic sobre 3 filas y Ctrl + clic que suma una 4.ª ⇒ UNA anotación con `filas` de 4;
 *     cuatro marcas «1 · 4 filas»; pasar sobre una ilumina las cuatro aun reordenadas; editar el texto
 *     lo cambia en las cuatro; borrar quita las cuatro. Con casillas («Seleccionar filas») también.
 *
 * Control negativo (corre siempre, después): la misma secuencia con el script del gesto de 0.53.0
 * (`git show v0.53.0:server/reporte-objetivo.ts`) en la misma vista. Tiene que fallar en las marcas, el
 * globo y la selección múltiple; si no falla, el arnés no ve lo que dice medir.
 *
 *   PLAYWRIGHT_MODULE=/ruta/a/node_modules/playwright [CHROMIUM_PATH=…] npx tsx scripts/arnes-reportes-anotar.ts
 *
 * rc 0 = todo pasa y el negativo falla · rc 1 = algún caso falla · rc 2 = no pude medir (sin
 * Playwright, sin navegador o sin el tag v0.53.0) · rc 3 = el control negativo no falló.
 */
import { createServer, type Server } from 'node:http'
import { execFileSync } from 'node:child_process'
import { createNotas, paramsRenderCongelado } from '../server/notas'
import { csrfFactory } from '../server/ui'
import { GESTO_REPORTE_SOURCE } from '../server/reporte-objetivo'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'

// El cuerpo de `page.evaluate` / `$$eval` corre en el navegador: estos nombres existen allá, no en Node.
declare const window: any
declare const document: any
type Element = any

const mod = process.env['PLAYWRIGHT_MODULE']
if (!mod) {
  console.error('NO PUDE MEDIR: falta PLAYWRIGHT_MODULE (ruta al paquete playwright).')
  process.exit(2)
}
let chromium: { launch: (o?: object) => Promise<any> }
try {
  const m = (await import(mod)) as { chromium?: typeof chromium; default?: { chromium: typeof chromium } }
  chromium = (m.chromium ?? m.default?.chromium) as typeof chromium
} catch (e) {
  console.error(`NO PUDE MEDIR: no cargó Playwright desde ${mod}: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(2)
}

/** El script del gesto tal como salió en 0.53.0: el control negativo. */
let SCRIPT_053: string
try {
  const fuente = execFileSync('git', ['show', 'v0.53.0:server/reporte-objetivo.ts'], { encoding: 'utf8' })
  const m = fuente.match(/export const GESTO_REPORTE_SOURCE: string = String\.raw`([\s\S]*?)`\s*$/)
  if (!m) throw new Error('no encontré GESTO_REPORTE_SOURCE en v0.53.0')
  SCRIPT_053 = m[1]
} catch (e) {
  console.error(`NO PUDE MEDIR: sin el gesto de v0.53.0 para el control negativo (${e instanceof Error ? e.message : String(e)}).`)
  process.exit(2)
}

const SECRET = 'arnes-secret'
const csrf = csrfFactory(SECRET)
const USER = 'ana@x.com'

// Tres filas con nombre y 57 de relleno (montos menores) para que la página tenga scroll.
const FILAS = [
  { factura: '761', monto: 50 },
  { factura: '762', monto: 100 },
  { factura: '760', monto: 10 },
  ...Array.from({ length: 57 }, (_, i) => ({ factura: String(800 + i), monto: (i % 9) + 1 })),
]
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
      rows: FILAS,
    },
  ],
}

interface Corrida {
  fallos: string[]
  pasos: number
}

async function correr(browser: any, control: boolean): Promise<Corrida> {
  const store = await SqliteNotasStore.open(null)
  const SPEC = { mira_version: '1.0', identity: { id: 'pi-16', display_name: 'Facturas', classification: 'internal' }, data: {}, quality: {}, delivery: {} } as unknown as MiraSpec
  const notas = createNotas({
    store,
    resolve: (slug) => (slug === 'pi-16' ? { code: 'PI-16', name: 'Facturas', slug, spec: SPEC } : undefined),
    identityOf: (h) => ({ user: String((h as Record<string, unknown>)['x-test-user'] ?? '') }),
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
    // El MISMO render que monta `serve-rls.ts`, con las marcas de la instancia para la barra.
    renderCongelado: async (f, o) =>
      ((await renderHtmlPiece.execute(paramsRenderCongelado(f, { ...o, marca: { plataforma: { nombre: 'Vergis' }, organizacion: { nombre: 'Organización Ejemplo' } } }), { agent: 'arnes' })) as { html: string }).html,
    avatarFor: async () => '<details class="avm"><summary class="av">AN</summary></details>',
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
  const ultima = async (): Promise<{ id?: string; tipo?: string; obj: Record<string, unknown>; contenido?: string }> => {
    const ns = await store.notasDe(id)
    const n = ns[ns.length - 1]
    return { id: n?.id, tipo: n?.objetivoTipo, obj: JSON.parse(n?.objetivoJson ?? '{}') as Record<string, unknown>, contenido: n?.contenido }
  }

  const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-test-user': USER }, viewport: { width: 1280, height: 800 } })
  // `__name` lo inyecta tsx (keepNames) en las funciones que el runtime de tabla serializa: es un
  // artefacto de correr el arnés con tsx, no del bundle de producción (mismo arreglo que arnes-45).
  await ctx.addInitScript('window.__name = function (f) { return f }')
  const page = await ctx.newPage()
  page.setDefaultTimeout(6000)
  page.on('dialog', (d: any) => void d.accept())
  if (process.env['ARNES_DEBUG']) page.on('console', (m: any) => console.log('    [consola]', m.type(), m.text())), page.on('pageerror', (e: any) => console.log('    [pageerror]', String(e)))
  if (control) {
    await page.route(`${base}/reportes/${id}`, async (route: any) => {
      const resp = await route.fetch()
      const body = (await resp.text()).replace(GESTO_REPORTE_SOURCE, () => SCRIPT_053)
      await route.fulfill({ response: resp, body })
    })
  }
  const paso = async (nombre: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
    } catch (e) {
      ok(false, `${nombre}: no se pudo ejecutar (${(e instanceof Error ? e.message : String(e)).split('\n')[0]})`)
      await page.goto(`${base}/reportes/${id}`)
    }
  }
  const fila = (factura: string) => page.locator('.reporte-cuerpo tbody tr[data-nkey]').filter({ has: page.locator(`td:text-is("${factura}")`) })
  /** Las facturas cuyas filas llevan marca (celda de marcas con contenido), en el orden de pantalla. */
  const conMarca = async (): Promise<string[]> =>
    page.$$eval('.reporte-cuerpo tbody tr[data-nkey]', (trs: Element[]) =>
      trs.filter((tr) => tr.querySelector('td.nota-marca .nota-marca-btn')).map((tr) => (tr.querySelector('td')?.textContent ?? '').trim()),
    )
  const textoMarca = async (factura: string): Promise<string> => ((await fila(factura).locator('td.nota-marca').innerText().catch(() => '')) as string).trim()
  const ordenarMonto = async (): Promise<void> => {
    const th = page.locator('.reporte-cuerpo th[data-field="monto"] .vt-th-label')
    await th.click()
    await th.click()
  }
  const anotarEnGlobo = async (texto: string, opcion?: number): Promise<void> => {
    if (opcion !== undefined) await page.locator(`#nota-globo input[name=ng-obj][value="${opcion}"]`).check()
    await page.fill('#nota-globo .ng-nueva textarea', texto)
    await Promise.all([page.waitForEvent('load'), page.click('#nota-globo [data-accion="anotar"]')])
  }

  await page.goto(`${base}/reportes/${id}`)

  // B · La barra sigue arriba tras el scroll.
  await paso('barra', async () => {
    // La tabla interactiva pagina sus filas: con una ventana baja la página tiene de dónde bajar.
    await page.setViewportSize({ width: 1280, height: 360 })
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(100)
    const y = await page.evaluate(() => window.scrollY)
    const barra = await page.evaluate(() => document.querySelector('.vtop')?.getBoundingClientRect().top ?? null)
    const ident = await page.evaluate(() => document.querySelector('.reporte-ident')?.getBoundingClientRect().top ?? null)
    ok(y > 200 && barra !== null && Math.abs(barra) <= 1, `tras ${y} px de scroll la barra sigue arriba (top ${barra})`)
    ok(ident !== null && ident < -100, `y la identificación, que no es fija, se fue (top ${ident}): la página se movió`)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  // 0 · La franja del reporte completo.
  await paso('reporte completo', async () => {
    const franja = page.locator('.reporte-franja')
    const yFranja = (await franja.boundingBox())?.y ?? 9e9
    const yCuerpo = (await page.locator('.reporte-cuerpo').boundingBox())?.y ?? -1
    ok(yFranja < yCuerpo, 'la franja «Sobre el reporte completo» está arriba del cuerpo')
    await page.click('.reporte-franja #anotar-reporte')
    await page.fill('.reporte-franja .franja-nueva textarea', 'todo el reporte')
    await Promise.all([page.waitForEvent('load'), page.click('.reporte-franja .franja-nueva [data-accion="anotar"]')])
    const v = await ultima()
    ok(v.tipo === 'impresion', `se guarda la anotación del reporte completo (guardó ${v.tipo})`)
    ok((await page.locator('.reporte-franja').innerText()).includes('todo el reporte'), 'y queda en la franja, arriba del cuerpo')
  })

  // 1 · Fila, con la tabla reordenada: globo en el lugar y marca en la última celda.
  await paso('fila', async () => {
    await ordenarMonto()
    const primera = (await page.locator('.reporte-cuerpo tbody tr').first().innerText()).trim()
    ok(primera.startsWith('762'), `la tabla quedó reordenada en pantalla (primera fila: «${primera.replace(/\s+/g, ' ')}»)`)
    await fila('762').locator('td').first().click()
    ok(await page.locator('#nota-globo').isVisible(), 'clic en la fila abre el globo en el lugar')
    const gy = (await page.locator('#nota-globo').boundingBox())?.y ?? 0
    const fy = (await fila('762').boundingBox())?.y ?? 9e9
    ok(gy > fy && gy - fy < 120, `el globo queda anclado a la fila (globo y=${Math.round(gy)}, fila y=${Math.round(fy)})`)
    await anotarEnGlobo('la factura 762 no cuadra')
    const u = await ultima()
    ok(u.tipo === 'fila' && u.obj['tabla'] === 0 && u.obj['fila'] === 1, `se guarda {fila, tabla 0, fila 1} (guardó ${u.tipo} ${JSON.stringify(u.obj)})`)
    ok(JSON.stringify(await conMarca()) === JSON.stringify(['762']), `la marca está en la fila de la 762 y en ninguna otra (con marca: ${JSON.stringify(await conMarca())})`)
    const esUltima = await fila('762').evaluate((tr: Element) => !!tr.lastElementChild?.classList.contains('nota-marca') && !!tr.lastElementChild.querySelector('.nota-marca-btn'))
    ok(esUltima, 'y la marca va en la ÚLTIMA celda de la fila')
    ok((await textoMarca('762')) === '1', `la marca dice «1» (dice «${await textoMarca('762')}»)`)
  })

  // 2 · El globo trae el texto; una segunda anotación ⇒ «2»; la marca sigue a su fila al reordenar.
  await paso('globo y conteo', async () => {
    await fila('762').locator('.nota-marca-btn').click()
    ok((await page.locator('#nota-globo').innerText()).includes('la factura 762 no cuadra'), 'clic en la marca abre el globo con el texto de la anotación')
    await anotarEnGlobo('y falta la OC')
    ok((await textoMarca('762')) === '2', `con dos anotaciones la marca dice «2» (dice «${await textoMarca('762')}»)`)
    await ordenarMonto()
    const pos = await page.$$eval('.reporte-cuerpo tbody tr[data-nkey]', (trs: Element[]) => trs.map((tr) => (tr.querySelector('td')?.textContent ?? '').trim()).indexOf('762'))
    ok(pos === 0 && JSON.stringify(await conMarca()) === JSON.stringify(['762']), `reordenada, la marca sigue a la 762 (fila en pantalla ${pos})`)
    await page.locator('.reporte-cuerpo th[data-field="monto"] .vt-th-label').click()
    const pos2 = await page.$$eval('.reporte-cuerpo tbody tr[data-nkey]', (trs: Element[]) => trs.map((tr) => (tr.querySelector('td')?.textContent ?? '').trim()).indexOf('762'))
    ok(pos2 > 0 && JSON.stringify(await conMarca()) === JSON.stringify(['762']), `con otro orden (762 en la posición ${pos2}) la marca sigue en su fila`)
  })

  // 3 · Celda, total e indicador.
  await paso('celda, total e indicador', async () => {
    await fila('761').locator('td').nth(1).click()
    await anotarEnGlobo('este monto', 1)
    const u = await ultima()
    ok(u.tipo === 'celda' && u.obj['fila'] === 0 && u.obj['campo'] === 'monto', `elegir la celda guarda {celda, fila 0, monto} (guardó ${u.tipo} ${JSON.stringify(u.obj)})`)
    ok((await fila('761').locator('td.nota-esquina').count()) === 1, 'la celda anotada lleva su esquina')
    ok((await textoMarca('761')) === '1', 'y la marca de su fila suma la anotación')
    await page.locator('.reporte-cuerpo tfoot td.vt-total[data-total-field="monto"]').click()
    await anotarEnGlobo('el total')
    const t = await ultima()
    ok(t.tipo === 'agregado' && t.obj['campo'] === 'monto', `el total del pie guarda {agregado, monto} (guardó ${t.tipo} ${JSON.stringify(t.obj)})`)
    ok((await page.locator('.reporte-cuerpo tfoot td.vt-total.nota-esquina').count()) === 1, 'el total anotado lleva su esquina')
    ok((await page.locator('.reporte-cuerpo tfoot tr td.nota-marca .nota-marca-btn').count()) === 1, 'y la marca va al final del pie')
    await page.locator('.reporte-cuerpo section.kpi').first().click()
    await anotarEnGlobo('el indicador')
    const k = await ultima()
    ok(k.tipo === 'agregado' && k.obj['kpi'] === 0, `el indicador guarda {agregado, kpi 0} (guardó ${k.tipo} ${JSON.stringify(k.obj)})`)
    ok((await page.locator('.reporte-cuerpo section.kpi .nota-marca-kpi .nota-marca-btn').count()) === 1, 'el indicador lleva su marca')
  })

  // 4 · El índice: orden del documento y clic ⇒ globo.
  await paso('índice', async () => {
    await page.click('label.vtop-tray')
    const textos = (await page.locator('.tray-panel-anotaciones .ann-texto').allInnerTexts()).map((t: string) => t.replace(/[«»]/g, ''))
    const esperado = ['todo el reporte', 'este monto', 'la factura 762 no cuadra', 'y falta la OC', 'el total', 'el indicador']
    ok(JSON.stringify(textos) === JSON.stringify(esperado), `el índice va en el orden del documento (${JSON.stringify(textos)})`)
    await page.locator('.tray-panel-anotaciones a.ann-idx', { hasText: 'la factura 762 no cuadra' }).click()
    ok((await page.locator('#nota-globo').isVisible()) && (await page.locator('#nota-globo').innerText()).includes('la factura 762 no cuadra'), 'clic en la entrada abre el globo de lo anotado')
    await page.click('label.tray-close')
  })

  // 5 · Editar y borrar desde el globo.
  await paso('editar y borrar', async () => {
    await page.goto(`${base}/reportes/${id}`)
    await fila('762').locator('.nota-marca-btn').click()
    const nota = page.locator('#nota-globo .ng-nota', { hasText: 'y falta la OC' })
    await nota.locator('[data-accion="editar"]').click()
    await nota.locator('.ng-editor textarea').fill('y falta la OC (editada)')
    await Promise.all([page.waitForEvent('load'), nota.locator('.ng-editor .add').click()])
    ok((await store.notasDe(id)).some((n) => n.contenido === 'y falta la OC (editada)'), 'editar desde el globo cambia el texto')
    await fila('762').locator('.nota-marca-btn').click()
    await Promise.all([page.waitForEvent('load'), page.locator('#nota-globo .ng-nota', { hasText: '(editada)' }).locator('[data-accion="borrar"]').click()])
    ok((await textoMarca('762')) === '1', `borrar la quita: la marca vuelve a «1» (dice «${await textoMarca('762')}»)`)
  })

  // 6 · Varias filas (#77).
  await paso('varias filas', async () => {
    await page.goto(`${base}/reportes/${id}`)
    await fila('800').locator('td').first().click()
    await fila('802').locator('td').first().click({ modifiers: ['Shift'] })
    await fila('805').locator('td').first().click({ modifiers: ['Control'] })
    const barra = page.locator('.sel-barra')
    ok((await barra.isVisible()) && (await barra.innerText()).includes('4 filas seleccionadas'), 'Shift + clic suma el rango y Ctrl + clic una 4.ª: «4 filas seleccionadas»')
    await page.click('.sel-barra [data-accion="sel-anotar"]')
    await anotarEnGlobo('cuatro del mismo proveedor')
    const u = await ultima()
    const filas = (u.obj['filas'] as number[] | undefined) ?? []
    ok(u.tipo === 'fila' && JSON.stringify(filas) === JSON.stringify([3, 4, 5, 8]), `se guarda UNA anotación con filas [3,4,5,8] (guardó ${u.tipo} ${JSON.stringify(u.obj)})`)
    const marcas = await Promise.all(['800', '801', '802', '805'].map(textoMarca))
    ok(marcas.every((m) => m === '1 · 4 filas'), `las cuatro filas llevan la marca «1 · 4 filas» (${JSON.stringify(marcas)})`)
    await ordenarMonto()
    await fila('801').locator('.nota-marca-btn').hover()
    const luz = await page.$$eval('.reporte-cuerpo tr.nota-luz', (trs: Element[]) => trs.map((tr) => (tr.querySelector('td')?.textContent ?? '').trim()).sort())
    ok(JSON.stringify(luz) === JSON.stringify(['800', '801', '802', '805']), `reordenadas, pasar sobre una marca ilumina las cuatro (${JSON.stringify(luz)})`)
    await page.mouse.move(5, 5)
    await fila('802').locator('.nota-marca-btn').click()
    const cab = (await page.locator('#nota-globo .ng-cab').innerText().catch(() => '')) as string
    ok(cab.includes('Anotación de 4 filas') && cab.includes('facturas 800, 801, 802, 805') && cab.includes('ver las 4'), `el globo dice cuáles son («${cab.trim()}»)`)
    const nota = page.locator('#nota-globo .ng-nota', { hasText: 'cuatro del mismo proveedor' })
    await nota.locator('[data-accion="editar"]').click()
    await nota.locator('.ng-editor textarea').fill('cuatro, revisadas')
    await Promise.all([page.waitForEvent('load'), nota.locator('.ng-editor .add').click()])
    const tooltips = await Promise.all(['800', '801', '802', '805'].map((f) => fila(f).locator('.nota-marca-btn').getAttribute('title')))
    ok(tooltips.every((t) => (t ?? '').includes('cuatro, revisadas')), 'editar el texto lo cambia en las cuatro')
    await fila('805').locator('.nota-marca-btn').click()
    await Promise.all([page.waitForEvent('load'), page.locator('#nota-globo .ng-nota', { hasText: 'cuatro, revisadas' }).locator('[data-accion="borrar"]').click()])
    const tras = await Promise.all(['800', '801', '802', '805'].map(textoMarca))
    ok(tras.every((m) => m === ''), `borrar la quita de las cuatro (${JSON.stringify(tras)})`)
  })

  // 6 bis · Con casillas: «Seleccionar filas».
  await paso('casillas', async () => {
    const celdas = async (): Promise<number[]> => page.$$eval('.reporte-cuerpo table tr', (trs: Element[]) => trs.map((tr) => tr.children.length))
    const antes = await celdas()
    await page.click('[data-accion="sel-modo"]')
    ok((await page.locator('.reporte-cuerpo tbody tr[data-nkey] input.sel-casilla').count()) === FILAS.length, 'el modo casillas pone una casilla al inicio de cada fila')
    // La casilla va dentro de la primera celda: el runtime de tabla indexa columnas por posición.
    ok(JSON.stringify(await celdas()) === JSON.stringify(antes), 'y no agrega celdas: ninguna fila cambia su número de columnas')
    await fila('810').locator('input.sel-casilla').check()
    await fila('811').locator('input.sel-casilla').check()
    await page.click('.sel-barra [data-accion="sel-anotar"]')
    await anotarEnGlobo('dos por casilla')
    const u = await ultima()
    ok(JSON.stringify(u.obj['filas']) === JSON.stringify([13, 14]), `con casillas se guarda una anotación de 2 filas (guardó ${JSON.stringify(u.obj)})`)
  })

  await ctx.close()
  server.close()
  await store.close()
  return r
}

let browser: any
try {
  // `CHROMIUM_PATH`: un Chromium propio cuando la revisión del Playwright no coincide con la instalada.
  browser = await chromium.launch(process.env['CHROMIUM_PATH'] ? { executablePath: process.env['CHROMIUM_PATH'] } : {})
} catch (e) {
  console.error(`NO PUDE MEDIR: no arrancó Chromium: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(2)
}
try {
  console.log('\n── La vista del reporte y sus anotaciones en el lugar ──')
  const real = await correr(browser, false)
  console.log('\n── Control negativo: la misma vista con el gesto de 0.53.0 ──')
  const neg = await correr(browser, true)
  await browser.close()
  console.log(`\nResultado: ${real.pasos - real.fallos.length}/${real.pasos} con el gesto de 0.54.0 · el control negativo falla ${neg.fallos.length} de ${neg.pasos}`)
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
