/**
 * «Ejecutar ahora» en la vista de Frescura del dominio (A1, diseño 463 del lab): la ruta, la página de
 * confirmación en el servidor, la autorización y lo que la fila muestra.
 *
 * Arnés: `createAdmin` con el SERVICIO real (`createEjecutarAhora`) sobre un `SqliteGovernanceStore`
 * real en memoria; solo el motor es un doble, que cuenta los disparos. Así la validación de pertenencia
 * y de `ejecutar:` que se prueba es la del wiring, no un mock permisivo. Cada negativa tiene su control.
 */
import { describe, it, expect, vi } from 'vitest'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createAdmin, type AdminHandler, type DomainEntityFreshness } from '../server/admin'
import { csrfFactory } from '../server/ui'
import {
  parseMasterDataConfig,
  parseDomainsConfig,
  SqliteMasterDataStore,
  SqliteAdminStore,
  SqliteGovernanceStore,
  createEjecutarAhora,
  type EjecutarAhora,
  type EjecutarDecl,
  type InstanciaViva,
  type RunRecord,
} from '@vergis/capabilities'

const SECRET = 'test-secret'
const ADMIN = 'admin@ua.test'
const STEWARD = 'steward@ga.test'
const STEWARD_PERSONAS = 'personas@ga.test'
const NADIE = 'nadie@ga.test'

const ENTITIES = parseMasterDataConfig({ entities: [{ id: 'rel', label: 'Relacionadas', domain: 'cartera', columns: [{ name: 'rut', label: 'RUT', type: 'string', pk: true }] }] })
const DOMAINS = parseDomainsConfig({
  domains: [
    { id: 'cartera', label: 'Cartera / Finanzas', stewards: [STEWARD] },
    { id: 'personas', label: 'Personas', stewards: [STEWARD_PERSONAS] },
  ],
})
const SEED = {
  sources: [
    { id: 'sap', label: 'SAP', oferta: 'P7D', domain: 'cartera' },
    { id: 'buk', label: 'Buk', oferta: 'P1D', domain: 'personas' },
  ],
  processes: [
    { id: 'p_sap', label: 'Ingesta de saldos', sourceId: 'sap', engine: { workspaceId: 'WS', itemId: 'SJD', jobType: 'sparkjob' } },
    { id: 'p_otro', label: 'Otro de cartera', sourceId: 'sap', engine: { workspaceId: 'WS', itemId: 'SJD2', jobType: 'sparkjob' } },
    { id: 'p_buk', label: 'Asistencia', sourceId: 'buk', engine: { workspaceId: 'WS', itemId: 'SJD3', jobType: 'sparkjob' } },
  ],
}
// El texto trae apóstrofo, comillas y `<`: es justo lo que rompía un `confirm('…')` inline.
const CONFIRMAR = `Vuelve a cargar la semana con lo que SAP tenga ahora. PI-39 dejará de mostrar el "corte" del martes <b>y L'Oréal</b>.`
const DECLS: Record<string, EjecutarDecl> = {
  p_sap: { confirmar: CONFIRMAR, minIntervaloSeg: 0, reservaMaxSeg: 5400, argumentos: 'intake' },
  p_buk: { confirmar: 'Trae lo de Buk.', minIntervaloSeg: 0, reservaMaxSeg: 1800 },
}
const fila = (processId: string, runs: RunRecord[] = []): DomainEntityFreshness => ({
  entity: `fct_${processId}`, processId, processLabel: processId, oferta: 'P7D', dependentPis: ['PI-39'], tightestDemand: 'P7D',
  requiredCadence: 'P7D', requiredCadenceSeconds: 604_800, unsatisfiable: false, engine: true, engineJobType: 'sparkjob', runs,
  health: { lastStatus: 'Completed', lastSuccessAt: null, ageSeconds: null, failed: false, missed: false }, actualScheduleSeconds: null,
})

