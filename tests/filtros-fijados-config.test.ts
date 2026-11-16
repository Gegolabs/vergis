// CAP-234 · Filtros fijados en la cabecera — el gobierno (work/021 §7, pruebas h, i y j en `/config`).
//
// Compone las piezas reales: un `SqliteGovernanceStore` en disco, el handler de `/config` y la misma
// clausura de refresco del mapa vivo que publica `serve-rls.ts` (`refreshPinnedFilters`).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Readable } from 'node:stream'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createPiConfig, safeVuelta, type PiConfigHandler } from '../server/pi-config'
import { readOnlyRoleOf, resolvePins } from '../server/pinned-filters'
import { SqliteGovernanceStore, PI_PINNED_FILTERS_MAX, type PiRole } from '@vergis/capabilities'

const SECRET = 'fijados-secret'
const DUENO = 'duena@ejemplo.test'
const COLAB = 'colabora@ejemplo.test'
const VISOR = 'lee@ejemplo.test'
const ADMIN = 'admin@ejemplo.test'

function mockReq(method: string, url: string, user: string, body = ''): IncomingMessage {
  const r = Readable.from([body]) as unknown as IncomingMessage & { url: string; method: string; headers: Record<string, string> }
  r.url = url
  r.method = method
  r.headers = { 'x-test-user': user, 'content-type': 'application/x-www-form-urlencoded' }
  return r
}
function mockRes() {
  return {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: '',
    writeHead(code: number, h?: Record<string, string>) {
      this.statusCode = code
      Object.assign(this.headers, h ?? {})
      return this
    },
    end(chunk?: string) {
      if (chunk) this.body += chunk
    },
  }
}

describe('el store: pi_pinned_filter', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fijados-store-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('guarda en orden, sobrevive a reabrir el archivo y lista por PI', async () => {
    const file = join(dir, 'g.sqlite')
    const g = await SqliteGovernanceStore.open(file)
    await g.setPinnedFilters('PI-X', ['flt:local', 'flt:zona'], DUENO)
    await g.setPinnedFilters('PI-Y', ['flt:region'], DUENO)
    await g.close()
    const g2 = await SqliteGovernanceStore.open(file)
    expect(await g2.getPinnedFilters('PI-X')).toEqual(['flt:local', 'flt:zona'])
    expect(await g2.listPinnedFilters()).toEqual({ 'PI-X': ['flt:local', 'flt:zona'], 'PI-Y': ['flt:region'] })
    await g2.setPinnedFilters('PI-X', [])
    expect(await g2.getPinnedFilters('PI-X')).toEqual([])
    expect(await g2.listPinnedFilters()).toEqual({ 'PI-Y': ['flt:region'] })
    await g2.close()
  })

  it('rechaza sin guardar nada: más del tope, una referencia mal formada, un duplicado', async () => {
    const g = await SqliteGovernanceStore.open(null)
    await g.setPinnedFilters('PI-X', ['flt:a'])
    await expect(g.setPinnedFilters('PI-X', ['flt:a', 'flt:b', 'flt:c'])).rejects.toThrow(`Ya hay ${PI_PINNED_FILTERS_MAX} filtros fijados`)
    await expect(g.setPinnedFilters('PI-X', ['faceta:zona'])).rejects.toThrow('Referencia de filtro inválida')
    await expect(g.setPinnedFilters('PI-X', ['flt:a b'])).rejects.toThrow('Referencia de filtro inválida')
    await expect(g.setPinnedFilters('PI-X', ['flt:b', 'flt:b'])).rejects.toThrow('dos veces')
    expect(await g.getPinnedFilters('PI-X')).toEqual(['flt:a']) // control: la lista quedó como estaba
    await g.close()
  })
})

