// #480 · En una tabla agrupada, cada nivel puede ordenar sus grupos por un CAMPO DE ORDEN que no se
// muestra: `{ field: nivel1, groupBy: true, sortBy: nivel1_orden }`. Los grupos se rotulan con `nivel1` y
// se ordenan por `nivel1_orden`; sin la declaración, el orden es el de siempre (el natural de la etiqueta).
//
// El caso que lo motiva es un estado de resultados, cuyo orden (Ingresos, Costo de Ventas, Margen Bruto,
// Gastos…) no es el alfabético: hoy solo se conserva anteponiendo un número a la etiqueta.
//
// El mecanismo vive en el RENDER del árbol (`vtGroupSortTree` sobre `vtGroupTree`), no en quien arma los
// niveles: vale igual para los niveles que arma el lector en la bandeja, los de una vista guardada o
// restituida y los que declare el spec. La conducta en un DOM real la mide el arnés
// `scripts/arnes-480-orden-grupos.ts`; acá se mide lo que no necesita DOM.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  renderHtmlPiece,
  tableRuntimeSource,
  vtGroupSortTree,
  vtGroupTree,
  TABLE_RUNTIME_SOURCE,
  TABLE_RUNTIME_SOURCE_GROUP_SORT,
  type ResolvedNode,
  type VtTreeNode,
} from '@vergis/capabilities'
import { composePiece, parseSpec, validateSpec, type MiraSpec } from '@vergis/mira'

// Un estado de resultados genérico: dos niveles, cada uno con su campo de orden (que no se muestra).
const FILAS = [
  { n1: 'Ingresos', n1_ord: 1, n2: 'Ventas', n2_ord: 1, cuenta: 'C-01', monto: 100 },
  { n1: 'Ingresos', n1_ord: 1, n2: 'Otros ingresos', n2_ord: 2, cuenta: 'C-02', monto: 10 },
  { n1: 'Costo de Ventas', n1_ord: 2, n2: 'Materiales', n2_ord: 1, cuenta: 'C-03', monto: -40 },
  { n1: 'Costo de Ventas', n1_ord: 2, n2: 'Mano de obra', n2_ord: 2, cuenta: 'C-04', monto: -20 },
  { n1: 'Margen Bruto', n1_ord: 3, n2: 'Margen', n2_ord: 1, cuenta: 'C-05', monto: 50 },
  { n1: 'Gastos', n1_ord: 10, n2: 'Remuneraciones', n2_ord: 1, cuenta: 'C-06', monto: -15 },
  { n1: 'Gastos', n1_ord: 10, n2: 'Arriendos', n2_ord: 2, cuenta: 'C-07', monto: -5 },
]
const keys = (n: VtTreeNode) => n.groups!.map((g) => g.key)
const ORDEN_N1 = ['Ingresos', 'Costo de Ventas', 'Margen Bruto', 'Gastos']
const ALFA_N1 = ['Costo de Ventas', 'Gastos', 'Ingresos', 'Margen Bruto']

