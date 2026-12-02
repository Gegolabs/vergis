// La SUPERFICIE de reportes y comentarios en un PI servido.
//
// Lo que se defiende acá (diseño §5.4):
//  · la bandeja tiene EXACTAMENTE dos superficies de la capa (CAP-238): «Crear reporte», en el tab Vista
//    junto a las descargas, y el tab Comentarios, con la insignia del hilo en la pestaña;
//  · el PI vivo NO dibuja marcadores por fila ni «Comentar el registro», aunque el spec declare `anchor`
//    (control: el mismo spec sin `anchor` sale igual; `anchor` quedó sin efecto);
//  · ningún control dice «Anotar» en el PI vivo, ni «Imprimir» como acto de la capa;
//  · el reporte, en cambio, se anota: «Anotar el reporte completo» y la selección (lo miden
//    `notas-handler.test.ts` y, en el navegador, `scripts/arnes-reportes-anotar.ts`);
//  · sin contexto de la bandeja, el PI se sirve sin la sección.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { renderHtmlPiece, NOTAS_RUNTIME_SOURCE, renderCsvPiece, type ResolvedNode, type NotasRenderContext } from '@vergis/capabilities'
import { runSpec } from '@vergis/cli'
import { anchorObsoleto, parseSpec, type MiraSpec } from '@vergis/mira'
import type { Capability } from '@vergis/botler'

const NOTAS: NotasRenderContext = {
  crearReporteUrl: '/pi-16/reporte',
  comentariosUrl: '/pi-16/comentarios',
  reportesUrl: '/reportes',
  comentarios: 3,
  csrf: 'tok-123',
  page: 'principal',
}

const render = (params: Record<string, unknown>): Promise<string> =>
  renderHtmlPiece.execute(params, { agent: 'test' }).then((o) => (o as { html: string }).html)

/** Lo que la capa pone en la bandeja, aislado del resto del documento: «Crear reporte» (tab Vista),
 *  la pestaña Comentarios y su panel. */
function seccion(html: string): string {
  const corte = (desde: string, hasta: string): string => {
    const i = html.indexOf(desde)
    if (i < 0) return ''
    const j = html.indexOf(hasta, i + desde.length)
    return html.slice(i, j < 0 ? undefined : j)
  }
  return (
    corte('<div class="tray-copia-op tray-copia-reporte">', '<div class="tray-copia-op tray-copia-descargas">') +
    corte('<label for="vergis-tt-comentarios"', '</label>') +
    corte('<div class="tray-panel tray-panel-comentarios">', '<div class="tray-panel tray-panel-config">')
  )
}

const TABLA: ResolvedNode = {
  type: 'table',
  dataset: 'folios',
  interactive: true,
  columnsSpec: [{ field: 'folio', label: 'Folio' }, { field: 'monto', label: 'Monto' }],
  rows: [{ folio: '762', monto: 100 }, { folio: '763', monto: 200 }],
}

describe('bandeja · reportes y comentarios', () => {
  it('trae EXACTAMENTE «Crear reporte» (tab Vista) y el tab Comentarios, con la insignia del hilo', async () => {
    const html = await render({ piece: TABLA, title: 'Folios', notas: NOTAS })
    const sec = seccion(html)
    const botones = [...sec.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].trim())
    expect(botones).toEqual(['Crear reporte'])
    expect(sec).toContain('title="Crear reporte: congela esta vista tal como se ve, para anotarla"')
    expect(sec).toContain('<label for="vergis-tt-comentarios" class="tray-tablabel tt-comentarios">Comentarios<span class="notas-badge" aria-label="3 comentarios">3</span>')
    expect(sec).toContain('<div class="notas-hilo-pi">')
    // «Crear reporte» vive en el panel Vista, no en Controles.
    const vista = html.slice(html.indexOf('<div class="tray-panel tray-panel-vista">'), html.indexOf('<div class="tray-panel tray-panel-comentarios">'))
    expect(vista).toContain('notas-crear-reporte')
    const controles = html.slice(html.indexOf('<div class="tray-panel tray-panel-controles">'), html.indexOf('<div class="tray-panel tray-panel-vista">'))
    expect(controles).not.toContain('notas-')
  })

  it('ningún control del PI vivo dice «Anotar», «Imprimir» como acto de la capa, ni «nota» a secas', async () => {
    const sec = seccion(await render({ piece: TABLA, title: 'Folios', notas: NOTAS }))
    // «para anotarla» es la ayuda de «Crear reporte» (el reporte se anota); ningún CONTROL dice Anotar.
    expect(sec).not.toMatch(/>\s*Anotar\s*</)
    expect(sec).not.toMatch(/notas-anotar/)
    expect(sec).not.toMatch(/Imprimir/)
    expect(sec).not.toMatch(/\bNotas?\b/)
    // El runtime tampoco ofrece anotar ni comentar un registro.
    expect(NOTAS_RUNTIME_SOURCE).not.toMatch(/notas-anotar|Comentar el registro|vt-nmark|vt-ncomentar|data-nkey/)
    expect(NOTAS_RUNTIME_SOURCE).not.toMatch(/Escribe tu nota|Guardar nota/)
  })

  it('el contexto viaja como JSON, no interpolado en el script (el recorte lo escribe el usuario)', async () => {
    const html = await render({ piece: TABLA, title: 'Folios', notas: { ...NOTAS, page: '</script><script>alert(1)</script>' } })
    expect(html).not.toContain('</script><script>alert(1)')
  })

  it('sin contexto, el PI se sirve sin la sección (y sin su runtime)', async () => {
    const html = await render({ piece: TABLA, title: 'Folios' })
    expect(html).not.toContain('notas-crear-reporte')
    expect(html).not.toContain('id="vergis-tt-comentarios"')
    expect(html).not.toContain('id="vergis-notas"')
  })

  it('el export CSV no lleva comentarios ni reportes: es dato del PI, no la conversación sobre él', async () => {
    const out = (await renderCsvPiece.execute({ piece: TABLA, title: 'Folios', notas: NOTAS }, { agent: 'test' })) as { csv?: string; text?: string }
    const txt = JSON.stringify(out)
    expect(txt).not.toMatch(/comentario|reporte\/|tok-123/)
  })
})

