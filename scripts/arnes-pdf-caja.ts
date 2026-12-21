/**
 * Arnés de la CAJA DE PÁGINA (#78, #84), parte 1 de 2: escribe los HTML que van al conversor HTML→PDF.
 * La parte 2 (`scripts/arnes-pdf-caja.py`) los convierte con WeasyPrint 63.1 —la versión del sidecar
 * `vergis-pdf`— y mide el PDF resultante. Fuera de CI, como el arnés del gesto: pide un Python con
 * WeasyPrint 63.1 y PyMuPDF, que el CI no tiene.
 *
 * Datos SINTÉTICOS. La forma (texto largo, montos con separador de miles, fechas, estados) está
 * dimensionada sobre una tabla ancha real, pero ningún nombre ni valor viene de una instalación.
 *
 * Dos rutas, las dos con el render real:
 *   · el REPORTE: `GET /reportes/<id>/pdf` por el handler real (`createNotas`), con el store real en
 *     memoria; el HTML capturado es exactamente el que el handler le manda al conversor.
 *   · el PI VIVO (`/<slug>/pdf`): el pipeline de `runSpec` en modo papel sobre un spec con datos
 *     estáticos, el mismo render que usa el servidor para ese PDF.
 *
 * Casos: tablas de 14, 20 y 30 columnas con 60 y 600 filas, en los themes `default` y `roble`; la
 * tabla de 21 columnas de #84 en sus dos formas —la que tiene que salir ENTERA, con todas sus columnas
 * en una fila, y la de montos de nueve cifras, que tiene que salir PARTIDA repitiendo la columna que
 * identifica la fila—, y los dos controles del instrumento —el negativo (una tabla forzada a 3.000 px, que DEBE desbordar) y
 * el positivo (4 columnas y 10 filas, que DEBE quedar dentro)—. Escribe `manifiesto.json` en `OUT`.
 *
 *   npx tsx scripts/arnes-pdf-caja.ts                 # escribe en OUT (por omisión, un tmp nuevo)
 *   PY=<python con weasyprint==63.1 y pymupdf> python scripts/arnes-pdf-caja.py <OUT>
 *
 * O las dos partes juntas: `PY=… npx tsx scripts/arnes-pdf-caja.ts --medir`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { createNotas, paramsRenderCongelado, type NotasDeps } from '../server/notas'
import { csrfFactory } from '../server/ui'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import { runSpec } from '@vergis/cli'
import type { MiraSpec } from '@vergis/mira'

const AQUI = dirname(fileURLToPath(import.meta.url))
const OUT = process.env['OUT'] ?? mkdtempSync(join(tmpdir(), 'vergis-arnes-pdf-caja-'))
mkdirSync(OUT, { recursive: true })
const SECRET = 'arnes-pdf-caja'
const csrf = csrfFactory(SECRET)
const USER = 'ana.perez@ejemplo.org'

// ── Datos sintéticos ────────────────────────────────────────────────────────────────────────────
const TIPOS = ['Factura electrónica', 'Factura exenta electrónica', 'Nota de crédito electrónica']
const RAZONES = [
  'Comercializadora de Insumos del Valle Central Limitada',
  'Servicios Logísticos Integrales del Norte SpA',
  'Distribuidora Agroindustrial Los Aromos S.A.',
  'Transportes y Almacenaje Cordillera Ltda.',
  'Ferretería y Materiales de Construcción El Roble SpA',
]
const COMUNAS = ['San Vicente de Tagua Tagua', 'Puerto Montt', 'Quilpué', 'Pedro Aguirre Cerda', 'La Calera']
const ESTADOS = ['Conciliado', 'Conciliado con diferencia de monto', 'Solo en origen', 'Solo en contabilidad']
const ALERTAS = ['', 'Monto total no coincide', 'Documento sin recepción', 'Folio duplicado en el período']
const ACCION = ['Aceptado tácitamente', 'Reclamado por contenido', 'Recibo de mercaderías otorgado', 'Sin acción']
const CENTROS = ['Administración central', 'Operaciones de campo', 'Logística y despacho', 'Mantenimiento industrial']

type Col = { field: string; label: string; format?: string; align?: string; total?: string }
/** Las 14 columnas de la reproducción de #78 (la forma de la tabla ancha). */
const BASE: Col[] = [
  { field: 'tipo', label: 'Tipo de documento' },
  { field: 'rut', label: 'RUT Proveedor' },
  { field: 'razon', label: 'Proveedor' },
  { field: 'comuna', label: 'Comuna' },
  { field: 'folio', label: 'Folio', align: 'right' },
  { field: 'fecha', label: 'Fecha' },
  { field: 'neto', label: 'Monto Neto', format: 'int_0', align: 'right', total: 'sum' },
  { field: 'exento', label: 'Monto Exento', format: 'int_0', align: 'right', total: 'sum' },
  { field: 'iva', label: 'Monto IVA', format: 'int_0', align: 'right', total: 'sum' },
  { field: 'total', label: 'Monto Total', format: 'int_0', align: 'right', total: 'sum' },
  { field: 'estado', label: 'Estado' },
  { field: 'alerta', label: 'Alerta' },
  { field: 'sii', label: 'Acción tributaria' },
  { field: 'vence', label: 'Vencimiento' },
]
/** Columnas de relleno para llegar a 20 y 30: alternan monto, centro de costo y fecha. */
function extra(i: number): Col {
  const k = i % 3
  if (k === 0) return { field: `m${i}`, label: `Monto ajuste ${i}`, format: 'int_0', align: 'right', total: 'sum' }
  if (k === 1) return { field: `c${i}`, label: `Centro ${i}` }
  return { field: `f${i}`, label: `Fecha hito ${i}` }
}
function columnas(n: number): Col[] {
  return [...BASE, ...Array.from({ length: Math.max(0, n - BASE.length) }, (_, i) => extra(i + 1))].slice(0, n)
}

