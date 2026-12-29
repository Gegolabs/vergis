/**
 * CARGA POR CORREO · P1 + P3 (plan `work/462`, diseño `work/417` §5 opción A): la identidad de servicio
 * en modo `escritura`, la lista blanca de rutas del despacho, la renovación con credencial rotada, la
 * ruta `POST /cargar/servicio` y el bloque `mail:` del slot.
 *
 * Todo de verdad salvo el almacenamiento y el motor: un servidor HTTP REAL con el router de producción,
 * la Administración real (que atiende la carga), el store de gobierno, la proyección y el registro de
 * accesos. Cada caso es un CONTROL NEGATIVO con su control positivo al lado: un 403 que también saldría
 * con una configuración correcta no prueba nada.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, request as httpRequest, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import {
  SqliteGovernanceStore,
  SqliteMasterDataStore,
  SqliteAdminStore,
  parseMasterDataConfig,
  parseDomainsConfig,
  parseIntakeConfig,
  parseMail,
  parseRenewalBearer,
  parseServiceBearer,
  type IntakeSlot,
  type IssuedToken,
} from '@vergis/capabilities'
import { createAdmin, type AdminHandler, type IntakeRunner } from '../server/admin'
import { createRequestHandler, type RouteDeps } from '../server/routes'
import { createIdentity } from '../server/identity'
import { ServiceProjection, createServiceAccessLog, createRenovador, type ServiceAccessLog } from '../server/service-identity'
import { leerCabecerasDelActo } from '../server/cargar-servicio'
import { tiposQuePuedeCargar } from '../server/cargar'
import { messageIdDeActo } from '../server/intake-loop'
import type { Report } from '../server/discovery'

const ADMIN = 'admin@ejemplo.test'
const STEWARD = 'steward@ejemplo.test'
/** Responsable del dominio `finanzas` (no de `comercial`). */
const FINANZAS = 'precios@ejemplo.test'
const EXTRANO = 'nadie@ejemplo.test'
/** Tiene permiso de USO de un PI (lector) y no es responsable de ningún dominio. */
const LECTOR_PI = 'lector@ejemplo.test'
const DOMINIOS = parseDomainsConfig({ domains: [{ id: 'comercial', label: 'Comercial', stewards: [STEWARD] }, { id: 'finanzas', label: 'Finanzas', stewards: [FINANZAS, 'group:tesoreria'] }] })
/** Responsable de finanzas por pertenecer al grupo de Mira `tesoreria`, que el dominio nombra. */
const TESORERO = 'tesorero@ejemplo.test'
/** Steward de todos los dominios por pertenecer a un `default-steward-group`. */
const CEX = 'cex@ejemplo.test'
const QW04: Report = { code: 'QW-04', slug: 'qw-04', name: 'Asistencia', specName: 'Asistencia', specPath: '/a.yaml', proto: 'mira', tables: ['t'], databaseRefs: [] }
const enDias = (d: number): string => new Date(Date.now() + d * 86_400_000).toISOString()
const enHoras = (h: number): string => new Date(Date.now() + h * 3_600_000).toISOString()
const ts = { workspaceId: 'W', lakehouseId: 'L' }

const SLOTS = {
  slots: [
    { id: 'ventas', label: 'Ventas', domain: 'comercial', accept: 'Ventas*.xlsx', target: { ...ts, path: 'Files/intake/ventas' }, trigger: { processRef: 'P_VENTAS' }, mail: true },
    { id: 'stock', label: 'Stock', domain: 'comercial', accept: 'Stock*.xlsx', target: { ...ts, path: 'Files/intake/stock' }, trigger: { processRef: 'P_STOCK' }, mail: true },
    { id: 'interno', label: 'Interno', domain: 'comercial', accept: 'Interno*.xlsx', target: { ...ts, path: 'Files/intake/interno' }, trigger: { processRef: 'P_INTERNO' } },
    { id: 'precios', label: 'Precios', domain: 'finanzas', accept: 'Precios*.xlsx', target: { ...ts, path: 'Files/intake/precios' }, trigger: { processRef: 'P_PRECIOS' }, mail: true },
  ],
}

interface Mundo {
  base: string
  store: SqliteGovernanceStore
  proj: ServiceProjection
  log: ServiceAccessLog
  escritor: IssuedToken
  lector: IssuedToken
  puts: { slot: string; filename: string }[]
  disparos: string[]
  vistos: { gestion: number }
  avisos: { title: string; data: Record<string, unknown> }[]
  control: { activo: boolean }
  audit: Record<string, unknown>[]
  cerrar: () => Promise<void>
}

