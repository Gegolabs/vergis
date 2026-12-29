/**
 * IDENTIDADES DE SERVICIO (diseño `work/022-acceso-de-agentes`, P1): el store y sus invariantes, la
 * forma del token, la proyección que lo verifica, el resolver de identidad, el registro de accesos y
 * el contador G3. El router y el banco de §6.4 viven en `servicio-banco.test.ts`.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { IncomingMessage } from 'node:http'
import { verifyChainLines } from '@vergis/botler'
import { SqliteGovernanceStore, parseServiceBearer, esBearerDeServicio, SERVICE_BEARER_RE, ServiceIdentityError } from '@vergis/capabilities'
import { ServiceProjection, createServiceAccessLog, createAgentHeaderWatch, cabecerasDeIdentidad } from '../server/service-identity'
import { createIdentity } from '../server/identity'

const ADMIN = 'admin@ejemplo.test'
const OTRO = 'persona@ejemplo.test'
const enDias = (d: number): string => new Date(Date.now() + d * 86_400_000).toISOString()

async function store(): Promise<SqliteGovernanceStore> {
  return SqliteGovernanceStore.open(null, { admins: [ADMIN] })
}

describe('store · los invariantes de §3.1 los hace cumplir el store', () => {
  let s: SqliteGovernanceStore
  beforeEach(async () => {
    s = await store()
  })

  it('alta mínima: lectura, sin PIs, sin superficies, sin claims, con su vencimiento', async () => {
    const i = await s.upsertServiceIdentity({ id: 'servicio:agente-a', patrocinador: ADMIN, vence: enDias(30) }, ADMIN)
    expect(i).toMatchObject({ id: 'servicio:agente-a', modo: 'lectura', pis: [], superficies: [], claims: {}, patrocinador: ADMIN, creadaPor: ADMIN })
  })

  it('C6 · una identidad de servicio no puede ser admin: el alta de admin la rechaza', async () => {
    await expect(s.add('servicio:agente-a', ADMIN)).rejects.toThrow(/no puede ser admin/)
    // control: el mismo alta con un correo sí entra
    await expect(s.add(OTRO, ADMIN)).resolves.toBe(true)
  })

  it('C6 · tampoco por la semilla del arranque', async () => {
    await expect(SqliteGovernanceStore.open(null, { admins: ['servicio:x'] })).rejects.toThrow(ServiceIdentityError)
  })

  it('tampoco un grant de PI: el principal de un grant es un correo o un grupo', async () => {
    await expect(s.setGrant('QW-04', 'user', 'servicio:agente-a', 'owner', ADMIN)).rejects.toThrow(/Correo inválido/)
  })

  it('el patrocinador y quien declara son admins', async () => {
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: OTRO, vence: enDias(5) }, ADMIN)).rejects.toThrow(/no es admin/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5) }, OTRO)).rejects.toThrow(/no es admin/)
  })

  it('la escritura es un modo aparte: una identidad de lectura no admite cargar:<slot>, ni una de escritura sin él', async () => {
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, modo: 'escritura', vence: enDias(1) }, ADMIN)).rejects.toThrow(/escritura/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, superficies: ['cargar:ventas'], vence: enDias(1) }, ADMIN)).rejects.toThrow(/escritura/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, modo: 'borrado', vence: enDias(1) }, ADMIN)).rejects.toThrow(/Modo desconocido/)
  })

  it('vence: obligatorio, futuro y a lo más 90 días', async () => {
    const base = { id: 'servicio:a', patrocinador: ADMIN }
    await expect(s.upsertServiceIdentity({ ...base, vence: '' }, ADMIN)).rejects.toThrow(/fecha/)
    await expect(s.upsertServiceIdentity({ ...base, vence: enDias(-1) }, ADMIN)).rejects.toThrow(/futuro/)
    await expect(s.upsertServiceIdentity({ ...base, vence: enDias(91) }, ADMIN)).rejects.toThrow(/tope/)
    await expect(s.upsertServiceIdentity({ ...base, vence: enDias(89) }, ADMIN)).resolves.toBeTruthy()
  })

  it('superficies de vocabulario cerrado; una mal escrita se rechaza al escribirla', async () => {
    const base = { id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5) }
    await expect(s.upsertServiceIdentity({ ...base, superficies: ['healtz'] }, ADMIN)).rejects.toThrow(/Superficie desconocida/)
    const ok = await s.upsertServiceIdentity({ ...base, superficies: ['healthz', 'contrato', 'novedades', 'estatico:ayuda'] }, ADMIN)
    expect(ok.superficies).toEqual(['healthz', 'contrato', 'novedades', 'estatico:ayuda'])
  })

  it('id con forma servicio:<nombre>; `*` va solo en pis', async () => {
    await expect(s.upsertServiceIdentity({ id: 'agente-a', patrocinador: ADMIN, vence: enDias(5) }, ADMIN)).rejects.toThrow(/Id inválido/)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, pis: ['*', 'QW-04'], vence: enDias(5) }, ADMIN)).rejects.toThrow(/solo/)
  })

  it('revocar es definitivo: una identidad revocada no se redefine', async () => {
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5) }, ADMIN)
    expect(await s.revokeServiceIdentity('servicio:a', ADMIN)).toBe(true)
    expect(await s.revokeServiceIdentity('servicio:a', ADMIN)).toBe(false)
    await expect(s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(5) }, ADMIN)).rejects.toThrow(/revocada/)
  })

  it('emitir: el token completo vuelve UNA vez; el store guarda solo el hash', async () => {
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(10) }, ADMIN)
    const t = await s.issueServiceToken({ identityId: 'servicio:a', by: ADMIN, instancia: 'banco', tarea: 'medir QW-04' })
    expect(t.token).toMatch(/^vgs_banco_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/)
    const secreto = t.token.split('_').slice(3).join('_')
    const [fila] = await s.listServiceTokens('servicio:a')
    expect(fila).toMatchObject({ tokenId: t.tokenId, identityId: 'servicio:a', emitidoPor: ADMIN, tarea: 'medir QW-04' })
    expect(JSON.stringify(fila)).not.toContain(secreto)
  })

  it('un token no vence después que su identidad; acortar la identidad acorta sus tokens', async () => {
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(10) }, ADMIN)
    await expect(s.issueServiceToken({ identityId: 'servicio:a', by: ADMIN, instancia: 'banco', vence: enDias(11) })).rejects.toThrow(/tope/)
    await s.issueServiceToken({ identityId: 'servicio:a', by: ADMIN, instancia: 'banco' })
    const corta = enDias(2)
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: corta }, ADMIN)
    const [t] = await s.listServiceTokens('servicio:a')
    expect(Date.parse(t.vence)).toBeLessThanOrEqual(Date.parse(corta))
  })

  it('las tablas persisten en disco y sobreviven a la reapertura', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'svc-store-'))
    const file = join(dir, 'gov.sqlite')
    const a = await SqliteGovernanceStore.open(file, { admins: [ADMIN] })
    await a.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, vence: enDias(3) }, ADMIN)
    const t = await a.issueServiceToken({ identityId: 'servicio:a', by: ADMIN, instancia: 'banco' })
    const b = await SqliteGovernanceStore.open(file, { admins: [ADMIN] })
    expect((await b.listServiceIdentities()).map((i) => i.id)).toEqual(['servicio:a'])
    expect((await b.listServiceTokens()).map((x) => x.tokenId)).toEqual([t.tokenId])
  })
})

describe('el token · la forma y el patrón del borde', () => {
  const tok = `vgs_banco_0123456789abcdef_${'A'.repeat(20)}_-${'b'.repeat(21)}`
  it('se desarma aunque el secreto lleve `_` (base64url)', () => {
    expect(parseServiceBearer(`Bearer ${tok}`)).toEqual({ instancia: 'banco', tokenId: '0123456789abcdef', secreto: `${'A'.repeat(20)}_-${'b'.repeat(21)}` })
  })
  it('forma incorrecta → null', () => {
    expect(parseServiceBearer('Bearer vgs_basura')).toBeNull()
    expect(parseServiceBearer(`Bearer ${tok}x`)).toBeNull()
    expect(parseServiceBearer(`bearer ${tok}`)).toBeNull()
  })
  it('el patrón es el de Caddy (RE2): `\\s` es [\\t\\n\\f\\r ] y nada más', () => {
    expect(esBearerDeServicio('Bearer vgs_x')).toBe(true)
    expect(esBearerDeServicio('Bearer  vgs_x')).toBe(true)
    expect(esBearerDeServicio('Bearer\tvgs_x')).toBe(true)
    expect(esBearerDeServicio('Bearer\u000bvgs_x')).toBe(false) // \v no es \s en RE2
    expect(esBearerDeServicio('Bearer vgs_x')).toBe(false) // ni el espacio duro
    expect(esBearerDeServicio('bearer vgs_x')).toBe(false) // el matcher de Caddy distingue mayúsculas
    expect(esBearerDeServicio('Bearer x.y.z')).toBe(false)
    expect(SERVICE_BEARER_RE.source).toBe('^Bearer[\\t\\n\\f\\r ]+vgs_')
  })
})

describe('la proyección · verificar es un lookup, y cada rechazo tiene su motivo', () => {
  async function armado() {
    const s = await store()
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, pis: ['QW-04'], claims: { viewer_area: ['norte'] }, vence: enDias(10) }, ADMIN)
    const t = await s.issueServiceToken({ identityId: 'servicio:a', by: ADMIN, instancia: 'banco', tarea: 't1' })
    const p = new ServiceProjection('banco')
    await p.refresh(s)
    return { s, t, p }
  }

  it('válido → el principal con su alcance y sus claims', async () => {
    const { t, p } = await armado()
    const v = p.verify(`Bearer ${t.token}`)
    expect(v).toEqual({ ok: true, principal: { id: 'servicio:a', tokenId: t.tokenId, tarea: 't1', modo: 'lectura', pis: ['QW-04'], superficies: [], claims: { viewer_area: ['norte'] } } })
  })
  it('secreto equivocado y tokenId inexistente dan el MISMO motivo', async () => {
    const { t, p } = await armado()
    const otro = t.token.slice(0, -1) + (t.token.endsWith('A') ? 'B' : 'A')
    expect(p.verify(`Bearer ${otro}`)).toMatchObject({ ok: false, motivo: 'desconocida' })
    expect(p.verify(`Bearer vgs_banco_ffffffffffffffff_${'A'.repeat(43)}`)).toMatchObject({ ok: false, motivo: 'desconocida' })
  })
  it('C4 · revocado → 401 en el request siguiente a reproyectar', async () => {
    const { s, t, p } = await armado()
    await s.revokeServiceToken(t.tokenId, ADMIN)
    expect(p.verify(`Bearer ${t.token}`).ok).toBe(true) // la proyección vieja todavía no lo sabe…
    await p.refresh(s)
    expect(p.verify(`Bearer ${t.token}`)).toMatchObject({ ok: false, motivo: 'revocada' }) // …y al refrescar, sí
  })
  it('revocar la IDENTIDAD invalida todos sus tokens', async () => {
    const { s, t, p } = await armado()
    await s.revokeServiceIdentity('servicio:a', ADMIN)
    await p.refresh(s)
    expect(p.verify(`Bearer ${t.token}`)).toMatchObject({ ok: false, motivo: 'revocada' })
  })
  it('C5 · vencido → vencida', async () => {
    const { t, p } = await armado()
    expect(p.verify(`Bearer ${t.token}`, Date.now() + 11 * 86_400_000)).toMatchObject({ ok: false, motivo: 'vencida' })
  })
  it('token de otra instancia, capacidad apagada, proyección sin cargar', async () => {
    const { t } = await armado()
    expect(new ServiceProjection('otra').verify(`Bearer ${t.token}`)).toMatchObject({ ok: false, motivo: 'otra-instancia' })
    expect(new ServiceProjection(null).verify(`Bearer ${t.token}`)).toMatchObject({ ok: false, motivo: 'apagada' })
    expect(new ServiceProjection('banco').verify(`Bearer ${t.token}`)).toMatchObject({ ok: false, motivo: 'no-disponible' })
  })
  it('una recarga fallida conserva la proyección vigente', async () => {
    const { t, p } = await armado()
    const r = await p.refresh({ listServiceIdentities: () => Promise.reject(new Error('disco')), listServiceTokens: async () => [] })
    expect(r.ok).toBe(false)
    expect(p.verify(`Bearer ${t.token}`).ok).toBe(true)
    expect(p.state.error).toBe('disco')
  })
})

describe('el resolver de identidad · con Bearer manda el token', () => {
  async function resolver() {
    const s = await store()
    await s.upsertServiceIdentity({ id: 'servicio:a', patrocinador: ADMIN, pis: ['*'], claims: { groups: ['g1'] }, vence: enDias(10) }, ADMIN)
    const t = await s.issueServiceToken({ identityId: 'servicio:a', by: ADMIN, instancia: 'banco' })
    const p = new ServiceProjection('banco')
    await p.refresh(s)
    const dir = { [OTRO]: { viewer_area: 'todo' } }
    return { t, identityFor: createIdentity({ groups: 'x-forwarded-groups' }, dir, { user: 'dev@local', claims: {} }, p).identityFor }
  }

  it('C3 · Bearer válido + x-forwarded-email de un admin + groups: es el servicio, con SUS claims', async () => {
    const { t, identityFor } = await resolver()
    const id = identityFor({ authorization: `Bearer ${t.token}`, 'x-forwarded-email': ADMIN, 'x-forwarded-groups': 'admin' })
    expect(id).toEqual({ agent: 'vergis', user: 'servicio:a', claims: { groups: ['g1'] } })
  })
  it('Bearer inválido → identidad VACÍA: ni cabeceras ni identidad de dev', async () => {
    const { identityFor } = await resolver()
    expect(identityFor({ authorization: 'Bearer vgs_basura', 'x-forwarded-email': OTRO })).toEqual({ agent: 'vergis' })
  })
  it('el espacio servicio: no se alcanza por cabecera', async () => {
    const { identityFor } = await resolver()
    expect(identityFor({ 'x-forwarded-email': 'servicio:a', 'x-forwarded-groups': 'admin' })).toEqual({ agent: 'vergis' })
  })
  it('sin Bearer, todo sigue igual que hoy', async () => {
    const { identityFor } = await resolver()
    expect(identityFor({ 'x-forwarded-email': OTRO })).toEqual({ agent: 'vergis', user: OTRO, claims: { viewer_area: ['todo'] } })
    expect(identityFor({ authorization: 'Bearer x.y.z', 'x-forwarded-email': OTRO }).user).toBe(OTRO)
  })
})

describe('el registro de accesos · encadenado, uno por anillo, retoma la cadena', () => {
  it('la cadena verifica con verifyChainLines, también después de reabrir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'svc-log-'))
    const path = join(dir, 'servicio-accesos.azul.log')
    const a = createServiceAccessLog(path)
    a.record({ type: 'rechazo-servicio', motivo: 'desconocida', method: 'GET', path: '/', ip: '10.0.0.1', cabeceras: ['x-forwarded-email'] })
    a.record({ type: 'acceso-servicio', id: 'servicio:a', tokenId: 'ab', method: 'GET', path: '/qw-04', status: 200, bytes: 10, ms: 1, ip: '', completa: true })
    const b = createServiceAccessLog(path) // un reinicio del nodo
    b.record({ type: 'cabecera-de-agente', email: 'agente@ejemplo.test', method: 'GET', path: '/', ip: '' })
    const lineas = readFileSync(path, 'utf8').split('\n')
    expect(verifyChainLines(lineas)).toEqual({ ok: true, verificadas: 3 })
    expect(b.recientes(10, (e) => e['id'] === 'servicio:a')).toHaveLength(1)
  })
  it('control: una línea adulterada rompe la cadena', () => {
    const dir = mkdtempSync(join(tmpdir(), 'svc-log-'))
    const path = join(dir, 'x.log')
    const a = createServiceAccessLog(path)
    a.record({ type: 'acceso-servicio', id: 'servicio:a', tokenId: 'ab', method: 'GET', path: '/qw-04', status: 200, bytes: 10, ms: 1, ip: '', completa: true })
    a.record({ type: 'acceso-servicio', id: 'servicio:a', tokenId: 'ab', method: 'GET', path: '/qw-05', status: 200, bytes: 10, ms: 1, ip: '', completa: true })
    writeFileSync(path, readFileSync(path, 'utf8').replace('/qw-04', '/qw-99'))
    expect(verifyChainLines(readFileSync(path, 'utf8').split('\n')).ok).toBe(false)
  })
})

describe('G3 · cabeceras de agente por el gate', () => {
  const req = (h: Record<string, string>): IncomingMessage => ({ url: '/qw-04?x=1', method: 'GET', headers: h, socket: {} }) as unknown as IncomingMessage
  it('cuenta un email de la lista y deja el evento; uno ajeno no cuenta', () => {
    const dir = mkdtempSync(join(tmpdir(), 'svc-g3-'))
    const log = createServiceAccessLog(join(dir, 'g3.log'))
    const w = createAgentHeaderWatch(['Agente@Ejemplo.test'], log)
    expect(w.observe(req({ 'x-forwarded-email': OTRO }))).toBeNull()
    expect(w.estado().conteo).toBe(0)
    expect(w.observe(req({ 'x-forwarded-email': 'agente@ejemplo.test' }))).toBe('agente@ejemplo.test')
    expect(w.estado()).toMatchObject({ vigilados: 1, conteo: 1 })
    expect(log.recientes(5)[0]).toMatchObject({ type: 'cabecera-de-agente', email: 'agente@ejemplo.test', path: '/qw-04' })
  })
  it('las cabeceras de identidad que se registran en un rechazo son NOMBRES', () => {
    expect(cabecerasDeIdentidad({ 'x-forwarded-email': 'a', 'x-forwarded-for': '1', 'x-gate-token': 's', 'x-forwarded-groups': 'g', accept: '*/*' })).toEqual([
      'x-forwarded-email',
      'x-forwarded-groups',
      'x-gate-token',
    ])
  })
})

