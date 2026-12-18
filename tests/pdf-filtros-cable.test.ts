// El cable entero del filtro de columna al papel: URL del botón → `navFromUrl` → `parseTableFilters` →
// `runSpec` (print) → Mira → render. Las pruebas de `pdf-filtros-columna` llaman al render directo; esta
// prueba que el filtro sobrevive a `runSpec` y a Mira, y que la posición que numera la pantalla (el
// orden de las `.vtable`) es la misma que cuenta el papel.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runSpec } from '@vergis/cli'
import { parseTableFilters } from '@vergis/capabilities'
import type { Capability } from '@vergis/botler'
import { navFromUrl } from '../server/nav'

const RARO = 'Ñandú & Cía., S.A. = 100% "x" <b>'
const FILAS = [
  { empresa: RARO, monto: 10, n: 1 },
  { empresa: 'Otra', monto: 5, n: 2 },
  { empresa: RARO, monto: 7, n: 3 },
  { empresa: 'Tercera', monto: 100, n: 4 },
]
// Una tabla display (1 fila), una estática y dos interactivas, una de ellas anidada en un grid.
const YAML = `
mira_version: "1.0"
identity: { id: pi-pdf-cable, display_name: "Cable", classification: internal }
piece:
  layout: stack
  elements:
    - table: { title: "Uno", data: data.uno, columns: [{ field: empresa }, { field: monto, total: sum }] }
    - layout: grid
      columns: 2
      elements:
        - table: { title: "Fija", data: data.h, interactive: false, columns: [{ field: empresa }, { field: n }] }
        - table: { title: "Dos", data: data.h, columns: [{ field: empresa }, { field: monto, total: sum }, { field: n }] }
    - table: { title: "Tres", data: data.h, columns: [{ field: empresa }, { field: monto, total: sum }, { field: n }] }
data:
  uno:
    capability: sql-uno
    params: { sql: "SELECT 1" }
    shape: { type: rows, fields: { empresa: string, monto: number } }
  h:
    capability: sql-h
    params: { sql: "SELECT 1" }
    shape: { type: rows, fields: { empresa: string, monto: number, n: number } }
quality: {}
delivery: { render: [{ format: html, target: web }] }
`
const mock = (name: string, rows: Record<string, unknown>[]): Capability => ({ name, async execute() { return { rows } } })

async function render(print: boolean, tableFilters?: unknown): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'vergis-pdf-cable-'))
  writeFileSync(join(dir, 'spec.yaml'), YAML)
  const out = await runSpec({
    specPath: join(dir, 'spec.yaml'),
    baseDir: dir,
    print,
    tableFilters,
    extraCapabilities: [mock('sql-h', FILAS), mock('sql-uno', [{ empresa: 'Sola', monto: 1 }])],
  })
  expect(out.ok).toBe(true)
  return out.html ?? ''
}
/** El href como lo arma `syncPdf` del runtime. */
const href = (reg: unknown) => '/pi/pdf?page=a&flt.x=1&tf=' + encodeURIComponent(JSON.stringify(reg))
const seccion = (html: string, titulo: string) => {
  const i = html.indexOf(`<h3>${titulo}</h3>`)
  return i < 0 ? '' : html.slice(i, html.indexOf('</section>', i))
}
const filtradas = (html: string) => ['Uno', 'Fija', 'Dos', 'Tres'].filter((t) => seccion(html, t).includes('Tabla filtrada'))

describe('PDF · el filtro de columna cruza runSpec y Mira', () => {
  it('la pantalla numera como .vtable solo las interactivas, en orden de documento', async () => {
    const pantalla = await render(false)
    expect([...pantalla.matchAll(/<section class="table vtable"><h3>([^<]*)<\/h3>/g)].map((m) => m[1])).toEqual(['Dos', 'Tres'])
  })

  it('la posición k del papel es la k-ésima .vtable de la pantalla', async () => {
    for (const [k, esperada] of [[0, ['Dos']], [1, ['Tres']], [2, []]] as const) {
      const tf = parseTableFilters(JSON.stringify({ [k]: { globalSearch: 'Otra' } }))
      expect(filtradas(await render(true, tf))).toEqual(esperada)
    }
  })

  it('un valor con & = , % tildes y comillas va y vuelve por la URL y filtra con su total', async () => {
    const tf = parseTableFilters(navFromUrl(href({ 1: { facets: { empresa: [RARO] }, numFilters: {}, dateFilters: {}, colSearch: {}, globalSearch: '' } })).tf)
    const html = await render(true, tf)
    const tres = seccion(html, 'Tres')
    expect(tres).toContain('Tabla filtrada: 2 de 4 filas')
    expect(tres).toMatch(/data-total-field="monto">17</)
    expect(tres).not.toContain('Otra')
    expect(seccion(html, 'Dos')).not.toContain('Tabla filtrada')
    expect(html).not.toContain('<b>')
  })

  it('sin tf, ninguna tabla del papel se filtra (control negativo)', async () => {
    expect(filtradas(await render(true))).toEqual([])
  })
})
