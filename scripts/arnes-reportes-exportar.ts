/**
 * Arnés LOCAL de las descargas del reporte (CAP-237) — servidor HTTP real, router real, handler real,
 * render HTML real en modo papel, store SQLite real y el SIDECAR HTML→PDF real (WeasyPrint). Fuera de
 * CI: necesita el sidecar levantado. Lo que mide es lo que las pruebas de vitest no alcanzan: que el
 * papel del congelado pase por WeasyPrint y el PDF que sale diga lo que se congeló.
 *
 * Uso:
 *   # 1 · el sidecar del repo, sin contenedor (necesita `weasyprint` importable en python3):
 *   python3 -c "import sys; sys.path.insert(0, 'deploy/pdf-sidecar'); from app import app; \
 *     from wsgiref.simple_server import make_server; make_server('127.0.0.1', 9090, app).serve_forever()" &
 *   # 2 · el arnés:
 *   VERGIS_PDF_SERVICE_URL=http://127.0.0.1:9090 npx tsx scripts/arnes-reportes-exportar.ts
 *
 * Lee el texto del PDF con `pdftotext` (poppler). Sale con 0 si todo pasa y con 1 si algo cae.
 */
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestHandler } from '../server/routes'
import { createNotas, paramsRenderCongelado } from '../server/notas'
import { createPdfClient } from '../server/pdf'
import { csrfFactory } from '../server/ui'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'

const SIDECAR = (process.env['VERGIS_PDF_SERVICE_URL'] ?? '').trim()
if (!SIDECAR) {
  console.error('Falta VERGIS_PDF_SERVICE_URL (la URL del sidecar HTML→PDF). Ver el encabezado del script.')
  process.exit(2)
}
const DIR = mkdtempSync(join(tmpdir(), 'vergis-arnes-exportar-'))
const SECRET = 'arnes-secret'
const csrf = csrfFactory(SECRET)

let fallos = 0
let pasos = 0
const ok = (cond: boolean, msg: string): void => {
  pasos += 1
  if (cond) console.log(`  ✓ ${msg}`)
  else {
    fallos += 1
    console.log(`  ✗ ${msg}`)
  }
}

/** La fuente VIVA del PI: el arnés la cambia después de congelar. */
let fuente: Record<string, unknown>[] = [
  { folio: 'F-761', monto: 50 },
  { folio: 'F-762', monto: 100 },
  { folio: 'F-763', monto: 7 },
]
const SPEC = {
  mira_version: '1.0',
  identity: { id: 'pi-16', display_name: 'Folios', classification: 'internal', version: '2.1' },
  data: { folios: { capability: 'mock' } },
  quality: {},
  delivery: {},
} as unknown as MiraSpec
const roble = (): ResolvedNode => ({
  type: 'layout',
  layout: 'stack',
  elements: [
    { type: 'kpi', label: 'Ventas', value: fuente.reduce((a, r) => a + Number(r['monto']), 0) },
    {
      type: 'table',
      dataset: 'folios',
      interactive: true,
      columnsSpec: [
        { field: 'folio', label: 'Folio' },
        { field: 'monto', label: 'Monto' },
      ],
      rows: fuente.map((r) => ({ ...r })),
    },
  ],
})
const ABREN = new Set(['ana@x.com', 'beto@x.com', 'caro@x.com'])
const REPORT = { code: 'PI-16', slug: 'pi-16', name: 'Folios', specName: 'Folios', specPath: '/dev/null', proto: 'mira', tables: [], databaseRefs: [] }
const userDe = (h: Record<string, unknown>): string => String(h['x-test-user'] ?? '')

const store = await SqliteNotasStore.open(join(DIR, 'notas.sqlite'))
const notas = createNotas({
  store,
  resolve: (slug) => (slug === 'pi-16' ? { code: 'PI-16', name: 'Folios', slug, spec: SPEC } : undefined),
  identityOf: (h) => ({ user: userDe(h as Record<string, unknown>) }),
  canOpenPi: async (_s, h) => ABREN.has(userDe(h as Record<string, unknown>)),
  congelar: async (slug, page, ctx, h) => ({
    piSlug: slug,
    piName: 'Folios',
    title: 'Folios',
    page,
    ctx,
    watermark: '2026-11-30T03:00:00.000Z',
    specVersion: '2.1·abc12345',
    autor: userDe(h as Record<string, unknown>),
    resolved: roble(),
  }),
  // El mismo render que `serve-rls.ts` (capability real; `print` = papel).
  // El mismo render que `serve-rls.ts`: la capability real con los mismos parámetros.
  renderCongelado: async (f, opts) => ((await renderHtmlPiece.execute(paramsRenderCongelado(f, opts), { agent: 'arnes' })) as { html: string }).html,
  convertirPdf: createPdfClient({ serviceUrl: SIDECAR, timeoutMs: 60_000 }),
  avatarFor: async () => '<div class="avm"></div>',
  audit: () => {},
  secret: SECRET,
  brandTitle: 'Vergis',
})
const handler = createRequestHandler({
  engine: 'clickhouse',
  gateSecret: '',
  isReady: () => true,
  getAdmin: () => null,
  getPiConfig: () => null,
  getNotas: () => notas,
  discover: () => [REPORT],
  identityFor: (h) => ({ agent: 'arnes', user: userDe(h as unknown as Record<string, unknown>) }),
  renderReport: async () => '<html>PI</html>',
  indexReports: async (all) => all,
  renderIndexPage: async () => '<html>índice</html>',
  canOpenPi: async () => true,
})
const server = createServer(handler)
await new Promise<void>((r) => server.listen(0, r))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

