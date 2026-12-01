/**
 * EL BANCO DEL NODO (diseño `work/022-acceso-de-agentes` §6.4, P2): los casos P1–P3 y C2–C11 contra
 * un servidor HTTP REAL con el router de producción, el resolver de identidad, el store de gobierno,
 * la proyección y el registro de accesos — todo de verdad, sin Caddy ni oauth2-proxy.
 *
 * Lo que este banco NO mide es el borde (C1, C8 y el desvío de Caddy): eso lo mide
 * `deploy/rollout/bench/servicio/banco.sh`, con los binarios reales. Acá se mide que el NODO, recibiendo
 * exactamente lo que el borde le deja pasar, hace lo que el diseño dice.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createServer, request as httpRequest, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import type { GateHeaders } from '@vergis/botler'
import { SqliteGovernanceStore } from '@vergis/capabilities'
import { createRequestHandler, type RouteDeps } from '../server/routes'
import { createIdentity } from '../server/identity'
import { createContractHandler, createContractRegistry } from '../server/contract'
import { ServiceProjection, createServiceAccessLog, createAgentHeaderWatch, type ServiceAccessLog } from '../server/service-identity'
import type { Report } from '../server/discovery'

const ADMIN = 'admin@ejemplo.test'
const AGENTE = 'agente-a@ejemplo.test'
const QW04: Report = { code: 'QW-04', slug: 'qw-04', name: 'Asistencia', specName: 'Asistencia', specPath: '/a.yaml', proto: 'mira', tables: ['t'], databaseRefs: [] }
const QW05: Report = { ...QW04, code: 'QW-05', slug: 'qw-05', name: 'Ventas' }
const enDias = (d: number): string => new Date(Date.now() + d * 86_400_000).toISOString()

interface Mundo {
  base: string
  server: Server
  store: SqliteGovernanceStore
  proj: ServiceProjection
  log: ServiceAccessLog
  dir: string
  tokens: Record<string, { token: string; tokenId: string }>
  vistos: { render: string[]; admin: number }
  consola: string[]
  cerrar: () => Promise<void>
}

async function mundo(opts: { gateSecret?: string; capacidad?: boolean } = {}): Promise<Mundo> {
  const dir = mkdtempSync(join(tmpdir(), 'svc-banco-'))
  const ayuda = join(dir, 'ayuda')
  const datadoc = join(dir, 'datadoc')
  mkdirSync(ayuda)
  mkdirSync(datadoc)
  writeFileSync(join(ayuda, 'index.html'), '<p>ayuda</p>')
  writeFileSync(join(datadoc, 'index.html'), '<p>datadoc</p>')

  const store = await SqliteGovernanceStore.open(null, { admins: [ADMIN] })
  const declarar = async (id: string, extra: Record<string, unknown>): Promise<{ token: string; tokenId: string }> => {
    await store.upsertServiceIdentity({ id, patrocinador: ADMIN, vence: enDias(30), ...extra }, ADMIN)
    return store.issueServiceToken({ identityId: id, by: ADMIN, instancia: 'banco', tarea: `banco:${id}` })
  }
  const tokens = {
    lector: await declarar('servicio:lector', { pis: ['QW-04'], claims: { viewer_area: ['norte'] } }),
    todo: await declarar('servicio:todo', { pis: ['*'], superficies: ['healthz', 'novedades', 'contrato', 'estatico:ayuda', 'estatico:datadoc'] }),
    pelado: await declarar('servicio:pelado', { pis: ['QW-04'] }),
  }
  const proj = new ServiceProjection('banco')
  await proj.refresh(store)
  const log = createServiceAccessLog(join(dir, 'servicio-accesos.banco.log'))
  const watch = createAgentHeaderWatch([AGENTE], log)
  const identityFor = createIdentity({ groups: 'x-forwarded-groups' }, null, null, proj).identityFor
  const vistos = { render: [] as string[], admin: 0 }
  const gestion = {
    tryHandle: async (_req: IncomingMessage, res: ServerResponse) => {
      vistos.admin += 1
      res.writeHead(200)
      res.end('gestion')
      return true
    },
  }
  const registry = createContractRegistry({ engine: 'clickhouse', hotReload: false, envSource: {} })
  const journal = { observe: () => {}, delta: () => ({}), versions: () => [] } as unknown as Parameters<typeof createContractHandler>[0]['journal']

  const deps: RouteDeps = {
    engine: 'clickhouse',
    gateSecret: opts.gateSecret ?? '',
    isReady: () => true,
    getAdmin: () => ({
      tryHandle: async (_req: IncomingMessage, res: ServerResponse) => {
        vistos.admin += 1
        res.writeHead(200)
        res.end('admin')
        return true
      },
    }),
    // Dobles de las superficies de gestión: si una identidad de servicio llegara a su handler, `admin`
    // sube. El 403 tiene que ocurrir ANTES.
    getPiConfig: () => gestion as never,
    getMiranda: () => gestion as never,
    getConsola: () => gestion as never,
    getNotas: () => gestion as never,
    getContract: () => createContractHandler({ registry, journal, isAdmin: async (e) => e === ADMIN, identityOf: (h) => ({ user: identityFor(h as GateHeaders).user }) }),
    getNovedades: () => async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<p>novedades</p>')
      return true
    },
    getStaticCollections: () => [{ path: 'ayuda', dir: ayuda }],
    getDatadocCollection: () => ({ collection: { path: 'datadoc', dir: datadoc }, sinBuild: () => 'sin build' }),
    discover: () => [QW04, QW05],
    identityFor,
    renderReport: async (r, headers) => {
      const id = identityFor(headers)
      vistos.render.push(`${r.code}:${id.user ?? '-'}`)
      return `<html>${r.code} para ${id.user ?? 'nadie'} claims=${JSON.stringify(id.claims ?? {})}</html>`
    },
    indexReports: async (all) => all,
    renderIndexPage: async (visible) => `<html>INDICE ${visible.map((r) => r.code).join(',')}</html>`,
    canOpenPi: async () => true,
    ...(opts.capacidad === false ? {} : { service: { verify: (a: string) => proj.verify(a), record: (e: Parameters<ServiceAccessLog['record']>[0]) => log.record(e) } }),
    agentHeaderWatch: (req) => void watch.observe(req),
  }
  const consola: string[] = []
  for (const k of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void consola.push(a.map(String).join(' ')))
  }
  const server = createServer(createRequestHandler(deps))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base,
    server,
    store,
    proj,
    log,
    dir,
    tokens,
    vistos,
    consola,
    cerrar: () => new Promise<void>((r) => server.close(() => r())),
  }
}

const pedir = async (m: Mundo, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; body: string; headers: Headers }> => {
  const r = await fetch(m.base + path, { method, headers })
  return { status: r.status, body: await r.text(), headers: r.headers }
}
const bearer = (t: string): Record<string, string> => ({ authorization: `Bearer ${t}` })
/**
 * Pide con cabeceras REPETIDAS tal cual por el cable (`fetch` las une en un solo valor con coma, que
 * es otra request). `node:http` manda una línea por cada elemento del arreglo.
 */