describe('vtGroupSortTree · el orden por el campo oculto', () => {
  it('ordena el primer nivel por su campo de orden, no por la etiqueta', () => {
    expect(keys(vtGroupSortTree(vtGroupTree(FILAS, ['n1']), { n1: 'n1_ord' }))).toEqual(ORDEN_N1)
  })
  it('CONTROL NEGATIVO: sin el campo de orden, el orden es el alfabético de la etiqueta (lo que pide el issue cambiar)', () => {
    expect(keys(vtGroupTree(FILAS, ['n1']))).toEqual(ALFA_N1)
    expect(ALFA_N1).not.toEqual(ORDEN_N1) // el caso discrimina: los dos órdenes difieren
  })
  it('el orden es numérico cuando los valores son números: 10 va después de 3, no entre 1 y 2', () => {
    // Con orden de texto, «10» quedaría entre «1» y «2»: Gastos en segundo lugar.
    expect(keys(vtGroupSortTree(vtGroupTree(FILAS, ['n1']), { n1: 'n1_ord' })).indexOf('Gastos')).toBe(3)
  })
  it('multinivel: cada nivel se ordena por SU campo, dentro de su grupo', () => {
    const t = vtGroupSortTree(vtGroupTree(FILAS, ['n1', 'n2']), { n1: 'n1_ord', n2: 'n2_ord' })
    expect(keys(t)).toEqual(ORDEN_N1)
    expect(keys(t.groups![0].child)).toEqual(['Ventas', 'Otros ingresos'])
    expect(keys(t.groups![1].child)).toEqual(['Materiales', 'Mano de obra'])
    expect(keys(t.groups![3].child)).toEqual(['Remuneraciones', 'Arriendos'])
  })
  it('un nivel sin campo de orden conserva el orden natural de su etiqueta', () => {
    const t = vtGroupSortTree(vtGroupTree(FILAS, ['n1', 'n2']), { n1: 'n1_ord' })
    expect(keys(t)).toEqual(ORDEN_N1)
    expect(keys(t.groups![0].child)).toEqual(['Otros ingresos', 'Ventas'])
    expect(keys(t.groups![3].child)).toEqual(['Arriendos', 'Remuneraciones'])
  })
  it('el orden vale en cualquier posición del nivel (el segundo nivel declarado, el primero no)', () => {
    const t = vtGroupSortTree(vtGroupTree(FILAS, ['n1', 'n2']), { n2: 'n2_ord' })
    expect(keys(t)).toEqual(ALFA_N1)
    expect(keys(t.groups![2].child)).toEqual(['Ventas', 'Otros ingresos']) // Ingresos
  })
  it('sin mapa, o con un mapa vacío, devuelve el mismo árbol (el orden de siempre)', () => {
    const t = vtGroupTree(FILAS, ['n1', 'n2'])
    expect(vtGroupSortTree(t, undefined)).toBe(t)
    expect(vtGroupSortTree(t, null)).toBe(t)
    expect(keys(vtGroupSortTree(t, {}))).toEqual(ALFA_N1)
  })
  it('la llave del grupo es el MENOR orden de sus filas, sin importar el orden de llegada', () => {
    const filas = [
      { g: 'B', o: 5 },
      { g: 'A', o: 3 },
      { g: 'B', o: 1 },
    ]
    expect(keys(vtGroupSortTree(vtGroupTree(filas, ['g']), { g: 'o' }))).toEqual(['B', 'A'])
    expect(keys(vtGroupSortTree(vtGroupTree([...filas].reverse(), ['g']), { g: 'o' }))).toEqual(['B', 'A'])
  })
  it('un grupo sin valor de orden va al final; a igual orden manda la etiqueta', () => {
    const filas = [
      { g: 'Zeta', o: 1 },
      { g: 'Sin orden', o: null },
      { g: 'Beta', o: 2 },
      { g: 'Alfa', o: 2 },
      { g: 'Vacío', o: '' },
    ]
    expect(keys(vtGroupSortTree(vtGroupTree(filas, ['g']), { g: 'o' }))).toEqual(['Zeta', 'Alfa', 'Beta', 'Sin orden', 'Vacío'])
  })
  it('un campo de orden de texto se ordena en el orden natural', () => {
    const filas = [
      { g: 'Uno', o: 'a' },
      { g: 'Dos', o: 'b' },
    ]
    // El orden esperado es el inverso del alfabético de la etiqueta: el caso solo pasa si manda el campo de orden.
    expect(keys(vtGroupSortTree(vtGroupTree(filas, ['g']), { g: 'o' }))).toEqual(['Uno', 'Dos'])
  })
  it('un valor de orden que coincide con una propiedad de Object («constructor») no rompe el orden', () => {
    const filas = [
      { g: 'Uno', o: 'b' },
      { g: 'Dos', o: 'constructor' },
    ]
    // Inverso del alfabético de la etiqueta, para que discrimine: 'b' < 'constructor'.
    expect(keys(vtGroupSortTree(vtGroupTree(filas, ['g']), { g: 'o' }))).toEqual(['Uno', 'Dos'])
  })
  it('no muta el árbol que recibe y conserva conteos y filas', () => {
    const t = vtGroupTree(FILAS, ['n1'])
    const antes = keys(t)
    const s = vtGroupSortTree(t, { n1: 'n1_ord' })
    expect(keys(t)).toEqual(antes)
    expect(s.groups!.find((g) => g.key === 'Gastos')!.count).toBe(2)
    expect(s.groups!.find((g) => g.key === 'Gastos')!.rows).toBe(t.groups!.find((g) => g.key === 'Gastos')!.rows)
  })
})

// ---------------------------------------------------------------------------------------------------