/** Un nodo. `compartido` = el store y la proyección de OTRO anillo (la prueba de anillos). */
async function mundo(opts: { store?: SqliteGovernanceStore; escritor?: IssuedToken; lector?: IssuedToken; activo?: boolean; fallaPut?: (n: number, filename: string) => boolean; stewardGroups?: string[] } = {}): Promise<Mundo> {
  const slots: IntakeSlot[] = parseIntakeConfig(SLOTS)
  const store = opts.store ?? (await SqliteGovernanceStore.open(null, { admins: [ADMIN] }))
  let escritor = opts.escritor
  let lector = opts.lector
  if (!escritor) {
    await store.upsertServiceIdentity({ id: 'servicio:buzon', patrocinador: ADMIN, modo: 'escritura', superficies: ['cargar:ventas', 'cargar:interno', 'cargar:precios'], vence: enDias(30) }, ADMIN)
    escritor = await store.issueServiceToken({ identityId: 'servicio:buzon', by: ADMIN, instancia: 'banco', tarea: 'buzon' })
  }
  if (!lector) {
    await store.upsertServiceIdentity({ id: 'servicio:lector', patrocinador: ADMIN, pis: ['QW-04'], superficies: ['healthz'], vence: enDias(30) }, ADMIN)
    lector = await store.issueServiceToken({ identityId: 'servicio:lector', by: ADMIN, instancia: 'banco' })
  }
  const proj = new ServiceProjection('banco')
  await proj.refresh(store)
  const log = createServiceAccessLog(join(mkdtempSync(join(tmpdir(), 'correo-p13-')), 'servicio-accesos.banco.log'))
  const puts: Mundo['puts'] = []
  const disparos: string[] = []
  const audit: Record<string, unknown>[] = []
  const avisos: Mundo['avisos'] = []
  const vistos = { gestion: 0 }
  const control = { activo: opts.activo ?? true }
  const slotDe = (t: { path: string }): IntakeSlot => slots.find((s) => s.target.path === t.path)!
  const intake: IntakeRunner = {
    put: async (target, filename) => {
      if (opts.fallaPut?.(puts.length + 1, filename)) throw new Error(`almacenamiento caído al escribir ${filename}`)
      puts.push({ slot: slotDe(target).id, filename })
    },
    runNow: async (trigger) => void disparos.push(trigger.processRef),
  }
  const ENT = parseMasterDataConfig({ entities: [] })
  const real = createAdmin({
    entities: ENT,
    mdStore: await SqliteMasterDataStore.open(null, ENT),
    adminStore: await SqliteAdminStore.open(null, [ADMIN]),
    domains: DOMINIOS,
    // Los grupos de Mira, del MISMO store (como en el nodo): `group:` en un dominio y el steward de todos.
    groupStore: store,
    ...(opts.stewardGroups ? { domainStewardGroups: opts.stewardGroups } : {}),
    intakeSlots: slots,
    intake,
    intakeUploads: store,
    identityOf: (h) => ({ user: (h as Record<string, string>)['x-forwarded-email'] }),
    audit: (e) => void audit.push(e as Record<string, unknown>),
    secret: 'secreto-de-prueba',
  })
  // La gestión contada: si un token de escritura llegara a un handler de gestión, `gestion` sube.
  const admin: AdminHandler = {
    tryHandle: async (req, res) => {
      vistos.gestion += 1
      return real.tryHandle(req, res)
    },
    cargarServicio: real.cargarServicio!,
  }
  const gestion = {
    tryHandle: async (_req: IncomingMessage, res: ServerResponse) => {
      vistos.gestion += 1
      res.writeHead(200)
      res.end('gestion')
      return true
    },
  }
  const identityFor = createIdentity({ groups: 'x-forwarded-groups' }, null, null, proj).identityFor
  const deps: RouteDeps = {
    engine: 'clickhouse',
    gateSecret: '',
    isReady: () => true,
    getAdmin: () => admin,
    getPiConfig: () => gestion as never,
    getMiranda: () => gestion as never,
    getConsola: () => gestion as never,
    getNotas: () => gestion as never,
    discover: () => [QW04],
    identityFor,
    renderReport: async (r, headers) => `<html>${r.code} para ${identityFor(headers).user ?? 'nadie'}</html>`,
    indexReports: async (all) => all,
    renderIndexPage: async (v) => `<html>INDICE ${v.map((r) => r.code).join(',')}</html>`,
    canOpenPi: async () => true,
    control: { hasControl: () => control.activo, activeHolder: () => 'vergis-anillo-a' },
    service: {
      verify: (a) => proj.verify(a),
      record: (e) => log.record(e),
      renovar: createRenovador({
        store,
        instancia: 'banco',
        refrescar: async () => void (await proj.refresh(store)),
        avisarOperador: (title, _lines, data) => void avisos.push({ title, data }),
      }),
    },
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const server: Server = createServer(createRequestHandler(deps))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, store, proj, log, escritor, lector, puts, disparos, vistos, avisos, control, audit, cerrar: () => new Promise<void>((r) => server.close(() => r())) }
}

const B = 'bcorreo'
function multipart(archivos: { nombre: string; bytes?: string }[]): Buffer {
  const partes: Buffer[] = []
  for (const f of archivos)
    partes.push(Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="file"; filename="${f.nombre}"\r\nContent-Type: application/octet-stream\r\n\r\n`), Buffer.from(f.bytes ?? `contenido de ${f.nombre}`), Buffer.from('\r\n'))
  partes.push(Buffer.from(`--${B}--\r\n`))
  return Buffer.concat(partes)
}
let n = 0
const nuevoMsgId = (): string => `<m${++n}.${Date.now()}@correo.ejemplo.test>`
const acto = (persona: string, messageId: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ message_id: messageId, de: persona, authentication_results: 'mx.microsoft.com 1; dmarc=pass action=none header.from=ejemplo.test', authas: 'Anonymous', ...extra })

interface Resp { status: number; body: Record<string, unknown> & { archivos?: Record<string, unknown>[] }; texto: string }
async function cargar(m: Mundo, persona: string, archivos: { nombre: string; bytes?: string }[], o: { token?: string; messageId?: string; headers?: Record<string, string> } = {}): Promise<Resp> {
  const r = await fetch(m.base + '/cargar/servicio', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${o.token ?? m.escritor.token}`,
      'content-type': `multipart/form-data; boundary=${B}`,
      'x-vergis-a-nombre-de': persona,
      'x-vergis-acto': acto(persona, o.messageId ?? nuevoMsgId()),
      ...(o.headers ?? {}),
    },
    body: new Uint8Array(multipart(archivos)),
  })
  const texto = await r.text()
  let body: Resp['body'] = {}
  try { body = JSON.parse(texto) as Resp['body'] } catch { /* HTML de un 403/401 del despacho */ }
  return { status: r.status, body, texto }
}
async function renovar(m: Mundo, credencial: string): Promise<{ status: number; body: Record<string, string> }> {
  const r = await fetch(m.base + '/servicio/renovar', { method: 'POST', headers: { authorization: `Bearer ${credencial}` } })
  return { status: r.status, body: (await r.json()) as Record<string, string> }
}
/** El detalle que la auditoría guardó de un archivo (la compuerta que falló); a la persona no se le dice. */
const detalleAuditado = (m: Mundo, nombre: string): unknown =>
  [...m.audit].reverse().filter((e) => e['type'] === 'intake-servicio').flatMap((e) => e['archivos'] as Record<string, unknown>[]).find((a) => a['nombre'] === nombre)?.['detalle']
const pedir = async (m: Mundo, path: string, token: string, method = 'GET'): Promise<number> => (await fetch(m.base + path, { method, headers: { authorization: `Bearer ${token}` } })).status

