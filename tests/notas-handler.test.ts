// COMENTARIOS Y ANOTACIONES end-to-end por su handler (vergis#84) — con foco ADVERSARIAL: lo que
// importa no es que el camino feliz funcione, sino que el camino torcido no pase.
//
// Las invariantes bajo prueba:
//  · el verbo implica el instrumento: `POST /<slug>/notas` (anotar el PI vivo) responde 410;
//  · el hilo del PI se autoriza con el gate del PI: quien no lo abre recibe 404 al leer y al escribir,
//    y el MISMO pedido con una identidad que sí lo abre recibe 200 (control negativo);
//  · el comentario es del PI: no lleva llave, no re-ejecuta el dataset, y no se ve desde otro PI;
//  · el autor edita o borra lo suyo; nadie más;
//  · «Crear reporte» congela la vista y el reporte se anota en `/reportes/<id>`;
//  · las rutas viejas de `/impresiones` responden 301 a su par bajo `/reportes`;
//  · el receptor revocado pierde el acceso hacia adelante, pero sus anotaciones persisten;
//  · la voz se rechaza con 501 (la estructura existe, la función no).
import { describe, it, expect, beforeEach } from 'vitest'
import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { createNotas, sinDrills, rutaNuevaDeImpresiones, NOTAS_RETIRADA, nombreVisible, type NotasHandler, type CongeladoPi } from '../server/notas'
import { csrfFactory } from '../server/ui'
import { SqliteNotasStore, type ResolvedNode } from '@vergis/capabilities'
import type { MiraSpec } from '@vergis/mira'
import type { LogEventInput } from '@vergis/botler'

const SECRET = 'notas-secret'
const csrf = csrfFactory(SECRET)

