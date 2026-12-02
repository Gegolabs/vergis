/**
 * Arnés de la BARRA SUPERIOR y la BANDEJA POR INTENCIÓN (CAP-238), en un navegador real: el render
 * real de `render-html-piece` (con el runtime de tabla y el de notas), servido por un HTTP local, y
 * Chromium headless.
 *
 * Lo que mide, por la interfaz (en los dos themes):
 *  1. La barra es STICKY: tras bajar 2 000 px, su borde superior sigue en 0 y la barra se ve.
 *  1b. La banda de contexto (`.vctxbar`, también sticky) queda apilada DEBAJO de la barra tras bajar:
 *     empieza donde la barra termina y lo que se ve en su centro es la banda, no la barra.
 *  2. A 1 280 px, los cinco elementos se ven y en orden de izquierda a derecha: plataforma, título,
 *     vista actual, bandeja, avatar, organización.
 *  3. A 390 px: título, bandeja y avatar visibles dentro del ancho; vista actual, nombre de la
 *     plataforma y organización ocultos; sin scroll horizontal.
 *  4. La bandeja: el botón de la barra la abre; el tab Vista muestra «Crear reporte», «PDF» y «CSV»;
 *     con dos tablas el CSV dice «CSV de <tabla>» y cambia con el selector de Controles; su clic
 *     descarga el CSV de ESA tabla.
 *  5. El tab Comentarios lee el hilo del PI al abrirlo (un GET) y lo muestra.
 *
 * Control negativo (corre siempre, después): la misma página con la barra sin `position: sticky`
 * tiene que fallar la medida 1, y con la banda pegada en `top:0` (sin la regla que la apila) tiene que
 * fallar la 1b; si alguna no falla, el arnés no ve lo que dice medir.
 *
 *   PLAYWRIGHT_MODULE=/ruta/a/node_modules/playwright [PLAYWRIGHT_BROWSERS_PATH=…] npx tsx scripts/arnes-barra-bandeja.ts
 *
 * rc 0 = todo pasa y el negativo falla · rc 1 = algún caso falla · rc 2 = no pude medir (sin
 * Playwright o sin navegador) · rc 3 = el control negativo no falló.
 */
import { createServer, type Server } from 'node:http'
import { renderHtmlPiece, type ResolvedNode, type TopbarParams } from '@vergis/capabilities'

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

const filas = (n: number, pref: string) => Array.from({ length: n }, (_, i) => ({ folio: `${pref}-${i + 1}`, monto: (i + 1) * 10 }))
const PIEZA: ResolvedNode = {
  layout: 'rows',
  elements: [
    { type: 'table', title: 'Facturas', interactive: true, columnsSpec: [{ field: 'folio', label: 'Folio' }, { field: 'monto', label: 'Monto' }], rows: filas(120, 'F') },
    { type: 'table', title: 'Notas de crédito', interactive: true, columnsSpec: [{ field: 'folio', label: 'Folio' }, { field: 'monto', label: 'Monto' }], rows: filas(40, 'N') },
    // Un cuerpo largo: la caja de la tabla tiene su propio scroll, y la página tiene que dar para bajar.
    { type: 'markdown_block', content: Array.from({ length: 160 }, (_, i) => `Párrafo de relleno ${i + 1}.`).join('\n\n') },
  ],
} as ResolvedNode