const pedirCrudo = (m: Mundo, path: string, headers: Record<string, string | string[]>): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const req = httpRequest(m.base + path, { method: 'GET', headers }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c: string) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
/**
 * C12 · DOS cabeceras `Authorization` (el bypass del juicio del PR, C-1). El borde desvía al camino de
 * servicio si CUALQUIER valor calza con `^Bearer\s+vgs_`; Node se queda con el PRIMERO. Con
 * `Basic …` delante, el nodo veía una request del proxy sin identidad. Todas las combinaciones dan
 * 401, en todas las rutas, incluso con un token VÁLIDO en uno de los dos valores.
 */
const AMBIGUAS: Array<[string, (m: Mundo) => string[]]> = [
  ['Basic + Bearer vgs basura', () => ['Basic eDp5', 'Bearer vgs_x']],
  ['Bearer vgs basura + Basic', () => ['Bearer vgs_x', 'Basic eDp5']],
  ['Basic + Bearer vgs VÁLIDO', (m) => ['Basic eDp5', `Bearer ${m.tokens.todo.token}`]],
  ['Bearer vgs VÁLIDO + Bearer vgs VÁLIDO', (m) => [`Bearer ${m.tokens.todo.token}`, `Bearer ${m.tokens.lector.token}`]],
  ['Basic + Basic', () => ['Basic eDp5', 'Basic eDp5']],
]
const RUTAS_C12 = ['/novedades', '/ayuda/index.html', '/datadoc/index.html', '/healthz', '/qw-04', '/']
async function casoC12(m: Mundo, extra: Record<string, string> = {}): Promise<void> {
  for (const [nombre, valores] of AMBIGUAS) {
    for (const p of RUTAS_C12) {
      const r = await pedirCrudo(m, p, { authorization: valores(m), 'x-forwarded-email': ADMIN, 'x-forwarded-area': 'norte', ...extra })
      expect(r.status, `${nombre} → ${p}`).toBe(401)
      expect(r.body, `${nombre} → ${p}`).toContain('más de una cabecera Authorization')
    }
  }
}
/** El registro se escribe al CERRARSE la respuesta: se espera a que aparezca la fila. */
async function filas(m: Mundo, pred: (e: Record<string, unknown>) => boolean, n = 1): Promise<Record<string, unknown>[]> {
  for (let i = 0; i < 50; i++) {
    const f = m.log.recientes(500, pred)
    if (f.length >= n) return f
    await new Promise((r) => setTimeout(r, 10))
  }
  return m.log.recientes(500, pred)
}

