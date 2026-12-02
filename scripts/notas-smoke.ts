/**
 * Smoke e2e LOCAL de comentarios y anotaciones (vergis#84) — servidor HTTP real, router real, handler
 * real, store SQLite real en disco. Recorre el contrato: se comenta el PI, se anota un reporte.
 *
 * Lo que NO usa: un motor de datos. La RLS se representa con un render que sirve filas distintas por
 * identidad; lo que se ejercita de verdad es el camino HTTP completo: rutas, CSRF, JSON, códigos de
 * error, redirecciones y persistencia a disco.
 */
import { createServer } from 'node:http'
import { rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestHandler } from '../server/routes'
import { createNotas, paramsRenderCongelado } from '../server/notas'
import { csrfFactory } from '../server/ui'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'

const DB = join(tmpdir(), `vergis-smoke-notas-${Date.now()}.sqlite`)
const SECRET = 'smoke-secret'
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

// ── El «dato gobernado»: ana ve el folio 762; beto ve el 763. caro no abre el PI. ─────────────────
const FILAS: Record<string, Record<string, unknown>[]> = {
  'ana@x.com': [{ folio: '762', monto: 100 }, { folio: '764', monto: 5 }],
  'beto@x.com': [{ folio: '763', monto: 200 }],
}
const ABREN = new Set(['ana@x.com', 'beto@x.com'])

const SPEC = {
  mira_version: '1.0',
  identity: { id: 'pi-16', display_name: 'Folios', classification: 'internal', version: '2.1' },
  data: { folios: { capability: 'mock', anchor: { entity: 'dbo.folios', key: ['folio'] } } },
  quality: {},
  delivery: {},
} as unknown as MiraSpec

const tablaDe = (user: string): ResolvedNode => ({
  type: 'table',
  dataset: 'folios',
  interactive: true,
  columnsSpec: [
    { field: 'folio', label: 'Folio' },
    { field: 'monto', label: 'Monto' },
  ],
  rows: FILAS[user] ?? [],
  drills: [{ to: 'detalle', by: ['folio'] }],
})

const REPORT = { code: 'PI-16', slug: 'pi-16', name: 'Folios', specName: 'Folios', specPath: '/dev/null', proto: 'mira', tables: [], databaseRefs: [] }
const userDe = (h: Record<string, unknown>): string => String(h['x-test-user'] ?? '')

const store = await SqliteNotasStore.open(DB)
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
    resolved: tablaDe(userDe(h as Record<string, unknown>)),
  }),
  // El MISMO render que monta `serve-rls.ts` (modo reporte, barra, cabecera de documento).
  renderCongelado: async (f, o) => ((await renderHtmlPiece.execute(paramsRenderCongelado(f, o), { agent: 'smoke' })) as { html: string }).html,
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
  identityFor: (h) => ({ agent: 'smoke', user: userDe(h as unknown as Record<string, unknown>) }),
  // El render del PI vivo: con la bandeja de reportes y comentarios cableada.
  renderReport: async (_r, h) =>
    (
      (await renderHtmlPiece.execute(
        {
          piece: tablaDe(userDe(h as unknown as Record<string, unknown>)),
          title: 'Folios',
          notas: {
            crearReporteUrl: '/pi-16/reporte',
            comentariosUrl: '/pi-16/comentarios',
            reportesUrl: '/reportes',
            comentarios: await store.contarComentariosDelPi('pi-16'),
            csrf: csrf(userDe(h as unknown as Record<string, unknown>)),
          },
        },
        { agent: 'smoke' },
      )) as { html: string }
    ).html,
  indexReports: async (all) => all,
  renderIndexPage: async () => '<html>índice</html>',
  canOpenPi: async () => true,
})

const server = createServer(handler)
await new Promise<void>((r) => server.listen(0, r))
const port = (server.address() as { port: number }).port
const base = `http://127.0.0.1:${port}`

const call = async (
  method: string,
  path: string,
  user: string,
  body?: unknown,
  form?: string,
): Promise<{ status: number; text: string; json: Record<string, unknown> }> => {
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      'x-test-user': user,
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: body ? JSON.stringify({ _csrf: csrf(user), ...(body as object) }) : form,
  })
  const text = await res.text()
  let j: Record<string, unknown> = {}
  try {
    j = JSON.parse(text) as Record<string, unknown>
  } catch {
    /* HTML */
  }
  return { status: res.status, text, json: j }
}