function filas(n: number, cols: Col[]): Record<string, unknown>[] {
  let s = 7
  const rnd = (): number => (s = (s * 48271) % 2147483647) / 2147483647
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!
  return Array.from({ length: n }, (_, i) => {
    const neto = Math.round(rnd() * 180_000_000)
    const exento = rnd() < 0.3 ? Math.round(rnd() * 9_000_000) : 0
    const iva = Math.round(neto * 0.19)
    const r: Record<string, unknown> = {
      tipo: pick(TIPOS),
      rut: `${70 + Math.floor(rnd() * 29)}.${String(Math.floor(rnd() * 1000)).padStart(3, '0')}.${String(Math.floor(rnd() * 1000)).padStart(3, '0')}-${Math.floor(rnd() * 10)}`,
      razon: pick(RAZONES),
      comuna: pick(COMUNAS),
      // El folio es la llave que el medidor cuenta: 6 dígitos, distinto por fila (100000 … 122163).
      folio: String(100000 + i * 37),
      fecha: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`,
      neto, exento, iva, total: neto + exento + iva,
      estado: pick(ESTADOS),
      alerta: pick(ALERTAS),
      sii: pick(ACCION),
      vence: `2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
    }
    for (const c of cols.slice(BASE.length)) {
      if (c.field.startsWith('m')) r[c.field] = Math.round(rnd() * 40_000_000)
      else if (c.field.startsWith('c')) r[c.field] = pick(CENTROS)
      else r[c.field] = `2027-01-${String(1 + (i % 28)).padStart(2, '0')}`
    }
    return r
  })
}

function roble(cols: Col[], rows: Record<string, unknown>[]): ResolvedNode {
  return {
    type: 'layout', layout: 'rows', elements: [
      { type: 'layout', layout: 'grid', columns: 2, elements: [
        { type: 'dato', label: 'Última carga origen A', value: '2026-11-30 06:10' },
        { type: 'dato', label: 'Última carga origen B', value: '2026-11-30 05:55' },
      ] },
      { type: 'table', dataset: 'cruce', rows, columnsSpec: cols },
    ],
  } as unknown as ResolvedNode
}