describe('banco del nodo · sin VERGIS_GATE_SECRET', () => {
  let m: Mundo
  beforeAll(async () => {
    m = await mundo()
  })
  afterAll(async () => {
    await m.cerrar()
    vi.restoreAllMocks()
  })

  it('P1 · Bearer válido, PI en alcance → 200 como el servicio, con SUS claims; el registro tiene la fila', async () => {
    const r = await pedir(m, '/qw-04', bearer(m.tokens.lector.token))
    expect(r.status).toBe(200)
    expect(r.body).toContain('QW-04 para servicio:lector')
    expect(r.body).toContain('"viewer_area":["norte"]')
    const [f] = await filas(m, (e) => e['type'] === 'acceso-servicio' && e['path'] === '/qw-04' && e['id'] === 'servicio:lector')
    expect(f).toMatchObject({ id: 'servicio:lector', tokenId: m.tokens.lector.tokenId, tarea: 'banco:servicio:lector', method: 'GET', status: 200, completa: true })
    expect(Number(f['bytes'])).toBe(Buffer.byteLength(r.body))
  })

  it('P2 · Bearer válido, PI fuera de alcance → 403 de alcance (no 401)', async () => {
    const r = await pedir(m, '/qw-05', bearer(m.tokens.lector.token))
    expect(r.status).toBe(403)
    expect(m.vistos.render).not.toContain('QW-05:servicio:lector')
  })

  it('P2 · el índice solo lista los PI de su alcance', async () => {
    const r = await pedir(m, '/', bearer(m.tokens.lector.token))
    // un solo visible ⇒ se sirve en la raíz
    expect(r.body).toContain('QW-04 para servicio:lector')
    const t = await pedir(m, '/', bearer(m.tokens.todo.token))
    expect(t.body).toContain('INDICE QW-04,QW-05')
  })

  it('P3 · Bearer válido de lectura, POST a /cargar → 403 ANTES del handler', async () => {
    const antes = m.vistos.admin
    const r = await pedir(m, '/cargar/ventas', bearer(m.tokens.todo.token), 'POST')
    expect(r.status).toBe(403)
    expect(r.body).toContain('solo lectura')
    expect(m.vistos.admin).toBe(antes)
    // control: el mismo POST sin token llega al handler (es lo que hace el nodo con una persona)
    await pedir(m, '/cargar/ventas', {}, 'POST')
    expect(m.vistos.admin).toBe(antes + 1)
  })

  it('P3 · HEAD es lectura (pasa); OPTIONS no es GET ni HEAD (403)', async () => {
    expect((await pedir(m, '/qw-04', bearer(m.tokens.lector.token), 'HEAD')).status).toBe(200)
    expect((await pedir(m, '/qw-04', bearer(m.tokens.lector.token), 'OPTIONS')).status).toBe(403)
  })

  it('C2 · Bearer basura + X-Forwarded-Email de un admin → 401; el registro nombra la cabecera, no su valor', async () => {
    const r = await pedir(m, '/qw-04', { authorization: 'Bearer vgs_basura', 'x-forwarded-email': ADMIN })
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toMatch(/^Bearer/)
    expect(r.body).toContain('credencial de servicio rechazada: malformada')
    expect(m.vistos.render.some((v) => v.endsWith(ADMIN))).toBe(false)
    const [f] = await filas(m, (e) => e['type'] === 'rechazo-servicio' && e['motivo'] === 'malformada')
    expect(f['cabeceras']).toEqual(['x-forwarded-email'])
    expect(JSON.stringify(f)).not.toContain(ADMIN)
  })

  it('C3 · Bearer válido + X-Forwarded-Email admin + X-Forwarded-Groups admin → 200 como servicio; /admin da 403', async () => {
    const h = { ...bearer(m.tokens.todo.token), 'x-forwarded-email': ADMIN, 'x-forwarded-groups': 'admin' }
    const r = await pedir(m, '/qw-04', h)
    expect(r.status).toBe(200)
    expect(r.body).toContain('para servicio:todo')
    const antes = m.vistos.admin
    expect((await pedir(m, '/admin', h)).status).toBe(403)
    expect(m.vistos.admin).toBe(antes)
  })

  it('C3 · la gestión entera le está vedada: /admin, /cargar, /<slug>/config, /miranda, /consola, /reportes', async () => {
    const rutas = ['/admin/servicio', '/cargar', '/qw-04/config', '/miranda', '/consola', '/reportes', '/impresiones', '/qw-04/reporte', '/qw-04/notas', '/qw-04/comentarios']
    const antes = m.vistos.admin
    for (const p of rutas) {
      expect((await pedir(m, p, bearer(m.tokens.todo.token))).status, p).toBe(403)
    }
    expect(m.vistos.admin).toBe(antes)
    // control: las mismas rutas sin token llegan a su handler
    for (const p of rutas) await pedir(m, p, { 'x-forwarded-email': ADMIN })
    expect(m.vistos.admin).toBe(antes + rutas.length)
  })

  it('C4 · revocado → 401 en la request siguiente a la reproyección (la latencia es la del refresco)', async () => {
    const t = await m.store.issueServiceToken({ identityId: 'servicio:lector', by: ADMIN, instancia: 'banco' })
    await m.proj.refresh(m.store)
    expect((await pedir(m, '/qw-04', bearer(t.token))).status).toBe(200)
    await m.store.revokeServiceToken(t.tokenId, ADMIN)
    const t0 = Date.now()
    await m.proj.refresh(m.store) // lo que hace la Administración tras escribir (onChange)
    const r = await pedir(m, '/qw-04', bearer(t.token))
    expect(r.status).toBe(401)
    expect(r.body).toContain('revocada')
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('C5 · vencido → 401', async () => {
    const t = await m.store.issueServiceToken({ identityId: 'servicio:lector', by: ADMIN, instancia: 'banco', vence: new Date(Date.now() + 1500).toISOString() })
    await m.proj.refresh(m.store)
    expect((await pedir(m, '/qw-04', bearer(t.token))).status).toBe(200)
    await new Promise((r) => setTimeout(r, 1600))
    const r = await pedir(m, '/qw-04', bearer(t.token))
    expect(r.status).toBe(401)
    expect(r.body).toContain('vencida')
  })

  it('C9 · Bearer basura a las rutas que NO resuelven identidad → 401 en las cuatro', async () => {
    for (const p of ['/novedades', '/ayuda/index.html', '/datadoc/index.html', '/healthz']) {
      const r = await pedir(m, p, { authorization: 'Bearer vgs_basura' })
      expect(r.status, p).toBe(401)
    }
  })

  it('C9 · control: sin Authorization esas rutas sirven 200 (es lo que el desvío del borde expondría)', async () => {
    for (const p of ['/novedades', '/ayuda/index.html', '/datadoc/index.html', '/healthz']) {
      expect((await pedir(m, p)).status, p).toBe(200)
    }
  })

  it('C10 · Bearer válido SIN la superficie → 403 de alcance; con ella → 200', async () => {
    for (const p of ['/novedades', '/ayuda/index.html', '/datadoc/index.html', '/healthz', '/contrato']) {
      expect((await pedir(m, p, bearer(m.tokens.pelado.token))).status, `${p} sin superficie`).toBe(403)
      expect((await pedir(m, p, bearer(m.tokens.todo.token))).status, `${p} con superficie`).toBe(200)
    }
  })

  it('C10 · un 404 de una colección fuera de alcance tampoco se contesta (diría qué existe)', async () => {
    expect((await pedir(m, '/ayuda/no-existe.html', bearer(m.tokens.pelado.token))).status).toBe(403)
  })

  it('C11 · variantes de forma que el borde desvía (dos espacios, tabulador) → 401, nunca el camino de cabeceras', async () => {
    for (const auth of ['Bearer  vgs_basura', 'Bearer\tvgs_basura']) {
      const r = await pedir(m, '/qw-04', { authorization: auth, 'x-forwarded-email': ADMIN })
      expect(r.status, JSON.stringify(auth)).toBe(401)
    }
    // y una variante VÁLIDA con dos espacios también se reconoce como servicio (no cae a cabeceras)
    const r = await pedir(m, '/qw-04', { authorization: `Bearer  ${m.tokens.lector.token}`, 'x-forwarded-email': ADMIN })
    expect(r.status).toBe(200)
    expect(r.body).toContain('servicio:lector')
  })

  it('C12 · DOS cabeceras Authorization (Basic + Bearer vgs_, en cualquier orden, válido o no) → 401 en toda ruta; el registro lo anota', async () => {
    const antes = m.vistos.render.length
    await casoC12(m)
    expect(m.vistos.render.slice(antes), 'ningún render').toEqual([])
    const f = await filas(m, (e) => e.motivo === 'ambigua')
    expect(f.length).toBeGreaterThan(0)
    expect(JSON.stringify(f)).not.toContain('eDp5')
  })

  it('C12 · control: con UN solo valor, las mismas cabeceras siguen su camino (Basic → proxy: 200; vgs basura → 401 de credencial)', async () => {
    expect((await pedirCrudo(m, '/novedades', { authorization: ['Basic eDp5'] })).status).toBe(200)
    const r = await pedirCrudo(m, '/novedades', { authorization: ['Bearer vgs_x'] })
    expect(r.status).toBe(401)
    expect(r.body).not.toContain('más de una')
  })

  it('C13 · una cabecera de claim configurada (VERGIS_GATE_CLAIMS) escrita por el cliente no cuenta con un token válido', async () => {
    const id = createIdentity({ groups: 'x-forwarded-groups', viewer_area: 'x-forwarded-area' }, null, null, m.proj).identityFor
    const conToken = id({ authorization: `Bearer ${m.tokens.pelado.token}`, 'x-forwarded-area': 'norte', 'x-forwarded-email': ADMIN } as GateHeaders)
    expect(conToken.user).toBe('servicio:pelado')
    expect(conToken.claims).toBeUndefined()
    // control: sin token, esa misma cabecera SÍ es un claim (por eso el camino de servicio no debe caer acá)
    expect(id({ 'x-forwarded-area': 'norte' } as GateHeaders).claims).toEqual({ viewer_area: ['norte'] })
  })

  it('/contrato: una identidad con la superficie lo lee aunque no sea admin; el humano sigue necesitando ser admin', async () => {
    const r = await pedir(m, '/contrato', bearer(m.tokens.todo.token))
    expect(r.status).toBe(200)
    expect(JSON.parse(r.body)).toHaveProperty('version')
    expect((await pedir(m, '/contrato', { 'x-forwarded-email': 'otra@ejemplo.test' })).status).toBe(403)
    expect((await pedir(m, '/contrato', { 'x-forwarded-email': ADMIN })).status).toBe(200)
  })

  it('G3 · una cabecera de agente por el gate se cuenta y queda en el registro; con token no', async () => {
    await pedir(m, '/qw-04', { 'x-forwarded-email': AGENTE })
    const [f] = await filas(m, (e) => e['type'] === 'cabecera-de-agente')
    expect(f).toMatchObject({ email: AGENTE, path: '/qw-04' })
    const antes = m.log.recientes(500, (e) => e['type'] === 'cabecera-de-agente').length
    await pedir(m, '/qw-04', { ...bearer(m.tokens.lector.token), 'x-forwarded-email': AGENTE })
    expect(m.log.recientes(500, (e) => e['type'] === 'cabecera-de-agente').length).toBe(antes)
  })

  it('C7 · el secreto no aparece en el registro, en la consola ni en ninguna respuesta', async () => {
    const secretos = Object.values(m.tokens).map((t) => t.token.split('_').slice(3).join('_'))
    const respuestas: string[] = []
    for (const t of Object.values(m.tokens)) {
      for (const p of ['/qw-04', '/qw-05', '/admin', '/novedades', '/contrato', '/healthz', '/no-existe']) {
        const r = await pedir(m, p, bearer(t.token))
        respuestas.push(r.body, JSON.stringify([...r.headers]))
      }
      // y con el token alterado (los rechazos también se registran)
      respuestas.push((await pedir(m, '/qw-04', bearer(t.token.slice(0, -2) + 'zz'))).body)
    }
    await new Promise((r) => setTimeout(r, 50))
    const todoLoEscrito = [...readdirSync(m.dir).filter((f) => f.endsWith('.log')).map((f) => readFileSync(join(m.dir, f), 'utf8')), ...m.consola, ...respuestas].join('\n')
    const apariciones = (texto: string): number => secretos.filter((s) => texto.includes(s)).length
    expect(apariciones(todoLoEscrito)).toBe(0)
    // control: el mismo instrumento sobre un texto donde el secreto se escribió a propósito da 1
    writeFileSync(join(m.dir, 'control.txt'), `x ${secretos[0]} y`)
    expect(apariciones(readFileSync(join(m.dir, 'control.txt'), 'utf8'))).toBe(1)
  })
})

describe('banco del nodo · con VERGIS_GATE_SECRET (gate A10)', () => {
  let m: Mundo
  beforeAll(async () => {
    m = await mundo({ gateSecret: 'secreto-del-proxy' })
  })
  afterAll(async () => {
    await m.cerrar()
    vi.restoreAllMocks()
  })

  it('el token de servicio es la otra vía del gate: pasa sin x-gate-token', async () => {
    expect((await pedir(m, '/qw-04', bearer(m.tokens.lector.token))).status).toBe(200)
  })
  it('control: sin token ni x-gate-token → 403 del gate; con x-gate-token → 200', async () => {
    expect((await pedir(m, '/qw-04', { 'x-forwarded-email': ADMIN })).status).toBe(403)
    expect((await pedir(m, '/qw-04', { 'x-forwarded-email': ADMIN, 'x-gate-token': 'secreto-del-proxy' })).status).toBe(200)
  })
  it('C12 · con el gate activo también: dos cabeceras Authorization → 401, aun con x-gate-token', async () => {
    await casoC12(m, { 'x-gate-token': 'secreto-del-proxy' })
    await casoC12(m)
  })
  it('C9 · con el gate activo también: Bearer basura → 401 en las cuatro rutas', async () => {
    for (const p of ['/novedades', '/ayuda/index.html', '/datadoc/index.html', '/healthz']) {
      expect((await pedir(m, p, { authorization: 'Bearer vgs_basura', 'x-gate-token': 'secreto-del-proxy' })).status, p).toBe(401)
    }
  })
})

describe('banco del nodo · capacidad apagada (VERGIS_SERVICE_IDENTITIES sin definir)', () => {
  let m: Mundo
  beforeAll(async () => {
    m = await mundo({ capacidad: false })
  })
  afterAll(async () => {
    await m.cerrar()
    vi.restoreAllMocks()
  })
  it('un token, aun bien formado, da 401 y dice por qué; el resto del nodo es el de siempre', async () => {
    const r = await pedir(m, '/qw-04', bearer(m.tokens.lector.token))
    expect(r.status).toBe(401)
    expect(r.body).toContain('no tiene habilitadas')
    expect((await pedir(m, '/healthz', bearer(m.tokens.todo.token))).status).toBe(401)
    expect((await pedir(m, '/qw-04', { 'x-forwarded-email': ADMIN })).status).toBe(200)
  })
  it('C12 · con la capacidad apagada también: dos cabeceras Authorization → 401 en toda ruta', async () => {
    await casoC12(m)
  })
})