const TOPBAR: TopbarParams = {
  plataforma: { nombre: 'Plataforma de prueba', logo: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="#2563eb"/></svg>').toString('base64')}` },
  organizacion: { nombre: 'Organización de prueba' },
  inicioUrl: '/pi',
  avatar: '<details class="avm"><summary class="av" title="ana@x.com">A</summary><div class="avmenu"><a href="/reportes">Mis reportes</a></div></details>',
}

let lecturasHilo = 0
async function pagina(theme: string, sinSticky = false, sinApilar = false): Promise<string> {
  const { html } = (await renderHtmlPiece.execute(
    {
      piece: PIEZA,
      title: 'Reporte de prueba',
      theme,
      meta: { code: 'PI-99' },
      pages: { items: [{ id: 'resumen', title: 'Resumen' }, { id: 'detalle', title: 'Detalle por folio' }], active: 'detalle' },
      notas: { crearReporteUrl: '/pi/reporte', comentariosUrl: '/pi/comentarios', reportesUrl: '/reportes', comentarios: 1, csrf: 't' },
      pdfUrl: '/pi/pdf',
      contextSeals: [{ key: 'alcance', label: 'Alcance', value: 'Una unidad de prueba' }],
      topbar: TOPBAR,
    },
    { agent: 'arnes' },
  )) as { html: string }
  if (sinApilar) return html.replace('</body>', '<style>.vtop~.vctxbar{top:0!important}</style></body>')
  return sinSticky ? html.replace('</body>', '<style>.vtop{position:static!important}</style></body>') : html
}

const server: Server = createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x')
  if (u.pathname === '/pi/comentarios') {
    lecturasHilo++
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ yo: 'ana@x.com', notas: [{ id: 'c1', autor: 'beto@x.com', contenido: 'Revisar el folio F-3', createdAt: '2026-11-30T12:00:00Z' }] }))
    return
  }
  const theme = u.searchParams.get('theme') ?? 'roble'
  void pagina(theme, u.searchParams.has('sinsticky'), u.searchParams.has('sinapilar')).then((h) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(h)
  })
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

let browser: any
try {
  browser = await chromium.launch()
} catch (e) {
  console.error(`NO PUDE MEDIR: no arrancó Chromium: ${e instanceof Error ? e.message : String(e)}`)
  server.close()
  process.exit(2)
}

const fallas: string[] = []
const ok = (cond: boolean, que: string, detalle = ''): boolean => {
  console.log(`${cond ? 'OK  ' : 'FALLA'} ${que}${detalle ? ` — ${detalle}` : ''}`)
  if (!cond) fallas.push(que)
  return cond
}

async function sticky(theme: string, sinSticky: boolean): Promise<{ top: number; visible: boolean; scrollY: number }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const p = await ctx.newPage()
  await p.goto(`${base}/pi?theme=${theme}${sinSticky ? '&sinsticky' : ''}`)
  await p.evaluate('window.scrollTo(0, 2000)')
  await p.waitForTimeout(150)
  const r = (await p.evaluate(`(function(){ var b=document.querySelector('.vtop').getBoundingClientRect(); return { top: b.top, visible: b.bottom > 0, scrollY: window.scrollY } })()`)) as { top: number; visible: boolean; scrollY: number }
  await ctx.close()
  return r
}

/** La banda de contexto tras bajar: dónde queda respecto de la barra y qué se ve en su centro. */
async function banda(theme: string, sinApilar: boolean): Promise<{ hay: boolean; top: number; barraBottom: number; encima: string }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const p = await ctx.newPage()
  await p.goto(`${base}/pi?theme=${theme}${sinApilar ? '&sinapilar' : ''}`)
  await p.evaluate('window.scrollTo(0, 2000)')
  await p.waitForTimeout(150)
  const r = (await p.evaluate(`(function(){ var c=document.querySelector('.vctxbar'), t=document.querySelector('.vtop'); if(!c||!t) return { hay:false, top:0, barraBottom:0, encima:'' };
    var b=c.getBoundingClientRect(), tb=t.getBoundingClientRect(); var e=document.elementFromPoint(b.left+b.width/2, b.top+b.height/2);
    return { hay:true, top:b.top, barraBottom:tb.bottom, encima: e ? (e.closest('.vctxbar') ? 'banda' : (e.closest('.vtop') ? 'barra' : e.tagName)) : 'nada' } })()`)) as { hay: boolean; top: number; barraBottom: number; encima: string }
  await ctx.close()
  return r
}
const bandaApilada = (b: { hay: boolean; top: number; barraBottom: number; encima: string }): boolean => b.hay && Math.abs(b.top - b.barraBottom) < 1.5 && b.encima === 'banda'