describe('P5 · /contrato publica el estado de la capacidad y el conteo G3', () => {
  it('la sección `servicio` es la del estado vivo; sin proveedor, null', async () => {
    const { createContractRegistry } = await import('../server/contract')
    const w = createAgentHeaderWatch(['agente@ejemplo.test'], null)
    const p = new ServiceProjection('banco')
    const reg = createContractRegistry({
      engine: 'clickhouse',
      hotReload: false,
      envSource: {},
      servicio: () => ({ activa: true, instancia: 'banco', proyeccion: p.state, registro: '/out/servicio-accesos.azul.log', cabecerasDeAgente: w.estado() }),
    })
    expect(reg.snapshot().servicio).toMatchObject({ activa: true, instancia: 'banco', proyeccion: { cargada: false }, cabecerasDeAgente: { vigilados: 1, conteo: 0 } })
    w.observe({ url: '/', method: 'GET', headers: { 'x-forwarded-email': 'agente@ejemplo.test' }, socket: {} } as unknown as IncomingMessage)
    expect(reg.snapshot().servicio?.cabecerasDeAgente?.conteo).toBe(1)
    expect(JSON.stringify(reg.snapshot().servicio)).not.toContain('agente@ejemplo.test') // conteos, no direcciones
    expect(createContractRegistry({ engine: 'clickhouse', hotReload: false, envSource: {} }).snapshot().servicio).toBeNull()
  })
  it('VERGIS_SERVICE_IDENTITIES y VERGIS_AGENT_EMAILS no son «unknown» en el contrato (se consumen con contract.env)', async () => {
    const src = readFileSync(join(__dirname, '..', 'server', 'serve-rls.ts'), 'utf8')
    expect(src).toContain("contract.env('VERGIS_SERVICE_IDENTITIES')")
    expect(src).toContain("contract.env('VERGIS_AGENT_EMAILS')")
  })
})
