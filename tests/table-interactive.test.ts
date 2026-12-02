import { describe, expect, it } from 'vitest'
import {
  renderHtmlPiece,
  TABLE_RUNTIME_SOURCE,
  vtNorm,
  vtIsNumericCol,
  vtDistinct,
  vtIsCategorical,
  vtFormat,
  vtApply,
  vtGroup,
  vtGroupTree,
  type ResolvedNode,
  type VtState,
} from '@vergis/capabilities'
import { classifyPiece, platformThemeDefault, resolveTheme } from '@vergis/mira'

/**
 * Tabla interactiva (orden/filtro/búsqueda/agrupación). La lógica del navegador y la testeada
 * aquí son LA MISMA fuente (table-runtime.ts → embebida vía toString), así que estos tests de
 * funciones puras cubren el comportamiento real del cliente. Más: estructura del HTML emitido,
 * kill-switch estático y validez sintáctica del runtime serializado.
 */

const ROWS: Record<string, unknown>[] = [
  { id: 3, nombre: 'Ana Pérez', area: 'Logística', estado: 'Presente' },
  { id: 1, nombre: 'Beto Soto', area: 'Logística', estado: 'Ausente' },
  { id: 2, nombre: 'Carla Díaz', area: 'Finanzas', estado: 'Presente' },
  { id: 10, nombre: 'Édgar Ñúñez', area: 'Finanzas', estado: 'Licencia' },
]

const baseState = (over: Partial<VtState> = {}): VtState => ({
  sort: { field: '', dir: 'asc' },
  globalSearch: '',
  colSearch: {},
  facets: {},
  groupBy: '',
  ...over,
})

describe('table-runtime · helpers puros', () => {
  it('vtNorm normaliza minúsculas y acentos', () => {
    expect(vtNorm('Édgar Ñúñez')).toBe('edgar nunez')
    expect(vtNorm(null)).toBe('')
    expect(vtNorm(42)).toBe('42')
  })

  it('vtIsNumericCol distingue numéricas de texto', () => {
    expect(vtIsNumericCol(ROWS, 'id')).toBe(true)
    expect(vtIsNumericCol(ROWS, 'nombre')).toBe(false)
    expect(vtIsNumericCol(ROWS, 'area')).toBe(false)
  })

  it('vtDistinct preserva orden de aparición', () => {
    expect(vtDistinct(ROWS, 'area')).toEqual(['Logística', 'Finanzas'])
  })

  it('vtIsCategorical: baja cardinalidad sí, numérica/alta no; override gana', () => {
    expect(vtIsCategorical(ROWS, 'area')).toBe(true)
    expect(vtIsCategorical(ROWS, 'estado')).toBe(true)
    expect(vtIsCategorical(ROWS, 'id')).toBe(false) // numérica
    expect(vtIsCategorical(ROWS, 'nombre')).toBe(false) // cardinalidad = nº filas
    expect(vtIsCategorical(ROWS, 'nombre', true)).toBe(true) // override fuerza
    expect(vtIsCategorical(ROWS, 'area', false)).toBe(false) // override desactiva
  })

  it('vtFormat: números, porcentajes y recorte de fecha ISO', () => {
    expect(vtFormat(0.123, 'percent_1')).toBe('12.3%')
    expect(vtFormat('2026-05-25T00:00:00.000Z')).toBe('2026-05-25')
    expect(vtFormat('Presente')).toBe('Presente')
  })

  // Issue #51: el driver entrega BIGINT como string (SUM sobre BIGINT) — el format numérico debe
  // aplicar igual que sobre número, sin perder precisión más allá de MAX_SAFE_INTEGER.
  it('vtFormat: int_0 sobre STRING numérico agrupa miles igual que sobre número', () => {
    expect(vtFormat(640838, 'int_0')).toBe('640.838')
    expect(vtFormat('640838', 'int_0')).toBe('640.838') // mismo format, mismo render
    expect(vtFormat('-2644239500', 'int_0')).toBe('-2.644.239.500')
    expect(vtFormat('0', 'int_0')).toBe('0')
    expect(vtFormat('007', 'int_0')).toBe('7') // ceros a la izquierda no agrupan raro
  })

  it('vtFormat: un entero mayor que MAX_SAFE_INTEGER se formatea SIN perder dígitos', () => {
    expect(vtFormat('9007199254740993', 'int_0')).toBe('9.007.199.254.740.993') // Number lo redondearía a …992
    expect(vtFormat('123456789012345678901', 'int_0')).toBe('123.456.789.012.345.678.901')
  })

  it('vtFormat: string decimal con format numérico coacciona; no numérico se sirve tal cual', () => {
    expect(vtFormat('1234.6', 'int_0')).toBe('1.235') // DECIMAL-as-string: redondea como el número
    expect(vtFormat('0.123', 'percent_1')).toBe('12.3%')
    expect(vtFormat('N/A', 'int_0')).toBe('N/A') // no rompe el render
    expect(vtFormat('', 'int_0')).toBe('')
  })
})

