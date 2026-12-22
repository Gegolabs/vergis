// #45 · La tabla declara su jerarquía en el spec: `group.by` (niveles con que abre), `label` (una sola
// columna de rótulos), `open` (hasta qué profundidad abre) y `subtotal` (head | foot). El caso que lo
// motiva es un estado de resultados: abre armado, con cada subtotal sobre (o bajo) su detalle.
//
// La conducta en un navegador (abrir agrupada, ocultar columnas, sangría, clic, fila de cierre, «Limpiar
// todo», vista guardada, ida y vuelta del detalle, composición con `sortBy`) la mide el arnés
// `scripts/arnes-45-jerarquia.ts` en un DOM real, con su control negativo. Acá se mide lo que no necesita
// DOM: validación, composición, el HTML servido, el runtime armado y el golden contra `main`.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  renderHtmlPiece,
  tableRuntimeSource,
  vtGroupCollapsedAt,
  vtGroupHeadCells,
  vtGroupRowCells,
  vtGroupRowsHtml,
  vtDeclLevels,
  TABLE_RUNTIME_SOURCE,
  TABLE_RUNTIME_SOURCE_GROUP_DECL,
  TABLE_RUNTIME_SOURCE_GROUP_SORT,
  type ResolvedNode,
  type TableGroupDecl,
} from '@vergis/capabilities'
import { VERGIS_VERSION_LABEL } from '../packages/capabilities/src/version'
import { groupDeclOf } from '../packages/mira/src/compose'
import { labelHiddenOf } from '../packages/capabilities/src/render-table'
import { composePiece, parseSpec, validateSpec, type MiraSpec } from '@vergis/mira'
import { CASOS, COLS, FILAS, SPEC_YAML } from './fixtures/table-jerarquia-golden'

async function html(piece: ResolvedNode, opts: { print?: boolean } = {}): Promise<string> {
  const out = (await renderHtmlPiece.execute({ piece, title: 'X', theme: 'roble', stateKey: 'k', ...opts }, { agent: 'test' })) as { html: string }
  return out.html
}
const sha = (h: string) => createHash('sha256').update(h.split(VERGIS_VERSION_LABEL).join('Vergis vX')).digest('hex')
const payload = (h: string): Record<string, unknown> => {
  const m = /<script type="application\/json" class="vtable-data">([\s\S]*?)<\/script>/.exec(h)
  if (!m) throw new Error('la tabla no emitió su payload')
  return JSON.parse(m[1]) as Record<string, unknown>
}
const tabla = (groupDecl?: TableGroupDecl, over: Partial<ResolvedNode> = {}): ResolvedNode => ({
  type: 'table',
  title: 'Resultado',
  rows: FILAS,
  interactive: true,
  columnsSpec: COLS,
  ...(groupDecl ? { groupDecl } : {}),
  ...over,
})
const PYL: TableGroupDecl = { by: ['n1', 'n2'], label: 'cuenta', open: 1 }

/**
 * GOLDEN de retrocompatibilidad: el HTML COMPLETO de tablas y de un spec SIN las llaves nuevas, con la
 * etiqueta de versión normalizada, calculado con `main` (38c8a57) ANTES del cambio, bajo vitest. Cubre la
 * tabla con `sortBy`, plana, con `start: collapsed`, con drill y tonos, estática, en papel, y un spec
 * completo (parse → compose → render). Si se rompe por otro cambio legítimo de la tabla, se recalcula con
 * el `main` de ese momento — nunca con la rama.
 * Y por CAP-238 (bandeja por intención): diferenciado el HTML de `main` (0c57173) contra la rama, lo
 * único distinto es la bandeja —tabs Controles · Vista · Config, la sección «Sacar una copia» con el CSV
 * y el «Imprimir», el CSV fuera del kit de Controles y su CSS— más dos comentarios del runtime de tabla
 * que viajan en el documento. La tabla no cambia, y el papel conserva su hash.
 * Y por #78 (regla de papel de las tablas): el papel con tabla lleva la hoja `PAPEL_TABLA_CSS` (flujo en
 * bloque, encabezado repetido, escalones). Verificado: quitando esa hoja del HTML de la rama, el hash es
 * el golden anterior; la tabla angosta queda en el escalón normal y su sección no cambia.
 * Y por #84 (dos escalones más en la regla de papel): la hoja `PAPEL_TABLA_CSS` suma las dos reglas de
 * `vt-papel-ajustada` y `vt-papel-limite`. Verificado: quitando esas dos líneas de la hoja, el papel da el
 * hash anterior; solo cambia el golden de papel.
 * Y por #87 (CSV del navegador con coma decimal): diferenciado el runtime de tabla de `main` (b59109e)
 * contra la rama, lo único distinto es `vtCsvNum` y la línea de `vtCsv` que la usa; la estática y el
 * papel, sin runtime, conservan su hash.
 * Y por el PDF con filtros de columna: lo único distinto en las tablas interactivas es `syncPdf` (reescribe el
 * href del botón PDF con `?tf=`) y su llamada en `render()`; quitando ese bloque del HTML de la rama, el hash es
 * el golden anterior (verificado). Estática y papel, sin runtime, conservan el suyo.
 */