function mockReq(method: string, url: string, user: string, body = ''): IncomingMessage {
  const r = Readable.from([body]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = { 'x-test-user': user, ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }
  return r
}
interface MockRes { statusCode: number; headers: Record<string, string>; body: string; writeHead(c: number, h?: Record<string, string>): MockRes; end(chunk?: string): void }
const mockRes = (): MockRes => ({ statusCode: 0, headers: {}, body: '', writeHead(c, h) { this.statusCode = c; Object.assign(this.headers, h ?? {}); return this }, end(chunk) { if (chunk) this.body += chunk } })

interface Arnes {
  admin: AdminHandler
  svc: EjecutarAhora
  disparos: { itemId: string; argumentos?: string }[]
  instancias: Map<string, InstanciaViva[]>
  filas: { cartera: DomainEntityFreshness[]; personas: DomainEntityFreshness[] }
}

async function arnes(opts: { sinServicio?: boolean } = {}): Promise<Arnes> {
  const store = await SqliteGovernanceStore.open(null, SEED)
  const disparos: Arnes['disparos'] = []
  const instancias = new Map<string, InstanciaViva[]>()
  let n = 0
  const svc = createEjecutarAhora({
    store,
    registro: async () => ({ procs: await store.listProcesses(), sources: await store.listSources() }),
    declaracion: (id) => DECLS[id],
    disparar: async (e, argumentos) => {
      disparos.push({ itemId: e.itemId, ...(argumentos !== undefined ? { argumentos } : {}) })
      const id = `inst-${++n}`
      instancias.set(e.itemId, [{ id, estado: 'NotStarted', startedAt: new Date().toISOString() }, ...(instancias.get(e.itemId) ?? [])])
      return { instanceId: id }
    },
    instancias: async (e) => instancias.get(e.itemId) ?? [],
    audit: () => {},
    zona: 'America/Santiago',
  })
  const filas = { cartera: [fila('p_sap'), fila('p_otro')], personas: [fila('p_buk')] }
  const admin = createAdmin({
    entities: ENTITIES,
    mdStore: await SqliteMasterDataStore.open(null, ENTITIES),
    adminStore: await SqliteAdminStore.open(null, [ADMIN]),
    domains: DOMAINS,
    domainFreshness: async (d) => (d === 'personas' ? filas.personas : filas.cartera),
    pauseProcess: async () => {},
    ...(opts.sinServicio ? {} : { ejecutarAhora: svc }),
    identityOf: (h) => ({ user: (h as Record<string, string>)['x-test-user'] }),
    audit: () => {},
    secret: SECRET,
  })
  return { admin, svc, disparos, instancias, filas }
}

const correr = async (a: AdminHandler, req: IncomingMessage): Promise<MockRes> => {
  const res = mockRes()
  await a.tryHandle(req, res as unknown as ServerResponse)
  return res
}
const tokenDe = async (a: AdminHandler, dominio: string, user: string): Promise<string> =>
  (await correr(a, mockReq('GET', `/admin/dominio/${dominio}/frescura`, user))).body.match(/name="_csrf" value="([0-9a-f]+)"/)![1]
const postear = async (a: AdminHandler, dominio: string, user: string, cuerpo: string, token?: string): Promise<MockRes> =>
  correr(a, mockReq('POST', `/admin/dominio/${dominio}/frescura`, user, `_csrf=${token ?? (await tokenDe(a, dominio, user))}&${cuerpo}`))
const msgDe = (r: MockRes): string => decodeURIComponent(r.headers['location'] ?? '')

describe('admin · «Ejecutar ahora» en Frescura: el botón', () => {
  it('aparece solo en el proceso que declara `ejecutar` (fail-closed para el resto)', async () => {
    const h = await arnes()
    const body = (await correr(h.admin, mockReq('GET', '/admin/dominio/cartera/frescura', STEWARD))).body
    expect(body).toContain('name="process" value="p_sap"><input type="hidden" name="accion" value="ejecutar">')
    expect(body).not.toContain('name="process" value="p_otro"><input type="hidden" name="accion" value="ejecutar">')
    expect(body.match(/value="ejecutar"/g)).toHaveLength(1)
  })

  it('control: sin el servicio cableado no hay botón en ninguna fila (regresión cero)', async () => {
    const h = await arnes({ sinServicio: true })
    const body = (await correr(h.admin, mockReq('GET', '/admin/dominio/cartera/frescura', STEWARD))).body
    expect(body).not.toContain('Ejecutar ahora')
    expect(body).toContain('fct_p_sap')
  })
})

describe('admin · «Ejecutar ahora»: confirmación en el servidor', () => {
  it('el primer POST muestra la página intermedia con el texto escapado, y NO dispara', async () => {
    const h = await arnes()
    const r = await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar')
    expect(r.statusCode).toBe(200)
    expect(r.body).toContain('Vuelve a cargar la semana con lo que SAP tenga ahora. PI-39 dejará de mostrar el &quot;corte&quot; del martes &lt;b&gt;y L&#39;Oréal&lt;/b&gt;.')
    expect(r.body).not.toContain('<b>y L')
    expect(r.body).not.toContain("L'Oréal")
    expect(r.body).not.toContain('confirm(')
    expect(r.body).toContain('name="confirmado" value="si"')
    expect(r.body).toContain('<code>intake</code>')
    expect(h.disparos).toEqual([])
  })

  it('con `confirmado=si` dispara, con los argumentos declarados, y redirige con el aviso', async () => {
    const h = await arnes()
    const r = await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si')
    expect(r.statusCode).toBe(303)
    expect(msgDe(r)).toMatch(/Lanzado: Ingesta de saldos está en curso desde las \d\d:\d\d\./)
    expect(h.disparos).toEqual([{ itemId: 'SJD', argumentos: 'intake' }])
  })

  it('un `confirmado` distinto de «si» no dispara (vuelve a la confirmación)', async () => {
    const h = await arnes()
    for (const c of ['confirmado=1', 'confirmado=SI', 'confirmado=']) {
      const r = await postear(h.admin, 'cartera', STEWARD, `process=p_sap&accion=ejecutar&${c}`)
      expect(r.statusCode).toBe(200)
    }
    expect(h.disparos).toEqual([])
  })
})

describe('admin · «Ejecutar ahora»: autorización en el servidor', () => {
  it('quien no gestiona ningún dominio recibe 403 y no dispara', async () => {
    const h = await arnes()
    const r = await correr(h.admin, mockReq('POST', '/admin/dominio/cartera/frescura', NADIE, '_csrf=x&process=p_sap&accion=ejecutar&confirmado=si'))
    expect(r.statusCode).toBe(403)
    expect(h.disparos).toEqual([])
  })

  it('el steward de OTRO dominio recibe 403 en esta URL; en la suya, dispara (control)', async () => {
    const h = await arnes()
    const t = await tokenDe(h.admin, 'personas', STEWARD_PERSONAS)
    const ajeno = await postear(h.admin, 'cartera', STEWARD_PERSONAS, 'process=p_sap&accion=ejecutar&confirmado=si', t)
    expect(ajeno.statusCode).toBe(403)
    expect(h.disparos).toEqual([])
    const propio = await postear(h.admin, 'personas', STEWARD_PERSONAS, 'process=p_buk&accion=ejecutar&confirmado=si', t)
    expect(msgDe(propio)).toContain('Lanzado: Asistencia')
    expect(h.disparos).toEqual([{ itemId: 'SJD3' }])
  })

  it('un proceso de otro dominio por el formulario se niega, en la confirmación y en el disparo', async () => {
    const h = await arnes()
    for (const c of ['', '&confirmado=si']) {
      const r = await postear(h.admin, 'cartera', STEWARD, `process=p_buk&accion=ejecutar${c}`)
      expect(r.statusCode).toBe(303)
      expect(msgDe(r)).toContain('Error: Proceso desconocido en el dominio: p_buk')
    }
    expect(h.disparos).toEqual([])
  })

  it('un proceso del dominio SIN `ejecutar` se niega aunque se fuerce el POST', async () => {
    const h = await arnes()
    for (const c of ['', '&confirmado=si']) {
      const r = await postear(h.admin, 'cartera', STEWARD, `process=p_otro&accion=ejecutar${c}`)
      expect(msgDe(r)).toContain('Error: El proceso p_otro no declara `ejecutar`')
    }
    expect(h.disparos).toEqual([])
  })

  it('CSRF inválido → 403 y no dispara; con el token bueno, dispara (control)', async () => {
    const h = await arnes()
    const malo = await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si', 'deadbeefdeadbeefdeadbeef')
    expect(malo.statusCode).toBe(403)
    expect(h.disparos).toEqual([])
    const bueno = await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si')
    expect(bueno.statusCode).toBe(303)
    expect(h.disparos).toHaveLength(1)
  })

  it('el admin de plataforma también puede (mismo `canMng` que pausar)', async () => {
    const h = await arnes()
    expect(msgDe(await postear(h.admin, 'cartera', ADMIN, 'process=p_sap&accion=ejecutar&confirmado=si'))).toContain('Lanzado')
  })

  it('sin el servicio cableado, el POST forzado no dispara y lo dice', async () => {
    const h = await arnes({ sinServicio: true })
    // Sin servicio la página no trae formularios de donde leer el token: se firma con el mismo secreto.
    const r = await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si', csrfFactory(SECRET)(STEWARD))
    expect(msgDe(r)).toContain('Error: «Ejecutar ahora» no está disponible en esta instancia.')
    expect(h.disparos).toEqual([])
  })
})

describe('admin · «Ejecutar ahora»: lo que la fila muestra', () => {
  const vista = async (h: Arnes): Promise<string> => (await correr(h.admin, mockReq('GET', '/admin/dominio/cartera/frescura', STEWARD))).body

  it('en curso: «En curso desde … · por <correo>» y la página se recarga sola', async () => {
    const h = await arnes()
    await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si')
    const body = await vista(h)
    expect(body).toMatch(/▶ En curso desde <time datetime="[^"]+">[^<]+<\/time> · por steward@ga\.test/)
    expect(body).toContain('location.replace(location.pathname)')
  })

  it('terminó bien: «Terminó · ok», sin recarga; falló: «Falló · <motivo>»', async () => {
    const h = await arnes()
    await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si')
    h.instancias.get('SJD')![0] = { ...h.instancias.get('SJD')![0], estado: 'Completed', endedAt: '2027-01-05T14:20:00Z' }
    await h.svc.tick()
    let body = await vista(h)
    expect(body).toContain('Terminó · ok · <time datetime="2027-01-05T14:20:00.000Z">')
    expect(body).not.toContain('location.replace(location.pathname)')

    await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si')
    h.instancias.get('SJD')![0] = { ...h.instancias.get('SJD')![0], estado: 'Failed', endedAt: '2027-01-05T15:00:00Z', error: 'casilla <llena>' }
    await h.svc.tick()
    body = await vista(h)
    expect(body).toContain('Falló · Failed: casilla &lt;llena&gt;')
  })

  it('si el store no responde, la vista queda sin botones pero registra el fallo (no lo traga)', async () => {
    const h = await arnes()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.svc.estado = async () => { throw new Error('store ilegible') }
      const body = await vista(h)
      expect(body).not.toContain('value="ejecutar"')
      expect(err.mock.calls.flat().join(' ')).toContain('store ilegible')
    } finally {
      err.mockRestore()
    }
  })

  it('un pedido abierto sin disparo no se muestra «En curso» ni recarga la página', async () => {
    const h = await arnes()
    const abierto = { id: 9, processId: 'p_sap', domainId: 'cartera', byUser: 'steward@ga.test', pedidoAt: '2027-01-05T14:00:00Z', engineWorkspace: 'WS', engineItem: 'SJD' }
    h.svc.estado = async () => [{ processId: 'p_sap', confirmar: 'x', ultimo: abierto }]
    const body = await vista(h)
    expect(body).not.toContain('En curso')
    expect(body).not.toContain('location.replace(location.pathname)')
    // Control: el mismo pedido con disparo sí es «En curso» y recarga.
    h.svc.estado = async () => [{ processId: 'p_sap', confirmar: 'x', ultimo: { ...abierto, disparadaAt: '2027-01-05T14:00:05Z' } }]
    const vivo = await vista(h)
    expect(vivo).toContain('▶ En curso desde')
    expect(vivo).toContain('location.replace(location.pathname)')
  })

  it('una corrida viva del motor que no casa con un pedido nuestro: «no la lanzó Mira»', async () => {
    const h = await arnes()
    h.filas.cartera = [fila('p_sap', [{ startedAt: '2027-01-05T13:40:00Z', status: 'InProgress', instanceId: 'ajena-1' }]), fila('p_otro')]
    const body = await vista(h)
    expect(body).toContain('Corrida en curso desde <time datetime="2027-01-05T13:40:00.000Z">')
    expect(body).toContain('· no la lanzó Mira')
    expect(body).not.toContain('location.replace(location.pathname)') // no es nuestra: no hay pedido que esperar
  })

  it('el POST con una corrida ajena viva no dispara y lo dice con su atribución', async () => {
    const h = await arnes()
    h.instancias.set('SJD', [{ id: 'ajena-1', estado: 'InProgress', startedAt: '2027-01-05T13:40:00Z' }])
    const r = await postear(h.admin, 'cartera', STEWARD, 'process=p_sap&accion=ejecutar&confirmado=si')
    expect(msgDe(r)).toBe('/admin/dominio/cartera/frescura?msg=No se lanzó: ya hay una corrida en curso desde las 10:40 (no la lanzó Mira).')
    expect(h.disparos).toEqual([])
  })
})