describe('table-runtime · vtApply (filtro + búsqueda + orden)', () => {
  it('faceta filtra por valores seleccionados', () => {
    const out = vtApply(ROWS, baseState({ facets: { area: ['Finanzas'] } }))
    expect(out.map((r) => r.nombre)).toEqual(['Carla Díaz', 'Édgar Ñúñez'])
  })

  it('faceta multi-valor une las selecciones', () => {
    const out = vtApply(ROWS, baseState({ facets: { estado: ['Presente', 'Licencia'] } }))
    expect(out).toHaveLength(3)
  })

  it('búsqueda global es insensible a acentos y mayúsculas', () => {
    expect(vtApply(ROWS, baseState({ globalSearch: 'nunez' }))).toHaveLength(1)
    expect(vtApply(ROWS, baseState({ globalSearch: 'PEREZ' })).map((r) => r.id)).toEqual([3])
  })

  it('búsqueda por columna solo mira esa columna', () => {
    const out = vtApply(ROWS, baseState({ colSearch: { estado: 'pres' } }))
    expect(out.map((r) => r.id).sort()).toEqual([2, 3])
  })

  it('orden numérico asc/desc', () => {
    expect(vtApply(ROWS, baseState({ sort: { field: 'id', dir: 'asc' } })).map((r) => r.id)).toEqual([1, 2, 3, 10])
    expect(vtApply(ROWS, baseState({ sort: { field: 'id', dir: 'desc' } })).map((r) => r.id)).toEqual([10, 3, 2, 1])
  })

  it('orden de texto respeta acentos vía normalización', () => {
    const out = vtApply(ROWS, baseState({ sort: { field: 'nombre', dir: 'asc' } }))
    expect(out.map((r) => r.nombre)).toEqual(['Ana Pérez', 'Beto Soto', 'Carla Díaz', 'Édgar Ñúñez'])
  })

  it('no muta el arreglo de entrada', () => {
    const before = ROWS.map((r) => r.id)
    vtApply(ROWS, baseState({ sort: { field: 'id', dir: 'desc' } }))
    expect(ROWS.map((r) => r.id)).toEqual(before)
  })

  it('columna mixta (números + texto) ordena determinista, no arbitrario (comparador transitivo)', () => {
    const rows = [{ v: '2' }, { v: '10' }, { v: 'abc' }, { v: '3' }]
    // Tiene 'abc' → columna NO numérica → orden léxico normalizado para TODOS (estable/transitivo).
    const out = vtApply(rows, baseState({ sort: { field: 'v', dir: 'asc' } }))
    expect(out.map((r) => r.v)).toEqual(['10', '2', '3', 'abc'])
  })

  it('columna toda-numérica (strings de números) ordena numéricamente, no léxico', () => {
    const rows = [{ v: '2' }, { v: '10' }, { v: '3' }]
    const out = vtApply(rows, baseState({ sort: { field: 'v', dir: 'asc' } }))
    expect(out.map((r) => r.v)).toEqual(['2', '3', '10'])
  })

  it('combina faceta + búsqueda + orden', () => {
    const out = vtApply(
      ROWS,
      baseState({ facets: { area: ['Logística'] }, globalSearch: 'o', sort: { field: 'id', dir: 'asc' } }),
    )
    expect(out.map((r) => r.nombre)).toEqual(['Beto Soto', 'Ana Pérez']) // ambos de Logística contienen 'o' (Soto, Logística)
  })

  it('búsqueda global acotada por searchCols: no matchea campos ocultos (token de anotación)', () => {
    const rows = [{ nombre: 'Ana', _token: 'secreto-xyz' }, { nombre: 'Beto', _token: 'otro' }]
    // sin searchCols → matchea el token oculto (comportamiento viejo, back-compat)
    expect(vtApply(rows, baseState({ globalSearch: 'secreto' }))).toHaveLength(1)
    // con searchCols=['nombre'] → NO matchea el token, pero sí la columna buscable
    expect(vtApply(rows, baseState({ globalSearch: 'secreto', searchCols: ['nombre'] }))).toHaveLength(0)
    expect(vtApply(rows, baseState({ globalSearch: 'ana', searchCols: ['nombre'] }))).toHaveLength(1)
  })
})