for (const theme of ['roble', 'default']) {
  console.log(`\n── theme ${theme}`)
  // 1 · sticky
  const s = await sticky(theme, false)
  ok(s.scrollY >= 1500 && Math.abs(s.top) < 1 && s.visible, `[${theme}] 1 · la barra sigue arriba tras bajar`, `scrollY=${s.scrollY} top=${s.top}`)

  // 1b · la banda de contexto, apilada debajo de la barra
  const bd = await banda(theme, false)
  ok(bandaApilada(bd), `[${theme}] 1b · la banda de contexto queda visible debajo de la barra tras bajar`, `banda.top=${bd.top} barra.bottom=${bd.barraBottom} encima=${bd.encima}`)

  // 2 · orden a 1280
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const p = await ctx.newPage()
    await p.goto(`${base}/pi?theme=${theme}`)
    const xs = (await p.evaluate(`['.vtop-plat', '.vtop-pi', '.vtop-vista', '.vtop-tray', '.vtop .av', '.vtop-org'].map(function(sel){
      var e=document.querySelector(sel); if(!e) return -1; var r=e.getBoundingClientRect(); return r.width>0 && r.height>0 ? r.left : -1 })`)) as number[]
    ok(xs.every((x) => x >= 0) && xs.every((x, i) => i === 0 || x > xs[i - 1]), `[${theme}] 2 · cinco elementos visibles y en orden a 1280 px`, xs.map((x) => Math.round(x)).join(' < '))

    // 4 · bandeja: abrir, tab Vista, copias, CSV que sigue al selector, descarga
    await p.click('.vtop-tray')
    await p.waitForTimeout(300)
    const abierta = (await p.evaluate(`document.getElementById('vergis-tray-toggle').checked`)) as boolean
    ok(abierta, `[${theme}] 4a · el botón de la barra abre la bandeja`)
    const controles = (await p.evaluate(`(function(){ var panel=document.querySelector('.tray-panel-controles'); return { visible: panel.offsetParent !== null, txt: panel.textContent || '', sel: !!panel.querySelector('.vt-kit-target-sel') } })()`)) as { visible: boolean; txt: string; sel: boolean }
    ok(controles.visible && controles.sel && !/Descargar|Crear reporte/.test(controles.txt), `[${theme}] 4b · Controles abre por defecto, con el selector de tabla y sin copias`)
    await p.click('label[for="vergis-tt-vista"]')
    // Como texto: tsx le pone `__name` a las funciones con nombre, y el navegador no lo tiene.
    const vista = (await p.evaluate(`(function(){
      function vis(sel){ var e=document.querySelector(sel); return !!e && e.offsetParent !== null }
      var c=document.querySelector('.tray-csvbtn');
      return { reporte: vis('.notas-crear-reporte'), pdf: vis('.tray-pdfbtn'), csv: vis('.tray-csvbtn'), csvTxt: c ? c.textContent : '', csvOff: c ? c.disabled : true }
    })()`)) as { reporte: boolean; pdf: boolean; csv: boolean; csvTxt: string; csvOff: boolean }
    ok(vista.reporte && vista.pdf && vista.csv && !vista.csvOff, `[${theme}] 4c · Vista muestra Crear reporte, PDF y CSV (habilitado)`)
    ok(vista.csvTxt === 'CSV de Facturas', `[${theme}] 4d · con dos tablas el CSV nombra la tabla elegida (la de más filas)`, vista.csvTxt)
    await p.click('label[for="vergis-tt-controles"]')
    await p.selectOption('.vt-kit-target-sel', '1')
    await p.click('label[for="vergis-tt-vista"]')
    const csv2 = (await p.evaluate(`(document.querySelector('.tray-csvbtn') || {}).textContent || ''`)) as string
    ok(csv2 === 'CSV de Notas de crédito', `[${theme}] 4e · cambiar la tabla en Controles cambia el CSV`, csv2)
    // La descarga se lee en la fuente: el Blob que el runtime entrega (la descarga de un blob en Chromium sin interfaz no siempre emite el evento de Playwright).
    await p.evaluate(`(function(){
      window.__csv=[]; var o=URL.createObjectURL;
      URL.createObjectURL=function(b){ b.text().then(function(t){ window.__csv.push(t) }); return o.call(URL,b) };
    })()`)
    await p.click('.tray-csvbtn')
    await p.waitForTimeout(400)
    const bajada = (await p.evaluate('({ cuerpo: (window.__csv||[]).join(\'\') })')) as { cuerpo: string }
    ok(/N-1;/.test(bajada.cuerpo) && !/F-1;/.test(bajada.cuerpo), `[${theme}] 4f · el CSV descargado es el de la tabla elegida`, JSON.stringify(bajada.cuerpo.slice(0, 30)))

    // 5 · Comentarios: el hilo se lee al abrir el tab
    const antes = lecturasHilo
    await p.click('label[for="vergis-tt-comentarios"]')
    await p.waitForSelector('.notas-hilo-pi .notas-item', { timeout: 5000 }).catch(() => null)
    const hilo = (await p.evaluate(`(document.querySelector('.notas-hilo-pi') || {}).textContent || ''`)) as string
    ok(lecturasHilo === antes + 1 && hilo.includes('Revisar el folio F-3'), `[${theme}] 5 · el tab Comentarios lee el hilo al abrirse y lo muestra`, `lecturas=${lecturasHilo - antes}`)
    await ctx.close()
  }

  // 3 · teléfono
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } })
    const p = await ctx.newPage()
    await p.goto(`${base}/pi?theme=${theme}`)
    const t = (await p.evaluate(`(function(){
      function ve(sel){ var e=document.querySelector(sel); if(!e) return false; var r=e.getBoundingClientRect(); return r.width>0 && r.height>0 && r.left>=0 && r.right<=window.innerWidth+0.5 }
      return { titulo: ve('.vtop-pi'), bandeja: ve('.vtop-tray'), avatar: ve('.vtop .av'), vista: ve('.vtop-vista'), platNombre: ve('.vtop-plat-nombre'), org: ve('.vtop-org'), scrollW: document.documentElement.scrollWidth }
    })()`)) as { titulo: boolean; bandeja: boolean; avatar: boolean; vista: boolean; platNombre: boolean; org: boolean; scrollW: number }
    ok(t.titulo && t.bandeja && t.avatar, `[${theme}] 3a · a 390 px: título, bandeja y avatar visibles`)
    ok(!t.vista && !t.platNombre && !t.org, `[${theme}] 3b · a 390 px: vista, nombre de la plataforma y organización ocultos`)
    ok(t.scrollW <= 390, `[${theme}] 3c · a 390 px: sin scroll horizontal`, `scrollWidth=${t.scrollW}`)
    await ctx.close()
  }
}

// Control negativo: sin sticky, la medida 1 tiene que fallar.
console.log('\n── control negativo')
const neg = await sticky('roble', true)
const negFalla = !(Math.abs(neg.top) < 1 && neg.visible)
console.log(`${negFalla ? 'OK  ' : 'FALLA'} sin position:sticky la barra se va con el scroll — top=${neg.top}`)
// Control negativo de la 1b: con la banda pegada en top:0, la barra la tapa y la medida tiene que fallar.
const negB = await banda('roble', true)
const negBFalla = !bandaApilada(negB)
console.log(`${negBFalla ? 'OK  ' : 'FALLA'} sin la regla que la apila, la barra tapa la banda — banda.top=${negB.top} encima=${negB.encima}`)

await browser.close()
server.close()
if (fallas.length) {
  console.log(`\n${fallas.length} falla(s).`)
  process.exit(1)
}
if (!negFalla || !negBFalla) {
  console.log('\nEl control negativo no falló: el arnés no ve lo que dice medir.')
  process.exit(3)
}
console.log('\nTodo pasa; el control negativo falla como debe.')