console.log(`\n── Smoke e2e · comentarios y anotaciones ──  (store: ${DB})\n`)

// 1 · GET /<slug> → la bandeja trae «Crear reporte» (tab Vista) y el tab Comentarios (CAP-238)
{
  const r = await fetch(base + '/pi-16', { headers: { 'x-test-user': 'ana@x.com' } })
  const html = await r.text()
  console.log('1 · GET /pi-16 — la bandeja del PI')
  ok(r.status === 200, 'sirve 200')
  ok(html.includes('class="notas-crear-reporte') && html.includes('id="vergis-tt-comentarios"'), '«Crear reporte» y el tab Comentarios viven en la bandeja')
  ok(!html.includes('notas-anotar') && !html.includes('notas-imprimir'), 'no hay «Anotar» ni «Imprimir» en el PI vivo')
  {
    const vistaI = html.indexOf('class="tray-panel tray-panel-vista"')
    const crearI = html.indexOf('class="notas-crear-reporte')
    const comI = html.indexOf('class="tray-panel tray-panel-comentarios"')
    ok(vistaI >= 0 && vistaI < crearI && crearI < comI && comI < html.indexOf('class="notas-hilo-pi"'), '«Crear reporte» está DENTRO del tab Vista y el hilo DENTRO del tab Comentarios, no sueltos en el cuerpo')
  }
  ok(!/<tr[^>]*data-nkey/.test(html), 'las filas no llevan llave de negocio: no hay comentario por registro')
}

// 2 · POST /<slug>/notas → 410
console.log('\n2 · POST /pi-16/notas — el gesto retirado')
{
  const r = await call('POST', '/pi-16/notas', 'ana@x.com', { contenido: 'no cuadra', objetivo: { tipo: 'impresion' } })
  ok(r.status === 410, 'responde 410 Gone')
  ok(String(r.json['error']).startsWith('En el PI se comenta; se anota en un reporte'), 'el cuerpo dice dónde se comenta y dónde se anota')
  ok((await store.listImpresiones('ana@x.com')).length === 0, 'no nació ningún reporte')
}

// 3 · Crear reporte; la ruta vieja /imprimir se retiró en 0.54.0
console.log('\n3 · POST /pi-16/reporte — «Crear reporte»')
const rep = await call('POST', '/pi-16/reporte', 'ana@x.com', { page: 'principal' })
ok(rep.status === 200, 'responde 200')
const repId = String(rep.json['id'])
ok(rep.json['url'] === `/reportes/${repId}`, 'su URL vive bajo /reportes')
const repRow = await store.getImpresion(repId)
ok(repRow?.watermark === '2026-11-30T03:00:00.000Z' && repRow?.specVersion === '2.1·abc12345', 'congela su procedencia')
const viejo = await call('POST', '/pi-16/imprimir', 'ana@x.com', {})
ok(viejo.status === 404, `POST /pi-16/imprimir ya no existe (0.54.0): ${viejo.status}`)
const otro = await call('POST', '/pi-16/reporte', 'ana@x.com', {})
const repViejo = String(otro.json['id'])

