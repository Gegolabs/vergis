/**
 * Reproducción de #78 (y captura del estado de #76): un reporte de un PI con una tabla ANCHA, por el
 * handler real de 0.53.0 (`createNotas`), con el render real del congelado y el store real en memoria.
 *
 * Datos SINTÉTICOS. Solo la FORMA está dimensionada sobre un PI real de tabla ancha: 14 columnas
 * (cuatro de texto largo, cuatro montos con separador de miles, dos fechas, cuatro estados), 60 filas,
 * un indicador y un par de «datos» arriba. Ningún nombre ni valor viene del cliente.
 *
 * Escribe en `OUT` (por defecto `/tmp/vergis-022`):
 *   · `pdf-<theme>.html`   el HTML EXACTO que el handler le manda al sidecar (`GET /reportes/<id>/pdf`)
 *   · `vista-<theme>.html` la vista de trabajo (`GET /reportes/<id>`), con una anotación de fila
 *   · `pdf-negativo.html`  control negativo: el mismo HTML con una tabla forzada a 3.000 px
 *   · `pdf-angosta.html`   control positivo: el mismo camino con una tabla de 4 columnas y 10 filas
 *
 *   npx tsx work/022-reportes-054/arnes/repro-78.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { createNotas, paramsRenderCongelado, type NotasDeps } from '../../../server/notas'
import { csrfFactory } from '../../../server/ui'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'

const OUT = process.env['OUT'] ?? '/tmp/vergis-022'
mkdirSync(OUT, { recursive: true })
const SECRET = 'repro-78'
const csrf = csrfFactory(SECRET)
const USER = 'ana.perez@ejemplo.org'

// ── Datos sintéticos con la forma de una tabla ancha de documentos tributarios ──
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
const rnd = (() => { let s = 7; return () => ((s = (s * 48271) % 2147483647) / 2147483647) })()
const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!
const filas = Array.from({ length: 60 }, (_, i) => {
  const neto = Math.round(rnd() * 180_000_000)
  const exento = rnd() < 0.3 ? Math.round(rnd() * 9_000_000) : 0
  const iva = Math.round(neto * 0.19)
  return {
    tipo: pick(TIPOS),
    rut: `${70 + Math.floor(rnd() * 29)}.${String(Math.floor(rnd() * 1000)).padStart(3, '0')}.${String(Math.floor(rnd() * 1000)).padStart(3, '0')}-${Math.floor(rnd() * 10)}`,
    razon: pick(RAZONES),
    comuna: pick(COMUNAS),
    folio: String(100000 + i * 37),
    fecha: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`,
    neto, exento, iva, total: neto + exento + iva,
    estado: pick(ESTADOS),
    alerta: pick(ALERTAS),
    sii: pick(ACCION),
    vence: `2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
  }
})
const COLS = [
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
const roble = (cols = COLS, n = filas.length): ResolvedNode => ({
  type: 'layout', layout: 'rows', elements: [
    { type: 'layout', layout: 'grid', columns: 2, elements: [
      { type: 'dato', label: 'Última carga origen A', value: '2026-11-30 06:10' },
      { type: 'dato', label: 'Última carga origen B', value: '2026-11-30 05:55' },
    ] },
    { type: 'table', dataset: 'cruce', rows: filas.slice(0, n).map((r) => ({ ...r })), columnsSpec: cols },
  ],
} as unknown as ResolvedNode)

const SPEC = { mira_version: '1.0', identity: { id: 'pi-ancho', display_name: 'Cruce de documentos', classification: 'internal', version: '1.0' }, data: {}, quality: {}, delivery: {} } as unknown as MiraSpec

function req(method: string, url: string, body: unknown = ''): IncomingMessage {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const r = Readable.from([text]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url; r.method = method; r.headers = { 'x-test-user': USER, accept: method === 'GET' && !url.endsWith('/pdf') ? 'text/html' : 'application/json' }
  return r
}
function res() {
  const o = { code: 0, body: '', bytes: null as Buffer | null, writeHead(c: number) { o.code = c; return o }, end(ch?: string | Buffer) { if (Buffer.isBuffer(ch)) o.bytes = ch; else if (ch) o.body += ch } }
  return o
}

for (const theme of ['default', 'roble']) {
  const store = await SqliteNotasStore.open(null)
  let alSidecar = ''
  const deps: NotasDeps = {
    store,
    resolve: (slug) => ({ code: 'PI-99', name: 'Cruce de documentos', slug, spec: SPEC }),
    identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
    canOpenPi: async () => true,
    congelar: async (slug, page, ctx) => ({ piSlug: slug, piName: 'Cruce de documentos', title: 'Cruce de documentos', page, ctx, theme, watermark: '2026-11-30T09:00:00.000Z', specVersion: '1.0', autor: USER, resolved: roble() }),
    renderCongelado: async (frozen, opts) => ((await renderHtmlPiece.execute(paramsRenderCongelado(frozen, opts), { agent: 'repro-78' })) as { html?: string }).html ?? '',
    convertirPdf: async (html) => { alSidecar = html; return new TextEncoder().encode('%PDF-captura') },
    avatarFor: async () => '',
    audit: () => {},
    secret: SECRET,
    brandTitle: 'Plataforma',
  }
  const h = createNotas(deps)
  const r1 = res(); await h.tryHandle(req('POST', '/pi-ancho/reporte', { _csrf: csrf(USER), page: 'cruce' }), r1 as never)
  const id = (JSON.parse(r1.body) as { id: string }).id
  const r2 = res(); await h.tryHandle(req('POST', `/reportes/${id}/anotaciones`, { _csrf: csrf(USER), contenido: 'Revisar con el proveedor antes del cierre.', objetivo: { tipo: 'fila', tabla: 0, fila: 2 } }), r2 as never)
  const r3 = res(); await h.tryHandle(req('POST', `/reportes/${id}/anotaciones`, { _csrf: csrf(USER), contenido: 'Cuadra con el mayor salvo las tres filas marcadas.', objetivo: { tipo: 'impresion' } }), r3 as never)
  const r4 = res(); await h.tryHandle(req('GET', `/reportes/${id}/pdf`), r4 as never)
  if (r4.code !== 200 || !alSidecar) throw new Error(`PDF ${theme}: ${r4.code} ${r4.body}`)
  writeFileSync(`${OUT}/pdf-${theme}.html`, alSidecar)
  const r5 = res(); await h.tryHandle(req('GET', `/reportes/${id}`), r5 as never)
  writeFileSync(`${OUT}/vista-${theme}.html`, r5.body)
  if (theme === 'default') {
    // Control negativo del arnés: una tabla que DEBE desbordar (ancho fijo de 3.000 px).
    writeFileSync(`${OUT}/pdf-negativo.html`, alSidecar.replace('<table>', '<table style="width:3000px;table-layout:fixed">'))
  }
  if (theme === 'default') {
    const angosta = { ...JSON.parse(JSON.stringify(await store.getImpresion(id).then((i) => JSON.parse(i!.frozenJson)))), resolved: roble(COLS.filter((c) => ['folio', 'fecha', 'total', 'estado'].includes(c.field)), 10) }
    const html = await deps.renderCongelado(angosta, { print: true })
    writeFileSync(`${OUT}/pdf-angosta.html`, html)
  }
  console.log(`${theme}: pdf-html ${alSidecar.length} B · vista ${r5.body.length} B (anotar ${r2.code}/${r3.code})`)
}
