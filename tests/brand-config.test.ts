// LA MARCA DE LA INSTANCIA (`VERGIS_BRAND`, CAP-238): las dos marcas de la barra superior.
//
// Qué se prueba: el parser (claves raíz, nombre obligatorio, URL de la organización), la resolución de
// los logos (relativos a la carpeta del archivo, a `data:` URI; uno ilegible cae al nombre con aviso),
// el respaldo sin `VERGIS_BRAND` (`VERGIS_INDEX_TITLE`/`VERGIS_INDEX_LOGO`), y la recarga en caliente:
// declarar la URL de la organización después entra sin reiniciar. Como en `menu-hot-reload.test.ts`,
// `serve-rls.ts` no es importable (top-level await): la recarga se ejerce con las mismas piezas reales
// (`loadSlice`, `RELOADABLE_SLICES`, `resolveBrand`) y el CABLEADO se ancla al texto del módulo.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { renderHtmlPiece } from '@vergis/capabilities'
import { parseBrandConfig, resolveBrand } from '../server/brand-config'
import { loadInstanceConfig, loadSlice, RELOADABLE_SLICES } from '../server/instance-config'
import { checkDeploymentConfig } from '../server/deployment-check'

const SERVE = readFileSync(resolve(__dirname, '..', 'server/serve-rls.ts'), 'utf8')
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'

describe('parseBrandConfig', () => {
  it('las dos marcas, con URL de organización', () => {
    expect(parseBrandConfig({ plataforma: { nombre: 'P', logo: 'p.svg' }, organizacion: { nombre: 'O', url: 'https://o.example/' } })).toEqual({
      plataforma: { nombre: 'P', logo: 'p.svg' },
      organizacion: { nombre: 'O', url: 'https://o.example/' },
    })
  })

  it('`url:` vacío ⇒ sin enlace (no un error)', () => {
    expect(parseBrandConfig({ organizacion: { nombre: 'O', url: null } })).toEqual({ organizacion: { nombre: 'O' } })
    expect(parseBrandConfig({ organizacion: { nombre: 'O', url: '' } })).toEqual({ organizacion: { nombre: 'O' } })
  })

  it.each([
    ['sin ninguna clave raíz', { marca: {} }, /clave raíz/],
    ['documento vacío', null, /clave raíz/],
    ['marca sin nombre', { plataforma: { logo: 'p.svg' } }, /plataforma\.nombre/],
    ['URL que no es http(s) ni ruta del nodo', { organizacion: { nombre: 'O', url: 'javascript:alert(1)' } }, /organizacion\.url/],
    ['la plataforma no declara URL (siempre va al catálogo)', { plataforma: { nombre: 'P', url: '/x' } }, /plataforma\.url/],
  ])('%s → error con la clave', (_n, doc, re) => {
    expect(() => parseBrandConfig(doc)).toThrow(re)
  })
})

describe('resolveBrand', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vergis-brand-'))
  writeFileSync(join(dir, 'p.svg'), SVG)
  const cfgPath = join(dir, 'brand.yaml')

  it('el logo se lee relativo a la carpeta del archivo y viaja como `data:` URI', () => {
    const { brand, warnings } = resolveBrand({ plataforma: { nombre: 'P', logo: 'p.svg' } }, cfgPath, { nombre: 'X' })
    expect(warnings).toEqual([])
    expect(brand.plataforma.logo).toBe(`data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`)
    expect(brand.organizacion).toBeUndefined()
  })

  it('un logo ilegible no tumba nada: la marca cae a su nombre y queda el aviso', () => {
    const { brand, warnings } = resolveBrand({ organizacion: { nombre: 'O', logo: 'no-existe.png' } }, cfgPath, { nombre: 'X' })
    expect(brand.organizacion).toEqual({ nombre: 'O' })
    expect(warnings.join()).toMatch(/organizacion\.logo/)
  })

  it('sin `VERGIS_BRAND`, la plataforma es el respaldo de siempre (título y logo del catálogo)', () => {
    expect(resolveBrand(undefined, null, { nombre: 'Productos de Información', logo: 'data:image/png;base64,AA==' }).brand).toEqual({
      plataforma: { nombre: 'Productos de Información', logo: 'data:image/png;base64,AA==' },
    })
  })
})