describe('P3 · el bloque `mail:` del slot: solo abre el tipo al correo', () => {
  it('`mail: true` abre; un slot sin `mail:` queda cerrado', () => {
    const sl = parseIntakeConfig(SLOTS)
    expect(sl.find((x) => x.id === 'ventas')!.mail).toBe(true)
    expect(sl.find((x) => x.id === 'interno')!.mail).toBeUndefined()
    expect(parseMail(true, 's')).toBe(true)
  })
  it('es estricto: `senders` (la lista de borrador), `false`, `null`, un texto o un mapa vacío se acusan', () => {
    expect(() => parseMail({ senders: 'steward' }, 's')).toThrow(/solo admite 'true'.*'senders'/)
    expect(() => parseIntakeConfig({ slots: [{ id: 'a', target: { ...ts, path: 'Files/a' }, mail: { senders: ['steward', 'x@y.cl'] } }] })).toThrow(/'a'.mail solo admite 'true'/)
    for (const v of [false, null, 'true', 1, {}, []]) expect(() => parseMail(v, 's'), JSON.stringify(v)).toThrow(/solo admite 'true'/)
  })
  it('m-4 · m-5 · `mail: true` exige `domain` (quién lo carga) y `accept` (cómo se elige por nombre)', () => {
    const base = { id: 'a', target: { ...ts, path: 'Files/a' }, mail: true }
    expect(() => parseIntakeConfig({ slots: [{ ...base, accept: 'A*.xlsx' }] })).toThrow(/'a'.mail exige 'domain'/)
    expect(() => parseIntakeConfig({ slots: [{ ...base, domain: 'comercial' }] })).toThrow(/'a'.mail exige 'accept'/)
    // control: con los dos, parsea; y sin `mail:`, el mismo slot sin dominio ni patrón sigue valiendo
    expect(parseIntakeConfig({ slots: [{ ...base, domain: 'comercial', accept: 'A*.xlsx' }] })[0]!.mail).toBe(true)
    expect(parseIntakeConfig({ slots: [{ id: 'a', target: { ...ts, path: 'Files/a' } }] })[0]!.mail).toBeUndefined()
  })
  it('`servicio` es un id de slot reservado (es la ruta del canal)', () => {
    expect(() => parseIntakeConfig({ slots: [{ id: 'servicio', target: { ...ts, path: 'Files/a' } }] })).toThrow(/'servicio' está reservado/)
  })
})

describe('P1 · la identidad en escritura: los invariantes los hace cumplir el store', () => {
  let s: SqliteGovernanceStore
  beforeEach(async () => {
    s = await SqliteGovernanceStore.open(null, { admins: [ADMIN] })
  })
  it('alta en escritura con superficies cargar:<slot>; el token nace con su credencial de renovación', async () => {
    const i = await s.upsertServiceIdentity({ id: 'servicio:buzon', patrocinador: ADMIN, modo: 'escritura', superficies: ['cargar:ventas'], vence: enDias(30) }, ADMIN)
    expect(i).toMatchObject({ modo: 'escritura', superficies: ['cargar:ventas'], pis: [], claims: {} })
    const t = await s.issueServiceToken({ identityId: i.id, by: ADMIN, instancia: 'banco' })
    expect(t.renovacion?.credencial).toMatch(/^vgs_banco_r[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/)
    // control: un token de lectura no trae credencial de renovación
    await s.upsertServiceIdentity({ id: 'servicio:lee', patrocinador: ADMIN, vence: enDias(30) }, ADMIN)
    expect((await s.issueServiceToken({ identityId: 'servicio:lee', by: ADMIN, instancia: 'banco' })).renovacion).toBeUndefined()
  })
  it('escritura sin cargar:, con PIs, con claims o con otra superficie ⇒ rechazo; lectura con cargar: ⇒ rechazo', async () => {
    const base = { patrocinador: ADMIN, vence: enDias(5), modo: 'escritura' }
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', ...base }, ADMIN)).rejects.toThrow(/al menos una superficie cargar/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', ...base, superficies: ['cargar:x'], pis: ['QW-04'] }, ADMIN)).rejects.toThrow(/no abre PIs/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', ...base, superficies: ['cargar:x'], claims: { area: ['n'] } }, ADMIN)).rejects.toThrow(/no lleva claims/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', ...base, superficies: ['cargar:x', 'healthz'] }, ADMIN)).rejects.toThrow(/solo admite superficies cargar/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5), superficies: ['cargar:x'] }, ADMIN)).rejects.toThrow(/solo la admite una identidad en modo escritura/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', ...base, superficies: ['cargar:Mal'] }, ADMIN)).rejects.toThrow(/Superficie desconocida/)
  })
  it('el modo de una identidad no cambia', async () => {
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5) }, ADMIN)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5), modo: 'escritura', superficies: ['cargar:x'] }, ADMIN)).rejects.toThrow(/el modo no cambia/)
  })
  it('un token de escritura de más de 24 h ⇒ el store lo rechaza; sin `vence`, nace con ≤ 24 h', async () => {
    await s.upsertServiceIdentity({ id: 'servicio:buzon', patrocinador: ADMIN, modo: 'escritura', superficies: ['cargar:ventas'], vence: enDias(30) }, ADMIN)
    await expect(s.issueServiceToken({ identityId: 'servicio:buzon', by: ADMIN, instancia: 'banco', vence: enHoras(25) })).rejects.toThrow(/pasa el tope/)
    const t = await s.issueServiceToken({ identityId: 'servicio:buzon', by: ADMIN, instancia: 'banco' })
    expect(Date.parse(t.vence) - Date.now()).toBeLessThanOrEqual(24 * 3_600_000)
    // control: la identidad de lectura sí admite un token de días
    await s.upsertServiceIdentity({ id: 'servicio:lee', patrocinador: ADMIN, vence: enDias(30) }, ADMIN)
    await expect(s.issueServiceToken({ identityId: 'servicio:lee', by: ADMIN, instancia: 'banco', vence: enHoras(25) })).resolves.toBeTruthy()
  })
  it('la credencial de renovación no es un token (no vale fuera de /servicio/renovar) y un token no es una credencial', async () => {
    await s.upsertServiceIdentity({ id: 'servicio:buzon', patrocinador: ADMIN, modo: 'escritura', superficies: ['cargar:ventas'], vence: enDias(30) }, ADMIN)
    const t = await s.issueServiceToken({ identityId: 'servicio:buzon', by: ADMIN, instancia: 'banco' })
    expect(parseServiceBearer(`Bearer ${t.renovacion!.credencial}`)).toBeNull()
    expect(parseRenewalBearer(`Bearer ${t.token}`)).toBeNull()
    expect(parseServiceBearer(`Bearer ${t.token}`)).not.toBeNull()
    expect(parseRenewalBearer(t.renovacion!.credencial)).not.toBeNull()
  })
})