describe('table-runtime · vtGroup (categorización)', () => {
  it('agrupa por columna, grupos en orden alfabético, conteo correcto', () => {
    const sorted = vtApply(ROWS, baseState({ sort: { field: 'nombre', dir: 'asc' } }))
    const groups = vtGroup(sorted, 'area')
    expect(groups.map((g) => g.key)).toEqual(['Finanzas', 'Logística'])
    expect(groups.map((g) => g.rows.length)).toEqual([2, 2])
  })

  it('preserva el orden de filas (hereda el sort) dentro del grupo', () => {
    const sorted = vtApply(ROWS, baseState({ sort: { field: 'id', dir: 'desc' } }))
    const groups = vtGroup(sorted, 'area')
    const log = groups.find((g) => g.key === 'Logística')!
    expect(log.rows.map((r) => r.id)).toEqual([3, 1]) // desc por id dentro del grupo
  })

  it('vtGroupTree: agrupación jerárquica multinivel (área › estado)', () => {
    const tree = vtGroupTree(ROWS, ['area', 'estado'])
    expect(tree.leaf).toBe(false)
    expect(tree.field).toBe('area')
    expect(tree.groups!.map((g) => g.key)).toEqual(['Finanzas', 'Logística'])
    // nivel 2 dentro de Finanzas: Carla (Presente) + Édgar (Licencia) → 2 subgrupos
    const fin = tree.groups!.find((g) => g.key === 'Finanzas')!
    expect(fin.count).toBe(2)
    expect(fin.child.leaf).toBe(false)
    expect(fin.child.field).toBe('estado')
    expect(fin.child.groups!.map((g) => g.key)).toEqual(['Licencia', 'Presente'])
    // la hoja lleva las filas
    const lic = fin.child.groups!.find((g) => g.key === 'Licencia')!
    expect(lic.child.leaf).toBe(true)
    expect(lic.child.rows!.map((r) => r.nombre)).toEqual(['Édgar Ñúñez'])
  })

  it('vtGroupTree: sin campos → hoja con todas las filas', () => {
    const tree = vtGroupTree(ROWS, [])
    expect(tree.leaf).toBe(true)
    expect(tree.rows).toHaveLength(4)
  })
})