function mockReq(method: string, url: string, user: string, body: unknown = ''): IncomingMessage {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const r = Readable.from([text]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = { 'x-test-user': user, accept: 'application/json' }
  return r
}
interface MockRes {
  statusCode: number
  headers: Record<string, string>
  body: string
  writeHead(code: number, h?: Record<string, string>): MockRes
  end(chunk?: string): void
}
function mockRes(): MockRes {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(code, h) {
      this.statusCode = code
      Object.assign(this.headers, h ?? {})
      return this
    },
    end(chunk) {
      if (chunk) this.body += chunk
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

const TABLA: ResolvedNode = {
  type: 'table',
  dataset: 'folios',
  rows: [
    { folio: '761', monto: 50 },
    { folio: '762', monto: 100 },
  ],
  columnsSpec: [
    { field: 'folio', label: 'Folio' },
    { field: 'monto', label: 'Monto', total: 'sum' },
  ],
  drills: [{ to: 'detalle', by: ['folio'] }],
}
/** El árbol que se congela: un indicador y la tabla de folios. */
const ROBLE: ResolvedNode = { type: 'layout', layout: 'stack', elements: [{ type: 'kpi', label: 'Ventas', value: 150 }, TABLA] }

/** Quién abre qué PI (el gate de ARTEFACTO): ana y beto abren pi-16 y pi-17; caro no abre ninguno. */
const ACCESO: Record<string, string[]> = { 'ana@x.com': ['pi-16', 'pi-17'], 'beto@x.com': ['pi-16', 'pi-17'] }

describe('comentarios y anotaciones · handler', () => {
  let store: SqliteNotasStore
  let h: NotasHandler
  let audit: LogEventInput[]
  let congelados: number

  beforeEach(async () => {
    store = await SqliteNotasStore.open(null)
    audit = []
    congelados = 0
    h = createNotas({
      store,
      resolve: (slug) => (['pi-16', 'pi-17', 'pi-pub'].includes(slug) ? { code: slug.toUpperCase(), name: 'Folios', slug, spec: SPEC } : undefined),
      identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
      // `pi-pub` es de política pública: lo abre cualquiera, también sin identidad.
      canOpenPi: async (slug, hd) => slug === 'pi-pub' || (ACCESO[(hd as Record<string, string>)['x-test-user']] ?? []).includes(slug),
      congelar: async (slug, page, ctx, hd) => {
        congelados += 1
        return {
          piSlug: slug,
          piName: 'Folios',
          title: 'Folios',
          page,
          ctx,
          watermark: '2026-11-30T03:00:00.000Z',
          specVersion: '2.1·abc12345',
          autor: (hd as Record<string, string>)['x-test-user'],
          resolved: ROBLE,
        }
      },
      // Render falso que respeta el contrato del modo reporte: identificación arriba, el cuerpo, y lo que
      // la vista manda al final (anotaciones y scripts).
      renderCongelado: async (f, o) =>
        `<title>${o?.reporte?.nombre ?? ''}</title>${o?.reporte?.identificacion ?? ''}${o?.reporte?.antesDelCuerpo ?? ''}` +
        `<div id="congelado">${f.resolved.rows?.length ?? 0} fila(s)</div>${o?.reporte?.tail ?? ''}`,
      avatarFor: async () => '<div class="avm"></div>',
      audit: (e) => audit.push(e),
      secret: SECRET,
      brandTitle: 'Vergis',
    })
  })

  const post = async (url: string, user: string, body: Record<string, unknown>) => {
    const res = mockRes()
    await h.tryHandle(mockReq('POST', url, user, { _csrf: csrf(user), ...body }), res as never)
    return res
  }
  const get = async (url: string, user: string) => {
    const res = mockRes()
    await h.tryHandle(mockReq('GET', url, user, ''), res as never)
    return res
  }
  const crearReporte = async (user = 'ana@x.com', extra: Record<string, unknown> = {}) => {
    const res = await post('/pi-16/reporte', user, { page: 'principal', ...extra })
    expect(res.statusCode).toBe(200)
    return JSON.parse(res.body) as { id: string; url: string }
  }

  // ── El gesto retirado ──
  it('POST /<slug>/notas responde 410 con el contrato nuevo, y no escribe nada', async () => {
    const res = await post('/pi-16/notas', 'ana@x.com', { contenido: 'anotar el PI vivo', objetivo: { tipo: 'impresion' } })
    expect(res.statusCode).toBe(410)
    expect(JSON.parse(res.body).error).toBe(NOTAS_RETIRADA)
    expect(JSON.parse(res.body).error).toMatch(/en el PI se comenta; se anota en un reporte/i)
    expect(congelados).toBe(0)
    expect(await store.listImpresiones('ana@x.com')).toHaveLength(0)
  })

  // ── Crear reporte ──
  it('«Crear reporte» congela la vista y devuelve su URL bajo /reportes', async () => {
    const r = await crearReporte('ana@x.com', { ctx: { semana: '24' } })
    expect(r.url).toBe(`/reportes/${r.id}`)
    const imp = await store.getImpresion(r.id)
    expect(imp).toMatchObject({ piSlug: 'pi-16', owner: 'ana@x.com', page: 'principal', ctxJson: '{"semana":"24"}', explicita: true })
    expect(audit.some((e) => e.type === 'reporte-crear')).toBe(true)
  })

  it('la ruta vieja POST /<slug>/imprimir responde lo mismo que /reporte durante 0.51.x', async () => {
    const res = await post('/pi-16/imprimir', 'ana@x.com', { page: 'principal' })
    expect(res.statusCode).toBe(200)
    const j = JSON.parse(res.body) as { id: string; url: string }
    expect(j.url).toBe(`/reportes/${j.id}`)
    expect((await store.getImpresion(j.id))?.explicita).toBe(true)
  })

  it('dos «Crear reporte» de la misma vista son dos reportes', async () => {
    const a = await crearReporte()
    const b = await crearReporte()
    expect(a.id).not.toBe(b.id)
  })

  it('crear un reporte de un PI que no se abre → 404 (control: ana sí puede)', async () => {
    expect((await post('/pi-16/reporte', 'caro@x.com', {})).statusCode).toBe(404)
    expect((await post('/pi-16/reporte', 'ana@x.com', {})).statusCode).toBe(200)
  })

  // ── Anotar dentro del reporte ──
  it('se anota DENTRO del reporte, sobre la vista entera o sobre una fila, con respuestas', async () => {
    const r = await crearReporte()
    const a1 = await post(`/reportes/${r.id}/anotaciones`, 'ana@x.com', { contenido: 'este total no cuadra', objetivo: { tipo: 'impresion' } })
    expect(a1.statusCode).toBe(200)
    const raiz = JSON.parse(a1.body).id as string
    const a2 = await post(`/reportes/${r.id}/anotaciones`, 'ana@x.com', { contenido: 'el 762', objetivo: { tipo: 'fila', tabla: 0, fila: 1 }, parentId: raiz })
    expect(a2.statusCode).toBe(200)
    const notas = await store.notasDe(r.id)
    expect(notas.map((n) => [n.especie, n.objetivoTipo, n.parentId ?? null])).toEqual([
      ['anotacion', 'impresion', null],
      ['anotacion', 'fila', raiz],
    ])
    const vista = await get(`/reportes/${r.id}`, 'ana@x.com')
    expect(vista.statusCode).toBe(200)
    expect(vista.body).toContain('Folios · principal · dato del 30-11-2026')
    expect(vista.body).toContain('>Anotar el reporte completo</button>')
    expect(vista.body).toContain('el 762')
  })

  it('un tercero sin compartición no anota ni abre el reporte (403), y el dueño sí (control)', async () => {
    const r = await crearReporte()
    expect((await post(`/reportes/${r.id}/anotaciones`, 'beto@x.com', { contenido: 'intruso' })).statusCode).toBe(403)
    expect((await get(`/reportes/${r.id}`, 'beto@x.com')).statusCode).toBe(403)
    expect((await post(`/reportes/${r.id}/anotaciones`, 'ana@x.com', { contenido: 'mía' })).statusCode).toBe(200)
  })

  it('la voz se rechaza con 501, en el reporte y en el hilo del PI', async () => {
    const r = await crearReporte()
    expect((await post(`/reportes/${r.id}/anotaciones`, 'ana@x.com', { contenido: 'x', contenidoTipo: 'voz' })).statusCode).toBe(501)
    expect((await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'x', contenidoTipo: 'voz' })).statusCode).toBe(501)
  })

  // ── El hilo del PI ──
  it('comentar el PI: sin llave, con su contexto de lectura, y el hilo lo devuelve con respuestas', async () => {
    const c = await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'ojo con el total de la semana', page: 'resumen', watermark: '2026-11-30T03:00:00.000Z' })
    expect(c.statusCode).toBe(200)
    const raiz = JSON.parse(c.body).id as string
    const r = await post('/pi-16/comentarios', 'beto@x.com', { contenido: 'lo reviso', parentId: raiz })
    expect(r.statusCode).toBe(200)
    const hilo = await get('/pi-16/comentarios', 'beto@x.com')
    expect(hilo.statusCode).toBe(200)
    const j = JSON.parse(hilo.body)
    expect(j.count).toBe(2)
    expect(j.notas[0]).toMatchObject({ autor: 'ana@x.com', contenido: 'ojo con el total de la semana', page: 'resumen', watermark: '2026-11-30T03:00:00.000Z' })
    expect(j.notas[1]).toMatchObject({ autor: 'beto@x.com', parentId: raiz })
    // El hilo no expone filas ni llaves: no hay nada por registro en el contrato.
    expect(Object.keys(j.notas[0]).sort()).toEqual(['autor', 'contenido', 'createdAt', 'id', 'nombre', 'page', 'watermark'].sort())
    // Y no se congeló nada: comentar no toca el dato.
    expect(congelados).toBe(0)
  })

  it('el hilo es del PI: lo comentado en pi-16 no aparece en pi-17', async () => {
    await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'sobre folios' })
    const otro = JSON.parse((await get('/pi-17/comentarios', 'ana@x.com')).body)
    expect(otro.count).toBe(0)
  })

  it('una llave en la petición no ancla nada: el comentario queda en el PI, sin registro', async () => {
    const c = await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'el 762', dataset: 'folios', key: { folio: '762' }, campo: 'monto' })
    expect(c.statusCode).toBe(200)
    const n = await store.getNota(JSON.parse(c.body).id)
    expect(n).toMatchObject({ especie: 'comentario', piSlug: 'pi-16', legado: false })
    expect(n?.entityRef).toBeUndefined()
    expect(n?.llaveJson).toBeUndefined()
    expect(n?.campo).toBeUndefined()
  })

  it('una fecha del dato ilegible se descarta (es contexto, no autoridad)', async () => {
    const c = await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'x', watermark: '<script>' })
    expect((await store.getNota(JSON.parse(c.body).id))?.watermark).toBeUndefined()
  })

  // Autorización del hilo (§5.3): 404 a quien no pasa `canAccess`, al leer y al escribir; el MISMO
  // pedido con una identidad que sí pasa, 200. Sin el control, un 404 por cualquier otra razón
  // pasaría por gate.
  it('autorización del hilo: quien no abre el PI recibe 404 al LEER; quien lo abre, 200', async () => {
    await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'privado del PI' })
    const neg = await get('/pi-16/comentarios', 'caro@x.com')
    expect(neg.statusCode).toBe(404)
    expect(neg.body).not.toContain('privado del PI')
    const pos = await get('/pi-16/comentarios', 'beto@x.com')
    expect(pos.statusCode).toBe(200)
    expect(pos.body).toContain('privado del PI')
  })

  it('autorización del hilo: quien no abre el PI recibe 404 al ESCRIBIR; quien lo abre, 200', async () => {
    const neg = await post('/pi-16/comentarios', 'caro@x.com', { contenido: 'desde afuera' })
    expect(neg.statusCode).toBe(404)
    expect(await store.contarComentariosDelPi('pi-16')).toBe(0)
    const pos = await post('/pi-16/comentarios', 'beto@x.com', { contenido: 'desde adentro' })
    expect(pos.statusCode).toBe(200)
    expect(await store.contarComentariosDelPi('pi-16')).toBe(1)
  })

  it('un PI inexistente responde el MISMO 404 que uno vedado (no se delata que exista)', async () => {
    const vedado = await get('/pi-16/comentarios', 'caro@x.com')
    const inexistente = await get('/pi-99/comentarios', 'ana@x.com')
    expect(vedado.statusCode).toBe(404)
    expect(inexistente.statusCode).toBe(404)
    expect(JSON.parse(vedado.body).error).toBe(JSON.parse(inexistente.body).error)
  })

  it('el autor edita y borra lo suyo; otro no (403); un id de otro PI es 404', async () => {
    const c = JSON.parse((await post('/pi-16/comentarios', 'ana@x.com', { contenido: 'v1' })).body).id as string
    expect((await post(`/pi-16/comentarios/${c}/editar`, 'beto@x.com', { contenido: 'hack' })).statusCode).toBe(403)
    expect((await post(`/pi-16/comentarios/${c}/borrar`, 'beto@x.com', {})).statusCode).toBe(403)
    expect((await post(`/pi-17/comentarios/${c}/editar`, 'ana@x.com', { contenido: 'cruzado' })).statusCode).toBe(404)
    expect((await post(`/pi-16/comentarios/${c}/editar`, 'ana@x.com', { contenido: 'v2' })).statusCode).toBe(200)
    expect((await store.getNota(c))?.contenido).toBe('v2')
    expect((await post(`/pi-16/comentarios/${c}/borrar`, 'ana@x.com', {})).statusCode).toBe(200)
    expect(await store.getNota(c)).toBeNull()
  })

  it('un comentario legado no se edita ni se lee por el hilo de ningún PI', async () => {
    // Un legado se fabrica como lo deja la migración: comentario sin PI.
    const n = await store.crearNota({ especie: 'comentario', autor: 'ana@x.com', contenido: 'viejo', piSlug: 'pi-16' })
    ;(store as unknown as { db: { run: (s: string, p: unknown[]) => void } }).db.run(`UPDATE nota SET pi_slug = NULL, legado = 1 WHERE id = ?`, [n.id])
    expect((await post(`/pi-16/comentarios/${n.id}/editar`, 'ana@x.com', { contenido: 'x' })).statusCode).toBe(404)
    expect(JSON.parse((await get('/pi-16/comentarios', 'ana@x.com')).body).count).toBe(0)
  })

  it('sin CSRF no se comenta (403)', async () => {
    const res = mockRes()
    await h.tryHandle(mockReq('POST', '/pi-16/comentarios', 'ana@x.com', { contenido: 'x', _csrf: 'malo' }), res as never)
    expect(res.statusCode).toBe(403)
  })

  // ── Rutas viejas ──
  it('GET /impresiones/<id> responde 301 a /reportes/<id>; la lista y las subrutas también', async () => {
    const r = await crearReporte()
    const res = await get(`/impresiones/${r.id}`, 'ana@x.com')
    expect(res.statusCode).toBe(301)
    expect(res.headers['location']).toBe(`/reportes/${r.id}`)
    const lista = await get('/impresiones?pi=pi-16', 'ana@x.com')
    expect(lista.statusCode).toBe(301)
    expect(lista.headers['location']).toBe('/reportes?pi=pi-16')
    expect(rutaNuevaDeImpresiones('/impresiones/abc/notas')).toBe('/reportes/abc/anotaciones')
    expect(rutaNuevaDeImpresiones('/impresiones/abc/compartir')).toBe('/reportes/abc/compartir')
    expect(rutaNuevaDeImpresiones('/impresiones/abc/otra')).toBeNull()
    // Control: la ruta nueva sirve el reporte (200), no otra redirección.
    expect((await get(`/reportes/${r.id}`, 'ana@x.com')).statusCode).toBe(200)
  })

  // ── Mis reportes y compartición ──
  it('«Mis reportes»: lo no compartido no aparece en la lista de nadie más', async () => {
    const r = await crearReporte()
    const mia = await get('/reportes', 'ana@x.com')
    expect(mia.statusCode).toBe(200)
    expect(mia.body).toContain(`/reportes/${r.id}`)
    expect(mia.body).toContain('Mis reportes')
    const ajena = await get('/reportes', 'beto@x.com')
    expect(ajena.body).not.toContain(r.id)
  })

  it('compartir, anotar el receptor, revocar: pierde el acceso hacia adelante y su anotación persiste', async () => {
    const r = await crearReporte()
    const form = (receptor: string, user = 'ana@x.com') => {
      const res = mockRes()
      const body = `_csrf=${encodeURIComponent(csrf(user))}&receptor=${encodeURIComponent(receptor)}`
      const req = mockReq('POST', '', user, body)
      ;(req.headers as Record<string, string>)['content-type'] = 'application/x-www-form-urlencoded'
      return { res, req }
    }
    const c = form('beto@x.com')
    c.req.url = `/reportes/${r.id}/compartir`
    await h.tryHandle(c.req, c.res as never)
    expect(c.res.statusCode).toBe(303)
    const aBeto = await post(`/reportes/${r.id}/anotaciones`, 'beto@x.com', { contenido: 'visto' })
    expect(aBeto.statusCode).toBe(200)
    const rv = form('beto@x.com')
    rv.req.url = `/reportes/${r.id}/revocar`
    await h.tryHandle(rv.req, rv.res as never)
    expect(rv.res.statusCode).toBe(303)
    expect((await get(`/reportes/${r.id}`, 'beto@x.com')).statusCode).toBe(403)
    expect((await store.notasDe(r.id)).map((n) => n.contenido)).toContain('visto')
  })


  // ── C-1 · anotar una fila, una celda o un agregado del reporte ──
  describe('el objetivo de una anotación dentro del reporte', () => {
    const anotar = async (id: string, objetivo: unknown, contenido = 'x') =>
      post(`/reportes/${id}/anotaciones`, 'ana@x.com', { contenido, objetivo })

    it('fila, celda, total de una columna e indicador se guardan normalizados, y se leen con su nombre', async () => {
      const r = await crearReporte()
      expect((await anotar(r.id, { tipo: 'fila', tabla: 0, fila: 1 }, 'la factura 762')).statusCode).toBe(200)
      expect((await anotar(r.id, { tipo: 'celda', tabla: '0', fila: '1', campo: 'monto' }, 'el monto')).statusCode).toBe(200)
      expect((await anotar(r.id, { tipo: 'agregado', tabla: 0, campo: 'monto' }, 'el total')).statusCode).toBe(200)
      expect((await anotar(r.id, { tipo: 'agregado', kpi: 0 }, 'el indicador')).statusCode).toBe(200)
      const notas = await store.notasDe(r.id)
      expect(notas.map((n) => [n.objetivoTipo, JSON.parse(n.objetivoJson ?? '{}')])).toEqual([
        ['fila', { tipo: 'fila', tabla: 0, fila: 1 }],
        ['celda', { tipo: 'celda', tabla: 0, fila: 1, campo: 'monto' }],
        ['agregado', { tipo: 'agregado', tabla: 0, campo: 'monto' }],
        ['agregado', { tipo: 'agregado', kpi: 0 }],
      ])
      const vista = (await get(`/reportes/${r.id}`, 'ana@x.com')).body
      expect(vista).toContain('sobre la fila 2 · 762')
      expect(vista).toContain('sobre Monto de la fila 2 · 762')
      expect(vista).toContain('sobre el total de Monto')
      expect(vista).toContain('sobre el indicador Ventas')
    })

    it('un objetivo que el reporte no tiene se rechaza con 400, y no se escribe nada (control: el válido pasa)', async () => {
      const r = await crearReporte()
      for (const malo of [
        { tipo: 'fila', tabla: 0, fila: 2 },
        { tipo: 'fila', tabla: 1, fila: 0 },
        { tipo: 'fila', tabla: 0, fila: -1 },
        { tipo: 'celda', tabla: 0, fila: 0, campo: 'inventado' },
        { tipo: 'agregado', tabla: 0, campo: 'folio' },
        { tipo: 'agregado', kpi: 5 },
        { tipo: 'elemento' },
        { tipo: 'fila', llave: { folio: '762' } },
      ]) {
        const res = await anotar(r.id, malo)
        expect(res.statusCode, JSON.stringify(malo)).toBe(400)
      }
      expect(await store.notasDe(r.id)).toHaveLength(0)
      expect((await anotar(r.id, { tipo: 'fila', tabla: 0, fila: 0 })).statusCode).toBe(200)
    })

    it('la vista del reporte lleva en cada fila su posición en el congelado, el gesto y la marca de lo anotado', async () => {
      const r = await crearReporte()
      await anotar(r.id, { tipo: 'fila', tabla: 0, fila: 1 })
      const res = mockRes()
      const renders: CongeladoPi['resolved'][] = []
      const h2 = createNotas({
        store,
        resolve: () => undefined,
        identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
        canOpenPi: async () => true,
        congelar: async () => { throw new Error('no se congela al mirar') },
        renderCongelado: async (f, o) => { renders.push(f.resolved); return `<div id="congelado"></div>${o?.reporte?.tail ?? ''}` },
        avatarFor: async () => '',
        audit: () => {},
        secret: SECRET,
      })
      await h2.tryHandle(mockReq('GET', `/reportes/${r.id}`, 'ana@x.com', ''), res as never)
      expect(res.statusCode).toBe(200)
      const tabla = renders[0].elements![1]
      expect(tabla.rows!.map((x) => x['__fila'])).toEqual([0, 1])
      expect(tabla.ancla).toMatchObject({ dataset: 't0', key: ['__fila'] })
      // El congelado guardado no cambia: el índice es de la copia que se muestra.
      expect(JSON.parse((await store.getImpresion(r.id))!.frozenJson).resolved.elements[1].rows[0]).not.toHaveProperty('__fila')
      const cfg = JSON.parse(/<script type="application\/json" id="reporte-gesto">([\s\S]*?)<\/script>/.exec(res.body)![1])
      expect(cfg.url).toBe(`/reportes/${r.id}/anotaciones`)
      expect(cfg.tablas[0].anotadas).toEqual([1])
      expect(cfg.tablas[0].campos.map((c: { field: string }) => c.field)).toEqual(['folio', 'monto'])
      expect(res.body).toContain('haz clic sobre él en el reporte')
      // La anotación general es el gesto primero y siempre a la vista; la de la selección aparece
      // oculta hasta que se elige algo (la conducta la mide el arnés en el navegador).
      const general = res.body.indexOf('<button class="add" id="anotar-reporte"')
      const seleccion = res.body.indexOf('<button class="add" id="anotar-seleccion" hidden>')
      expect(general).toBeGreaterThan(-1)
      expect(seleccion).toBeGreaterThan(general)
      expect(res.body).toContain('>Anotar el reporte completo</button>')
    })
  })

  // ── C-9 · el hilo de un PI público no le entrega correos a un anónimo ──
  it('sin identidad, el hilo de un PI público dice el nombre visible del autor y nunca su correo', async () => {
    await post('/pi-pub/comentarios', 'ana.perez@x.com', { contenido: 'ojo con el total' })
    const anon = await get('/pi-pub/comentarios', '')
    expect(anon.statusCode).toBe(200)
    const j = JSON.parse(anon.body)
    expect(j.yo).toBeNull()
    expect(j.notas[0]).toMatchObject({ autor: 'Ana Perez', nombre: 'Ana Perez', contenido: 'ojo con el total' })
    expect(anon.body).not.toContain('@')
    // Control: con identidad, el mismo hilo sí trae el correo.
    const conId = JSON.parse((await get('/pi-pub/comentarios', 'beto@x.com')).body)
    expect(conId.notas[0]).toMatchObject({ autor: 'ana.perez@x.com', nombre: 'Ana Perez' })
    // Y sin identidad no se escribe.
    expect((await post('/pi-pub/comentarios', '', { contenido: 'anónimo' })).statusCode).toBe(403)
  })

  it('nombreVisible: la parte local, sin dominio, por palabras', () => {
    expect(nombreVisible('ana.perez@x.com')).toBe('Ana Perez')
    expect(nombreVisible('JUAN_soto-diaz+vergis@x.com')).toBe('Juan Soto Diaz Vergis')
    expect(nombreVisible('@x.com')).toBe('Alguien')
  })

  it('sinDrills quita los drills del árbol congelado (el reporte es un documento)', () => {
    expect(sinDrills(TABLA).drills).toBeUndefined()
  })
})