describe('P1 · la lista blanca del despacho (J-3)', () => {
  let m: Mundo
  beforeEach(async () => {
    m = await mundo()
  })
  afterEach(async () => {
    await m.cerrar()
    vi.restoreAllMocks()
  })

  it('un token de escritura contra /admin, /cargar, notas, Miranda, la consola y un GET de un PI ⇒ 403 en el despacho', async () => {
    const rutas: [string, string][] = [
      ['GET', '/admin'], ['POST', '/admin/servicio/emitir'], ['GET', '/cargar'], ['POST', '/cargar'], ['POST', '/cargar/ventas'], ['GET', '/cargar/servicio'],
      ['POST', '/qw-04/notas'], ['GET', '/reportes'], ['POST', '/miranda'], ['GET', '/consola'], ['GET', '/qw-04'], ['POST', '/qw-04'], ['GET', '/'], ['GET', '/healthz'], ['GET', '/novedades'],
    ]
    for (const [method, p] of rutas) expect(await pedir(m, p, m.escritor.token, method), `${method} ${p}`).toBe(403)
    expect(m.vistos.gestion).toBe(0)
    // control: las mismas rutas sin token llegan a su handler (lo que el nodo hace con una persona)
    await fetch(m.base + '/qw-04/notas', { method: 'POST', headers: { 'x-forwarded-email': ADMIN } })
    expect(m.vistos.gestion).toBe(1)
  })

  it('un token de lectura en POST ⇒ 403, también en /cargar/servicio y /servicio/renovar', async () => {
    expect(await pedir(m, '/qw-04', m.lector.token, 'POST')).toBe(403)
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas 1.xlsx' }], { token: m.lector.token })
    expect(r.status).toBe(403)
    expect(r.texto).toContain('solo lectura')
    // un token (de lectura o de escritura) no es una credencial de renovación
    expect((await renovar(m, m.lector.token)).status).toBe(401)
    expect((await renovar(m, m.escritor.token)).body.motivo).toBe('malformada')
    expect(m.puts).toEqual([])
    // control: el token de lectura sigue leyendo
    expect(await pedir(m, '/qw-04', m.lector.token)).toBe(200)
  })

  it('la credencial de renovación usada como token ⇒ 401 en cualquier otra ruta', async () => {
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas 1.xlsx' }], { token: m.escritor.renovacion!.credencial })
    expect(r.status).toBe(401)
    expect(r.texto).toContain('malformada')
    expect(await pedir(m, '/qw-04', m.escritor.renovacion!.credencial)).toBe(401)
  })
})