// 4 · Anotar dentro del reporte
console.log('\n4 · POST /reportes/<id>/anotaciones — se anota el reporte')
{
  const a = await call('POST', `/reportes/${repId}/anotaciones`, 'ana@x.com', { contenido: 'el 762 no cuadra', objetivo: { tipo: 'fila', tabla: 0, fila: 0 } })
  ok(a.status === 200, 'anotar una fila del reporte → 200')
  const vista = await (await fetch(base + `/reportes/${repId}`, { headers: { 'x-test-user': 'ana@x.com' } })).text()
  ok(vista.includes('Folios · principal · dato del 30-11-2026'), 'el título es el nombre del reporte: «<PI> · <vista> · dato del <fecha>»')
  ok(vista.includes('>Anotar el reporte completo</button>'), 'el reporte trae «Anotar el reporte completo»')
  ok(vista.includes('el 762 no cuadra') && vista.includes('Fila · folio 762'), 'la anotación aparece en el índice, nombrada por su fila')
  // 0.54.0 · editar y borrar la anotación propia; otro recibe 403.
  const aid = String(a.json['id'])
  const ed = await call('POST', `/reportes/${repId}/anotaciones/${aid}/editar`, 'ana@x.com', { contenido: 'el 762 no cuadra (revisado)' })
  ok(ed.status === 200, 'POST …/anotaciones/<id>/editar del autor → 200')
  const multi = await call('POST', `/reportes/${repId}/anotaciones`, 'ana@x.com', { contenido: 'dos filas', objetivo: { tipo: 'fila', tabla: 0, filas: [1, 0, 1] } })
  ok(multi.status === 200, 'anotar varias filas (#77) → 200')
  const mn = await store.getNota(String(multi.json['id']))
  ok(JSON.parse(mn?.objetivoJson ?? '{}').filas?.join(',') === '0,1', 'y se guardan colapsadas y ordenadas')
  const bo = await call('POST', `/reportes/${repId}/anotaciones/${String(multi.json['id'])}/borrar`, 'ana@x.com', {})
  ok(bo.status === 200, 'POST …/anotaciones/<id>/borrar del autor → 200')
  // 0.54.0 · renombrar (#80): el dueño.
  const rn = await call('POST', `/reportes/${repId}/renombrar`, 'ana@x.com', undefined, `_csrf=${csrf('ana@x.com')}&nombre=Cierre%20noviembre`)
  ok(rn.status === 200 && rn.json['nombre'] === 'Cierre noviembre', 'POST /reportes/<id>/renombrar del dueño → 200 y el nombre nuevo')
}

// 5 · GET /reportes y las redirecciones de /impresiones
console.log('\n5 · GET /reportes — Mis reportes, y /impresiones → 301')
{
  const r = await fetch(base + '/reportes', { headers: { 'x-test-user': 'ana@x.com' } })
  const html = await r.text()
  ok(r.status === 200, 'sirve 200')
  ok(html.includes(repId) && html.includes(repViejo), 'los dos reportes aparecen en «míos»')
  ok(html.includes('Compartidos conmigo'), 'la zona «compartidos conmigo» existe')
  const lista = await fetch(base + '/impresiones', { headers: { 'x-test-user': 'ana@x.com' }, redirect: 'manual' })
  ok(lista.status === 301 && lista.headers.get('location') === '/reportes', 'GET /impresiones → 301 /reportes')
  const uno = await fetch(base + `/impresiones/${repId}`, { headers: { 'x-test-user': 'ana@x.com' }, redirect: 'manual' })
  ok(uno.status === 301 && uno.headers.get('location') === `/reportes/${repId}`, 'GET /impresiones/<id> → 301 /reportes/<id>')
}

// 6 · compartir → el receptor lo ve y anota; revocar → 403; su anotación persiste
console.log('\n6 · Compartición gobernada')
{
  const sh = await call('POST', `/reportes/${repId}/compartir`, 'ana@x.com', undefined, `_csrf=${csrf('ana@x.com')}&receptor=beto%40x.com`)
  ok(sh.status === 303, 'compartir redirige (303)')
  const vista = await fetch(base + `/reportes/${repId}`, { headers: { 'x-test-user': 'beto@x.com' } })
  ok(vista.status === 200, 'el receptor abre el reporte')
  const lista = await (await fetch(base + '/reportes', { headers: { 'x-test-user': 'beto@x.com' } })).text()
  ok(lista.includes(repId), 'aparece en «compartidos conmigo» del receptor')
  ok(!lista.includes(repViejo), 'lo NO compartido no aparece en la lista de nadie más')
  const nota = await call('POST', `/reportes/${repId}/anotaciones`, 'beto@x.com', { contenido: 'del receptor' })
  ok(nota.status === 200, 'el receptor anota mientras tiene acceso')
  await call('POST', `/reportes/${repId}/revocar`, 'ana@x.com', undefined, `_csrf=${csrf('ana@x.com')}&receptor=beto%40x.com`)
  const post = await fetch(base + `/reportes/${repId}`, { headers: { 'x-test-user': 'beto@x.com' } })
  ok(post.status === 403, 'revocado ⇒ 403')
  ok((await store.notasDe(repId)).some((n) => n.contenido === 'del receptor'), 'sus anotaciones ya escritas PERSISTEN')
}

