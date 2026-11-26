// #45 · Arnés de la jerarquía declarada de la tabla: corre el runtime REAL (el <script> que emite
// renderHtmlPiece) en un DOM (jsdom) y mide, sobre la conducta del navegador, que la tabla abre agrupada
// por `group.by` en el orden del campo oculto (`sortBy`, condición C-1), con una sola columna de rótulos
// (`label`), abierta hasta `open`, con el subtotal arriba o en una fila de cierre (`subtotal`), que
// «Limpiar todo» vuelve a lo declarado, que una vista guardada con niveles manda, que el regreso del
// detalle (#422) restituye lo que el lector tenía, y que una tabla sin la opción sigue plana.
//
// jsdom NO es dependencia del repo: el arnés lo toma de donde se le diga, sin tocar package.json.
//   npm i --prefix /tmp/arnes-jsdom jsdom@24.1.3
//   JSDOM=/tmp/arnes-jsdom/node_modules/jsdom npx tsx scripts/arnes-45-jerarquia.ts
//   CONTROL=1 JSDOM=… npx tsx scripts/arnes-45-jerarquia.ts   # control negativo: debe FALLAR
//
// Con CONTROL=1 el documento lleva el runtime SIN la variante de #45 (el de siempre, con la de #480 si la
// tabla la pide): los casos `decl · …` deben caer y los `sin opción · …` seguir en pie. rc=1 si algo falla.
import { createRequire } from 'node:module'
import { renderHtmlPiece, tableRuntimeSource, TABLE_RUNTIME_SOURCE_GROUPS_COLLAPSED, TABLE_RUNTIME_SOURCE_GROUP_DECL, type ResolvedNode, type TableGroupDecl } from '@vergis/capabilities'
const require = createRequire(import.meta.url)
if (!process.env.JSDOM) throw new Error('JSDOM=<ruta a node_modules/jsdom> (ver la cabecera del arnés)')
const { JSDOM } = require(process.env.JSDOM)

// Estado de resultados genérico. En los dos niveles, el orden del plan NO es el alfabético.
const FILAS = [
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Ingresos', n2_ord: 1, cuenta: 'Ventas nacionales', real: 1200 },
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Ingresos', n2_ord: 1, cuenta: 'Exportaciones', real: 700 },
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Costo de Ventas', n2_ord: 2, cuenta: 'Materiales', real: -900 },
  { n1: 'Margen Bruto', n1_ord: 1, n2: 'Costo de Ventas', n2_ord: 2, cuenta: 'Mano de obra', real: -580 },
  { n1: 'Gastos Operacionales', n1_ord: 2, n2: 'Administración', n2_ord: 1, cuenta: 'Remuneraciones', real: -500 },
  { n1: 'Gastos Operacionales', n1_ord: 2, n2: 'Administración', n2_ord: 1, cuenta: 'Arriendos', real: -300 },
]
const COLS = [
  { field: 'n1', label: 'Nivel 1', sortBy: 'n1_ord' },
  { field: 'n2', label: 'Nivel 2', sortBy: 'n2_ord' },
  { field: 'cuenta', label: 'Cuenta' },
  { field: 'real', label: 'Real', format: 'int_0', align: 'right', total: 'sum' as const },
]
function tabla(groupDecl?: TableGroupDecl, over: Partial<ResolvedNode> = {}): ResolvedNode {
  return { type: 'table', title: 'Resultado', interactive: true, rows: FILAS, columnsSpec: COLS, ...(groupDecl ? { groupDecl } : {}), ...over }
}
async function html(n: ResolvedNode): Promise<string> {
  const out = (await renderHtmlPiece.execute({ piece: n, title: 'X', theme: 'roble', stateKey: 'k' }, { agent: 't' })) as { html: string }
  if (process.env.CONTROL !== '1') return out.html
  // Control negativo: el mismo documento con el runtime sin la variante de #45.
  const con = tableRuntimeSource({ groupSort: true, groupDecl: true })
  return out.html.split(con).join(tableRuntimeSource({ groupSort: true }))
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
function abrir(h: string, o: { url?: string; session?: Record<string, string>; local?: Record<string, string> } = {}) {
  const dom = new JSDOM(h, { url: o.url ?? 'https://x.test/pi/1', runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w: any) {
      w.__name = (f: unknown) => f /* artefacto de tsx (keepNames), no del runtime */
      for (const k in o.session ?? {}) w.sessionStorage.setItem(k, o.session![k])
      for (const k in o.local ?? {}) w.localStorage.setItem(k, o.local![k])
    } })
  const d = dom.window.document
  const q = (s: string) => d.querySelector(s)
  const all = (s: string) => [...d.querySelectorAll(s)] as any[]
  // Rótulo de una fila de grupo: el texto de la celda que lleva el caret, sin el caret.
  const rot = (tr: any) => norm((tr.querySelector('.vt-gcaret')?.parentElement?.textContent ?? '').replace(/[▸▾]/g, ''))
  const heads = (depth: number) => all(`tbody > tr.vt-group-head[data-depth="${depth}"]`).map(rot)
  const foots = () => all('tbody > tr.vt-group-foot').map(rot)
  const leaves = () => all('tbody > tr:not(.vt-group-head):not(.vt-group-foot):not(.vt-empty)')
  const head = (txt: string) => all('tbody > tr.vt-group-head').find((t) => rot(t) === txt || rot(t).includes(': ' + txt + ' '))
  const clic = (el: any) => el && el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  // Abre o cierra un grupo por su rótulo (en el control negativo el grupo puede no existir: no revienta).
  const toggle = (txt: string) => { const h = head(txt); if (h) clic(h.children[0]) }
  const thHidden = (f: string) => !!(q(`thead th[data-field="${f}"]`) as any)?.hidden
  const levels = () => all('.vt-group-levels .vt-gl-rm').map((x) => x.getAttribute('data-field'))
  return { dom, d, q, all, rot, heads, foots, leaves, head, clic, toggle, thHidden, levels }
}
const out: Record<string, unknown> = {}
const fallas: string[] = []
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const chk = (n: string, ok: boolean, v: unknown) => { out[n] = { ok, v }; if (!ok) fallas.push(n) }

