// CAP-238 · La barra superior fija y la bandeja ordenada por intención.
//
// Lo que se defiende acá:
//  · la barra va en TODO camino de render de un PI vivo (dashboard, solo tabla, varias vistas, drill) y
//    en los dos themes, con sus cinco elementos en orden; en papel y sin `topbar` (congelado, vistas
//    previas) no va — control negativo;
//  · los clics: marca de la plataforma → `/?catalogo`; título → la vista de entrada; organización sin
//    URL → sin `href`, con URL → ese `href`; «Inicio» y «Catálogo» salen de la cabecera, «← Volver» queda;
//  · la bandeja: Controles · Vista · Comentarios · Config, en ese orden; «Crear reporte», «PDF» y «CSV»
//    juntos en Vista y ninguno en Controles; el contador en la pestaña; sin notas, ni tab ni reporte;
//  · el router sirve el catálogo de verdad en `/?catalogo` aunque haya un solo PI visible;
//  · el catálogo lleva la misma barra.
// La barra sticky, el ancho de teléfono y el CSV que sigue al selector se miden en un navegador real
// (`scripts/arnes-barra-bandeja.ts`), no acá.
import { describe, expect, it } from 'vitest'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { renderHtmlPiece, CATALOGO_HREF, type ResolvedNode, type NotasRenderContext, type TopbarParams } from '@vergis/capabilities'
import { createRequestHandler, type RouteDeps } from '../server/routes'
import { indexHtml } from '../server/catalog'
import type { Report } from '../server/discovery'

const TOPBAR: TopbarParams = {
  plataforma: { nombre: 'Plataforma', logo: 'data:image/svg+xml;base64,PHN2Zy8+' },
  organizacion: { nombre: 'Organización' },
  inicioUrl: '/pi-16',
  avatar: '<details class="avm"><summary class="av" title="ana@x.com">A</summary><div class="avmenu"><a href="/reportes">Mis reportes</a></div></details>',
}

const NOTAS: NotasRenderContext = {
  crearReporteUrl: '/pi-16/reporte',
  comentariosUrl: '/pi-16/comentarios',
  reportesUrl: '/reportes',
  comentarios: 3,
  csrf: 'tok',
}

const TABLA: ResolvedNode = {
  type: 'table',
  title: 'Facturas',
  interactive: true,
  columnsSpec: [{ field: 'id', label: 'ID' }, { field: 'monto', label: 'Monto' }],
  rows: [{ id: 1, monto: 10 }, { id: 2, monto: 20 }],
}
const DASHBOARD: ResolvedNode = {
  layout: 'grid',
  columns: 2,
  elements: [
    { type: 'kpi', label: 'Total', value: 42 },
    { type: 'kpi', label: 'Abiertos', value: 7 },
  ],
}
const PAGES = { items: [{ id: 'resumen', title: 'Resumen' }, { id: 'proveedor', title: 'Por proveedor' }], active: 'proveedor' }

async function render(params: Record<string, unknown>): Promise<string> {
  const { html } = (await renderHtmlPiece.execute({ title: 'Reporte Facturas', meta: { code: 'PI-16' }, ...params }, { agent: 'test' })) as { html: string }
  return html
}

/** La barra, tal como se emite (o '' si no está). */
const barra = (html: string): string => /<header class="vtop"[\s\S]*?<\/header>/.exec(html)?.[0] ?? ''

/** Posición de cada elemento en la barra, en el orden que exige el diseño. */
function orden(b: string): number[] {
  return ['class="vtop-plat', 'class="vtop-pi"', 'class="vtop-tray"', 'class="vtop-avatar"', 'class="vtop-org"'].map((m) => b.indexOf(m))
}

const CAMINOS: [string, Record<string, unknown>][] = [
  ['dashboard', { piece: DASHBOARD }],
  ['solo tabla', { piece: TABLA }],
  ['varias vistas', { piece: TABLA, pages: PAGES }],
  ['drill profundo', { piece: TABLA, pages: PAGES, back: [{ title: 'Nivel 2', query: 'page=resumen&ctx.a=1' }, { title: 'Nivel 1', query: 'page=resumen' }] }],
]

