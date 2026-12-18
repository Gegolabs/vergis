// El PDF respeta los filtros de COLUMNA que el usuario tiene aplicados en pantalla.
//
// El estado de filtros de una tabla vive en el navegador; el PDF lo arma el servidor desde la URL del
// botón. El runtime pone el estado en `?tf=` (clave = posición de la tabla interactiva), el servidor lo
// sanea (`parseTableFilters`) y el render en papel lo aplica con `vtApply`, la misma función de pantalla.
import { describe, expect, it } from 'vitest'
import { parseTableFilters, renderHtmlPiece, type ResolvedNode } from '@vergis/capabilities'
import { TABLE_RUNTIME_SOURCE } from '../packages/capabilities/src/table-runtime'
import { navFromUrl } from '../server/nav'
import { pdfFilename } from '../server/pdf'

const FILAS = [
  { id: 1, local: 'Norte', monto: 10, fecha: '2026-01-05', nota: 'alfa' },
  { id: 2, local: 'Sur', monto: -5, fecha: '2026-02-10', nota: 'beta' },
  { id: 3, local: 'Norte', monto: 30, fecha: '2026-03-15', nota: 'gamma' },
  { id: 4, local: 'Este', monto: 0, fecha: '', nota: 'alfa' },
]
const COLS = [
  { field: 'id', label: 'ID' },
  { field: 'local', label: 'Local' },
  { field: 'monto', label: 'Monto', total: 'sum' as const },
  { field: 'fecha', label: 'Fecha' },
  { field: 'nota', label: 'Nota' },
]
const tabla = (title: string, rows = FILAS, extra: Record<string, unknown> = {}): ResolvedNode =>
  ({ type: 'table', title, columnsSpec: COLS, rows, ...extra }) as ResolvedNode

const doc = (...hijos: ResolvedNode[]): ResolvedNode => ({ layout: 'stack', elements: hijos }) as unknown as ResolvedNode

async function papel(piece: ResolvedNode, tf?: unknown): Promise<string> {
  const tableFilters = typeof tf === 'string' ? parseTableFilters(tf) : undefined
  const out = (await renderHtmlPiece.execute({ piece, title: 'X', theme: 'roble', print: true, tableFilters }, { agent: 'test' })) as { html: string }
  return out.html
}
/** Ids (texto numérico de la primera celda) de las filas del n-ésimo tbody. Sin regex sobre el HTML:
 *  split e indexOf, lineales en el largo del documento. */
const ids = (html: string, n = 0): string[] => {
  const tb = html.split('<tbody>')[n + 1]?.split('</tbody>')[0] ?? ''
  const out: string[] = []
  for (const tr of tb.split('<tr').slice(1)) {
    const td = tr.indexOf('<td')
    if (td < 0) continue
    const desde = tr.indexOf('>', td) + 1
    const texto = tr.slice(desde, tr.indexOf('<', desde)).trim()
    if (/^\d+$/.test(texto)) out.push(texto)
  }
  return out
}
const tf = (o: unknown) => JSON.stringify(o)
const vacio = { facets: {}, numFilters: {}, dateFilters: {}, colSearch: {}, globalSearch: '' }

describe('papel · aplica los filtros de columna de la tabla', () => {
  it('sin tf, el PDF trae todas las filas (control negativo: el filtro es lo que las quita)', async () => {
    expect(ids(await papel(tabla('T')))).toEqual(['1', '2', '3', '4'])
  })

  it('faceta de columna: solo las filas con el valor elegido', async () => {
    const h = await papel(tabla('T'), tf({ 0: { ...vacio, facets: { local: ['Norte'] } } }))
    expect(ids(h)).toEqual(['1', '3'])
    expect(h).toContain('Tabla filtrada: 2 de 4 filas')
  })

  it('filtro de número: negativos, y la celda sin dato queda fuera', async () => {
    const h = await papel(tabla('T'), tf({ 0: { ...vacio, numFilters: { monto: { max: 0, maxIncl: false } } } }))
    expect(ids(h)).toEqual(['2'])
  })

  it('filtro de fecha: rango inclusivo, la fecha vacía queda fuera', async () => {
    const h = await papel(tabla('T'), tf({ 0: { ...vacio, dateFilters: { fecha: { min: '2026-02-01', max: '2026-03-15' } } } }))
    expect(ids(h)).toEqual(['2', '3'])
  })

  it('búsqueda por columna y búsqueda global', async () => {
    expect(ids(await papel(tabla('T'), tf({ 0: { ...vacio, colSearch: { nota: 'alf' } } })))).toEqual(['1', '4'])
    expect(ids(await papel(tabla('T'), tf({ 0: { ...vacio, globalSearch: 'gamma' } })))).toEqual(['3'])
  })

  it('el pie de totales suma las filas filtradas, no las del dataset', async () => {
    const h = await papel(tabla('T'), tf({ 0: { ...vacio, facets: { local: ['Norte'] } } }))
    expect(h).toMatch(/data-total-field="monto">40</)
  })

  it('filtros combinados se acumulan (Y)', async () => {
    const h = await papel(tabla('T'), tf({ 0: { ...vacio, facets: { local: ['Norte'] }, colSearch: { nota: 'gam' } } }))
    expect(ids(h)).toEqual(['3'])
  })

  it('un filtro que no deja filas produce una tabla vacía rotulada, no un PDF roto', async () => {
    const h = await papel(tabla('T'), tf({ 0: { ...vacio, facets: { local: ['Oeste'] } } }))
    expect(ids(h)).toEqual([])
    expect(h).toContain('Tabla filtrada: 0 de 4 filas')
  })
})