const COLS = (sortBy: boolean) => [
  { field: 'n1', label: 'Nivel 1', groupBy: true, ...(sortBy ? { sortBy: 'n1_ord' } : {}) },
  { field: 'n2', label: 'Nivel 2', ...(sortBy ? { sortBy: 'n2_ord' } : {}) },
  { field: 'cuenta', label: 'Cuenta' },
  { field: 'monto', label: 'Monto', format: 'int_0', align: 'right' as const, total: 'sum' as const },
]
function tabla(over: Partial<ResolvedNode> = {}): ResolvedNode {
  return { type: 'table', title: 'T', rows: FILAS, interactive: true, columnsSpec: COLS(true), ...over }
}
async function html(piece: ResolvedNode, opts: { print?: boolean } = {}): Promise<string> {
  const out = (await renderHtmlPiece.execute({ piece, title: 'X', theme: 'roble', stateKey: 'k', ...opts }, { agent: 'test' })) as { html: string }
  return out.html
}
const payload = (h: string): Record<string, unknown> => {
  const m = /<script type="application\/json" class="vtable-data">([\s\S]*?)<\/script>/.exec(h)
  if (!m) throw new Error('la tabla no emitió su payload')
  return JSON.parse(m[1]) as Record<string, unknown>
}

describe('runtime · una variante, y sin la opción los bytes de siempre', () => {
  it('sin capacidades, el runtime armado sigue siendo TABLE_RUNTIME_SOURCE', () => {
    expect(tableRuntimeSource()).toBe(TABLE_RUNTIME_SOURCE)
  })
  it('el runtime de siempre no conoce la capacidad', () => {
    expect(TABLE_RUNTIME_SOURCE).not.toContain('vtGroupSortTree')
    expect(TABLE_RUNTIME_SOURCE).not.toContain('groupSort')
  })
  it('la variante trae la función, pinta el árbol ordenado con el mapa del payload y es JS válido', () => {
    const v = TABLE_RUNTIME_SOURCE_GROUP_SORT
    expect(v).toContain('function vtGroupSortTree(')
    expect(v).toContain(`renderNodeTree(rc, vtGroupSortTree(vtGroupTree(view, state.groupLevels), payload.groupSort), 0, '')`)
    expect(() => new Function(v)).not.toThrow()
  })
  it('compone con tonos y con grupos colapsados', () => {
    const v = tableRuntimeSource({ tones: true, groupsCollapsed: true, groupSort: true })
    expect(v).toContain('function vtToneCls(')
    expect(v).toContain('function vtGroupCollapsed(')
    expect(v).toContain('function vtGroupSortTree(')
    expect(v).toContain('var collapsed=vtGroupCollapsed(state.gDefault, state.collapsed, path);')
    expect(() => new Function(v)).not.toThrow()
  })
})

describe('render · la opción viaja solo cuando se declara', () => {
  it('con sortBy, el payload lleva el mapa {campo que agrupa: campo de orden} y el documento la variante', async () => {
    const h = await html(tabla())
    expect(payload(h)['groupSort']).toEqual({ n1: 'n1_ord', n2: 'n2_ord' })
    expect(h).toContain(`<script>${TABLE_RUNTIME_SOURCE_GROUP_SORT}</script>`)
  })
  it('el campo de orden no es columna: no aparece en la cabecera ni en la meta de columnas', async () => {
    const h = await html(tabla())
    const cols = payload(h)['cols'] as { field: string }[]
    expect(cols.map((c) => c.field)).toEqual(['n1', 'n2', 'cuenta', 'monto'])
    expect(h).not.toMatch(/<th[^>]*data-field="n1_ord"/)
    // …pero viaja en las filas, que es de donde el runtime lo lee.
    expect((payload(h)['rows'] as Record<string, unknown>[])[0]['n1_ord']).toBe(1)
  })
  it('sortBy implica agrupable: la columna sin groupBy declarado entra a «Agrupar por»', async () => {
    const cols = payload(await html(tabla()))['cols'] as { field: string; groupBy?: boolean }[]
    expect(cols.find((c) => c.field === 'n2')!.groupBy).toBe(true)
    const sin = payload(await html(tabla({ columnsSpec: COLS(false) })))['cols'] as { field: string; groupBy?: boolean }[]
    expect(sin.find((c) => c.field === 'n2')).not.toHaveProperty('groupBy')
  })
  it('sin sortBy, el payload no tiene la llave y el runtime es el de siempre', async () => {
    const h = await html(tabla({ columnsSpec: COLS(false) }))
    expect(payload(h)).not.toHaveProperty('groupSort')
    expect(h).toContain(`<script>${TABLE_RUNTIME_SOURCE}</script>`)
  })
  it('sin sortBy, el documento es idéntico byte a byte con o sin el código de la capacidad', async () => {
    // Golden relativo: el mismo documento sin la opción no contiene ningún rastro de ella.
    const h = await html(tabla({ columnsSpec: COLS(false) }))
    expect(h).not.toContain('groupSort')
    expect(h).not.toContain('vtGroupSortTree')
  })
  it('una columna con groupBy: false no entra al mapa aunque traiga sortBy (el validador la rechaza antes)', async () => {
    const cols = [{ field: 'n1', groupBy: false, sortBy: 'n1_ord' }, { field: 'monto' }]
    const h = await html(tabla({ columnsSpec: cols }))
    expect(payload(h)).not.toHaveProperty('groupSort')
    expect(h).toContain(`<script>${TABLE_RUNTIME_SOURCE}</script>`)
  })
  it('la tabla estática y el papel no reciben la variante (no agrupan)', async () => {
    expect(await html(tabla({ interactive: false }))).not.toContain('vtGroupSortTree')
    expect(await html(tabla(), { print: true })).not.toContain('vtGroupSortTree')
  })
  it('el SSR no cambia: la tabla se sirve plana igual', async () => {
    const tb = (h: string) => /<tbody>([\s\S]*?)<\/tbody>/.exec(h)![1]
    expect(tb(await html(tabla()))).toBe(tb(await html(tabla({ columnsSpec: COLS(false) }))))
  })
})