describe('P1 · POST /cargar/servicio', () => {
  let m: Mundo
  beforeEach(async () => {
    m = await mundo()
  })
  afterEach(async () => {
    await m.cerrar()
    vi.restoreAllMocks()
  })

  it('un steward declarado carga: 200, fila con origen correo, autor la persona y acto_ref; una corrida', async () => {
    const id = nuevoMsgId()
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas enero.xlsx' }], { messageId: id })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ estado: 'cargado', acto_ref: id, remitente_declarado: true })
    expect(r.body.archivos).toEqual([{ nombre: 'Ventas enero.xlsx', estado: 'recibido', tipo: 'ventas', tipo_label: 'Ventas' }])
    expect(r.body['mensaje']).toBe('«Ventas enero.xlsx» («Ventas»): recibido.')
    const [fila] = await m.store.listUploads('ventas', 5)
    expect(fila).toMatchObject({ origen: 'correo', uploadedBy: STEWARD, actoRef: id, ok: true, filename: 'Ventas enero.xlsx' })
    expect(m.puts).toEqual([{ slot: 'ventas', filename: 'Ventas enero.xlsx' }])
    expect(m.disparos).toEqual(['P_VENTAS'])
    const ev = m.audit.find((e) => e['type'] === 'intake-servicio')!
    expect(ev).toMatchObject({ servicio: 'servicio:buzon', persona: STEWARD, acto_ref: id, resultado: 'cargado', auth: { auth_as: 'Anonymous' } })
    expect(m.audit.find((e) => e['type'] === 'intake')).toMatchObject({ origen: 'correo', acto_ref: id, by: STEWARD })
  })

  it('la carga sale de `listUploadsNoFinales` (lo que lee el aviso de desenlace, P4) con `actoRef` = el Message-ID', async () => {
    const id = nuevoMsgId()
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas hilo.xlsx' }], { messageId: id })).status).toBe(200)
    const pendientes = await m.store.listUploadsNoFinales('ventas')
    expect(pendientes).toHaveLength(1)
    expect(pendientes[0]).toMatchObject({ filename: 'Ventas hilo.xlsx', origen: 'correo', uploadedBy: STEWARD, actoRef: id })
    // P4 extrae el Message-ID de ESE valor con su propio lector, y el destinatario es la dirección desnuda
    expect(messageIdDeActo(pendientes[0]!.actoRef)).toBe(id)
    expect(pendientes[0]!.uploadedBy).toMatch(/^[a-z0-9.@-]+$/)
    // control: una carga sin acto (la pantalla) sale de la misma lectura SIN `actoRef`
    await m.store.recordUpload({ slotId: 'ventas', filename: 'Ventas pantalla.xlsx', sha256: 'f'.repeat(64), bytes: 1, uploadedBy: STEWARD, uploadedAt: new Date().toISOString(), ok: true, triggered: false, origen: 'upload' })
    const pantalla = (await m.store.listUploadsNoFinales('ventas')).find((r) => r.filename === 'Ventas pantalla.xlsx')!
    expect(pantalla.actoRef).toBeUndefined()
  })

  it('un acto repetido ⇒ 200 «ya procesado», sin una corrida nueva', async () => {
    const id = nuevoMsgId()
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas enero.xlsx' }], { messageId: id })).status).toBe(200)
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas enero.xlsx' }], { messageId: id })
    expect(r.status).toBe(200)
    expect(r.body.estado).toBe('ya-procesado')
    expect(r.body.archivos?.[0]).toMatchObject({ nombre: 'Ventas enero.xlsx', estado: 'recibido', tipo: 'ventas' })
    expect(m.puts.length).toBe(1)
    expect(m.disparos.length).toBe(1)
    expect((await m.store.listUploads('ventas', 5)).length).toBe(1)
  })

  it('un sha repetido en otro acto ⇒ «ya estaba», sin una corrida nueva; otro contenido sí carga', async () => {
    await cargar(m, STEWARD, [{ nombre: 'Ventas enero.xlsx', bytes: 'v1' }])
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas enero (1).xlsx', bytes: 'v1' }])
    expect(r.status).toBe(200)
    expect(r.body.estado).toBe('ya-estaba')
    expect(r.body.archivos?.[0]).toMatchObject({ estado: 'ya-estaba', tipo: 'ventas' })
    expect(String(r.body.archivos?.[0]?.['cargado_el'])).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(m.disparos.length).toBe(1)
    expect(m.puts.length).toBe(1)
    // control: el mismo nombre con otro contenido sí se carga
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas enero.xlsx', bytes: 'v2' }])).body.estado).toBe('cargado')
    expect(m.disparos.length).toBe(2)
  })

  it('una persona que no carga nada por pantalla ⇒ 403 remitente-no-declarado (el canal no le contesta); nada cargado', async () => {
    const r = await cargar(m, EXTRANO, [{ nombre: 'Ventas enero.xlsx' }])
    expect(r.status).toBe(403)
    expect(r.body).toMatchObject({ error: 'remitente-no-declarado', motivo: 'remitente-no-declarado', remitente_declarado: false, archivos: [] })
    expect(r.body['mensaje']).toBeUndefined()
    expect(m.puts).toEqual([])
    expect(await m.store.listUploads('ventas', 5)).toEqual([])
  })

  it('carga por correo quien puede cargar ese tipo por pantalla: el responsable de OTRO dominio no; el del suyo sí', async () => {
    const r = await cargar(m, STEWARD, [{ nombre: 'Precios 2027.xlsx' }])
    expect(r.status).toBe(403)
    // a la persona, un solo motivo y un solo texto; la compuerta que falló, en la auditoría
    expect(r.body.archivos?.[0]).toMatchObject({ estado: 'no-autorizado', motivo: 'no-autorizado', texto: 'No puedes enviar «Precios 2027.xlsx» por correo.' })
    expect(r.body.archivos?.[0]?.['tipo']).toBeUndefined()
    expect(detalleAuditado(m, 'Precios 2027.xlsx')).toBe('no-lo-carga-por-pantalla:precios')
    expect(m.puts).toEqual([])
    // control: el responsable de finanzas sí lo carga
    expect((await cargar(m, FINANZAS, [{ nombre: 'Precios 2027.xlsx' }])).status).toBe(200)
    expect(m.puts).toEqual([{ slot: 'precios', filename: 'Precios 2027.xlsx' }])
  })

  it('el admin carga cualquier tipo abierto al correo, igual que en pantalla', async () => {
    expect((await cargar(m, ADMIN, [{ nombre: 'Precios 2028.xlsx' }])).status).toBe(200)
    expect((await cargar(m, ADMIN, [{ nombre: 'Ventas febrero.xlsx' }])).status).toBe(200)
    // control: un tipo SIN `mail:` sigue cerrado también para el admin
    expect((await cargar(m, ADMIN, [{ nombre: 'Interno q2.xlsx' }])).status).toBe(403)
  })

  it('quien solo tiene permiso de USO de un PI (lector) no carga: 403 remitente-no-declarado', async () => {
    await m.store.setGrant('QW-04', 'user', LECTOR_PI, 'viewer', ADMIN)
    const r = await cargar(m, LECTOR_PI, [{ nombre: 'Ventas lector.xlsx' }])
    expect(r.status).toBe(403)
    expect(r.body).toMatchObject({ motivo: 'remitente-no-declarado', remitente_declarado: false })
    expect(m.puts).toEqual([])
    // control: el responsable del dominio, con el mismo archivo, sí
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas lector.xlsx' }])).status).toBe(200)
  })

  it('si la persona no carga por pantalla ningún tipo del canal ⇒ 403 remitente-no-declarado', async () => {
    await m.store.upsertServiceIdentity({ id: 'servicio:solo-precios', patrocinador: ADMIN, modo: 'escritura', superficies: ['cargar:precios'], vence: enDias(5) }, ADMIN)
    const t = await m.store.issueServiceToken({ identityId: 'servicio:solo-precios', by: ADMIN, instancia: 'banco' })
    await m.proj.refresh(m.store)
    const r = await cargar(m, STEWARD, [{ nombre: 'Precios 2027.xlsx' }], { token: t.token })
    expect(r.status).toBe(403)
    expect(r.body.error).toBe('remitente-no-declarado')
    // control: con el mismo token, el responsable de finanzas carga
    expect((await cargar(m, FINANZAS, [{ nombre: 'Precios 2027.xlsx' }], { token: t.token })).status).toBe(200)
  })

  it('un slot sin `mail:` aunque el token tenga su superficie ⇒ 403 slot-sin-correo', async () => {
    const r = await cargar(m, STEWARD, [{ nombre: 'Interno q1.xlsx' }])
    expect(r.status).toBe(403)
    expect(r.body.archivos?.[0]).toMatchObject({ estado: 'no-autorizado', motivo: 'no-autorizado' })
    expect(detalleAuditado(m, 'Interno q1.xlsx')).toBe('slot-sin-correo:interno')
    // el texto para la persona, listo para la respuesta del canal (contrato de P5)
    expect(r.body).toMatchObject({ remitente_declarado: true })
    expect(String(r.body['mensaje'])).toContain('«Interno q1.xlsx»')
    expect(r.body['motivo']).toBeUndefined()
    expect(m.puts).toEqual([])
  })

  it('un slot con `mail:` que el token no nombra ⇒ 403 fuera-del-canal', async () => {
    const r = await cargar(m, STEWARD, [{ nombre: 'Stock lunes.xlsx' }])
    expect(r.status).toBe(403)
    expect(r.body.archivos?.[0]).toMatchObject({ motivo: 'no-autorizado' })
    expect(detalleAuditado(m, 'Stock lunes.xlsx')).toBe('fuera-del-canal:stock')
    expect(JSON.stringify(r.body)).not.toContain('fuera-del-canal')
  })

  it('el lote es el correo: un archivo no autorizado ⇒ no se carga ninguno', async () => {
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas marzo.xlsx' }, { nombre: 'Interno q1.xlsx' }])
    expect(r.status).toBe(403)
    expect(r.body.archivos).toEqual(
      expect.arrayContaining([expect.objectContaining({ nombre: 'Interno q1.xlsx', motivo: 'no-autorizado' }), expect.objectContaining({ nombre: 'Ventas marzo.xlsx', estado: 'rechazado', motivo: 'lote' })]),
    )
    expect(m.puts).toEqual([])
    expect(m.disparos).toEqual([])
  })

  it('un archivo que no enruta ⇒ 400 no-enruta y no se carga ninguno', async () => {
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas abril.xlsx' }, { nombre: 'Planilla.xlsx' }])
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('no-enruta')
    expect(r.body.archivos?.find((a) => a['nombre'] === 'Planilla.xlsx')).toMatchObject({ estado: 'no-enruta', motivo: 'ninguno' })
    expect(m.puts).toEqual([])
  })

  it('cabeceras: faltante, en mayúsculas, repetida o con `from` distinto ⇒ 400 antes de mirar nada', async () => {
    const sin = await fetch(m.base + '/cargar/servicio', { method: 'POST', headers: { authorization: `Bearer ${m.escritor.token}`, 'content-type': `multipart/form-data; boundary=${B}`, 'x-vergis-acto': acto(STEWARD, nuevoMsgId()) }, body: new Uint8Array(multipart([{ nombre: 'Ventas x.xlsx' }])) })
    expect(sin.status).toBe(400)
    expect((await cargar(m, 'Steward@ejemplo.test', [{ nombre: 'Ventas x.xlsx' }])).status).toBe(400)
    // una sola dirección: ni lista con coma, ni espacios, ni nombre visible
    // (el acto lleva `from` igual a la cabecera: lo único que puede rechazar es la forma de la dirección)
    for (const p of [`${STEWARD},${FINANZAS}`, `${STEWARD}, ${FINANZAS}`, `steward @ejemplo.test`, `steward <${STEWARD}>`]) {
      const r = await cargar(m, p, [{ nombre: 'Ventas x.xlsx' }])
      expect(r.status, JSON.stringify(p)).toBe(400)
      expect(String(r.body.detalle), JSON.stringify(p)).toContain('x-vergis-a-nombre-de')
    }
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas x.xlsx' }], { headers: { 'x-vergis-acto': acto(FINANZAS, nuevoMsgId()) } })).body.error).toBe('cabecera-invalida')
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas x.xlsx' }], { headers: { 'x-vergis-acto': acto(STEWARD, nuevoMsgId(), { reply_to: 'x@y.cl' }) } })).status).toBe(400)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas x.xlsx' }], { headers: { 'x-vergis-acto': acto(STEWARD, 'sin-angulos') } })).status).toBe(400)
    // dos `X-Vergis-A-Nombre-De` por el cable
    const doble = await new Promise<number>((ok, ko) => {
      const req = httpRequest(m.base + '/cargar/servicio', { method: 'POST', headers: { authorization: `Bearer ${m.escritor.token}`, 'content-type': `multipart/form-data; boundary=${B}`, 'x-vergis-a-nombre-de': [STEWARD, FINANZAS], 'x-vergis-acto': acto(STEWARD, nuevoMsgId()) } }, (res) => {
        res.resume()
        ok(res.statusCode ?? 0)
      })
      req.on('error', ko)
      req.end(multipart([{ nombre: 'Ventas x.xlsx' }]))
    })
    expect(doble).toBe(400)
    expect(m.puts).toEqual([])
    // control: la misma request bien formada carga
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas x.xlsx' }])).status).toBe(200)
  })

  it('una cabecera A-Nombre-De con CRLF ⇒ 400 (el validador, con lo que Node no deja mandar por el cable)', () => {
    const req = (persona: string): IncomingMessage =>
      ({ headers: { 'x-vergis-a-nombre-de': persona, 'x-vergis-acto': acto(STEWARD, '<a@b>') }, rawHeaders: ['X-Vergis-A-Nombre-De', persona, 'X-Vergis-Acto', acto(STEWARD, '<a@b>')] }) as unknown as IncomingMessage
    const r = leerCabecerasDelActo(req(`${STEWARD}\r\nx-vergis-a-nombre-de: ${ADMIN}`))
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.detalle).toMatch(/caracteres de control/)
    // control: sin el CRLF, el mismo validador la acepta
    expect(leerCabecerasDelActo(req(STEWARD))).toMatchObject({ ok: true, persona: STEWARD })
  })

  it('en standby ⇒ 409, sin tocar nada; con el control, 200', async () => {
    m.control.activo = false
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas mayo.xlsx' }])
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('standby')
    expect(m.puts).toEqual([])
    m.control.activo = true
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas mayo.xlsx' }])).status).toBe(200)
  })

  it('M1 · el acto es de una persona: el mismo Message-ID presentado a nombre de otra ⇒ 403 remitente-no-declarado, sin mostrar lo cargado', async () => {
    const id = nuevoMsgId()
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas ajeno.xlsx' }], { messageId: id })).status).toBe(200)
    const r = await cargar(m, ADMIN, [{ nombre: 'Ventas ajeno.xlsx' }], { messageId: id })
    expect(r.status).toBe(403)
    expect(r.body).toMatchObject({ motivo: 'remitente-no-declarado', remitente_declarado: false, archivos: [] })
    expect(r.texto).not.toContain('Ventas ajeno.xlsx')
    expect(m.audit.some((e) => e['type'] === 'intake-servicio' && e['resultado'] === 'acto-de-otra-persona')).toBe(true)
    // control: la misma persona con el mismo acto recibe «ya procesado»
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas ajeno.xlsx' }], { messageId: id })).body.estado).toBe('ya-procesado')
  })

  it('m3 · si el registro no responde, 503 y nada cargado; con el registro de vuelta, carga', async () => {
    const espia = vi.spyOn(m.store, 'findUploadBySha').mockRejectedValueOnce(new Error('disco lleno'))
    const id = nuevoMsgId()
    const r = await cargar(m, STEWARD, [{ nombre: 'Ventas caída.xlsx' }], { messageId: id })
    expect(r.status).toBe(503)
    expect(r.body.error).toBe('registro-no-disponible')
    expect(m.puts).toEqual([])
    espia.mockRestore()
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas caída.xlsx' }], { messageId: id })).body.estado).toBe('cargado')
    expect(m.puts.length).toBe(1)
  })

  it('M-1 · un acto mixto (uno nuevo y uno «ya estaba») reintentado no pide otra corrida', async () => {
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas base.xlsx', bytes: 'base' }])).status).toBe(200)
    const id = nuevoMsgId()
    const mixto = [{ nombre: 'Ventas nuevo.xlsx', bytes: 'nuevo' }, { nombre: 'Ventas copia.xlsx', bytes: 'base' }]
    const r1 = await cargar(m, STEWARD, mixto, { messageId: id })
    expect(r1.status).toBe(200)
    expect(r1.body.archivos?.map((a) => a['estado']).sort()).toEqual(['recibido', 'ya-estaba'])
    expect(m.disparos.length).toBe(2)
    const r2 = await cargar(m, STEWARD, mixto, { messageId: id })
    expect(r2.status).toBe(200)
    expect(m.disparos.length).toBe(2)
    expect(m.puts.length).toBe(2)
    // la fila del acto quedó marcada como disparada después de pedir la corrida
    expect((await m.store.findUploadsByActo(id)).map((x) => x.triggered)).toEqual([true])
  })

  it('m-3 · si el almacenamiento falla al dejar el archivo ⇒ 503 almacenamiento-no-disponible (no registro-no-disponible)', async () => {
    const b = await mundo({ fallaPut: () => true })
    try {
      const r = await cargar(b, STEWARD, [{ nombre: 'Ventas sin disco.xlsx' }])
      expect(r.status).toBe(503)
      expect(r.body.error).toBe('almacenamiento-no-disponible')
      expect(b.disparos).toEqual([])
    } finally {
      await b.cerrar()
    }
  })
})