// ── El PI servido por el camino real (compose → render): `anchor` no produce gesto alguno ──────────
const yaml = (anchor: string): string => `
mira_version: "1.0"
identity: { id: pi-sup, display_name: "Folios", classification: internal }
piece:
  table:
    data: data.folios
    interactive: true
    columns: [{ field: folio, label: "Folio" }, { field: monto, label: "Monto" }]
data:
  folios:
    capability: mock-sql
    params: { sql: "SELECT folio, monto FROM dbo.folios" }
${anchor}
quality: {}
delivery: { render: [{ format: html, target: web }] }
`
const ANCHOR = '    anchor: { entity: dbo.folios, key: [folio] }'

const mockSql: Capability = {
  name: 'mock-sql',
  async execute(): Promise<unknown> {
    return { rows: [{ folio: '762', monto: 100 }, { folio: '763', monto: 200 }] }
  },
}

async function servir(spec: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'vergis-sup-'))
  const specPath = join(dir, 'spec.yaml')
  writeFileSync(specPath, spec)
  const out = await runSpec({ specPath, baseDir: dir, extraCapabilities: [mockSql], notas: { render: { ...NOTAS, crearReporteUrl: '/pi-sup/reporte', comentariosUrl: '/pi-sup/comentarios' } } })
  expect(out.ok).toBe(true)
  return out.html ?? ''
}

describe('PI vivo · sin marcadores por fila ni comentario por registro', () => {
  it('un spec CON anchor no emite llaves de fila, ancla en el payload, ni acción por registro', async () => {
    const html = await servir(yaml(ANCHOR))
    expect(html).toContain('762')
    // (El código del runtime de tabla conserva el soporte de `ancla` para los reportes congelados con
    // versiones anteriores; lo que se mide es lo que el PI SIRVE: filas y payload.)
    expect(html).not.toMatch(/<tr[^>]*data-nkey/)
    const payload = /<script type="application\/json" class="vtable-data">([\s\S]*?)<\/script>/.exec(html)
    expect(payload).not.toBeNull()
    expect(JSON.parse(payload![1].replace(/\\u003c/g, '<'))).not.toHaveProperty('ancla')
    expect(html).not.toContain('Comentar el registro')
    expect(html).not.toContain('vt-nmark')
  })

  it('control: el mismo spec SIN anchor sale idéntico en lo que importa (anchor no tiene efecto)', async () => {
    const con = await servir(yaml(ANCHOR))
    const sin = await servir(yaml(''))
    const tabla = (h: string): string => (/<table[\s\S]*?<\/table>/.exec(h) ?? [''])[0]
    expect(tabla(con)).toBe(tabla(sin))
    expect(seccion(con)).toBe(seccion(sin))
  })

  it('el CFG de la bandeja lleva la fecha del dato de la página (contexto de lectura del comentario)', async () => {
    const html = await servir(yaml(''))
    const m = /<script type="application\/json" id="vergis-notas">([\s\S]*?)<\/script>/.exec(html)
    expect(m).not.toBeNull()
    const cfg = JSON.parse(m![1].replace(/\\u003c/g, '<')) as Record<string, unknown>
    expect(cfg).toMatchObject({ crearReporteUrl: '/pi-sup/reporte', comentariosUrl: '/pi-sup/comentarios', reportesUrl: '/reportes' })
    expect(cfg).not.toHaveProperty('notasUrl')
    expect(cfg).not.toHaveProperty('imprimirUrl')
  })
})

describe('anchor · campo obsoleto', () => {
  it('un spec con anchor recibe un aviso por dataset; sin anchor, ninguno', () => {
    const con = parseSpec(yaml(ANCHOR)) as MiraSpec
    const sin = parseSpec(yaml('')) as MiraSpec
    expect(anchorObsoleto(con)).toHaveLength(1)
    expect(anchorObsoleto(con)[0]).toMatch(/data\.folios\.anchor es un campo obsoleto/)
    expect(anchorObsoleto(sin)).toEqual([])
  })

  it('el aviso sale al cargar el spec, una sola vez, y el PI se sirve igual', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const dir = mkdtempSync(join(tmpdir(), 'vergis-sup-'))
      const specPath = join(dir, 'spec.yaml')
      writeFileSync(specPath, yaml(ANCHOR))
      const a = await runSpec({ specPath, baseDir: dir, extraCapabilities: [mockSql] })
      const b = await runSpec({ specPath, baseDir: dir, extraCapabilities: [mockSql] })
      expect(a.ok && b.ok).toBe(true)
      const avisos = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('anchor es un campo obsoleto'))
      expect(avisos).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })
})