// ── La tabla de 21 columnas de #84: seis de texto y quince de montos con pie de totales ──────────
const SOCIOS = ['Insumos del Valle Central Limitada', 'Servicios del Norte SpA', 'Agrícola Los Aromos S.A.', 'Transportes Cordillera Ltda.', 'Ferretería El Roble SpA']
const monto = (field: string, label: string): Col => ({ field, label, format: 'int_0', align: 'right', total: 'sum' })
const COLS21: Col[] = [
  { field: 'empresa', label: 'Empresa' },
  { field: 'socio', label: 'Socio' },
  // El código es la llave que el medidor cuenta (la misma forma que el folio: 100000 … 102183).
  { field: 'codigo', label: 'Código' },
  { field: 'vendedor', label: 'Vendedor' },
  { field: 'zona', label: 'Zona' },
  { field: 'condicion', label: 'Condición de pago' },
  monto('limite', 'Límite de crédito'), monto('saldo', 'Saldo'), monto('vencido', 'Vencido'), monto('porvencer', 'Por vencer'), monto('antes', 'Anterior'),
  ...Array.from({ length: 9 }, (_, i) => monto(`w${i + 1}`, `W${i + 1}`)),
  monto('mas', '+W9'),
]
/** `tope` = el mayor monto de una celda. La primera columna trae UN solo valor, como tras un filtro. */
function filas21(n: number, tope: number): Record<string, unknown>[] {
  let s = 11
  const rnd = (): number => (s = (s * 48271) % 2147483647) / 2147483647
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!
  return Array.from({ length: n }, (_, i) => ({
    empresa: 'Empresa Uno',
    socio: pick(SOCIOS),
    codigo: String(100000 + i * 37),
    vendedor: pick(['Ana Pérez Soto', 'Luis Rojas Fuentes', 'Carla Muñoz Díaz']),
    zona: pick(['Norte', 'Centro', 'Sur', 'Oriente']),
    condicion: pick(['Contado', '30 días', '60 días', '30-60-90 días']),
    ...Object.fromEntries(COLS21.slice(6).map((c) => [c.field, rnd() < 0.25 ? 0 : Math.round(rnd() * tope)])),
  }))
}

// ── El reporte: por el handler real ──────────────────────────────────────────────────────────────
const SPEC = { mira_version: '1.0', identity: { id: 'pi-ancho', display_name: 'Cruce de documentos', classification: 'internal', version: '1.0' }, data: {}, quality: {}, delivery: {} } as unknown as MiraSpec