describe('m-2 · los responsables por grupo cargan por correo, igual que en pantalla (groupStore real)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('responsable por `group:` del dominio: sin ser miembro no carga; al ser miembro, carga', async () => {
    const m = await mundo()
    try {
      await m.store.createGroup('tesoreria', 'Tesorería')
      expect((await cargar(m, TESORERO, [{ nombre: 'Precios grupo.xlsx' }])).body.error).toBe('remitente-no-declarado')
      await m.store.addMember('tesoreria', TESORERO, ADMIN)
      const r = await cargar(m, TESORERO, [{ nombre: 'Precios grupo.xlsx' }])
      expect(r.status).toBe(200)
      // el grupo lo hace responsable de finanzas, no de comercial
      expect((await cargar(m, TESORERO, [{ nombre: 'Ventas grupo.xlsx' }])).status).toBe(403)
    } finally {
      await m.cerrar()
    }
  })

  it('steward de todos los dominios por `default-steward-groups`: sin ser miembro no carga; al ser miembro, carga en todos', async () => {
    const m = await mundo({ stewardGroups: ['centro-excelencia'] })
    try {
      await m.store.createGroup('centro-excelencia', 'Centro de Excelencia')
      expect((await cargar(m, CEX, [{ nombre: 'Ventas cex.xlsx' }])).status).toBe(403)
      await m.store.addMember('centro-excelencia', CEX, ADMIN)
      expect((await cargar(m, CEX, [{ nombre: 'Ventas cex.xlsx' }])).status).toBe(200)
      expect((await cargar(m, CEX, [{ nombre: 'Precios cex.xlsx' }])).status).toBe(200)
    } finally {
      await m.cerrar()
    }
  })
})
})