describe('render-html-piece · tabla interactiva', () => {
  const piece: ResolvedNode = {
    type: 'table',
    title: 'Personal',
    columnsSpec: [
      { field: 'id', label: 'ID', align: 'right' },
      { field: 'nombre', label: 'Nombre' },
      { field: 'area', label: 'Área' },
      { field: 'estado', label: 'Estado' },
    ],
    rows: ROWS,
  }

  it('auto-on: bandeja común + ícono/popover por columna + headers ordenables + datos embebidos', async () => {
    const { html } = (await renderHtmlPiece.execute({ piece, title: 'X', theme: 'roble' }, { agent: 'test' })) as { html: string }
    expect(html).toContain('class="table vtable"')
    // bandeja común (shell) emitida también para PI tabular
    expect(html).toContain('id="vergis-tray-toggle"')
    expect(html).toContain('class="tray"')
    expect(html).toContain('tray-sections')
    expect(html).toContain('faceta-appearance') // apariencia universal (theme roble con paletas)
    // ícono + popover por columna (uno por columna)
    expect(html).toContain('vt-filter-btn')
    expect(html).toContain('vt-col-pop')
    expect(html.match(/class="vt-filter-btn"/g)).toHaveLength(4)
    // orden por header
    expect(html).toContain('data-sortable="1"')
    expect(html).toContain('vt-th-label')
    // datos embebidos + meta de columnas
    expect(html).toContain('class="vtable-data"')
    expect(html).toContain('"field":"area"')
    expect(html).toContain('Édgar Ñúñez')
    // runtime + CSS inyectados una sola vez
    expect(html).toContain('function vtBootstrap')
    expect(html).toContain('.vtable .vt-col-pop')
    expect(html.match(/function vtBootstrap/g)).toHaveLength(1)
    // los controles globales NO van inline (los inyecta el runtime en la bandeja)
    expect(html).not.toContain('class="vt-controls"')
    // bandeja por intención (CAP-238): Controles · Vista · Config (Comentarios solo con notas)
    expect(html).toContain('id="vergis-tt-controles"')
    expect(html).toContain('id="vergis-tt-vista"')
    expect(html).toContain('id="vergis-tt-config"')
    expect(html).not.toContain('id="vergis-tt-comentarios"')
    expect(html).toContain('tray-panel-vista')
    expect(html).toContain('class="tray-saved"')
    expect(html).toContain('Apariencia (Theme)')
  })

  it('paleta: se propaga a data-palette del html (theme roble)', async () => {
    const { html } = (await renderHtmlPiece.execute(
      { piece, title: 'X', theme: 'roble', palette: 'blanco' },
      { agent: 'test' },
    )) as { html: string }
    expect(html).toContain('data-palette="blanco"')
    // el radio de la paleta activa queda marcado
    expect(html).toMatch(/value="blanco"[^>]*checked|checked[^>]*value="blanco"/)
  })

  it('kill-switch: interactive:false → tabla estática, sin runtime de tabla', async () => {
    const { html } = (await renderHtmlPiece.execute({
      piece: { ...piece, interactive: false },
      title: 'X',
      theme: 'roble',
    }, { agent: 'test' })) as { html: string }
    expect(html).not.toContain('vtable')
    expect(html).not.toContain('vt-filter-btn')
    expect(html).not.toContain('function vtBootstrap')
    // El runtime de tabla se apaga, pero la bandeja universal (Apariencia+Config) igual existe.
    expect(html).toContain('<aside class="tray"')
    expect(html).toContain('<table>') // sigue habiendo tabla
    expect(html).toContain('Ana Pérez')
  })

  it('override por columna: sortable:false quita data-sortable de esa columna', async () => {
    const p: ResolvedNode = {
      ...piece,
      columnsSpec: [
        { field: 'id', label: 'ID', sortable: false },
        { field: 'nombre', label: 'Nombre' },
      ],
    }
    const { html } = (await renderHtmlPiece.execute({ piece: p, title: 'X', theme: 'roble' }, { agent: 'test' })) as { html: string }
    // el th de id no es ordenable (sin vt-sortable ni data-sortable); el de nombre sí
    expect(html).toContain('<th class="align-left vt-col" data-field="id" aria-sort="none">')
    expect(html).toMatch(/data-field="nombre" data-sortable="1"/)
  })

  it('dashboard interactivo también cablea Vistas (vergisSavedViews, código compartido) + título Bandeja', async () => {
    const dashPiece: ResolvedNode = { type: 'kpi', value: 5, label: 'x', format: 'int_0', agg: { dataset: 'd', op: 'sum', field: 'v' } }
    const interactive = { datasets: { d: [{ area: 'A', v: 1 }, { area: 'B', v: 2 }] }, filters: [{ dataset: 'd', field: 'area', label: 'Área' }] }
    const { html } = (await renderHtmlPiece.execute(
      { piece: dashPiece, title: 'X', theme: 'roble', interactive } as never,
      { agent: 'test' },
    )) as { html: string }
    expect(html).toContain('class="tray-saved"') // tab Vistas en la bandeja común
    expect(html).toContain('vergisSavedViews(') // mismo snippet de Vistas que la tabla
    expect(html).toContain('dashSnapshot') // snapshot propio del dashboard (selección de facetas)
    expect(html).toContain('class="faceta"') // faceta del dashboard server-rendered
    expect(html).toContain('<strong>Bandeja</strong>') // título del panel
    // dashboard (kpi, sin tabla) → no se fuerza paleta blanco (queda el default del theme)
    expect(html).not.toContain('class="table vtable"')
  })

  it('override por columna: filter:false quita el ícono de filtro de esa columna', async () => {
    const p: ResolvedNode = {
      ...piece,
      columnsSpec: [
        { field: 'id', label: 'ID', filter: false },
        { field: 'area', label: 'Área' },
      ],
    }
    const { html } = (await renderHtmlPiece.execute({ piece: p, title: 'X', theme: 'roble' }, { agent: 'test' })) as { html: string }
    expect(html.match(/class="vt-filter-btn"/g)).toHaveLength(1) // solo area
    expect(html).toMatch(/data-field="area"[^]*?vt-filter-btn/)
  })

  it('payload escapa < para no romper el </script>', async () => {
    const p: ResolvedNode = {
      ...piece,
      // ≥2 filas: una tabla de 1 fila es display puro (TX-11 WP4·1) → sin payload que escapar; aquí
      // el punto es el escape de `<` en el payload embebido, que solo existe en tabla interactiva.
      rows: [{ id: 1, nombre: '<script>x</script>', area: 'A', estado: 'P' }, { id: 2, nombre: 'Beto', area: 'B', estado: 'A' }],
      columnsSpec: piece.columnsSpec,
    }
    const { html } = (await renderHtmlPiece.execute({ piece: p, title: 'X', theme: 'roble' }, { agent: 'test' })) as { html: string }
    expect(html).not.toContain('"nombre":"<script>')
    expect(html).toContain('\\u003c')
  })

  it('el CSS de la tabla va ANTES del markup, y el runtime DESPUÉS (anti-FOUC)', async () => {
    const { html } = (await renderHtmlPiece.execute({ piece, title: 'X', theme: 'roble' }, { agent: 'test' })) as { html: string }
    const cssIdx = html.indexOf('.vtable .vt-chips') // regla de TABLE_INTERACTIVE_CSS
    const tableIdx = html.indexOf('class="table vtable"')
    const runtimeIdx = html.indexOf('var payload = JSON.parse') // marca del runtime serializado
    expect(cssIdx).toBeGreaterThan(-1)
    expect(tableIdx).toBeGreaterThan(-1)
    expect(cssIdx).toBeLessThan(tableIdx) // CSS antes del markup → sin flash sin estilo
    expect(runtimeIdx).toBeGreaterThan(tableIdx) // runtime después del DOM
  })
})

