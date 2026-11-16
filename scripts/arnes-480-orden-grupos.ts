// #480 · Arnés del orden de grupos por un campo que no se muestra: corre el runtime REAL de la tabla (el
// <script> que emite renderHtmlPiece) en un DOM (jsdom) y mide, sobre la conducta del navegador, que los
// grupos se pintan en el orden del campo declarado — al agrupar desde la bandeja (uno y dos niveles), con
// los niveles en otro orden, con un filtro puesto, al volver del detalle (los niveles los restituye el
// estado guardado, no la bandeja) — y que una tabla sin `sortBy` sigue en el orden de su etiqueta.
//
// jsdom NO es dependencia del repo: el arnés lo toma de donde se le diga, sin tocar package.json.
//   npm i --prefix /tmp/arnes-jsdom jsdom@24.1.3
//   JSDOM=/tmp/arnes-jsdom/node_modules/jsdom npx tsx scripts/arnes-480-orden-grupos.ts
//   CONTROL=1 JSDOM=… npx tsx scripts/arnes-480-orden-grupos.ts   # control negativo: debe FALLAR
//
// Con CONTROL=1 el documento lleva el runtime de siempre aunque la tabla declare `sortBy`: los casos
// `sortBy · …` deben caer y los `sin opción · …` seguir en pie. Sale con rc=1 si algún caso falla.
import { createRequire } from 'node:module'
import { renderHtmlPiece, TABLE_RUNTIME_SOURCE, TABLE_RUNTIME_SOURCE_GROUP_SORT, type ResolvedNode } from '@vergis/capabilities'
const require = createRequire(import.meta.url)
if (!process.env.JSDOM) throw new Error('JSDOM=<ruta a node_modules/jsdom> (ver la cabecera del arnés)')
const { JSDOM } = require(process.env.JSDOM)

// Estado de resultados genérico. El orden del plan no es el alfabético en ninguno de los dos niveles, y el
// primer nivel usa un orden de dos cifras (10) para que un orden de texto también se delate.
const FILAS = [
  { n1: 'Ingresos', n1_ord: 1, n2: 'Ventas', n2_ord: 1, monto: 100 },
  { n1: 'Ingresos', n1_ord: 1, n2: 'Otros ingresos', n2_ord: 2, monto: 10 },
  { n1: 'Costo de Ventas', n1_ord: 2, n2: 'Materiales', n2_ord: 1, monto: -40 },
  { n1: 'Costo de Ventas', n1_ord: 2, n2: 'Mano de obra', n2_ord: 2, monto: -20 },
  { n1: 'Margen Bruto', n1_ord: 3, n2: 'Margen', n2_ord: 1, monto: 50 },
  { n1: 'Gastos', n1_ord: 10, n2: 'Remuneraciones', n2_ord: 1, monto: -15 },
  { n1: 'Gastos', n1_ord: 10, n2: 'Arriendos', n2_ord: 2, monto: -5 },
]
function tabla(sortBy: boolean): ResolvedNode {
  return {
    type: 'table', title: 'Resultado', interactive: true, rows: FILAS,
    columnsSpec: [
      { field: 'n1', label: 'Nivel 1', groupBy: true, ...(sortBy ? { sortBy: 'n1_ord' } : {}) },
      { field: 'n2', label: 'Nivel 2', groupBy: true, ...(sortBy ? { sortBy: 'n2_ord' } : {}) },
      { field: 'monto', label: 'Monto', format: 'int_0', align: 'right', total: 'sum' },
    ],
  }
}
async function html(n: ResolvedNode): Promise<string> {
  const out = (await renderHtmlPiece.execute({ piece: n, title: 'X', theme: 'roble', stateKey: 'k' }, { agent: 't' })) as { html: string }
  // CONTROL=1: control negativo — el documento lleva el runtime de siempre aunque la tabla declare sortBy.
  return process.env.CONTROL === '1' ? out.html.split(TABLE_RUNTIME_SOURCE_GROUP_SORT).join(TABLE_RUNTIME_SOURCE) : out.html
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
function abrir(h: string, url = 'https://x.test/pi/1', storage?: Record<string, string>) {
  const dom = new JSDOM(h, { url, runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w: any) { w.__name = (f: unknown) => f /* artefacto de tsx (keepNames), no del runtime */; if (storage) for (const k in storage) w.sessionStorage.setItem(k, storage[k]) } })
  const d = dom.window.document
  const q = (s: string) => d.querySelector(s)
  // Rótulos de las cabeceras de grupo de una profundidad, en el orden en que se pintan («Nivel 1: X (n)» → «X»).
  const heads = (depth = 0) =>
    ([...d.querySelectorAll(`tbody > tr.vt-group-head[data-depth="${depth}"]`)] as any[]).map((t) =>
      t.textContent.replace(/\s+/g, ' ').replace(/^.*?: /, '').replace(/ \(\d+\).*$/, '').trim())
  const opciones = () => ([...d.querySelectorAll('.vt-group-add option')] as any[]).map((o) => o.value).filter(Boolean)
  const agrupar = (f: string) => { const s = q('.vt-group-add') as any; s.value = f; s.dispatchEvent(new dom.window.Event('change')) }
  const buscar = async (t: string) => { const g = q('.vt-global-search') as any; g.value = t; g.dispatchEvent(new dom.window.Event('input')); await sleep(250) }
  return { dom, d, heads, opciones, agrupar, buscar }
}
const out: Record<string, unknown> = {}
const fallas: string[] = []
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const chk = (n: string, ok: boolean, v: unknown) => { out[n] = { ok, v }; if (!ok) fallas.push(n) }