describe('M3 · un acto a medias se completa', () => {
  afterEach(() => vi.restoreAllMocks())

  it('el almacenamiento cae en el segundo adjunto ⇒ 503; el reintento del MISMO acto carga solo el que faltó y dispara una vez', async () => {
    let caer = true
    const m = await mundo({ fallaPut: (_n, filename) => caer && filename === 'Ventas B.xlsx' })
    try {
      const id = nuevoMsgId()
      const r1 = await cargar(m, STEWARD, [{ nombre: 'Ventas A.xlsx' }, { nombre: 'Ventas B.xlsx' }], { messageId: id })
      expect(r1.status).toBe(503)
      expect(r1.body.error).toBe('almacenamiento-no-disponible')
      expect(m.puts).toEqual([{ slot: 'ventas', filename: 'Ventas A.xlsx' }])
      expect(m.disparos).toEqual([])
      caer = false
      const r2 = await cargar(m, STEWARD, [{ nombre: 'Ventas A.xlsx' }, { nombre: 'Ventas B.xlsx' }], { messageId: id })
      expect(r2.status).toBe(200)
      expect(r2.body.estado).toBe('cargado')
      expect(m.puts).toEqual([{ slot: 'ventas', filename: 'Ventas A.xlsx' }, { slot: 'ventas', filename: 'Ventas B.xlsx' }])
      expect(m.disparos).toEqual(['P_VENTAS'])
      expect((await m.store.findUploadsByActo(id)).map((x) => x.filename).sort()).toEqual(['Ventas A.xlsx', 'Ventas B.xlsx'])
      // y ahora sí está completo: un tercer intento es «ya procesado», sin otra corrida
      expect((await cargar(m, STEWARD, [{ nombre: 'Ventas A.xlsx' }, { nombre: 'Ventas B.xlsx' }], { messageId: id })).body.estado).toBe('ya-procesado')
      expect(m.disparos).toEqual(['P_VENTAS'])
    } finally {
      await m.cerrar()
    }
  })
})