describe.each(['roble', 'default'])('barra superior · theme %s', (theme) => {
  it.each(CAMINOS)('%s: los cinco elementos presentes y en orden', async (_n, p) => {
    const b = barra(await render({ theme, topbar: TOPBAR, ...p }))
    expect(b).not.toBe('')
    const pos = orden(b)
    expect(pos.every((x) => x >= 0)).toBe(true)
    expect([...pos].sort((x, y) => x - y)).toEqual(pos)
    // El título, siempre `<código> · <nombre>`.
    expect(b).toContain('>PI-16 · Reporte Facturas</a>')
  })

  it('la vista actual se nombra en un PI de varias vistas, y no en uno de una sola', async () => {
    expect(barra(await render({ theme, topbar: TOPBAR, piece: TABLA, pages: PAGES }))).toContain('<span class="vtop-vista" aria-label="Vista actual">› Por proveedor</span>')
    expect(barra(await render({ theme, topbar: TOPBAR, piece: TABLA }))).not.toContain('vtop-vista')
  })

  it('la barra reemplaza la cabecera del theme: sin logo fijo ni título duplicado', async () => {
    const html = await render({ theme, topbar: TOPBAR, piece: TABLA })
    expect(html).not.toContain('<a class="brand"')
    expect(html).not.toMatch(/<h1>Reporte Facturas<\/h1>/)
    // …y su CSS sticky viaja con ella.
    expect(html).toContain('.vtop{position:sticky;top:0;')
  })

  it('la banda de contexto se apila debajo de la barra: su regla viaja con la barra y solo con ella', async () => {
    // La posición real se mide en el navegador (`scripts/arnes-barra-bandeja.ts`, medida 1b); acá solo
    // que la regla y la banda salgan juntas, y que sin barra la banda siga pegándose en `top:0`.
    const seals = [{ key: 'a', label: 'Alcance', value: 'Uno' }]
    const con = await render({ theme, topbar: TOPBAR, piece: TABLA, contextSeals: seals })
    expect(con).toContain('.vtop~.vctxbar{top:50px}')
    expect(con.indexOf('<header class="vtop"')).toBeLessThan(con.indexOf('<div class="vctxbar"'))
    const sin = await render({ theme, piece: TABLA, contextSeals: seals })
    expect(sin).toContain('<div class="vctxbar"')
    expect(sin).not.toContain('.vtop~.vctxbar')
  })

  it('control negativo: en papel y sin `topbar` (congelado, vistas previas) la barra NO va', async () => {
    expect(barra(await render({ theme, topbar: TOPBAR, piece: TABLA, print: true }))).toBe('')
    expect(barra(await render({ theme, piece: TABLA }))).toBe('')
    // Sin barra, la cabecera del theme es la de siempre.
    expect(await render({ theme, piece: TABLA })).toContain('<a class="brand"')
  })
})

describe('barra superior · clics', () => {
  it('marca de la plataforma → el catálogo de verdad (`/?catalogo`)', async () => {
    const b = barra(await render({ topbar: TOPBAR, piece: TABLA }))
    expect(CATALOGO_HREF).toBe('/?catalogo')
    expect(b).toMatch(/<a class="vtop-plat con-logo" href="\/\?catalogo"/)
  })

  it('título → la vista de entrada del PI, sin drill ni parámetros', async () => {
    const b = barra(await render({ topbar: TOPBAR, piece: TABLA, pages: PAGES, carryCtx: { oc: '1' }, fltCarry: { t: ['a'] } }))
    expect(/<a class="vtop-pi" href="([^"]*)"/.exec(b)?.[1]).toBe('/pi-16')
  })

  it('organización sin URL → logo o nombre SIN enlace; con URL → ese href', async () => {
    const sin = barra(await render({ topbar: TOPBAR, piece: TABLA }))
    expect(sin).toContain('<span class="vtop-org" title="Organización">')
    expect(sin).not.toMatch(/<a class="vtop-org"/)
    const con = barra(await render({ topbar: { ...TOPBAR, organizacion: { nombre: 'Organización', url: 'https://intranet.example/' } }, piece: TABLA }))
    expect(con).toMatch(/<a class="vtop-org" href="https:\/\/intranet\.example\/"/)
  })

  it('sin marca de organización declarada, su lugar queda vacío y el resto existe', async () => {
    const b = barra(await render({ topbar: { ...TOPBAR, organizacion: undefined }, piece: TABLA }))
    expect(b).not.toContain('vtop-org')
    expect(b).toContain('class="vtop-pi"')
  })

  it('«Inicio» y «Catálogo» salen de la cabecera; «← Volver» y la ruta de drill quedan', async () => {
    const back = [{ title: 'Nivel 2', query: 'page=resumen&ctx.a=1' }, { title: 'Nivel 1', query: 'page=resumen' }]
    const html = await render({ topbar: TOPBAR, piece: TABLA, pages: PAGES, back })
    expect(html).not.toContain('<a class="vnav-btn vnav-inicio"')
    expect(html).not.toContain('<a class="vnav-btn vnav-catalogo"')
    expect(html).toContain('<a class="vnav-btn vnav-volver"')
    expect(html).toContain('<nav class="vback"')
    // Sin drill, ni siquiera el `<nav>` vacío.
    expect(await render({ topbar: TOPBAR, piece: TABLA })).not.toContain('<nav class="vnav"')
  })

  it('el avatar está en la barra (la identidad con que se muestra el dato, a la vista)', async () => {
    const b = barra(await render({ topbar: TOPBAR, piece: TABLA }))
    expect(b).toContain('<div class="vtop-avatar"><details class="avm">')
    // Sin identidad no hay avatar, pero la barra sigue.
    const sin = barra(await render({ topbar: { ...TOPBAR, avatar: undefined }, piece: TABLA }))
    expect(sin).not.toContain('vtop-avatar')
    expect(sin).toContain('class="vtop-tray"')
  })

  it('la lengüeta de la bandeja vive en la barra: no queda la uña fija del borde', async () => {
    const html = await render({ topbar: TOPBAR, piece: TABLA })
    expect(barra(html)).toContain('<label for="vergis-tray-toggle" class="vtop-tray"')
    expect(html).not.toContain('<label for="vergis-tray-toggle" class="tray-tab"')
    // El contador de filtros activos viaja con ella (lo escribe el runtime por id).
    expect((html.match(/id="vergis-count"/g) ?? []).length).toBe(1)
  })
})

