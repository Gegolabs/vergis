// EL REPORTE SE EXPORTA A PDF Y A CSV (CAP-237) — por su handler, con el render HTML y el render CSV
// reales. Lo que importa:
//  · las dos descargas salen del CONGELADO: cambiar el dato de la fuente después de crear el reporte no
//    cambia ni el PDF ni el CSV (control: un reporte creado DESPUÉS del cambio sí trae el dato nuevo);
//  · se autorizan EXACTAMENTE como la vista: dueño y receptor vigente, 200; receptor revocado, tercero,
//    sin identidad e id inexistente, el MISMO 404, en las dos rutas;
//  · las anotaciones no viajan en ninguna de las dos;
//  · sin sidecar, `/pdf` no existe (404) y la vista no ofrece el botón; el CSV sigue.
import { describe, it, expect, beforeEach } from 'vitest'
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { createNotas, paramsRenderCongelado, nombreDescarga, type NotasHandler, type NotasDeps } from '../server/notas'
import { PdfUnavailableError } from '../server/pdf'
import { csrfFactory } from '../server/ui'
import { SqliteNotasStore, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'
import type { LogEventInput } from '@vergis/botler'

const SECRET = 'exportar-secret'
const csrf = csrfFactory(SECRET)

function mockReq(method: string, url: string, user: string | undefined, body: unknown = ''): IncomingMessage {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const r = Readable.from([text]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = { ...(user ? { 'x-test-user': user } : {}), accept: 'application/json' }
  return r
}
interface MockRes {
  statusCode: number
  headers: Record<string, string>
  body: string
  bytes: Buffer | null
  writeHead(code: number, h?: Record<string, string>): MockRes
  end(chunk?: string | Buffer): void
}
function mockRes(): MockRes {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    bytes: null,
    writeHead(code, h) {
      this.statusCode = code
      Object.assign(this.headers, h ?? {})
      return this
    },
    end(chunk) {
      if (Buffer.isBuffer(chunk)) this.bytes = chunk
      else if (chunk) this.body += chunk
    },
  }
}

const SPEC = {
  mira_version: '1.0',
  identity: { id: 'pi-16', display_name: 'Folios', classification: 'internal', version: '2.1' },
  data: { folios: { capability: 'mock' } },
  quality: {},
  delivery: {},
} as unknown as MiraSpec

/** La FUENTE viva: lo que el PI serviría hoy. Las pruebas la cambian después de congelar. */
let fuente: { folio: string; monto: number }[]

const tablaDe = (rows: { folio: string; monto: number }[], title?: string): ResolvedNode => ({
  type: 'table',
  dataset: 'folios',
  ...(title ? { title } : {}),
  rows: rows.map((r) => ({ ...r })),
  columnsSpec: [
    { field: 'folio', label: 'Folio' },
    { field: 'monto', label: 'Monto', total: 'sum' },
  ],
})

/** Árbol por PI: pi-16 = un indicador y una tabla; pi-17 = dos tablas; pi-kpi = sin tablas. */
function robleDe(slug: string): ResolvedNode {
  const total = fuente.reduce((a, r) => a + r.monto, 0)
  if (slug === 'pi-17')
    return { type: 'layout', layout: 'stack', elements: [tablaDe(fuente, 'Folios'), tablaDe(fuente.slice(0, 1), 'El primero')] }
  if (slug === 'pi-kpi') return { type: 'kpi', label: 'Ventas', value: total }
  return { type: 'layout', layout: 'stack', elements: [{ type: 'kpi', label: 'Ventas', value: total }, tablaDe(fuente)] }
}

const ACCESO: Record<string, string[]> = {
  'ana@x.com': ['pi-16', 'pi-17', 'pi-kpi'],
  'beto@x.com': ['pi-16', 'pi-17', 'pi-kpi'],
  'caro@x.com': ['pi-16', 'pi-17', 'pi-kpi'],
}

describe('el reporte se exporta a PDF y CSV (CAP-237)', () => {
  let store: SqliteNotasStore
  let audit: LogEventInput[]
  let htmlAlSidecar: string[]
  let falloSidecar: Error | null

  const deps = (extra: Partial<NotasDeps> = {}): NotasDeps => ({
    store,
    resolve: (slug) => (ACCESO['ana@x.com'].includes(slug) ? { code: slug.toUpperCase(), name: 'Folios', slug, spec: SPEC } : undefined),
    identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
    canOpenPi: async (slug, hd) => (ACCESO[(hd as Record<string, string>)['x-test-user']] ?? []).includes(slug),
    congelar: async (slug, page, ctx, hd) => ({
      piSlug: slug,
      piName: 'Folios',
      title: 'Folios',
      page,
      ctx,
      watermark: '2026-11-30T03:00:00.000Z',
      specVersion: '2.1·abc12345',
      autor: (hd as Record<string, string>)['x-test-user'],
      resolved: robleDe(slug),
    }),
    // El MISMO render que monta `serve-rls.ts`: la capability real, sin drills, con `print` al papel.
    // El MISMO render que monta `serve-rls.ts`: la capability real con los mismos parámetros.
    renderCongelado: async (frozen, opts) =>
      ((await renderHtmlPiece.execute(paramsRenderCongelado(frozen, opts), { agent: 'vergis-notas' })) as { html?: string }).html ?? '',
    // Sidecar de prueba: devuelve el HTML recibido como «PDF» para poder leerlo.
    convertirPdf: async (html) => {
      if (falloSidecar) throw falloSidecar
      htmlAlSidecar.push(html)
      return new TextEncoder().encode(`%PDF-falso\n${html}`)
    },
    avatarFor: async () => '<div class="avm"></div>',
    audit: (e) => audit.push(e),
    secret: SECRET,
    brandTitle: 'Vergis',
    ...extra,
  })

  let h: NotasHandler
  beforeEach(async () => {
    store = await SqliteNotasStore.open(null)
    audit = []
    htmlAlSidecar = []
    falloSidecar = null
    fuente = [
      { folio: '761', monto: 50 },
      { folio: '762', monto: 100 },
      { folio: '763', monto: 7 },
    ]
    h = createNotas(deps())
  })

  const pedir = async (method: string, url: string, user: string | undefined, body: unknown = '', handler = h) => {
    const res = mockRes()
    const handled = await handler.tryHandle(mockReq(method, url, user, body), res as never)
    expect(handled).toBe(true)
    return res
  }
  const crearReporte = async (slug = 'pi-16', user = 'ana@x.com') => {
    const res = await pedir('POST', `/${slug}/reporte`, user, { _csrf: csrf(user), page: 'principal' })
    expect(res.statusCode).toBe(200)
    return (JSON.parse(res.body) as { id: string }).id
  }
  const formPost = async (url: string, user: string, campos: Record<string, string>) => {
    const res = mockRes()
    const body = new URLSearchParams({ _csrf: csrf(user), ...campos }).toString()
    const r = mockReq('POST', url, user, body)
    ;(r.headers as Record<string, string>)['content-type'] = 'application/x-www-form-urlencoded'
    await h.tryHandle(r, res as never)
    return res
  }
  const lineasCsv = (res: MockRes): string[] => res.body.replace(/^﻿/, '').trimEnd().split('\n')

  // ── Desde el congelado ──
  it('el PDF sale del congelado: cambiar la fuente después no lo cambia (control: un reporte nuevo sí trae el dato nuevo)', async () => {
    const id = await crearReporte()
    fuente = [{ folio: '999', monto: 1 }]
    const res = await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.bytes?.subarray(0, 10).toString()).toBe('%PDF-falso')
    const html = htmlAlSidecar[0]
    expect(html).toContain('761')
    expect(html).toContain('763')
    expect(html).not.toContain('999')
    // Control: el mismo mecanismo con un reporte creado después del cambio sí ve 999.
    const id2 = await crearReporte()
    await pedir('GET', `/reportes/${id2}/pdf`, 'ana@x.com')
    expect(htmlAlSidecar[1]).toContain('999')
    expect(htmlAlSidecar[1]).not.toContain('761')
  })

  it('el PDF es papel: cabecera de documento (nombre, PI y vista, fecha del dato, autor, id) y pie con página, sin scripts ni bandeja, y nombre de archivo del reporte', async () => {
    const id = await crearReporte()
    const res = await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    const html = htmlAlSidecar[0]
    const cab = html.match(/<header class="reporte-doc-cab">[\s\S]*?<\/header>/)?.[0] ?? ''
    expect(cab).toContain('<h1>Folios · principal · dato del 30-11-2026</h1>')
    expect(cab).toContain('PI-16 · Folios › principal')
    expect(cab).toContain('Dato del 30-11-2026')
    expect(cab).toMatch(/Creado por Ana \(ana@x\.com\) el \d{2}-\d{2}-\d{4} \d{2}:\d{2}/)
    expect(cab).toContain(`id ${id.replace(/-/g, '').slice(0, 8)}`)
    // La cabecera va DENTRO del body, antes del cuerpo; el pie la repite con la página.
    expect(html.indexOf('reporte-doc-cab')).toBeGreaterThan(html.search(/<body[^>]*>/i))
    expect(html).toContain('@bottom-left{content:"Folios · principal · dato del 30-11-2026"')
    expect(html).toContain('counter(page) " de " counter(pages)')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('class="tray')
    expect(html).not.toContain('class="vtop"')
    const id8 = id.replace(/-/g, '').slice(0, 8)
    expect(res.headers['content-disposition']).toContain(`filename="reporte-pi-16-2026-11-30-${id8}.pdf"`)
    expect(audit.some((e) => e.type === 'reporte-descargar' && (e as { formato?: string }).formato === 'pdf')).toBe(true)
  })

  it('las anotaciones no viajan ni en el PDF ni en el CSV', async () => {
    const id = await crearReporte()
    const an = await pedir('POST', `/reportes/${id}/anotaciones`, 'ana@x.com', {
      _csrf: csrf('ana@x.com'),
      contenido: 'ANOTACION-PRIVADA-XYZ',
      objetivo: { tipo: 'impresion' },
    })
    expect(an.statusCode).toBe(200)
    // Control: la vista sí la muestra.
    expect((await pedir('GET', `/reportes/${id}`, 'ana@x.com')).body).toContain('ANOTACION-PRIVADA-XYZ')
    await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    expect(htmlAlSidecar[0]).not.toContain('ANOTACION-PRIVADA-XYZ')
    expect((await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com')).body).not.toContain('ANOTACION-PRIVADA-XYZ')
  })

  it('el CSV trae las mismas filas que la tabla congelada, rótulos y valores crudos, y no cambia con la fuente', async () => {
    const id = await crearReporte()
    fuente = [{ folio: '999', monto: 1 }]
    const res = await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(res.body.startsWith('﻿')).toBe(true)
    const lineas = lineasCsv(res)
    expect(lineas).toEqual(['Folio,Monto', '761,50', '762,100', '763,7'])
    const imp = await store.getImpresion(id)
    const filasCongeladas = (JSON.parse(imp!.frozenJson).resolved.elements[1].rows as unknown[]).length
    expect(lineas.length - 1).toBe(filasCongeladas)
    const id8 = id.replace(/-/g, '').slice(0, 8)
    expect(res.headers['content-disposition']).toContain(`filename="reporte-pi-16-2026-11-30-${id8}.csv"`)
    expect(audit.filter((e) => e.type === 'reporte-descargar')).toEqual([
      { type: 'reporte-descargar', reporte: id, formato: 'csv', tabla: 't0', by: 'ana@x.com' },
    ])
  })

  it('varias tablas: por defecto la primera, ?tabla=t1 la segunda, una que no existe 404', async () => {
    const id = await crearReporte('pi-17')
    const t0 = await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com')
    expect(lineasCsv(t0)).toEqual(['Folio,Monto', '761,50', '762,100', '763,7'])
    expect(t0.headers['content-disposition']).toMatch(/-t0\.csv"/)
    const t1 = await pedir('GET', `/reportes/${id}/csv?tabla=t1`, 'ana@x.com')
    expect(lineasCsv(t1)).toEqual(['Folio,Monto', '761,50'])
    expect(t1.headers['content-disposition']).toMatch(/-t1\.csv"/)
    for (const q of ['t2', 'x', '1', 't-1']) {
      const r = await pedir('GET', `/reportes/${id}/csv?tabla=${q}`, 'ana@x.com')
      expect(r.statusCode, q).toBe(404)
      expect(r.body).toContain('no tiene esa tabla')
    }
  })

  it('un reporte sin tablas: el CSV responde 404 «este reporte no tiene tablas», y la vista no ofrece CSV', async () => {
    const id = await crearReporte('pi-kpi')
    const r = await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com')
    expect(r.statusCode).toBe(404)
    expect(r.body).toContain('Este reporte no tiene tablas')
    const vista = (await pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(vista).toContain(`href="/reportes/${id}/pdf"`)
    expect(vista).not.toContain('/csv')
  })

  // ── La misma autorización que la vista ──
  describe('autorización: la de ver el reporte, en las dos rutas', () => {
    for (const fmt of ['pdf', 'csv'] as const) {
      it(`${fmt}: dueño 200, receptor vigente 200, revocado 404, tercero 404, sin identidad 404, id inexistente 404`, async () => {
        const id = await crearReporte()
        expect((await pedir('GET', `/reportes/${id}/${fmt}`, 'ana@x.com')).statusCode).toBe(200)
        // Tercero sin compartición: puede abrir el PI, pero no el reporte → 404.
        const tercero = await pedir('GET', `/reportes/${id}/${fmt}`, 'caro@x.com')
        expect(tercero.statusCode).toBe(404)
        // …y la vista le niega lo mismo (la decisión es la misma; la descarga no delata que exista).
        expect((await pedir('GET', `/reportes/${id}`, 'caro@x.com')).statusCode).toBe(403)
        expect((await formPost(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })).statusCode).toBe(303)
        expect((await pedir('GET', `/reportes/${id}/${fmt}`, 'beto@x.com')).statusCode).toBe(200)
        expect((await formPost(`/reportes/${id}/revocar`, 'ana@x.com', { receptor: 'beto@x.com' })).statusCode).toBe(303)
        expect((await pedir('GET', `/reportes/${id}/${fmt}`, 'beto@x.com')).statusCode).toBe(404)
        expect((await pedir('GET', `/reportes/${id}/${fmt}`, undefined)).statusCode).toBe(404)
        const noExiste = await pedir('GET', `/reportes/no-existe/${fmt}`, 'ana@x.com')
        expect(noExiste.statusCode).toBe(404)
        // El 404 del vedado y el del inexistente dicen lo mismo.
        expect(tercero.body).toBe(noExiste.body)
        // Ninguno de los negados llegó al sidecar ni al render CSV con dato.
        if (fmt === 'pdf') expect(htmlAlSidecar.length).toBe(2)
        // El dueño sigue pudiendo (el control no se rompió por las pruebas negativas).
        expect((await pedir('GET', `/reportes/${id}/${fmt}`, 'ana@x.com')).statusCode).toBe(200)
      })
    }

    it('solo GET/HEAD: un POST a /pdf o /csv es 404, y HEAD responde las cabeceras sin cuerpo', async () => {
      const id = await crearReporte()
      expect((await pedir('POST', `/reportes/${id}/pdf`, 'ana@x.com', { _csrf: csrf('ana@x.com') })).statusCode).toBe(404)
      expect((await pedir('POST', `/reportes/${id}/csv`, 'ana@x.com', { _csrf: csrf('ana@x.com') })).statusCode).toBe(404)
      const head = await pedir('HEAD', `/reportes/${id}/csv`, 'ana@x.com')
      expect(head.statusCode).toBe(200)
      expect(head.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(head.body).toBe('')
    })

    it('HEAD no es una descarga: cabeceras del GET, sin cuerpo, sin convertir ni auditar; autoriza igual (control: el GET convierte y audita)', async () => {
      const id = await crearReporte()
      for (const fmt of ['pdf', 'csv'] as const) {
        const head = await pedir('HEAD', `/reportes/${id}/${fmt}`, 'ana@x.com')
        expect(head.statusCode, fmt).toBe(200)
        expect(head.headers['content-type']).toBe(fmt === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8')
        expect(head.headers['content-disposition']).toMatch(new RegExp(`filename="reporte-pi-16-2026-11-30-[0-9a-f]{8}\\.${fmt}"`))
        expect(head.body).toBe('')
        expect(head.bytes).toBeNull()
        expect((await pedir('HEAD', `/reportes/${id}/${fmt}`, 'caro@x.com')).statusCode, `${fmt} tercero`).toBe(404)
      }
      expect(htmlAlSidecar).toHaveLength(0)
      expect(audit.filter((e) => e.type === 'reporte-descargar')).toHaveLength(0)
      // Control: el GET sí convierte y sí audita, por el mismo handler.
      await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
      await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com')
      expect(htmlAlSidecar).toHaveLength(1)
      expect(audit.filter((e) => e.type === 'reporte-descargar').map((e) => (e as { formato?: string }).formato)).toEqual(['pdf', 'csv'])
    })
  })

  // ── El sidecar ──
  it('sin sidecar, /pdf responde 404 también al dueño y la vista no ofrece PDF; el CSV sigue (control: con sidecar, 200)', async () => {
    const id = await crearReporte()
    const sin = createNotas(deps({ convertirPdf: undefined }))
    expect((await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com', '', sin)).statusCode).toBe(404)
    expect((await pedir('GET', `/reportes/${id}/csv`, 'ana@x.com', '', sin)).statusCode).toBe(200)
    const vista = (await pedir('GET', `/reportes/${id}`, 'ana@x.com', '', sin)).body
    expect(vista).toContain('class="ri-acc"')
    expect(vista).not.toContain(`/reportes/${id}/pdf`)
    expect(vista).toContain(`/reportes/${id}/csv`)
    expect((await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')).statusCode).toBe(200)
  })

  it('el sidecar caído responde 503 en español, sin filtrar su URL interna', async () => {
    const id = await crearReporte()
    falloSidecar = new PdfUnavailableError('POST http://vergis-pdf:9090/convert falló: ECONNREFUSED')
    const res = await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    expect(res.statusCode).toBe(503)
    expect(res.body).toContain('no está disponible')
    expect(res.body).not.toContain('vergis-pdf')
  })

  it('la identificación del reporte trae sus acciones PDF y CSV; con varias tablas, un CSV por tabla', async () => {
    const id = await crearReporte()
    const vista = (await pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(vista).toMatch(/<div class="ri-acc"><a class="ri-btn" href="\/reportes\/[^"]+\/pdf"[^>]*>PDF<\/a><a class="ri-btn" href="\/reportes\/[^"]+\/csv"[^>]*>CSV<\/a><details class="ri-compartir">/)
    const id2 = await crearReporte('pi-17')
    const vista2 = (await pedir('GET', `/reportes/${id2}`, 'ana@x.com')).body
    expect(vista2).toContain(`href="/reportes/${id2}/csv?tabla=t0"`)
    expect(vista2).toContain(`href="/reportes/${id2}/csv?tabla=t1"`)
    expect(vista2).toContain('CSV · El primero')
  })

  it('la fecha del dato del papel y de la vista es la congelada (control: sin ella, «sin fecha del dato»)', async () => {
    const id = await crearReporte()
    await pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    // CAP-239 · El reporte no lleva la cabecera del theme: la fecha del dato la dicen la cabecera de
    // documento (papel) y la identificación (pantalla).
    expect(htmlAlSidecar[0]).toContain('<strong>Dato del 30-11-2026</strong>')
    expect(htmlAlSidecar[0]).not.toContain('corte no disponible')
    const vista = (await pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(vista).toContain('<b>dato del 30-11-2026</b>')
    expect(vista).not.toContain('corte no disponible')
    const sinMarca = await store.crearReporte({ piSlug: 'pi-16', owner: 'ana@x.com', frozen: { piSlug: 'pi-16', piName: 'Folios', title: 'Folios', autor: 'ana@x.com', resolved: robleDe('pi-16') } })
    await pedir('GET', `/reportes/${sinMarca.id}/pdf`, 'ana@x.com')
    expect(htmlAlSidecar[1]).toContain('<strong>Sin fecha del dato</strong>')
    expect((await pedir('GET', `/reportes/${sinMarca.id}`, 'ana@x.com')).body).toContain('<b>sin fecha del dato</b>')
    // Fuera del modo reporte, el papel de un PI sigue con su corte as-of (control: el theme de siempre).
    const pi = (await renderHtmlPiece.execute(
      paramsRenderCongelado({ piSlug: 'pi-16', piName: 'Folios', title: 'Folios', autor: 'ana@x.com', resolved: robleDe('pi-16') }, { print: true }),
      { agent: 'x' },
    )) as { html: string }
    expect(pi.html).toContain('corte no disponible')
  })

  // ── Piezas puras ──

  it('nombreDescarga: sin fecha del dato dice sin-fecha; con tabla agrega -t<k>', () => {
    const imp = { id: 'abcd1234-ef', piSlug: 'pi-16', watermark: undefined } as never
    const frozen = { watermark: undefined } as never
    expect(nombreDescarga(imp, frozen, 'pdf')).toBe('reporte-pi-16-sin-fecha-abcd1234.pdf')
    expect(nombreDescarga(imp, frozen, 'csv', 2)).toBe('reporte-pi-16-sin-fecha-abcd1234-t2.csv')
  })
})