describe('golden · sin las llaves nuevas, el documento es el de main byte a byte', () => {
  const GOLDEN: Record<string, string> = {
    'interactiva-sortBy': '76815134a97d666efdc57948a9cd1dd0e78abc0e6032c7ec85d2b419fec1ac37',
    'interactiva-plana': '16bab7cc8b0458a8bf522c0ac01bc3ea8c0223765ae1371e19f83bad00c1504b',
    'interactiva-collapsed': 'f474ea31890ca2f017f9b8d343ffec5c9f17a4a830187ff52520ba6c44c56beb',
    'interactiva-drill-tones': 'fd23418af852ecb151c4b8c68d96fee503b622e2318bc8408636ea3b2e1921f9',
    estatica: '6f0854bbc31a6ba03c75474a5176edfcd761399550d1c8a6257a53f0686173cf',
    papel: '63cec10c7bf037736b22af185f4bbe019ca33e331eb3a3b80203109d1c9eefbd',
    spec: '9e28aafbdc37d81388d74764499ef89e22dd9b76bd390fa3431bd613484e2ba2',
  }
  it.each(CASOS)('%s', async (n, node, opts) => {
    expect(sha(await html(node, opts))).toBe(GOLDEN[n])
  })
  it('spec completo con start: collapsed, sortBy, totales y drill', async () => {
    const spec = parseSpec(SPEC_YAML) as MiraSpec
    const el = (spec.piece as { elements: Record<string, unknown>[] }).elements[0]
    const node = composePiece(el as never, { eerr: { rows: FILAS } } as never, spec)
    expect(node.groupDecl).toBeUndefined()
    expect(sha(await html(node as ResolvedNode))).toBe(GOLDEN.spec)
  })
  it('control negativo: con group.by el documento SÍ cambia (el golden discrimina)', async () => {
    expect(sha(await html(tabla({ by: ['n1'] })))).not.toBe(GOLDEN['interactiva-sortBy'])
  })
})

describe('runtime · una variante; sin ella, los bytes de siempre', () => {
  it('sin capacidades sigue siendo TABLE_RUNTIME_SOURCE, que no conoce la jerarquía', () => {
    expect(tableRuntimeSource()).toBe(TABLE_RUNTIME_SOURCE)
    expect(TABLE_RUNTIME_SOURCE).not.toContain('groupDecl')
    expect(TABLE_RUNTIME_SOURCE).not.toContain('vtGroupRowCells')
  })
  it('la variante trae sus funciones, lee payload.groupDecl y es JS válido', () => {
    const v = TABLE_RUNTIME_SOURCE_GROUP_DECL
    expect(v).toContain('function vtGroupCollapsedAt(')
    expect(v).toContain('function vtGroupRowCells(')
    expect(v).toContain('payload.groupDecl')
    expect(v).toContain('state.groupLevels=gBy.slice(); resetGroups();') // «Limpiar todo» vuelve a lo declarado
    expect(v).toContain('return vtGroupRowsHtml(rc, g, colLabel(node.field)')
    expect(v).toContain('state.groupLevels = vtDeclLevels(s.groupLevels, gBy, gLabel);')
    // la columna de rótulos no se ofrece en «Agrupar por»
    expect(v).toContain('if(gLabel) groupFields = groupFields.filter(function(c){ return c.field!==gLabel; });')
    // «Colapsar todo» cambia de modelo solo en las tablas que declaran algo; las demás, el de siempre
    expect(v).toContain('if(gd||payload.groupStart){ state.gOpen=0; state.collapsed={}; } else collapseAll();')
    expect(() => new Function(v)).not.toThrow()
  })
  it('compone con el orden de grupos (C-1): el árbol que se pinta pasa por vtGroupSortTree', () => {
    const v = tableRuntimeSource({ groupSort: true, groupDecl: true })
    expect(v).toContain(`renderNodeTree(rc, vtGroupSortTree(vtGroupTree(view, state.groupLevels), payload.groupSort), 0, '')`)
    expect(v).toContain('state.groupLevels = gBy.slice();')
    expect(() => new Function(v)).not.toThrow()
  })
  it('con #451 pedida a la vez, va solo la de #45, que lee groupStart', () => {
    const v = tableRuntimeSource({ groupsCollapsed: true, groupDecl: true, tones: true, groupSort: true })
    expect(v).not.toContain('function vtGroupCollapsed(')
    expect(v).toContain(`payload.groupStart==='collapsed' ? 0 : 1e9`)
    expect(v).toContain('function vtToneCls(')
    expect(() => new Function(v)).not.toThrow()
  })
})