describe('/config/fijados: quién fija, el tope, la vuelta y los huérfanos', () => {
  let dir: string
  let gov: SqliteGovernanceStore
  let h: PiConfigHandler
  let mapa: Map<string, string[]>
  let audit: Record<string, unknown>[]
  let declarados: { id: string; label: string }[]

  /** La MISMA clausura que `serve-rls.ts` publica en `refreshPinnedFilters`. */
  const refresh = async (): Promise<void> => {
    const rows = await gov.listPinnedFilters()
    mapa.clear()
    for (const [code, refs] of Object.entries(rows)) mapa.set(code, refs)
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'fijados-config-'))
    gov = await SqliteGovernanceStore.open(join(dir, 'g.sqlite'), { admins: [ADMIN] })
    await gov.bootstrapPi('PI-X', DUENO, [])
    await gov.setGrant('PI-X', 'user', COLAB, 'collaborator', DUENO)
    await gov.setGrant('PI-X', 'user', VISOR, 'viewer', DUENO)
    mapa = new Map()
    audit = []
    declarados = [
      { id: 'zona', label: 'Zona' },
      { id: 'local', label: 'Local' },
      { id: 'region', label: 'Región' },
    ]
    h = createPiConfig({
      gov,
      resolve: (slug) => (slug === 'pi-x' ? { code: 'PI-X', name: 'Documento X' } : undefined),
      identityOf: (hd) => ({ user: (hd as Record<string, string>)['x-test-user'] }),
      roleOf: async (code: string, email: string | undefined): Promise<PiRole | null> => ((await gov.isAdmin(email)) ? 'owner' : gov.roleFor(code, email)),
      audit: (e) => audit.push(e as Record<string, unknown>),
      secret: SECRET,
      onPinnedChange: refresh,
      filtersOf: (code) => (code === 'PI-X' ? declarados : []),
    })
  })
  afterEach(async () => {
    await gov.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const go = async (req: IncomingMessage) => {
    const res = mockRes()
    await h.tryHandle(req, res as unknown as ServerResponse)
    return res
  }
  const tok = async (user: string) => (await go(mockReq('GET', '/pi-x/config', user))).body.match(/name="_csrf" value="([0-9a-f]+)"/)![1]
  const post = async (user: string, fields: Record<string, string>, conCsrf = true) => {
    const body = new URLSearchParams({ ...(conCsrf ? { _csrf: await tok(user) } : {}), ...fields }).toString()
    return go(mockReq('POST', '/pi-x/config/fijados', user, body))
  }
  const fijar = (user: string, ref: string, vuelta = '?page=resumen&flt.zona=Z1') => post(user, { accion: 'fijar', ref, vuelta })

  it('h · dueño: 303 a la MISMA vista, guarda, refresca el mapa vivo y deja auditoría', async () => {
    const r = await fijar(DUENO, 'flt:zona')
    expect(r.statusCode).toBe(303)
    expect(r.headers['location']).toBe('/pi-x?page=resumen&flt.zona=Z1')
    expect(await gov.getPinnedFilters('PI-X')).toEqual(['flt:zona'])
    expect(mapa.get('PI-X')).toEqual(['flt:zona']) // el serving lo ve sin desplegar
    expect(audit).toContainEqual(expect.objectContaining({ type: 'pi-config-pin', pi: 'PI-X', accion: 'fijar', before: [], after: ['flt:zona'], by: DUENO }))
    // …y lo quita igual.
    const q = await post(DUENO, { accion: 'quitar', ref: 'flt:zona', vuelta: '?page=resumen' })
    expect(q.statusCode).toBe(303)
    expect(await gov.getPinnedFilters('PI-X')).toEqual([])
    expect(mapa.get('PI-X')).toBeUndefined()
    expect(audit.at(-1)).toEqual(expect.objectContaining({ type: 'pi-config-pin', accion: 'quitar', before: ['flt:zona'], after: [] }))
  })

  it('h · el admin de plataforma fija como dueño (override)', async () => {
    expect((await fijar(ADMIN, 'flt:local')).statusCode).toBe(303)
    expect(await gov.getPinnedFilters('PI-X')).toEqual(['flt:local'])
  })

  for (const [quien, user] of [['colaborador', COLAB], ['visor', VISOR]] as const) {
    it(`h · ${quien}: 403 y no guarda`, async () => {
      const r = await fijar(user, 'flt:zona')
      expect(r.statusCode).toBe(403)
      expect(r.body).toContain('Solo el dueño del PI fija filtros en la cabecera.')
      expect(await gov.getPinnedFilters('PI-X')).toEqual([])
      expect(audit.filter((e) => e['type'] === 'pi-config-pin')).toEqual([])
    })
  }

  it('h · sin CSRF: rechazo y no guarda', async () => {
    const r = await post(DUENO, { accion: 'fijar', ref: 'flt:zona', vuelta: '?' }, false)
    expect(r.statusCode).toBe(403)
    expect(await gov.getPinnedFilters('PI-X')).toEqual([])
  })

  it('i · tercer fijado: 409 con el mensaje, y la lista queda como estaba', async () => {
    await fijar(DUENO, 'flt:zona')
    await fijar(DUENO, 'flt:local')
    const r = await fijar(DUENO, 'flt:region')
    expect(r.statusCode).toBe(409)
    expect(r.body).toContain('Ya hay 2 filtros fijados; quita uno para fijar este.')
    expect(await gov.getPinnedFilters('PI-X')).toEqual(['flt:zona', 'flt:local'])
    // Control negativo: quitando uno, el mismo pedido pasa.
    await post(DUENO, { accion: 'quitar', ref: 'flt:zona', vuelta: '?' })
    expect((await fijar(DUENO, 'flt:region')).statusCode).toBe(303)
    expect(await gov.getPinnedFilters('PI-X')).toEqual(['flt:local', 'flt:region'])
  })

  it('un filtro que la spec vigente no declara no se fija (400), ni una referencia mal formada', async () => {
    const r = await fijar(DUENO, 'flt:inexistente')
    expect(r.statusCode).toBe(400)
    expect(r.body).toContain('no existe en la spec vigente')
    expect((await fijar(DUENO, 'faceta:zona')).statusCode).toBe(400)
    expect((await post(DUENO, { accion: 'otra', ref: 'flt:zona' })).statusCode).toBe(400)
    expect(await gov.getPinnedFilters('PI-X')).toEqual([])
  })

  it('una vuelta que no es una query del propio PI no redirige afuera: vuelve a /config', async () => {
    for (const v of ['https://otro.example/x', '//otro.example', '/otro-pi', '?a=1\r\nSet-Cookie:x', '']) {
      const r = await fijar(DUENO, 'flt:zona', v)
      expect(r.statusCode).toBe(303)
      expect(r.headers['location']).toBe('/pi-x/config')
      await post(DUENO, { accion: 'quitar', ref: 'flt:zona' })
    }
    expect(safeVuelta('?page=a&flt.x=1')).toBe('?page=a&flt.x=1')
    expect(safeVuelta('? x')).toBeNull()
  })

  it('j · /config lista los fijados con su rótulo y nombra al huérfano, que no se borra solo', async () => {
    await fijar(DUENO, 'flt:zona')
    await fijar(DUENO, 'flt:region')
    // La spec retira «region».
    declarados = declarados.filter((d) => d.id !== 'region')
    const page = (await go(mockReq('GET', '/pi-x/config', DUENO))).body
    expect(page).toContain('Filtros fijados en la cabecera')
    expect(page).toContain('Zona <span class="sub"><code>flt:zona</code></span>')
    expect(page).toContain('<code>flt:region</code> <span class="sub">· fijado sin filtro en la spec vigente</span>')
    expect(await gov.getPinnedFilters('PI-X')).toEqual(['flt:zona', 'flt:region'])
    // El dueño lo puede quitar desde ahí; un visor ve la lista sin botones.
    expect(page).toContain('name="ref" value="flt:region"><button class="del">Quitar</button>')
    const visor = (await go(mockReq('GET', '/pi-x/config', VISOR))).body
    expect(visor).toContain('· fijado sin filtro en la spec vigente')
    expect(visor).not.toContain('/pi-x/config/fijados')
  })
})