describe('bandeja · ordenada por intención', () => {
  const panel = (html: string, n: string): string => {
    const i = html.indexOf(`<div class="tray-panel tray-panel-${n}">`)
    if (i < 0) return ''
    const j = html.indexOf('<div class="tray-panel ', i + 10)
    return html.slice(i, j < 0 ? html.indexOf('<div class="tray-foot">', i) : j)
  }

  it('cuatro tabs, en ese orden: Controles · Vista · Comentarios · Config, con el contador en Comentarios', async () => {
    const html = await render({ topbar: TOPBAR, piece: TABLA, notas: NOTAS, pdfUrl: '/pi-16/pdf' })
    const tabs = /<div class="tray-tabs">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ''
    const rotulos = [...tabs.matchAll(/<label[^>]*>(.*?)<\/label>/g)].map((m) => m[1].replace(/<span[^>]*>.*?<\/span>/, ''))
    expect(rotulos).toEqual(['Controles', 'Vista', 'Comentarios', 'Config'])
    expect(tabs).toContain('<span class="notas-badge" aria-label="3 comentarios">3</span>')
  })

  it('«Crear reporte», «PDF» y «CSV» juntos en Vista, en «Sacar una copia»; ninguno en Controles', async () => {
    const html = await render({ topbar: TOPBAR, piece: TABLA, notas: NOTAS, pdfUrl: '/pi-16/pdf' })
    const vista = panel(html, 'vista')
    const copia = vista.slice(vista.indexOf('Sacar una copia'))
    expect(copia).toContain('>Crear reporte</button>')
    expect(copia).toMatch(/>PDF<\/a>/)
    expect(copia).toContain('class="tray-csvbtn tray-copia-btn"')
    // Las vistas guardadas, arriba; las copias, abajo.
    expect(vista.indexOf('class="tray-saved"')).toBeLessThan(vista.indexOf('Sacar una copia'))
    const controles = panel(html, 'controles')
    for (const x of ['notas-crear-reporte', 'tray-pdfbtn', 'tray-csvbtn', 'Descargar']) expect(controles).not.toContain(x)
    // Con PDF del servidor no hay «Imprimir»; Config queda solo con apariencia.
    expect(html).not.toContain('class="tray-print')
    expect(panel(html, 'config')).not.toContain('Imprimir')
  })

  it('cada copia dice qué es: el reporte queda en Vergis; PDF y CSV son una descarga del momento', async () => {
    const copia = panel(await render({ topbar: TOPBAR, piece: TABLA, notas: NOTAS, pdfUrl: '/pi-16/pdf' }), 'vista')
    expect(copia).toContain('Queda congelado en Vergis: se anota y se comparte.')
    expect(copia).toContain('Descarga del momento')
  })

  it('sin tabla, no hay CSV; sin PDF del servidor, «Imprimir» es el camino al papel', async () => {
    const html = await render({ topbar: TOPBAR, piece: DASHBOARD, notas: NOTAS })
    const vista = panel(html, 'vista')
    expect(vista).not.toContain('tray-csvbtn')
    expect(vista).toContain('>Imprimir</button>')
    expect(vista).toContain('>Crear reporte</button>')
  })

  it('sin identidad o sin almacén (sin `notas`): ni tab Comentarios ni «Crear reporte»', async () => {
    const html = await render({ topbar: TOPBAR, piece: TABLA, pdfUrl: '/pi-16/pdf' })
    expect(html).not.toContain('id="vergis-tt-comentarios"')
    expect(html).not.toContain('notas-crear-reporte')
    expect(html).not.toContain('id="vergis-notas"')
  })

  it('tab por defecto: Controles si hay qué filtrar; si no, Vista (nunca Config)', async () => {
    expect(await render({ topbar: TOPBAR, piece: TABLA, notas: NOTAS })).toMatch(/id="vergis-tt-controles"[^>]*\schecked/)
    const dash = await render({ topbar: TOPBAR, piece: DASHBOARD, notas: NOTAS })
    expect(dash).toMatch(/id="vergis-tt-vista"[^>]*\schecked/)
    expect(dash).not.toMatch(/id="vergis-tt-(controles|config|comentarios)"[^>]*\schecked/)
    // Las notas ya no cuentan como control: un dashboard con notas sigue sin qué filtrar.
    expect(panel(dash, 'controles')).toContain('Este PI no tiene filtros.')
  })

  it('el hilo del PI vive en su tab y se lee al abrirlo (el runtime se engancha al radio del tab)', async () => {
    const html = await render({ topbar: TOPBAR, piece: TABLA, notas: NOTAS })
    expect(panel(html, 'comentarios')).toContain('<div class="notas-hilo-pi">')
    expect(html).toContain("document.getElementById('vergis-tt-comentarios')")
  })
})