describe('vtGroupCollapsedAt · abre hasta la profundidad n', () => {
  it('los grupos de profundidad < n nacen abiertos y el resto cerrados', () => {
    expect([0, 1, 2].map((d) => vtGroupCollapsedAt(1, {}, 'p', d))).toEqual([false, true, true])
    expect([0, 1, 2].map((d) => vtGroupCollapsedAt(0, {}, 'p', d))).toEqual([true, true, true])
    expect([0, 1, 2].map((d) => vtGroupCollapsedAt(1e9, {}, 'p', d))).toEqual([false, false, false])
  })
  it('una ruta invertida por el lector se invierte respecto de su defecto', () => {
    expect(vtGroupCollapsedAt(1, { p: 1 }, 'p', 0)).toBe(true)
    expect(vtGroupCollapsedAt(1, { p: 1 }, 'p', 1)).toBe(false)
  })
})

describe('vtGroupRowCells · el rótulo en la columna elegida', () => {
  const cols = [
    { field: 'cuenta', label: 'Cuenta' },
    { field: 'codigo', label: 'Código' },
    { field: 'real', format: 'int_0', align: 'right', total: 'sum' as const },
  ]
  const rows = [{ real: 5 }, { real: -2 }]
  it('sin columna elegida es exactamente la cabecera de siempre', () => {
    expect(vtGroupRowCells(cols, rows, 1, 'X', 12, -1)).toBe(vtGroupHeadCells(cols, rows, 1, 'X', 12))
  })
  it('con columna elegida, el rótulo va ahí y el subtotal en su columna', () => {
    const h = vtGroupRowCells(cols, rows, 0, 'X', 30, 1)
    expect(h).toBe('<td></td><td style="padding-left:30px">X</td><td class="align-right vt-gtotal" data-total-field="real">3</td>')
  })
  it('sin filas, las columnas con total quedan vacías (cabecera de un grupo abierto con subtotal: foot)', () => {
    expect(vtGroupRowCells(cols, null, 0, 'X', 12, 0)).toBe('<td style="padding-left:12px">X</td><td></td><td></td>')
    expect(vtGroupRowCells(cols, null, 0, 'X', 12, -1)).toBe('<td style="padding-left:12px">X</td><td></td><td></td>')
  })
})