const ORDEN_N1 = ['Ingresos', 'Costo de Ventas', 'Margen Bruto', 'Gastos']
const ALFA_N1 = ['Costo de Ventas', 'Gastos', 'Ingresos', 'Margen Bruto']

for (const modo of ['sortBy', 'sin opción'] as const) {
  const con = modo === 'sortBy'
  const t = abrir(await html(tabla(con)))
  chk(`${modo} · 0 el campo de orden no se ofrece en «Agrupar por»`, eq(t.opciones(), ['n1', 'n2']), t.opciones())
  t.agrupar('n1')
  let h = t.heads(0)
  chk(`${modo} · 1 un nivel`, eq(h, con ? ORDEN_N1 : ALFA_N1), h)
  t.agrupar('n2')
  h = t.heads(1)
  // Segundo nivel, en el orden en que se pintan: los subgrupos de cada grupo del primero, uno tras otro.
  const n2con = ['Ventas', 'Otros ingresos', 'Materiales', 'Mano de obra', 'Margen', 'Remuneraciones', 'Arriendos']
  const n2sin = ['Mano de obra', 'Materiales', 'Arriendos', 'Remuneraciones', 'Otros ingresos', 'Ventas', 'Margen']
  chk(`${modo} · 2 dos niveles: cada uno por su campo`, eq(t.heads(0), con ? ORDEN_N1 : ALFA_N1) && eq(h, con ? n2con : n2sin), [t.heads(0), h])
  await t.buscar('Ventas') // quedan «Ingresos · Ventas» y los dos de «Costo de Ventas»
  h = t.heads(0)
  chk(`${modo} · 3 con un filtro puesto el orden se mantiene`, eq(h, con ? ['Ingresos', 'Costo de Ventas'] : ['Costo de Ventas', 'Ingresos']), h)
  await t.buscar('')
}

// Los niveles en el orden inverso (primero Nivel 2): el orden lo da el campo de cada nivel, no su posición.
{
  const t = abrir(await html(tabla(true)))
  t.agrupar('n2')
  const h = t.heads(0)
  // Por n2_ord (1 antes que 2) y, a igual orden, por la etiqueta.
  chk('sortBy · 4 agrupar primero por el segundo campo usa SU orden', eq(h, ['Margen', 'Materiales', 'Remuneraciones', 'Ventas', 'Arriendos', 'Mano de obra', 'Otros ingresos']), h)
}

// Ida y vuelta del detalle (#422): los niveles los restituye el estado guardado, sin pasar por la bandeja.
// Es el camino de un origen de niveles que no es el lector (una vista guardada, el spec): el orden vale igual.
{
  const h0 = await html(tabla(true))
  const t = abrir(h0)
  t.agrupar('n1')
  t.dom.window.dispatchEvent(new t.dom.window.Event('pagehide'))
  const ss: Record<string, string> = {}
  for (let i = 0; i < t.dom.window.sessionStorage.length; i++) { const k = t.dom.window.sessionStorage.key(i); ss[k] = t.dom.window.sessionStorage.getItem(k) }
  const v = abrir(h0, 'https://x.test/pi/1?vret=1', ss)
  const h = v.heads(0)
  chk('sortBy · 5 niveles restituidos sin la bandeja: mismo orden', eq(h, ORDEN_N1), h)
}
console.log(JSON.stringify(out, null, 1))
console.log(fallas.length ? `FALLAS: ${fallas.join(' | ')}` : 'TODO OK')
process.exit(fallas.length ? 1 : 0)