function req(method: string, url: string, body: unknown = ''): IncomingMessage {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const r = Readable.from([text]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = { 'x-test-user': USER, accept: 'application/json' }
  return r
}
function res() {
  const o = { code: 0, body: '', writeHead(c: number) { o.code = c; return o }, end(ch?: string | Buffer) { if (typeof ch === 'string') o.body += ch } }
  return o
}

async function htmlDelReporte(theme: string, tree: ResolvedNode): Promise<string> {
  const store = await SqliteNotasStore.open(null)
  let alConversor = ''
  const deps: NotasDeps = {
    store,
    resolve: (slug) => ({ code: 'PI-99', name: 'Cruce de documentos', slug, spec: SPEC }),
    identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
    canOpenPi: async () => true,
    congelar: async (slug, page, ctx) => ({ piSlug: slug, piName: 'Cruce de documentos', title: 'Cruce de documentos', page, ctx, theme, watermark: '2026-11-30T09:00:00.000Z', specVersion: '1.0', autor: USER, resolved: tree }),
    renderCongelado: async (frozen, opts) => ((await renderHtmlPiece.execute(paramsRenderCongelado(frozen, opts), { agent: 'arnes-pdf-caja' })) as { html?: string }).html ?? '',
    convertirPdf: async (html) => { alConversor = html; return new TextEncoder().encode('%PDF-captura') },
    avatarFor: async () => '',
    audit: () => {},
    secret: SECRET,
    brandTitle: 'Plataforma',
  }
  const h = createNotas(deps)
  const r1 = res()
  await h.tryHandle(req('POST', '/pi-ancho/reporte', { _csrf: csrf(USER), page: 'cruce' }), r1 as never)
  const id = (JSON.parse(r1.body) as { id: string }).id
  const r2 = res()
  await h.tryHandle(req('GET', `/reportes/${id}/pdf`), r2 as never)
  if (r2.code !== 200 || !alConversor) throw new Error(`PDF del reporte (${theme}): ${r2.code} ${r2.body}`)
  return alConversor
}

// ── El PI vivo: el pipeline de render en modo papel sobre un spec con datos estáticos ────────────
async function htmlDelPiVivo(theme: string, cols: Col[], rows: Record<string, unknown>[]): Promise<string> {
  const spec = {
    mira_version: '1.0',
    identity: { id: 'pi-ancho', display_name: 'Cruce de documentos', classification: 'internal' },
    piece: { layout: 'rows', elements: [{ table: { data: 'data.cruce', columns: cols } }] },
    data: { cruce: { capability: 'static-data', params: { rows } } },
    quality: { freshness: { max_age: 'PT0S', source_watermark: 'ignore' }, refresh: { mode: 'on-demand' } },
    delivery: { render: [{ format: 'html', target: 'web', theme }] },
  }
  const dir = mkdtempSync(join(tmpdir(), 'vergis-arnes-pi-'))
  const specPath = join(dir, 'pi.yaml')
  writeFileSync(specPath, JSON.stringify(spec)) // JSON es YAML válido
  const out = await runSpec({ specPath, baseDir: dir, print: true })
  if (!out.ok || !out.html) throw new Error(`PI vivo (${theme}): ${out.fallback?.reason ?? 'sin HTML'}`)
  return out.html
}

// ── Casos ────────────────────────────────────────────────────────────────────────────────────────
type Caso = {
  archivo: string; ruta: 'reporte' | 'pi-vivo' | 'control'; theme: string; columnas: number; filas: number; espera?: 'DESBORDA' | 'DENTRO'
  /** #84 · La forma que la tabla TIENE que tener en el papel; si sale con otra, el caso cuenta como defecto. */
  forma?: 'entera' | 'partida'
  /** #84 · Partida: el texto que la nota del papel tiene que traer («cada bloque repite …»). */
  repite?: string
}
const casos: Caso[] = []
const FOLIO_RE = '\\b1[0-2]\\d{4}\\b'

for (const theme of ['default', 'roble']) {
  for (const nc of [14, 20, 30]) {
    for (const nf of [60, 600]) {
      const cols = columnas(nc)
      const html = await htmlDelReporte(theme, roble(cols, filas(nf, cols)))
      const archivo = `reporte-${theme}-${nc}c-${nf}f.html`
      writeFileSync(join(OUT, archivo), html)
      casos.push({ archivo, ruta: 'reporte', theme, columnas: nc, filas: nf })
    }
  }
  const cols = columnas(14)
  const archivo = `pi-vivo-${theme}-14c-60f.html`
  writeFileSync(join(OUT, archivo), await htmlDelPiVivo(theme, cols, filas(60, cols)))
  casos.push({ archivo, ruta: 'pi-vivo', theme, columnas: 14, filas: 60 })
  // #84 · 21 columnas con montos de seis cifras: todas en una fila.
  const entera = `reporte-${theme}-21c-60f-entera.html`
  writeFileSync(join(OUT, entera), await htmlDelReporte(theme, roble(COLS21, filas21(60, 400_000))))
  casos.push({ archivo: entera, ruta: 'reporte', theme, columnas: 21, filas: 60, forma: 'entera' })
  // #84 · 21 columnas con montos de nueve cifras: no cabe ni a 7 px; partida, y lo repetido identifica la fila.
  const partida = `reporte-${theme}-21c-60f-partida.html`
  writeFileSync(join(OUT, partida), await htmlDelReporte(theme, roble(COLS21, filas21(60, 180_000_000))))
  casos.push({ archivo: partida, ruta: 'reporte', theme, columnas: 21, filas: 60, forma: 'partida', repite: 'cada bloque repite Socio' })
}

// Controles del instrumento. El negativo es el reporte angosto con la tabla forzada a 3.000 px: si el
// medidor no lo ve desbordar, no ve nada. El positivo es el mismo camino con una tabla angosta.
{
  const cols = BASE.filter((c) => ['folio', 'fecha', 'total', 'estado'].includes(c.field))
  const html = await htmlDelReporte('default', roble(cols, filas(10, cols)))
  writeFileSync(join(OUT, 'control-positivo.html'), html)
  casos.push({ archivo: 'control-positivo.html', ruta: 'control', theme: 'default', columnas: 4, filas: 10, espera: 'DENTRO' })
  const forzada = html.replace(/<table(?=[ >])/, '<table style="width:3000px;table-layout:fixed"')
  if (forzada === html) throw new Error('control negativo: no encontré la tabla que forzar')
  writeFileSync(join(OUT, 'control-negativo.html'), forzada)
  casos.push({ archivo: 'control-negativo.html', ruta: 'control', theme: 'default', columnas: 4, filas: 10, espera: 'DESBORDA' })
}

writeFileSync(join(OUT, 'manifiesto.json'), JSON.stringify({ filasRe: FOLIO_RE, casos }, null, 2))
console.log(`arnés de la caja: ${casos.length} HTML en ${OUT}`)

if (process.argv.includes('--medir')) {
  const py = process.env['PY'] ?? 'python3'
  try {
    execFileSync(py, [join(AQUI, 'arnes-pdf-caja.py'), OUT], { stdio: 'inherit' })
  } catch (e) {
    process.exit((e as { status?: number }).status ?? 2)
  }
}