// Lo que decide la conducta del runtime, medido sin DOM: qué fila lleva el número (`vtGroupRowsHtml`), con
// qué niveles queda una vista guardada (`vtDeclLevels`) y qué columnas nacen ocultas (`labelHiddenOf`).
// El arnés jsdom mide lo mismo en el navegador; estos casos lo llevan a CI.
describe('vtGroupRowsHtml · la cabecera y la fila de cierre de un grupo', () => {
  const rc = [
    { field: 'cuenta', label: 'Cuenta' },
    { field: 'real', format: 'int_0', align: 'right', total: 'sum' as const },
  ]
  const g = { key: 'Margen Bruto', count: 2, rows: [{ real: 1200 }, { real: -780 }] }
  const filas = (h: string) => h.split('</tr>').filter(Boolean)
  it('subtotal: foot y abierto → la cabecera sin número, el detalle y la fila de cierre con el subtotal', () => {
    const h = vtGroupRowsHtml(rc, g, 'Nivel 1', 0, 'p', false, 0, 'cuenta', true, '<tr><td>HOJA</td></tr>')
    const [head, hoja, cierre] = filas(h)
    expect(head).toContain('class="vt-group-head"')
    expect(head).not.toContain('vt-gtotal')
    expect(hoja).toContain('HOJA')
    expect(cierre).toContain('class="vt-group-foot" data-depth="0"')
    expect(cierre).toContain('data-total-field="real">420</td>')
  })
  it('subtotal: foot y cerrado → el número vuelve a la cabecera, sin detalle ni fila de cierre', () => {
    const h = vtGroupRowsHtml(rc, g, 'Nivel 1', 0, 'p', true, 0, 'cuenta', true, '')
    expect(filas(h)).toHaveLength(1)
    expect(h).toContain('data-total-field="real">420</td>')
    expect(h).not.toContain('vt-group-foot')
  })
  it('subtotal: head → el número en la cabecera y sin fila de cierre', () => {
    const h = vtGroupRowsHtml(rc, g, 'Nivel 1', 1, 'p', false, 0, 'cuenta', false, '<tr><td>HOJA</td></tr>')
    expect(filas(h)[0]).toContain('data-total-field="real">420</td>')
    expect(h).not.toContain('vt-group-foot')
  })
  it('con label: solo el valor, en la columna de rótulos, con la sangría de su profundidad', () => {
    const h = vtGroupRowsHtml([{ field: 'codigo' }, ...rc], g, 'Nivel 1', 2, 'p', false, 0, 'cuenta', false, '')
    expect(h).toContain('<td></td><td style="padding-left:48px"><span class="vt-gcaret">▾</span> Margen Bruto</td>')
    expect(h).not.toContain('Nivel 1:')
    expect(h).not.toContain('vt-gcount')
  })
  it('sin label: la cabecera de siempre, «Campo: valor (n)», escapada', () => {
    const h = vtGroupRowsHtml(rc, { ...g, key: 'A<B' }, 'Nivel 1', 0, 'x"y', false, 1, '', false, '')
    expect(h).toBe(
      '<tr class="vt-group-head" data-depth="0" data-path="x&quot;y">' +
        vtGroupHeadCells(rc, g.rows, 1, '<span class="vt-gcaret">▾</span> Nivel 1: A&lt;B <span class="vt-gcount">(2)</span>', 12) +
        '</tr>',
    )
  })
})

describe('vtDeclLevels · los niveles de una vista guardada', () => {
  it('una vista con niveles manda', () => {
    expect(vtDeclLevels(['n2'], ['n1', 'n2'], 'cuenta')).toEqual(['n2'])
  })
  it('una vista sin niveles restaura los declarados (no deja la tabla plana)', () => {
    expect(vtDeclLevels([], ['n1', 'n2'], 'cuenta')).toEqual(['n1', 'n2'])
    expect(vtDeclLevels(undefined, ['n1'], '')).toEqual(['n1'])
  })
  it('la columna de rótulos nunca es nivel', () => {
    expect(vtDeclLevels(['cuenta', 'n1'], ['n1', 'n2'], 'cuenta')).toEqual(['n1'])
    expect(vtDeclLevels(['cuenta'], ['n1', 'n2'], 'cuenta')).toEqual(['n1', 'n2'])
  })
  it('sin jerarquía declarada, una vista sin niveles queda plana, como siempre', () => {
    expect(vtDeclLevels([], [], '')).toEqual([])
  })
})

describe('labelHiddenOf · qué columnas nacen ocultas', () => {
  it('los niveles de by, nunca la columna de rótulos', () => {
    expect([...labelHiddenOf(tabla({ by: ['n1', 'cuenta', 'n2'], label: 'cuenta' }))!]).toEqual(['n1', 'n2'])
  })
  it('sin label o sin by, ninguna', () => {
    expect(labelHiddenOf(tabla({ by: ['n1'] }))).toBeUndefined()
    expect(labelHiddenOf(tabla({ label: 'cuenta' }))).toBeUndefined()
  })
})