describe('mirar no es gestionar: un render no escribe en el gobierno del PI', () => {
  // `pinsFor` (serve-rls.ts) decide el alfiler en cada render de un usuario identificado, también con
  // la ACL apagada. Si ese camino creara el gobierno que falta, un PI sin dueño declarado quedaría
  // privado y sin dueño por el solo hecho de que alguien lo abrió, y la semilla posterior ya no aplicaría.
  const PI = 'PI-SIN-GOB'
  const pinsDe = (g: SqliteGovernanceStore, email: string, roleOf = readOnlyRoleOf(g, PI)) =>
    resolvePins({ governed: true, refs: [], email, roleOf, csrfOf: (e) => `csrf:${e}`, action: '/pi-sin-gob/config/fijados' })

  it('PI sin gobierno, usuario identificado: tras el render el gobierno sigue sin existir y no hay alfiler', async () => {
    const g = await SqliteGovernanceStore.open(null)
    expect(await g.getPiGovernance(PI)).toBeNull()
    expect(await pinsDe(g, VISOR)).toBeUndefined()
    expect(await g.getPiGovernance(PI)).toBeNull()
  })

  it('el admin de plataforma ve el alfiler por override, sin que el gobierno nazca', async () => {
    const g = await SqliteGovernanceStore.open(null)
    await g.add(ADMIN)
    expect((await pinsDe(g, ADMIN))?.owner).toEqual({ action: '/pi-sin-gob/config/fijados', csrf: `csrf:${ADMIN}` })
    expect(await g.getPiGovernance(PI)).toBeNull()
  })

  it('con gobierno, el dueño ve el alfiler y el colaborador no (la lectura no pierde el rol)', async () => {
    const g = await SqliteGovernanceStore.open(null)
    await g.bootstrapPi(PI, DUENO)
    expect((await pinsDe(g, DUENO))?.owner).toBeDefined()
    expect(await pinsDe(g, VISOR)).toBeUndefined()
  })

  it('control negativo: un rol que bootstrapea (el de gestión) sí deja el gobierno escrito — el detector lo ve', async () => {
    const g = await SqliteGovernanceStore.open(null)
    const deGestion = async (email: string): Promise<PiRole | null> => {
      if (!(await g.getPiGovernance(PI))) await g.bootstrapPi(PI, '')
      return (await g.isAdmin(email)) ? 'owner' : g.roleFor(PI, email)
    }
    await pinsDe(g, VISOR, deGestion)
    expect(await g.getPiGovernance(PI)).not.toBeNull()
  })

  it('el cableado: `pinsFor` de serve-rls.ts decide con el rol de solo lectura, no con `piManagementRole`', () => {
    const src = readFileSync(join(__dirname, '..', 'server', 'serve-rls.ts'), 'utf8')
    const cuerpo = /async function pinsFor\([\s\S]*?\n\}\n/.exec(src)?.[0] ?? ''
    expect(cuerpo).not.toBe('')
    expect(cuerpo).toContain('readOnlyRoleOf(')
    expect(cuerpo).not.toContain('piManagementRole(')
  })
})