describe('P1 · la renovación (J-6)', () => {
  let m: Mundo
  beforeEach(async () => {
    m = await mundo()
  })
  afterEach(async () => {
    await m.cerrar()
    vi.restoreAllMocks()
  })

  it('rota: token nuevo de ≤ 24 h y credencial nueva; el token nuevo carga en el request siguiente; queda en el registro', async () => {
    const r = await renovar(m, m.escritor.renovacion!.credencial)
    expect(r.status).toBe(200)
    expect(r.body['identidad']).toBe('servicio:buzon')
    expect(r.body['token']).toMatch(/^vgs_banco_[0-9a-f]{16}_/)
    expect(r.body['renovacion']).toMatch(/^vgs_banco_r[0-9a-f]{16}_/)
    expect(r.body['renovacion']).not.toBe(m.escritor.renovacion!.credencial)
    expect(Date.parse(r.body['vence']!) - Date.now()).toBeLessThanOrEqual(24 * 3_600_000)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas junio.xlsx' }], { token: r.body['token'] })).status).toBe(200)
    const filas = m.log.recientes(50, (e) => e['type'] === 'renovacion-servicio')
    expect(filas[0]).toMatchObject({ id: 'servicio:buzon', tokenId: r.body['token_id'], renovacionUsada: m.escritor.renovacion!.renovacionId, status: 200 })
    expect(JSON.stringify(filas)).not.toContain(r.body['renovacion']!.split('_').slice(3).join('_'))
    // la rotada vuelve a rotar
    expect((await renovar(m, r.body['renovacion']!)).status).toBe(200)
  })

  it('una credencial reusada ⇒ 401, se revocan el token y la credencial de su cadena, y se avisa al operador', async () => {
    const r1 = await renovar(m, m.escritor.renovacion!.credencial)
    expect(r1.status).toBe(200)
    const reuso = await renovar(m, m.escritor.renovacion!.credencial)
    expect(reuso.status).toBe(401)
    expect(reuso.body.motivo).toBe('reusada')
    expect(m.avisos).toHaveLength(1)
    expect(m.avisos[0]!.data).toMatchObject({ identidad: 'servicio:buzon', type: 'servicio-renovacion-reusada' })
    // el token emitido por la renovación ya no carga, ni el original, y la credencial rotada ya no renueva
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas julio.xlsx' }], { token: r1.body['token'] })).status).toBe(401)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas julio.xlsx' }])).status).toBe(401)
    expect((await renovar(m, r1.body['renovacion']!)).body.motivo).toBe('revocada')
    expect(m.puts).toEqual([])
  })

  it('control: sin reuso, el token original y el renovado conviven hasta su vencimiento, sin aviso', async () => {
    const r1 = await renovar(m, m.escritor.renovacion!.credencial)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas agosto.xlsx' }])).status).toBe(200)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas septiembre.xlsx' }], { token: r1.body['token'] })).status).toBe(200)
    expect(m.avisos).toEqual([])
  })

  it('una credencial adulterada ⇒ 401 desconocida, sin revocar nada', async () => {
    const c = m.escritor.renovacion!.credencial
    const r = await renovar(m, c.slice(0, -2) + (c.endsWith('AA') ? 'BB' : 'AA'))
    expect(r.status).toBe(401)
    expect(r.body.motivo).toBe('desconocida')
    expect((await renovar(m, c)).status).toBe(200)
    expect(m.avisos).toEqual([])
  })

  it('M2 · revocar el token desde la Administración corta su cadena: su credencial da 401 revocada', async () => {
    await m.store.revokeServiceToken(m.escritor.tokenId, ADMIN)
    await m.proj.refresh(m.store)
    const r = await renovar(m, m.escritor.renovacion!.credencial)
    expect(r.status).toBe(401)
    expect(r.body.motivo).toBe('revocada')
    // control: el token y la credencial de otra emisión de la misma identidad siguen vivos
    const otro = await m.store.issueServiceToken({ identityId: 'servicio:buzon', by: ADMIN, instancia: 'banco' })
    expect((await renovar(m, otro.renovacion!.credencial)).status).toBe(200)
  })

  it('m-1 · revocar T1 después de rotar ⇒ C2 revocada y T2 revocado (la cadena entera, como el reuso)', async () => {
    const r1 = await renovar(m, m.escritor.renovacion!.credencial)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas t2.xlsx' }], { token: r1.body['token'] })).status).toBe(200)
    await m.store.revokeServiceToken(m.escritor.tokenId, ADMIN)
    await m.proj.refresh(m.store)
    expect((await cargar(m, STEWARD, [{ nombre: 'Ventas t2 bis.xlsx' }], { token: r1.body['token'] })).status).toBe(401)
    expect((await renovar(m, r1.body['renovacion']!)).body.motivo).toBe('revocada')
  })

  it('M2 · la credencial ya rotada de un token revocado tampoco revive', async () => {
    const r1 = await renovar(m, m.escritor.renovacion!.credencial)
    await m.store.revokeServiceToken(r1.body['token_id']!, ADMIN)
    expect((await renovar(m, r1.body['renovacion']!)).body.motivo).toBe('revocada')
  })

  it('m1 · una credencial con forma inválida da 401 aun en standby (el 409 no se le da a cualquiera)', async () => {
    m.control.activo = false
    const r = await fetch(m.base + '/servicio/renovar', { method: 'POST', headers: { authorization: 'Bearer vgs_basura' } })
    expect(r.status).toBe(401)
    const ok = await renovar(m, m.escritor.renovacion!.credencial)
    expect(ok.status).toBe(409)
    expect(JSON.stringify(ok.body)).not.toContain('vergis-anillo-a')
  })

  it('en standby ⇒ 409 y la credencial no se gasta', async () => {
    m.control.activo = false
    expect((await renovar(m, m.escritor.renovacion!.credencial)).status).toBe(409)
    m.control.activo = true
    expect((await renovar(m, m.escritor.renovacion!.credencial)).status).toBe(200)
  })

  it('la renovación cruza anillos: renovada en A, verifica en B después de promote', async () => {
    const b = await mundo({ store: m.store, escritor: m.escritor, lector: m.lector, activo: false })
    try {
      const r = await renovar(m, m.escritor.renovacion!.credencial)
      expect(r.status).toBe(200)
      // B en espera: no renueva ni carga (el borde solo alcanza al activo)
      expect((await renovar(b, r.body['renovacion']!)).status).toBe(409)
      // promote: B toma el control y reproyecta (lo que hace su intervalo de 5 s)
      b.control.activo = true
      m.control.activo = false
      await b.proj.refresh(b.store)
      const c = await cargar(b, STEWARD, [{ nombre: 'Ventas octubre.xlsx' }], { token: r.body['token'] })
      expect(c.status).toBe(200)
      expect(b.puts).toEqual([{ slot: 'ventas', filename: 'Ventas octubre.xlsx' }])
      // y la credencial rotada en A renueva en B
      expect((await renovar(b, r.body['renovacion']!)).status).toBe(200)
    } finally {
      await b.cerrar()
    }
  })
})

describe('la regla única: `tiposQuePuedeCargar` (la usan la pantalla y el correo)', () => {
  const slots = parseIntakeConfig(SLOTS)
  const deps = { domains: DOMINIOS, domainStewardGroups: ['centro-excelencia'], intakeSlots: slots }
  const ids = (q: Parameters<typeof tiposQuePuedeCargar>[1]): string[] => tiposQuePuedeCargar(deps, q).tipos.map((x) => x.id).sort()
  it('admin ⇒ todos; steward de todos los dominios por grupo ⇒ todos; responsable ⇒ los de su dominio; lector ⇒ ninguno', () => {
    expect(ids({ email: ADMIN, isAdmin: true, groups: [] })).toEqual(['interno', 'precios', 'stock', 'ventas'])
    expect(ids({ email: 'cex@ejemplo.test', isAdmin: false, groups: ['centro-excelencia'] })).toEqual(['interno', 'precios', 'stock', 'ventas'])
    expect(ids({ email: STEWARD, isAdmin: false, groups: [] })).toEqual(['interno', 'stock', 'ventas'])
    expect(ids({ email: FINANZAS, isAdmin: false, groups: [] })).toEqual(['precios'])
    expect(ids({ email: LECTOR_PI, isAdmin: false, groups: [] })).toEqual([])
    // control: el mismo lector, puesto como responsable por un grupo que el dominio nombra, sí carga
    const conGrupo = { ...deps, domains: parseDomainsConfig({ domains: [{ id: 'finanzas', label: 'Finanzas', stewards: ['group:tesoreria'] }] }) }
    expect(tiposQuePuedeCargar(conGrupo, { email: LECTOR_PI, isAdmin: false, groups: ['tesoreria'] }).tipos.map((x) => x.id)).toEqual(['precios'])
  })
})