describe('render · el HTML servido', () => {
  it('by: el payload lleva groupDecl y el documento la variante (con la de #480, porque hay sortBy)', async () => {
    const h = await html(tabla({ by: ['n1', 'n2'] }))
    expect(payload(h)['groupDecl']).toEqual({ by: ['n1', 'n2'] })
    expect(h).toContain(`<script>${tableRuntimeSource({ groupSort: true, groupDecl: true })}</script>`)
    expect(h).toContain('.vtable tr.vt-group-foot td{')
  })
  it('sin las llaves nuevas, ni payload ni variante ni CSS', async () => {
    const h = await html(tabla())
    expect(payload(h)).not.toHaveProperty('groupDecl')
    expect(h).toContain(`<script>${TABLE_RUNTIME_SOURCE_GROUP_SORT}</script>`)
    expect(h).not.toContain('vt-group-foot')
  })
  it('by sin label: la cabecera, el cuerpo y el pie servidos son los de la tabla sin la opción', async () => {
    const a = await html(tabla({ by: ['n1', 'n2'], open: 0, subtotal: 'foot' }))
    const b = await html(tabla())
    const parte = (h: string, re: RegExp) => re.exec(h)![1]
    for (const re of [/<thead>([\s\S]*?)<\/thead>/, /<tbody>([\s\S]*?)<\/tbody>/, /<tfoot>([\s\S]*?)<\/tfoot>/]) expect(parte(a, re)).toBe(parte(b, re))
  })
  it('label: las columnas de nivel nacen ocultas en la cabecera y no se sirven en el cuerpo', async () => {
    const h = await html(tabla(PYL))
    expect(h).toMatch(/<th[^>]*data-field="n1"[^>]* hidden>/)
    expect(h).toMatch(/<th[^>]*data-field="n2"[^>]* hidden>/)
    expect(h).not.toMatch(/<th[^>]*data-field="cuenta"[^>]* hidden>/)
    const tbody = /<tbody>([\s\S]*?)<\/tbody>/.exec(h)![1]
    expect(tbody).not.toContain('Margen Bruto') // el valor del nivel no está en ninguna celda servida
    expect(tbody.split('\n')[0]).toMatch(/^<tr><td class="align-left">Ventas nacionales<\/td><td class="align-right"[^>]*>1\.200<\/td><td class="align-right"[^>]*>1\.300<\/td><\/tr>$/)
    // el meta de columnas sigue completo: el runtime necesita las columnas de nivel para agrupar
    expect((payload(h)['cols'] as { field: string }[]).map((c) => c.field)).toEqual(['n1', 'n2', 'cuenta', 'real', 'ppto'])
  })
  it('label: el pie dice «Total» en la columna de rótulos y oculta las de nivel', async () => {
    const tfoot = /<tfoot>([\s\S]*?)<\/tfoot>/.exec(await html(tabla(PYL)))![1]
    expect(tfoot).toContain('<td class="align-left" hidden></td><td class="align-left" hidden></td><td class="align-left vt-total-label">Total</td>')
  })
  it('una columna de nivel que NO está en by no se oculta (con label)', async () => {
    const h = await html(tabla({ by: ['n1'], label: 'cuenta' }))
    expect(h).toMatch(/<th[^>]*data-field="n1"[^>]* hidden>/)
    expect(h).not.toMatch(/<th[^>]*data-field="n2"[^>]* hidden>/)
  })
  it('el papel y la estática no cambian (la jerarquía en papel queda fuera de #45)', async () => {
    const print = CASOS.find((c) => c[0] === 'papel')!
    expect(sha(await html(tabla(PYL), { print: true }))).toBe(sha(await html(print[1], { print: true })))
  })
})

describe('compose · group del spec al nodo', () => {
  const spec = { data: { v: {} } } as unknown as MiraSpec
  const nodo = (group?: unknown) => composePiece({ table: { data: 'data.v', columns: COLS, ...(group ? { group } : {}) } }, { v: { rows: FILAS } } as never, spec)
  it('by, label, open y subtotal viajan en groupDecl', () => {
    expect(nodo({ by: ['n1', 'n2'], label: 'cuenta', open: 1, subtotal: 'foot' }).groupDecl).toEqual({ by: ['n1', 'n2'], label: 'cuenta', open: 1, subtotal: 'foot' })
  })
  it('subtotal: head es el defecto y no viaja', () => {
    expect(nodo({ by: ['n1'], subtotal: 'head' }).groupDecl).toEqual({ by: ['n1'] })
  })
  it('con llaves nuevas, start viaja como open (collapsed = 0, expanded = all) y groupStart no viaja', () => {
    expect(nodo({ by: ['n1'], start: 'collapsed' })).toMatchObject({ groupDecl: { by: ['n1'], open: 0 } })
    expect(nodo({ by: ['n1'], start: 'collapsed' }).groupStart).toBeUndefined()
    expect(nodo({ by: ['n1'], start: 'expanded' }).groupDecl).toEqual({ by: ['n1'], open: 'all' })
  })
  it('solo start, o sin group: como siempre', () => {
    expect(nodo({ start: 'collapsed' }).groupStart).toBe('collapsed')
    expect(nodo({ start: 'collapsed' }).groupDecl).toBeUndefined()
    expect(nodo().groupDecl).toBeUndefined()
    expect(groupDeclOf(undefined)).toBeUndefined()
    expect(groupDeclOf({ start: 'expanded' })).toBeUndefined()
  })
  it('open: all y open: 0 se conservan', () => {
    expect(nodo({ open: 'all' }).groupDecl).toEqual({ open: 'all' })
    expect(nodo({ open: 0 }).groupDecl).toEqual({ open: 0 })
  })
})