// ─── Router: `/?catalogo` es el catálogo aunque haya un solo PI visible ──────────────────────────

const REPORT: Report = { code: 'PI-16', slug: 'pi-16', name: 'Reporte Facturas', specName: 'x', specPath: '/a.yaml', proto: 'mira', tables: ['t'], databaseRefs: [] }

function deps(over: Partial<RouteDeps> = {}): RouteDeps {
  return {
    engine: 'clickhouse',
    gateSecret: '',
    isReady: () => true,
    getAdmin: () => null,
    getPiConfig: () => null,
    discover: () => [REPORT],
    identityFor: () => ({ agent: 'test', user: 'ana@x.com' }),
    renderReport: async () => '<html>PI</html>',
    indexReports: async (all) => all,
    renderIndexPage: async () => '<html>INDEX</html>',
    canOpenPi: async () => true,
    ...over,
  }
}

async function get(url: string): Promise<string> {
  let body = ''
  let fin!: () => void
  const done = new Promise<void>((r) => (fin = r))
  const res = {
    headersSent: false,
    writeHead: () => undefined,
    end: (b?: string) => {
      body = b ?? ''
      fin()
    },
    destroy: () => fin(),
  } as unknown as ServerResponse
  createRequestHandler(deps())({ url, method: 'GET', headers: {} } as unknown as IncomingMessage, res)
  await done
  return body
}

describe('router · el destino de la marca de la plataforma', () => {
  it('con un solo PI visible, `/` sirve ese PI (como siempre) y `/?catalogo` sirve el catálogo', async () => {
    expect(await get('/')).toBe('<html>PI</html>')
    expect(await get('/?catalogo')).toBe('<html>INDEX</html>')
  })
})

// ─── Catálogo: la misma barra ────────────────────────────────────────────────────────────────────

describe('catálogo · la misma barra superior', () => {
  it('las dos marcas y el avatar, en la barra; la organización sin URL no enlaza', () => {
    const html = indexHtml([{ code: 'PI-16', slug: 'pi-16', name: 'Reporte Facturas' }], 'Productos de Información', {
      brand: { plataforma: TOPBAR.plataforma, organizacion: { nombre: 'Organización' } },
      avatar: TOPBAR.avatar,
    })
    const b = barra(html)
    expect(b).toMatch(/<a class="vtop-plat con-logo" href="\/\?catalogo"/)
    expect(b).toContain('<span class="vtop-pi">Productos de Información</span>')
    expect(b).toContain('<div class="vtop-avatar"><details class="avm">')
    expect(b).toContain('<span class="vtop-org" title="Organización">')
    expect(html).toContain('.vtop{position:sticky;top:0;')
  })

  it('sin marca declarada, la plataforma es el título en texto', () => {
    const b = barra(indexHtml([], 'Productos de Información'))
    expect(b).toContain('<span class="vtop-plat-nombre">Productos de Información</span>')
    expect(b).not.toContain('<img')
  })
})
