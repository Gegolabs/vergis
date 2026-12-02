// #82 · «CARGAR ARCHIVOS» SALE DEL CUERPO DEL CATÁLOGO Y VIVE EN EL MENÚ DEL AVATAR, JUNTO A «GESTIÓN»;
// Y LA MARCA DE LA ORGANIZACIÓN SE PUEDE DECLARAR A LA IZQUIERDA (`VERGIS_BRAND` → `organizacion.lado`).
//
// Datos SINTÉTICOS. Controles negativos:
//  - con el `catalog.ts` de 0.53.2, el catálogo dibuja el botón cuando el llamador le pasa `cargar`
//    (así lo llamaba el serving): (1) falla;
//  - con el `ui.ts` de 0.53.2, «Cargar archivos» va bajo «Catálogo de PIs», no junto a «Gestión»: (2) falla;
//  - con el `serve-rls.ts` de 0.53.2, `/reportes`, `/novedades` y la consola calculan el menú solo para
//    admin: (4) falla;
//  - el orden de la barra con `izquierda` no existe en 0.53.2: (6) falla; y (7) fija que `derecha` u
//    omitido es byte a byte la barra de 0.53.2 (hashes tomados de `v0.53.2:packages/capabilities/src/topbar.ts`).
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderTopBar, TOPBAR_CSS, type DomainDecl, type TopbarView } from '@vergis/capabilities'
import { indexHtml } from '../server/catalog'
import { avatarMenu } from '../server/ui'
import { gestionMenuScope } from '../server/menu-scope'
import { parseBrandConfig, resolveBrand } from '../server/brand-config'
import { loadSlice, RELOADABLE_SLICES } from '../server/instance-config'

const SERVE = readFileSync(join(resolve(__dirname, '..'), 'server/serve-rls.ts'), 'utf8')

// ── Gobierno sintético: un admin, un gestor del dominio «ventas» (que tiene un tipo de archivo), un
//    gestor de «finanzas» (sin tipos de archivo) y un usuario sin dominio. ──────────────────────────
const ADMIN = 'admin@ejemplo.test'
const GESTOR = 'gestor.ventas@ejemplo.test'
const GESTOR_SIN_CARGAS = 'gestor.finanzas@ejemplo.test'
const USUARIO = 'usuario@ejemplo.test'
const gov = {
  isAdmin: async (e: string) => e === ADMIN,
  groupsOf: async () => [] as string[],
}
const DOMINIOS = [
  { id: 'ventas', label: 'Ventas', stewards: [GESTOR] },
  { id: 'finanzas', label: 'Finanzas', stewards: [GESTOR_SIN_CARGAS] },
] as unknown as DomainDecl[]
const CFG = { domains: DOMINIOS, stewardGroups: [] as string[], intakeSlots: [{ domain: 'ventas' }] }

const menuDe = async (email: string): Promise<string> => avatarMenu({ email, ...(await gestionMenuScope(gov, email, CFG)), signoutRd: '/' })
const ENTRADA = '<a href="/cargar">Cargar archivos</a>'