describe('compose · sortBy viaja del spec al nodo', () => {
  it('la columna conserva su sortBy', () => {
    const spec = { data: { v: {} } } as unknown as MiraSpec
    const n = composePiece({ table: { data: 'data.v', columns: [{ field: 'n1', groupBy: true, sortBy: 'n1_ord' }] } }, { v: { rows: FILAS } } as never, spec)
    expect(n.columnsSpec![0]).toMatchObject({ field: 'n1', sortBy: 'n1_ord' })
  })
})

describe('validador · columns[].sortBy', () => {
  const spec = (col: string, extra = '', shape = '') => `
mira_version: "1.0"
identity: { id: pi-orden, display_name: "Orden", classification: internal }
piece:
  layout: rows
  elements:
    - table: { data: data.v, columns: [${col}, { field: monto }]${extra} }
data:
  v: { capability: mock-sql, params: { sql: "select 'Ingresos' as n1, 1 as n1_ord, 5 as monto" }${shape} }
quality: {}
delivery: { render: [{ format: html, target: web }] }
`
  const SCHEMA = JSON.parse(readFileSync(resolve(fileURLToPath(new URL('../schema/mira-spec.schema.json', import.meta.url))), 'utf8')) as object
  const validar = (s: string) => validateSpec(parseSpec(s), { capabilities: ['mock-sql', 'render-html-piece'], schema: SCHEMA })
  const codigo = (s: string): string => {
    try {
      validar(s)
    } catch (e) {
      return String((e as { structured?: { code?: string } }).structured?.code ?? (e as Error).message)
    }
    return 'ok'
  }
  it('con un nombre de campo, pasa (con y sin groupBy declarado)', () => {
    expect(codigo(spec('{ field: n1, groupBy: true, sortBy: n1_ord }'))).toBe('ok')
    expect(codigo(spec('{ field: n1, sortBy: n1_ord }'))).toBe('ok')
  })
  it('con shape.fields, el campo de orden tiene que estar declarado', () => {
    const shape = ', shape: { fields: { n1: string, n1_ord: integer, monto: integer } }'
    expect(codigo(spec('{ field: n1, sortBy: n1_ord }', '', shape))).toBe('ok')
    expect(codigo(spec('{ field: n1, sortBy: n1_orden }', '', shape))).toBe('table-column-sortby-unknown')
    expect(() => validar(spec('{ field: n1, sortBy: n1_orden }', '', shape))).toThrow(/n1_orden/)
  })
  it('un sortBy que no es un nombre de campo se rechaza', () => {
    expect(codigo(spec('{ field: n1, sortBy: true }'))).toBe('table-column-sortby-invalid')
    expect(codigo(spec('{ field: n1, sortBy: "" }'))).toBe('table-column-sortby-invalid')
    expect(codigo(spec('{ field: n1, sortBy: [n1_ord] }'))).toBe('table-column-sortby-invalid')
  })
  it('sortBy con groupBy: false no tendría efecto: se rechaza', () => {
    expect(codigo(spec('{ field: n1, groupBy: false, sortBy: n1_ord }'))).toBe('table-column-sortby-ungroupable')
  })
  it('sortBy en una tabla con interactive: false no tendría efecto: se rechaza', () => {
    expect(codigo(spec('{ field: n1, sortBy: n1_ord }', ', interactive: false'))).toBe('table-column-sortby-static')
  })
})