const N1 = ['Margen Bruto', 'Gastos Operacionales'] // por n1_ord; el alfabético es el inverso
const N2 = ['Ingresos', 'Costo de Ventas', 'Administración'] // por n2_ord dentro de cada grupo

// 1 · by + label + open: 1 (el P&L de #45)
{
  // La cuenta se declara agrupable, para que el caso 1c2 discrimine: sin la variante, se ofrecería.
  const t = abrir(await html(tabla({ by: ['n1', 'n2'], label: 'cuenta', open: 1 }, { columnsSpec: COLS.map((c) => (c.field === 'cuenta' ? { ...c, groupBy: true } : c)) })))
  chk('decl · 1a abre agrupada por by, en el orden del campo oculto (C-1)', eq(t.heads(0), N1), t.heads(0))
  chk('decl · 1b open: 1 → el primer nivel abierto, el segundo cerrado', eq(t.heads(1), N2) && t.leaves().length === 0, [t.heads(1), t.leaves().length])
  chk('decl · 1c la bandeja muestra los niveles declarados', eq(t.levels(), ['n1', 'n2']), t.levels())
  const ofrece = (t.all('.vt-group-add option') as any[]).map((o) => o.value).filter(Boolean)
  chk('decl · 1c2 la columna de rótulos no se ofrece como nivel', !ofrece.includes('cuenta'), ofrece)
  chk('decl · 1d label: las columnas de nivel se ocultan, la de rótulos no', t.thHidden('n1') && t.thHidden('n2') && !t.thHidden('cuenta'), [t.thHidden('n1'), t.thHidden('n2'), t.thHidden('cuenta')])
  const h0 = t.head('Margen Bruto')
  const tds = h0 ? [...h0.children].map((x: any) => norm(x.textContent)) : []
  chk('decl · 1e la cabecera: solo el valor, sin «Campo:» ni «(n)», en la columna de rótulos, con su subtotal', eq(tds, ['▾ Margen Bruto', '420']), tds)
  const ftd = [...(t.q('tfoot tr') as any).children].filter((x: any) => !x.hidden).map((x: any) => norm(x.textContent))
  chk('decl · 1f el pie: «Total» en la columna de rótulos y las de nivel ocultas', eq(ftd, ['Total', '-380']) || eq(ftd, ['Total', '−380']), ftd)
  const cnt = norm((t.q('#vergis-count') as any)?.textContent ?? '')
  chk('decl · 1g la agrupación declarada no cuenta como filtro del lector', cnt === '', cnt)
  // Un clic abre un grupo cerrado: aparecen sus hojas, con la cuenta en la columna de rótulos y su sangría.
  t.toggle('Ingresos')
  const hojas = t.leaves().map((tr: any) => [norm(tr.children[0].textContent), tr.children[0].style.paddingLeft, tr.children.length])
  chk('decl · 1h la hoja: su rótulo en la columna única, con la sangría de su profundidad', eq(hojas, [['Ventas nacionales', '48px', 2], ['Exportaciones', '48px', 2]]), hojas)
}
// 2 · open: 'all' y open: 0
{
  const t = abrir(await html(tabla({ by: ['n1', 'n2'], label: 'cuenta', open: 'all' })))
  chk('decl · 2a open: all → todo abierto', t.leaves().length === 6 && eq(t.heads(1), N2), [t.leaves().length, t.heads(1)])
  const u = abrir(await html(tabla({ by: ['n1', 'n2'], open: 0 })))
  chk('decl · 2b open: 0 → solo el primer nivel, cerrado', eq(u.heads(0).map((x: string) => x.replace(/^Nivel 1: | \(\d+\)$/g, '')), N1) && u.heads(1).length === 0, [u.heads(0), u.heads(1)])
  u.toggle('Margen Bruto')
  chk('decl · 2c un clic abre el grupo', u.heads(1).length === 2, u.heads(1))
}
// 3 · subtotal: foot
{
  const t = abrir(await html(tabla({ by: ['n1', 'n2'], label: 'cuenta', open: 'all', subtotal: 'foot' })))
  const h0 = t.head('Margen Bruto')
  chk('decl · 3a abierto: la cabecera lleva solo el rótulo', h0 && h0.querySelectorAll('td.vt-gtotal').length === 0 && norm(h0.textContent) === '▾ Margen Bruto', h0 && norm(h0.textContent))
  chk('decl · 3b una fila de cierre por grupo abierto', eq(t.foots(), ['Ingresos', 'Costo de Ventas', 'Margen Bruto', 'Administración', 'Gastos Operacionales']), t.foots())
  // La fila de cierre va DESPUÉS del detalle: la de Margen Bruto sigue a la de Costo de Ventas.
  const filas = t.all('tbody > tr').map((tr: any) => (tr.classList.contains('vt-group-foot') ? 'F:' : tr.classList.contains('vt-group-head') ? 'H:' : 'L:') + t.rot(tr))
  const iMB = filas.indexOf('F:Margen Bruto')
  chk('decl · 3c la fila de cierre va bajo su detalle', filas[iMB - 1] === 'F:Costo de Ventas' && filas[0] === 'H:Margen Bruto', filas.slice(0, iMB + 1))
  const fMB = t.all('tbody > tr.vt-group-foot').find((tr: any) => t.rot(tr) === 'Margen Bruto')
  chk('decl · 3d la fila de cierre lleva el subtotal', fMB && norm(fMB.querySelector('td.vt-gtotal').textContent) === '420', fMB && norm(fMB.textContent))
  t.toggle('Margen Bruto')
  const h1 = t.head('Margen Bruto')
  chk('decl · 3e cerrado: el número vuelve a la cabecera y no hay fila de cierre', !!h1 && norm(h1.querySelector('td.vt-gtotal')?.textContent ?? '') === '420' && !t.foots().includes('Margen Bruto'), [h1 && norm(h1.textContent), t.foots()])
}
// 4 · «Limpiar todo» vuelve a lo declarado (y el nivel quitado vuelve a ser columna mientras no es nivel)
{
  const t = abrir(await html(tabla({ by: ['n1', 'n2'], label: 'cuenta', open: 1 })))
  t.clic(t.q('.vt-gl-rm[data-field="n2"]'))
  chk('decl · 4a quitar un nivel en la bandeja: queda uno y su columna reaparece', eq(t.levels(), ['n1']) && !t.thHidden('n2') && t.thHidden('n1'), [t.levels(), t.thHidden('n2')])
  t.clic(t.q('.vt-clear-all'))
  chk('decl · 4b «Limpiar todo» vuelve a los niveles declarados', eq(t.levels(), ['n1', 'n2']) && eq(t.heads(0), N1) && eq(t.heads(1), N2) && t.thHidden('n2'), [t.levels(), t.heads(0), t.heads(1)])
}
// 5 · una vista guardada con niveles manda; una sin niveles deja los declarados
{
  const h = await html(tabla({ by: ['n1', 'n2'], label: 'cuenta', open: 'all' }))
  const vista = (groupLevels: string[]) => ({ 'vergis:saved:/pi/1': JSON.stringify([{ name: 'V', pinned: true, state: { facets: {}, numFilters: {}, dateFilters: {}, globalSearch: '', groupLevels, sort: { field: '', dir: 'asc' } } }]) })
  const t = abrir(h, { local: vista(['n2']) })
  chk('decl · 5a la vista guardada con niveles manda sobre lo declarado', eq(t.levels(), ['n2']) && eq(t.heads(0), ['Administración', 'Ingresos', 'Costo de Ventas']), [t.levels(), t.heads(0)])
  const u = abrir(h, { local: vista([]) })
  chk('decl · 5b una vista sin niveles deja los declarados', eq(u.levels(), ['n1', 'n2']) && eq(u.heads(0), N1), [u.levels(), u.heads(0)])
}
// 6 · ida y vuelta del detalle (#422): vuelven los niveles y el colapso que el lector tenía
{
  const h = await html(tabla({ by: ['n1', 'n2'], label: 'cuenta', open: 1 }))
  const t = abrir(h)
  t.toggle('Costo de Ventas') // abre un grupo del segundo nivel
  t.toggle('Gastos Operacionales') // cierra uno del primero
  t.dom.window.dispatchEvent(new t.dom.window.Event('pagehide'))
  const ss: Record<string, string> = {}
  for (let i = 0; i < t.dom.window.sessionStorage.length; i++) { const k = t.dom.window.sessionStorage.key(i); ss[k] = t.dom.window.sessionStorage.getItem(k) }
  const v = abrir(h, { url: 'https://x.test/pi/1?vret=1', session: ss })
  chk('decl · 6a el regreso restituye el colapso del lector', eq(v.heads(1), ['Ingresos', 'Costo de Ventas']) && v.leaves().length === 2, [v.heads(1), v.leaves().length])
  // Y si el lector había quitado todos los niveles, vuelve plano: lo suyo manda sobre lo declarado.
  const w = abrir(h)
  w.clic(w.q('.vt-gl-rm[data-field="n2"]')); w.clic(w.q('.vt-gl-rm[data-field="n1"]'))
  w.dom.window.dispatchEvent(new w.dom.window.Event('pagehide'))
  const ss2: Record<string, string> = {}
  for (let i = 0; i < w.dom.window.sessionStorage.length; i++) { const k = w.dom.window.sessionStorage.key(i); ss2[k] = w.dom.window.sessionStorage.getItem(k) }
  const x = abrir(h, { url: 'https://x.test/pi/1?vret=1', session: ss2 })
  chk('decl · 6b el regreso respeta una tabla que el lector dejó plana', x.levels().length === 0 && x.heads(0).length === 0 && x.leaves().length === 6, [x.levels(), x.leaves().length])
}
// 7 · by sin label: cabecera de siempre («Campo: valor (n)») y ninguna columna oculta
{
  const t = abrir(await html(tabla({ by: ['n1'] })))
  chk('decl · 7 sin label: «Nivel 1: Margen Bruto (4)» y las columnas a la vista', eq(t.heads(0), ['Nivel 1: Margen Bruto (4)', 'Nivel 1: Gastos Operacionales (2)']) && !t.thHidden('n1'), t.heads(0))
}
// 8 · #451 bajo esta variante: una tabla con solo start: collapsed sigue naciendo colapsada al agrupar
{
  let h = await html(tabla(undefined, { groupStart: 'collapsed' }))
  if (process.env.CONTROL !== '1') h = h.split(TABLE_RUNTIME_SOURCE_GROUPS_COLLAPSED).join(TABLE_RUNTIME_SOURCE_GROUP_DECL)
  const t = abrir(h)
  const s = t.q('.vt-group-add') as any; s.value = 'n1'; s.dispatchEvent(new t.dom.window.Event('change'))
  chk('sin opción · 8 start: collapsed con la variante de #45: nace colapsada', t.heads(0).length === 2 && t.leaves().length === 0, [t.heads(0), t.leaves().length])
}
// 9 · sin la opción: plana, como siempre
{
  const t = abrir(await html(tabla()))
  chk('sin opción · 9 la tabla abre plana y con todas sus columnas', t.heads(0).length === 0 && t.leaves().length === 6 && !t.thHidden('n1'), [t.heads(0), t.leaves().length])
}
await sleep(10)
console.log(JSON.stringify(out, null, 1))
console.log(fallas.length ? `FALLAS: ${fallas.join(' | ')}` : 'TODO OK')
process.exit(fallas.length ? 1 : 0)