const pedir = async (method: string, path: string, user?: string, json?: unknown, form?: Record<string, string>) => {
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      ...(user ? { 'x-test-user': user } : {}),
      ...(json ? { 'content-type': 'application/json', accept: 'application/json' } : {}),
      ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: json ? JSON.stringify({ _csrf: csrf(user ?? ''), ...(json as object) }) : form ? new URLSearchParams({ _csrf: csrf(user ?? ''), ...form }).toString() : undefined,
  })
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) }
}
const textoPdf = (bytes: Buffer, nombre: string): string => {
  const f = join(DIR, nombre)
  writeFileSync(f, bytes)
  return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' })
}
const crear = async (): Promise<string> => {
  const r = await pedir('POST', '/pi-16/reporte', 'ana@x.com', { page: 'principal' })
  return (JSON.parse(r.bytes.toString()) as { id: string }).id
}

console.log(`\n── Arnés · el reporte se exporta a PDF y CSV ──  (sidecar: ${SIDECAR} · archivos: ${DIR})\n`)

console.log('1 · Crear el reporte, anotarlo y cambiar la fuente')
const id = await crear()
const an = await pedir('POST', `/reportes/${id}/anotaciones`, 'ana@x.com', { contenido: 'ANOTACION-PRIVADA', objetivo: { tipo: 'impresion' } })
ok(an.status === 200, 'el reporte nace y se anota')
fuente = [{ folio: 'F-999', monto: 1 }]

console.log('\n2 · GET /reportes/<id>/pdf — por el sidecar real')
const pdf = await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
ok(pdf.status === 200, `responde 200 (${pdf.status})`)
ok(pdf.headers.get('content-type') === 'application/pdf', 'content-type application/pdf')
ok(pdf.bytes.subarray(0, 5).toString() === '%PDF-', `es un PDF (${pdf.bytes.length} bytes)`)
ok(/filename="reporte-pi-16-2026-11-30-[0-9a-f]{8}\.pdf"/.test(pdf.headers.get('content-disposition') ?? ''), `nombre: ${pdf.headers.get('content-disposition')}`)
const txt = textoPdf(pdf.bytes, 'reporte.pdf')
ok(/Folios · principal · dato del 30-11-2026 · creado por ana@x\.com el \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(txt), 'la cabecera dice reporte, PI, dato, dueño y fecha')
ok(['F-761', 'F-762', 'F-763'].every((f) => txt.includes(f)), 'trae las tres filas congeladas')
ok(!txt.includes('F-999'), 'no trae el dato vivo cambiado después')
ok(!txt.includes('ANOTACION-PRIVADA'), 'no trae las anotaciones')
ok(!txt.includes('corte no disponible') && txt.includes('30 nov 2026'), 'el corte as-of es la fecha del dato congelada')

console.log('\n3 · Control: un reporte creado DESPUÉS del cambio sí trae el dato nuevo, por el mismo camino')
const id2 = await crear()
const txt2 = textoPdf((await pedir('GET', `/reportes/${id2}/pdf`, 'ana@x.com')).bytes, 'reporte2.pdf')
ok(txt2.includes('F-999') && !txt2.includes('F-761'), 'el segundo PDF dice F-999 y no F-761')

console.log('\n4 · GET /reportes/<id>/csv')
const csv = await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com')
const lineas = csv.bytes.toString('utf8').replace(/^﻿/, '').trimEnd().split('\n')
ok(csv.status === 200 && csv.headers.get('content-type') === 'text/csv; charset=utf-8', 'responde 200 text/csv')
ok(JSON.stringify(lineas) === JSON.stringify(['Folio,Monto', 'F-761,50', 'F-762,100', 'F-763,7']), `filas congeladas: ${JSON.stringify(lineas)}`)

console.log('\n5 · Autorización: la de la vista, en las dos rutas')
await pedir('POST', `/reportes/${id}/compartir`, 'ana@x.com', undefined, { receptor: 'beto@x.com' })
for (const fmt of ['pdf', 'csv']) {
  ok((await pedir('GET', `/reportes/${id}/${fmt}`, 'beto@x.com')).status === 200, `${fmt}: receptor vigente 200`)
  ok((await pedir('GET', `/reportes/${id}/${fmt}`, 'caro@x.com')).status === 404, `${fmt}: tercero 404`)
  ok((await pedir('GET', `/reportes/${id}/${fmt}`)).status === 404, `${fmt}: sin identidad 404`)
}
await pedir('POST', `/reportes/${id}/revocar`, 'ana@x.com', undefined, { receptor: 'beto@x.com' })
for (const fmt of ['pdf', 'csv']) ok((await pedir('GET', `/reportes/${id}/${fmt}`, 'beto@x.com')).status === 404, `${fmt}: revocado 404`)

console.log('\n6 · La vista ofrece «Descargar»')
const vista = (await pedir('GET', `/reportes/${id}`, 'ana@x.com')).bytes.toString()
ok(vista.includes('imp-descargar') && vista.includes(`/reportes/${id}/pdf`) && vista.includes(`/reportes/${id}/csv`), 'grupo «Descargar» con PDF y CSV')

server.close()
console.log(`\n${pasos - fallos}/${pasos} ${fallos ? `— ${fallos} FALLO(S)` : 'OK'}\n`)
process.exit(fallos ? 1 : 0)