describe('recarga en caliente', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vergis-brand-reload-'))
  const path = join(dir, 'brand.yaml')
  const env = { VERGIS_BRAND: path }

  it('`RELOADABLE_SLICES.brand` declara `VERGIS_BRAND` y el boot la carga por la misma tabla', () => {
    writeFileSync(path, 'plataforma:\n  nombre: P\norganizacion:\n  nombre: O\n')
    expect(RELOADABLE_SLICES.brand.env).toBe('VERGIS_BRAND')
    expect(loadInstanceConfig(env).brand).toEqual(loadSlice(env, RELOADABLE_SLICES.brand))
  })

  it('declarar la URL de la organización después se ve en el siguiente render, sin reiniciar', async () => {
    writeFileSync(path, 'plataforma:\n  nombre: P\norganizacion:\n  nombre: O\n  url:\n')
    let vivo = resolveBrand(loadSlice(env, RELOADABLE_SLICES.brand), path, { nombre: 'X' }).brand
    const barra = async (): Promise<string> => {
      const { html } = (await renderHtmlPiece.execute(
        { title: 'T', piece: { type: 'markdown_block', content: 'x' }, topbar: { ...vivo, inicioUrl: '/t' } },
        { agent: 'test' },
      )) as { html: string }
      return /<header class="vtop"[\s\S]*?<\/header>/.exec(html)?.[0] ?? ''
    }
    expect(await barra()).toContain('<span class="vtop-org"')
    // El operador declara la intranet; la recarga del slice reemplaza la marca viva.
    writeFileSync(path, 'plataforma:\n  nombre: P\norganizacion:\n  nombre: O\n  url: https://intranet.example/\n')
    vivo = resolveBrand(loadSlice(env, RELOADABLE_SLICES.brand), path, { nombre: 'X' }).brand
    expect(await barra()).toMatch(/<a class="vtop-org" href="https:\/\/intranet\.example\/"/)
  })

  it('un archivo roto lanza en la recarga (el orquestador conserva lo vigente)', () => {
    writeFileSync(path, 'otra_cosa: 1\n')
    expect(() => loadSlice(env, RELOADABLE_SLICES.brand)).toThrow(/VERGIS_BRAND/)
  })

  it('el CABLEADO real: serve-rls deriva `BRAND_PATH`, lo vigila, lo declara en el watch y recarga la marca viva', () => {
    expect(SERVE).toMatch(/const BRAND_PATH = contract\.env\('VERGIS_BRAND'\)/)
    expect(SERVE).toMatch(/\.\.\.\(BRAND_PATH \? \[BRAND_PATH\] : \[\]\),/)
    expect(SERVE).toMatch(/\.\.\.\(BRAND_PATH \? \['VERGIS_BRAND'\] : \[\]\),/)
    expect(SERVE).toMatch(/loadSlice\(contractEnv, RELOADABLE_SLICES\.brand\)[\s\S]{0,200}brandVivo = brand/)
    // …y la barra de cada PI lee la marca VIVA por request, no una copia del arranque.
    expect(SERVE).toMatch(/return \{ \.\.\.brandVivo, inicioUrl: `\/\$\{report\.slug\}`/)
  })

  it('el CABLEADO de la barra: la página viva del PI la pide, el papel no, y el catálogo usa la misma marca viva', () => {
    // Las pruebas de vista le pasan `topbar` al render a mano: sin esto, quitar la barra del serving
    // dejaba toda la suite en verde con la barra ausente de cada PI servido.
    expect(SERVE).toMatch(/async function renderReport\([\s\S]{0,400}topbar: await topbarFor\(report, headers\),/)
    expect(SERVE).toMatch(/topbar: opts\?\.print \? undefined : opts\?\.topbar,/)
    // El avatar de la barra es el MISMO menú del catálogo (una sola definición).
    expect(SERVE).toMatch(/async function topbarFor\([\s\S]{0,400}await avatarDeIdentidad\(email\)/)
    expect(SERVE).toMatch(/\{ brand: brandVivo, avatar \}/)
<<<<<<< HEAD
=======
    // CAP-239 · La vista de un reporte lleva la misma marca viva y el mismo menú del avatar.
    expect(SERVE).toMatch(/paramsRenderCongelado\(conTheme, \{ \.\.\.opts, marca: brandVivo \}\)/)
    expect(SERVE).toMatch(/avatarFor: async \(email\) => \(await avatarDeIdentidad\(email\.trim\(\)\.toLowerCase\(\)\)\)\.avatar/)
>>>>>>> 017982c (docs(054): capa de notas, CAP-239, CHANGELOG «Sin publicar» con lo que exige al operador; se retira POST /<slug>/imprimir (#75, #76, #77, #79, #80, #82))
  })

  it('el chequeo de despliegue nombra un `VERGIS_BRAND` que apunta a un archivo que no está', () => {
    const f = checkDeploymentConfig({ VERGIS_BRAND: join(dir, 'no-montado.yaml') } as NodeJS.ProcessEnv)
    expect(f.some((x) => x.env === 'VERGIS_BRAND' && x.level === 'error')).toBe(true)
  })
})