describe('validador · group.by · label · open · subtotal', () => {
  const COLS_YAML = `[{ field: n1, sortBy: n1_ord }, { field: n2 }, { field: cuenta }, { field: real, total: sum }, { field: oculto, groupBy: false }]`
  const spec = (group: string, extra = '') => `
mira_version: "1.0"
identity: { id: pi-eerr, display_name: "EERR", classification: internal }
piece:
  layout: rows
  elements:
    - table: { data: data.v, columns: ${COLS_YAML}, group: ${group}${extra} }
data:
  v: { capability: mock-sql, params: { sql: "select 'A' as n1, 1 as n1_ord, 'B' as n2, 'C' as cuenta, 5 as real, 'x' as oculto" } }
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
  it('el estado de resultados completo pasa', () => {
    expect(codigo(spec('{ by: [n1, n2], label: cuenta, open: 1, subtotal: foot }'))).toBe('ok')
  })
  it('by: pasa con columnas de la tabla; se rechaza si no es lista, si repite, si nombra una columna que no existe o no agrupable', () => {
    expect(codigo(spec('{ by: [n2] }'))).toBe('ok')
    expect(codigo(spec('{ by: n1 }'))).toBe('table-group-by-invalid')
    expect(codigo(spec('{ by: [] }'))).toBe('table-group-by-invalid')
    expect(codigo(spec('{ by: [n1, n1] }'))).toBe('table-group-by-invalid')
    expect(codigo(spec('{ by: [n1, nivel9] }'))).toBe('table-group-by-unknown')
    expect(() => validar(spec('{ by: [n1, nivel9] }'))).toThrow(/'nivel9' no es una columna de la tabla/)
    expect(codigo(spec('{ by: [oculto] }'))).toBe('table-group-by-ungroupable')
  })
  it('label: pasa con una columna; se rechaza si no existe, si es un nivel o si totaliza', () => {
    expect(codigo(spec('{ by: [n1], label: cuenta }'))).toBe('ok')
    expect(codigo(spec('{ label: cuenta }'))).toBe('ok')
    expect(codigo(spec('{ by: [n1], label: glosa }'))).toBe('table-group-label-unknown')
    expect(codigo(spec('{ by: [n1], label: [cuenta] }'))).toBe('table-group-label-invalid')
    expect(codigo(spec('{ by: [n1], label: n1 }'))).toBe('table-group-label-level')
    expect(codigo(spec('{ by: [n1], label: real }'))).toBe('table-group-label-total')
  })
  it('open: un entero ≥ 0 o all; junto con start, error', () => {
    for (const o of ['0', '1', '3', 'all']) expect(codigo(spec(`{ by: [n1], open: ${o} }`))).toBe('ok')
    for (const o of ['-1', '1.5', 'todos', 'true']) expect(codigo(spec(`{ by: [n1], open: ${o} }`))).toBe('table-group-open-invalid')
    expect(codigo(spec('{ by: [n1], open: 1, start: collapsed }'))).toBe('table-group-start-open')
    expect(codigo(spec('{ by: [n1], start: collapsed }'))).toBe('ok')
  })
  it('subtotal: head o foot', () => {
    expect(codigo(spec('{ by: [n1], subtotal: head }'))).toBe('ok')
    expect(codigo(spec('{ by: [n1], subtotal: foot }'))).toBe('ok')
    expect(codigo(spec('{ by: [n1], subtotal: abajo }'))).toBe('table-group-subtotal-unknown')
  })
  it('con interactive: false, cada llave nueva se rechaza (la tabla estática no agrupa)', () => {
    // (la columna con sortBy también se rechazaría en una estática; group se valida antes)
    for (const g of ['{ by: [n1] }', '{ label: cuenta }', '{ open: 1 }', '{ subtotal: foot }']) {
      expect(codigo(spec(g, ', interactive: false'))).toBe('table-group-static')
    }
  })
  it('una llave desconocida sigue rechazándose', () => {
    expect(codigo(spec('{ by: [n1], niveles: 2 }'))).toBe('table-group-invalid')
  })
})