describe('papel · cada tabla con SU filtro', () => {
  it('el filtro de la tabla 1 no toca a la 0', async () => {
    const p = doc(tabla('A'), tabla('B'))
    const h = await papel(p, tf({ 1: { ...vacio, facets: { local: ['Sur'] } } }))
    expect(ids(h, 0)).toEqual(['1', '2', '3', '4'])
    expect(ids(h, 1)).toEqual(['2'])
  })

  it('una tabla display (1 fila) no ocupa posición: casa con el `.vtable` que numera el runtime', async () => {
    const display = tabla('Resumen', [FILAS[0]!])
    const p = doc(display, tabla('B'))
    const h = await papel(p, tf({ 0: { ...vacio, facets: { local: ['Sur'] } } }))
    expect(ids(h, 1)).toEqual(['2']) // la «0» interactiva es B
    expect(ids(h, 0)).toEqual(['1'])
  })

  it('una tabla estática (`interactive:false`) tampoco ocupa posición', async () => {
    const p = doc(tabla('Fija', FILAS, { interactive: false }), tabla('B'))
    const h = await papel(p, tf({ 0: { ...vacio, facets: { local: ['Este'] } } }))
    expect(ids(h, 0)).toEqual(['1', '2', '3', '4'])
    expect(ids(h, 1)).toEqual(['4'])
  })
})

describe('parseTableFilters · la URL es input no confiable', () => {
  it('basura, vacío y demasiado largo → undefined, sin lanzar', () => {
    for (const raw of [undefined, '', 'no-json', '[]', '"x"', 'null', '{"0":5}', 'x'.repeat(20_000)]) expect(parseTableFilters(raw)).toBeUndefined()
  })
  it('una tabla sin filtro activo no llega al render', () => {
    expect(parseTableFilters(tf({ 0: vacio }))).toBeUndefined()
  })
  it('descarta tipos ajenos y claves que no son posiciones', () => {
    const r = parseTableFilters(tf({ 0: { ...vacio, facets: { a: ['x', 5], b: 'no' }, numFilters: { m: { min: 'z', max: 3 } } }, x: vacio, 9999: vacio }))
    expect(Object.keys(r!)).toEqual(['0'])
    expect(r!['0']!.facets).toEqual({ a: ['x'] })
    expect(r!['0']!.numFilters).toEqual({ m: { min: undefined, max: 3, minIncl: false, maxIncl: false } })
  })
})

describe('el cable de la URL', () => {
  it('navFromUrl entrega `tf` tal cual para que el servidor lo sanee', () => {
    expect(navFromUrl(`/pi/pdf?page=a&tf=${encodeURIComponent('{"0":1}')}`).tf).toBe('{"0":1}')
    expect(navFromUrl('/pi/pdf').tf).toBeUndefined()
  })
  it('un PDF con filtros de columna lo dice en el nombre (`--filtrado`)', () => {
    expect(pdfFilename('Doc', undefined, '2026-12-18', true)).toMatch(/--filtrado\.pdf$/)
  })
})

describe('el runtime del navegador reescribe el href del botón PDF', () => {
  it('el runtime emitido declara syncPdf, escribe `tf` y se llama en cada render', () => {
    expect(TABLE_RUNTIME_SOURCE).toContain('function syncPdf()')
    expect(TABLE_RUNTIME_SOURCE).toContain("'tf='+encodeURIComponent(JSON.stringify(reg))")
    expect(TABLE_RUNTIME_SOURCE).toMatch(/function render\(\)\{\s*rendered = true;\s*syncPdf\(\);/)
  })
  it('el runtime sigue siendo JavaScript válido', () => {
    expect(() => new Function(TABLE_RUNTIME_SOURCE)).not.toThrow()
  })
})