// 7 · El hilo del PI: comentar, responder, leer; 404 a quien no abre el PI (y 200 a quien sí)
console.log('\n7 · Comentar el PI — el hilo')
{
  const c = await call('POST', '/pi-16/comentarios', 'ana@x.com', { contenido: 'el total de la semana no incluye las notas de crédito', page: 'principal', watermark: '2026-11-30T03:00:00.000Z' })
  ok(c.status === 200, 'comentar el PI → 200')
  const r = await call('POST', '/pi-16/comentarios', 'beto@x.com', { contenido: 'lo reviso', parentId: c.json['id'] })
  ok(r.status === 200, 'responder → 200')
  const hilo = await call('GET', '/pi-16/comentarios', 'beto@x.com')
  ok(hilo.status === 200 && hilo.json['count'] === 2, 'el hilo devuelve los dos, con quien lo abre')
  const neg = await call('GET', '/pi-16/comentarios', 'caro@x.com')
  ok(neg.status === 404, 'quien no abre el PI no lee el hilo (404)')
  const negW = await call('POST', '/pi-16/comentarios', 'caro@x.com', { contenido: 'desde afuera' })
  ok(negW.status === 404, 'ni escribe en él (404)')
  const bandeja = await (await fetch(base + '/pi-16', { headers: { 'x-test-user': 'ana@x.com' } })).text()
  ok(bandeja.includes('aria-label="2 comentarios">2</span>'), 'la insignia de «Comentar el PI» cuenta 2')
  const csrfMalo = await fetch(base + '/pi-16/comentarios', {
    method: 'POST',
    headers: { 'x-test-user': 'ana@x.com', 'content-type': 'application/json' },
    body: JSON.stringify({ _csrf: 'forjado', contenido: 'x' }),
  })
  ok(csrfMalo.status === 403, 'CSRF forjado → 403')
}

// 8 · contenido_tipo=voz → 501
console.log('\n8 · La voz existe en el modelo, no en la función')
{
  const r = await call('POST', '/pi-16/comentarios', 'ana@x.com', { contenido: 'hablado', contenidoTipo: 'voz' })
  ok(r.status === 501, 'contenidoTipo=voz → 501')
}

// 9 · el congelado es read-only · persistencia real
console.log('\n9 · Forma del congelado y persistencia')
{
  const vista = await (await fetch(base + `/reportes/${repId}`, { headers: { 'x-test-user': 'ana@x.com' } })).text()
  // Se mira el DATO servido, no el documento: el runtime de tabla menciona las clases de drill en
  // sus selectores (eso es código). Lo que importa es que ninguna fila lleve destino de navegación.
  const tbodyCong = /<tbody>([\s\S]*?)<\/tbody>/.exec(vista)?.[1] ?? ''
  const payloadCong = JSON.parse(
    (/<script type="application\/json" class="vtable-data">([\s\S]*?)<\/script>/.exec(vista)?.[1] ?? '{}').replace(/\\u003c/g, '<'),
  ) as { drills?: unknown[] }
  ok(!tbodyCong.includes('data-href'), 'ninguna fila del congelado lleva destino de drill')
  ok(!payloadCong.drills || payloadCong.drills.length === 0, 'el payload del congelado va sin drills (es documento, no vista)')
  ok(!vista.includes('notas-crear-reporte') && !vista.includes('id="vergis-tt-comentarios"'), 'y sin la bandeja viva')
  ok(existsSync(DB), 'el store persistió a disco')
  // Handle de INSPECCIÓN (`mode: 'read'`), no un segundo escritor: el store de arriba sigue vivo.
  const store2 = await SqliteNotasStore.open(DB, { mode: 'read' })
  ok((await store2.getImpresion(repId)) !== null, 'y se re-abre desde el archivo con sus datos')
  ok((await store2.comentariosDelPi('pi-16')).length === 2, 'el hilo del PI también')
  await store2.close()
}

server.close()
await store.close()
rmSync(DB, { force: true })
rmSync(`${DB}.tmp`, { force: true })

console.log(`\n── Resultado: ${pasos - fallos}/${pasos} verificaciones OK ──\n`)
process.exit(fallos ? 1 : 0)