describe('table-runtime · runtime serializado', () => {
  it('TABLE_RUNTIME_SOURCE es JS sintácticamente válido (compila sin ejecutar)', () => {
    // new Function compila el cuerpo; no lo ejecuta → no toca document/window.
    expect(() => new Function(TABLE_RUNTIME_SOURCE)).not.toThrow()
  })

  it('incluye las funciones puras serializadas', () => {
    for (const name of ['vtNorm', 'vtApply', 'vtGroup', 'vtIsCategorical', 'vtFormat']) {
      expect(TABLE_RUNTIME_SOURCE).toContain('function ' + name)
    }
  })

  it('selección de fila (un clic) y drill (doble clic) son handlers distintos', () => {
    expect(TABLE_RUNTIME_SOURCE).toContain('vt-selected') // marca de fila seleccionada
    expect(TABLE_RUNTIME_SOURCE).toContain("addEventListener('click'") // selección por clic simple
    expect(TABLE_RUNTIME_SOURCE).toContain("addEventListener('dblclick'") // drill por doble clic
  })
})

describe('theme-config · default por tipo de PI', () => {
  const tablePiece = { type: 'table' as const }
  const dashPiece = { layout: 'rows', elements: [{ type: 'kpi' }, { type: 'semaforo' }] }
  const mixedPiece = { layout: 'rows', elements: [{ type: 'table' }, { type: 'kpi' }] }

  it('classifyPiece: tabla→report, kpi/semáforo→dashboard, mixto→dashboard', () => {
    expect(classifyPiece(tablePiece)).toBe('report')
    expect(classifyPiece(dashPiece)).toBe('dashboard')
    expect(classifyPiece(mixedPiece)).toBe('dashboard')
  })

  // #78 · la convención de fondo blanco es PAREJA para todos los PIs: los reportes ya nacían así,
  // los dashboards se suman. El env sigue pudiendo revertirlo por instancia.
  it('platformThemeDefault: reportes Y dashboards nacen con paleta blanco', () => {
    expect(platformThemeDefault('report').palette).toBe('blanco')
    expect(platformThemeDefault('dashboard').palette).toBe('blanco')
  })

  it('platformThemeDefault: VERGIS_THEME_DASHBOARD puede fijar otra combinación', () => {
    const prev = process.env['VERGIS_THEME_DASHBOARD']
    process.env['VERGIS_THEME_DASHBOARD'] = 'roble@gruvbox'
    try {
      expect(platformThemeDefault('dashboard')).toEqual({ theme: 'roble', palette: 'gruvbox' })
    } finally {
      if (prev === undefined) delete process.env['VERGIS_THEME_DASHBOARD']
      else process.env['VERGIS_THEME_DASHBOARD'] = prev
    }
  })

  it('resolveTheme: reporte y dashboard heredan paleta blanco; el theme del spec gana sobre el default', () => {
    const r = resolveTheme(tablePiece, 'roble')
    expect(r.theme).toBe('roble') // spec gana en theme
    expect(r.palette).toBe('blanco') // paleta del default de plataforma (report)
    const d = resolveTheme(dashPiece, 'roble')
    expect(d.palette).toBe('blanco') // #78: el dashboard también nace blanco
  })
})