describe('#82 · «Cargar archivos» en el menú del avatar, no en el cuerpo del catálogo', () => {
  it('(1) el cuerpo del catálogo no lleva el botón, ni para admin ni para el gestor, aunque se le pida', async () => {
    for (const email of [ADMIN, GESTOR]) {
      const avatar = await menuDe(email)
      expect(avatar).toContain(ENTRADA) // la entrada existe, en el menú
      // Un llamador de 0.53.2 le pasaba `cargar: true`: el catálogo ya no tiene dónde dibujarlo.
      const html = indexHtml([{ code: 'PI-01', slug: 'pi-01', name: 'Cartera' }], 'Catálogo', { avatar, cargar: true } as never)
      const cuerpo = html.slice(html.indexOf('</header>'))
      expect(cuerpo).not.toContain('/cargar')
      expect(html).not.toContain('class="cargar"')
      expect(html).not.toContain('class="head"')
      expect(html.match(/href="\/cargar"/g)).toHaveLength(1) // solo la del menú
      expect(html).toContain('</header><ul>')
    }
  })

  it('(2) la entrada va junto a «Gestión» (inmediatamente después), no bajo «Catálogo de PIs»', async () => {
    const m = await menuDe(GESTOR)
    expect(m).toContain(`<a href="/admin">Gestión</a>${ENTRADA}`)
    expect(m).not.toContain(`<a href="/?catalogo">Catálogo de PIs</a>${ENTRADA}`)
    const a = await menuDe(ADMIN)
    expect(a).toContain(`<a href="/admin">Gestión</a>${ENTRADA}<a href="/admin/plataforma">Configuración</a>`)
  })

  it('(3) el permiso: admin y gestor de un dominio con tipos de archivo sí; gestor sin tipos y usuario sin dominio no', async () => {
    expect(await gestionMenuScope(gov, ADMIN, CFG)).toEqual({ isAdmin: true, hasDomains: true, hasCargas: true })
    expect(await gestionMenuScope(gov, GESTOR, CFG)).toEqual({ isAdmin: false, hasDomains: true, hasCargas: true })
    expect(await gestionMenuScope(gov, GESTOR_SIN_CARGAS, CFG)).toEqual({ isAdmin: false, hasDomains: true, hasCargas: false })
    expect(await gestionMenuScope(gov, USUARIO, CFG)).toEqual({ isAdmin: false, hasDomains: false, hasCargas: false })
    // Control negativo del render: el usuario sin dominio no ve ni la entrada ni «Gestión».
    const u = await menuDe(USUARIO)
    expect(u).not.toContain('/cargar')
    expect(u).not.toContain('>Gestión</a>')
    // Sin tipos de archivo declarados, ni el admin la ve; sin gobierno, nadie.
    expect((await gestionMenuScope(gov, ADMIN, { ...CFG, intakeSlots: [] })).hasCargas).toBe(false)
    expect(await gestionMenuScope(null, ADMIN, CFG)).toEqual({ isAdmin: false, hasDomains: false, hasCargas: false })
    // El default-steward-group abre todos los dominios, y con ellos la carga (#183).
    const porGrupo = { ...gov, groupsOf: async () => ['gestores'] }
    expect((await gestionMenuScope(porGrupo, USUARIO, { ...CFG, stewardGroups: ['gestores'] })).hasCargas).toBe(true)
  })

  it('(4) todas las superficies del serving arman el menú con la MISMA definición (texto de serve-rls.ts)', () => {
    // `serve-rls.ts` no es importable (top-level await): se ancla a su texto, como miranda-menu-tres-marcos.
    const llamadas = SERVE.match(/\bavatarMenu\(\{/g) ?? []
    expect(llamadas).toHaveLength(1) // una sola llamada, dentro de `avatarDeIdentidad`
    const k = SERVE.indexOf('async function avatarDeIdentidad(')
    expect(SERVE.indexOf('avatarMenu({', k)).toBeLessThan(SERVE.indexOf('const renderIndexPage =', k))
    expect(SERVE).toContain('gestionMenuScope(governance, emailLc, { domains: domainsCfg, stewardGroups, intakeSlots: intakeSlotsCfg })')
    expect(SERVE).not.toContain('hasCargas: isAdmin && intakeSlotsCfg.length > 0') // el cálculo solo-admin de 0.53.2
    expect(SERVE).not.toContain('hasDomains: isAdmin,')
    // catálogo · barra de cada PI · /novedades y /reportes (`avatarFor`) · consola (`avatar`)
    expect(SERVE).toContain('const avatar = await avatarDeIdentidad(emailLc)')
    expect(SERVE).toContain('const avatar = email ? await avatarDeIdentidad(email) : undefined')
    expect(SERVE.match(/avatarFor: \(email\) => avatarDeIdentidad\(email\)/g)).toHaveLength(2)
    expect(SERVE).toContain('avatar: (email) => avatarDeIdentidad(email)')
    // El catálogo ya no recibe `cargar`.
    expect(SERVE).toContain('{ brand: brandVivo, avatar },')
  })
})

// ── La marca de la organización a la izquierda ───────────────────────────────────────────────────

const h = (s: string): string => createHash('sha256').update(s).digest('hex')
const CATALOGO: TopbarView = {
  plataforma: { nombre: 'Plataforma <P>', logo: 'data:image/svg+xml;base64,AAAA' },
  organizacion: { nombre: 'Org & Cía', logo: 'data:image/png;base64,BBBB', url: 'https://org.example/' },
  titulo: 'Productos de Información',
  avatar: '<details class="avm"></details>',
}
const PI: TopbarView = {
  plataforma: { nombre: 'P' },
  organizacion: { nombre: 'O' },
  titulo: 'PI-01 · Cartera',
  tituloHref: '/pi-01',
  vista: 'Resumen',
  bandeja: '<label>B</label>',
  avatar: '<i>A</i>',
  pagePad: 24,
}
// sha256 de la barra y de su hoja de estilo en 0.53.2, con estos mismos casos.
const GOLDEN = {
  catalogo: 'e6f5d40e591749e2cc4cee44b90295d8de9be5813ce7ac279aaf2aa7a1be0427',
  pi: 'fc529480518e2b0f9c7e8289ec2a58bc41b9474572d98dfd520623606cf5acfe',
  css: '38ab50ef8a437d20b963f172a972446b79eb8d29ee5265256473fe8ca5ffe8ac',
}
/** La organización tal como la resuelve el serving desde el YAML, con `lado` declarado o no. */
const conLado = (v: TopbarView, lado?: string): TopbarView => {
  const org = v.organizacion!
  const cfg = parseBrandConfig({ plataforma: { nombre: 'x' }, organizacion: { nombre: org.nombre, ...(org.url ? { url: org.url } : {}), ...(lado !== undefined ? { lado } : {}) } })
  const { brand } = resolveBrand(cfg, null, { nombre: 'x' })
  return { ...v, organizacion: { ...brand.organizacion!, ...(org.logo ? { logo: org.logo } : {}) } }
}

describe('VERGIS_BRAND · organizacion.lado', () => {
  it('(5) el parser: izquierda se guarda; derecha y omitido son la omisión; fuera del vocabulario, error', () => {
    expect(parseBrandConfig({ organizacion: { nombre: 'O', lado: 'izquierda' } })).toEqual({ organizacion: { nombre: 'O', lado: 'izquierda' } })
    expect(parseBrandConfig({ organizacion: { nombre: 'O', lado: 'derecha' } })).toEqual({ organizacion: { nombre: 'O' } })
    expect(parseBrandConfig({ organizacion: { nombre: 'O' } })).toEqual({ organizacion: { nombre: 'O' } })
    for (const malo of ['izq', 'Izquierda', 'centro', 1, true, ['izquierda']])
      expect(() => parseBrandConfig({ organizacion: { nombre: 'O', lado: malo } })).toThrow(/organizacion\.lado/)
    expect(() => parseBrandConfig({ plataforma: { nombre: 'P', lado: 'izquierda' } })).toThrow(/plataforma\.lado/)
  })

  it('(6) con `izquierda` el orden es organización, plataforma, título, vista, bandeja, avatar', () => {
    for (const base of [CATALOGO, PI]) {
      const html = renderTopBar(conLado(base, 'izquierda'))
      const pos = ['vtop-org vtop-org-izq', 'vtop-plat', 'vtop-pi', ...(base.vista ? ['vtop-vista'] : []), ...(base.bandeja ? [base.bandeja] : []), 'vtop-avatar'].map((m) => html.indexOf(m))
      expect(pos.every((p) => p > -1)).toBe(true)
      expect([...pos].sort((a, b) => a - b)).toEqual(pos)
      expect(html.match(/class="vtop-org[ "]/g)).toHaveLength(1) // una sola marca de la organización
      expect(html.endsWith('</div></header>')).toBe(true) // nada a la derecha del avatar
    }
    // Con `derecha`, la organización cierra la barra (la de siempre).
    const der = renderTopBar(conLado(PI, 'derecha'))
    expect(der.indexOf('vtop-org')).toBeGreaterThan(der.indexOf('vtop-avatar'))
    expect(der).not.toContain('vtop-org-izq')
  })

  it('(7) `derecha` y omitido: la barra y su hoja de estilo son byte a byte las de 0.53.2', () => {
    expect(h(TOPBAR_CSS)).toBe(GOLDEN.css) // la regla del teléfono que oculta `.vtop-org` sigue igual
    expect(h(renderTopBar(CATALOGO))).toBe(GOLDEN.catalogo)
    expect(h(renderTopBar(PI))).toBe(GOLDEN.pi)
    for (const lado of [undefined, 'derecha', '']) {
      expect(h(renderTopBar(conLado(CATALOGO, lado)))).toBe(GOLDEN.catalogo)
      expect(h(renderTopBar(conLado(PI, lado)))).toBe(GOLDEN.pi)
    }
    // Control: `izquierda` sí cambia la barra.
    expect(h(renderTopBar(conLado(PI, 'izquierda')))).not.toBe(GOLDEN.pi)
  })

  it('(8) en el teléfono se oculta igual en los dos lados: misma clase `vtop-org` bajo 480 px', () => {
    expect(TOPBAR_CSS).toContain('@media (max-width:480px){.vtop-org{display:none}}')
    expect(renderTopBar(conLado(PI, 'izquierda'))).toMatch(/<span class="vtop-org vtop-org-izq" style="[^"]+" title="O">/)
  })

  it('(9) el catálogo la lleva igual que un PI', () => {
    const html = indexHtml([], 'Catálogo', { brand: { plataforma: { nombre: 'P' }, organizacion: { nombre: 'O', lado: 'izquierda' } } })
    const barra = html.slice(html.indexOf('<header class="vtop"'), html.indexOf('</header>'))
    expect(barra.indexOf('vtop-org vtop-org-izq')).toBeGreaterThan(-1)
    expect(barra.indexOf('vtop-org vtop-org-izq')).toBeLessThan(barra.indexOf('vtop-plat'))
  })

  it('(10) arranque y recarga: un `lado` inválido rompe la carga nombrando ENV y clave; uno válido entra', () => {
    const env = { VERGIS_BRAND: '/brand/brand.yaml' }
    const leer = (y: string) => () => y
    expect(() => loadSlice(env, RELOADABLE_SLICES.brand, leer('organizacion:\n  nombre: O\n  lado: arriba\n'))).toThrow(/VERGIS_BRAND[\s\S]*organizacion\.lado/)
    expect(loadSlice(env, RELOADABLE_SLICES.brand, leer('organizacion:\n  nombre: O\n  lado: izquierda\n'))).toEqual({ organizacion: { nombre: 'O', lado: 'izquierda' } })
    // La recarga es validate-before-swap (`loadSlice` antes de tocar `brandVivo`): el rechazo conserva lo vigente.
    expect(SERVE).toMatch(/const next = loadSlice\(contractEnv, RELOADABLE_SLICES\.brand\)\s+const \{ brand, warnings \} = resolveBrand\(next/)
  })
})
