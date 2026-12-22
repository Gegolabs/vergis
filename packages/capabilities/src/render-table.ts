// Render de TABLAS (estáticas e interactivas) — extraído de render-html-piece.ts (NEXT · Ola 3·B).
// Del árbol resuelto a HTML: tabla estática (todas las filas) o interactiva (tbody SSR acotado + payload
// JSON embebido que el runtime de tabla hidrata con orden/filtro/búsqueda/agrupar/drill). El CSS
// interactivo (piece-css) y el runtime (table-runtime) los inyecta el ensamblador (render-html-piece).
import { escapeHtml } from './markdown'
import { ctxQuery, formatValue } from './piece-util'
import { llaveCanonicaDeFila, type TablaAncla } from './notas-render'
import { vtApply, vtNegCls, vtToneCls, vtTotals } from './table-runtime'
import type { ResolvedNode, RenderOpts, Drill, CarryCtx, TableColumn } from './piece-types'
import { esColumnaFecha, identificacionPorOmision, planPapel, type PlanPapel } from './papel-tabla'

export const TABLE_SSR_MAX_ROWS = 500

/**
 * Techo de filas de una tabla en modo PRINT (issue #65 · D5). Un PDF de decenas de miles de filas no
 * es un documento de lectura sino una exportación de datos — y para eso está el CSV. Por encima del
 * techo la tabla se corta y lo DICE con una fila visible (nunca un truncamiento mudo).
 */
export const TABLE_PRINT_MAX_ROWS = 5000

export function renderTable(node: ResolvedNode, opts: RenderOpts): string {
  const carry = opts.carry
  const fltQ = opts.fltQ ?? ''
  const stateKey = opts.stateKey
  const cols = node.columnsSpec ?? []
  let rows = node.rows ?? []
  // PAPEL: los filtros de columna que el usuario tenía en pantalla. La posición cuenta SOLO las tablas
  // que en pantalla son interactivas (las mismas que el runtime numera como `.vtable`).
  let filtroPapel = ''
  if (opts.print && !(node.interactive === false || (node.interactive !== true && rows.length === 1))) {
    const seq = opts.printTableSeq ?? 0
    opts.printTableSeq = seq + 1
    const f = opts.tableFilters?.[String(seq)]
    if (f) {
      const total = rows.length
      rows = vtApply(rows, {
        ...f,
        sort: { field: '', dir: 'asc' },
        groupBy: '',
        searchCols: cols.filter((c) => c.searchable !== false).map((c) => c.field),
      })
      filtroPapel = `<p class="vt-papel-nota">Tabla filtrada: ${rows.length} de ${total} filas, con los filtros que tenía el usuario al descargar.</p>`
    }
  }
  const drills = opts.print ? [] : (node.drills ?? [])
  const ranges = colorscaleRanges(cols, rows)
  // #210 · La señal la marca quien emite la feature: si ninguna columna resultó rampeable, no hay
  // CSS que inyectar ni interruptor que ofrecer.
  if (Object.keys(ranges).length > 0) opts.signals.magnitude = true
  // #314 · la señal la marca quien emite la feature: el pie de totales existe en los tres modos
  // (interactivo, estático, papel) y su CSS no puede colgar del CSS de la tabla interactiva.
  if (cols.some((c) => c.total)) opts.signals.tableTotals = true
  // #441 · ídem para los tonos: su CSS y el runtime que los conoce solo van si alguna columna los declaró.
  if (cols.some((c) => c.tones)) opts.signals.tableTones = true
  const titleHtml = (node.title ? `<h3>${escapeHtml(node.title)}</h3>` : '') + filtroPapel

  // PRINT (D5): SIEMPRE estática y COMPLETA — el tope SSR de 500 es un contrato con el runtime JS, que
  // en un motor de print no corre; respetarlo entregaría un PDF mutilado. Sin drills (una columna de
  // acciones no clickeable es ruido en papel), sin payload embebido, sin scroll-wrapper.
  if (opts.print) {
    const shown = rows.length > TABLE_PRINT_MAX_ROWS ? rows.slice(0, TABLE_PRINT_MAX_ROWS) : rows
    const head = cols.map((c) => `<th class="align-${c.align ?? 'left'}">${escapeHtml(c.label ?? c.field)}</th>`).join('')
    const trunc =
      rows.length > TABLE_PRINT_MAX_ROWS
        ? `<tr class="vt-trunc"><td colspan="${cols.length}">… mostrando ${TABLE_PRINT_MAX_ROWS} de ${rows.length} filas — el detalle completo se descarga en CSV</td></tr>`
        : ''
    // #78 · La regla de papel: el escalón de tamaño (o la partición por columnas) se decide acá, con el
    // dato a la vista. Una tabla que cabe en el escalón normal sale con los bytes de siempre.
    opts.signals.printTable = true
    const plan = planDeTabla(cols, shown, rows)
    if (plan.forma === 'entera' && plan.escalon.nombre === 'normal') {
      const tbody = renderTableBody(cols, shown, ranges, [], carry, node.ancla, fltQ) + trunc
      // El pie totaliza TODAS las filas aunque el cuerpo se trunque: el papel dice cuántas muestra
      // (fila `vt-trunc`) y cuánto suma el conjunto — un total de las primeras 5.000 mentiría.
      return (
        `<section class="table">${titleHtml}` +
        `<table><thead><tr>${head}</tr></thead><tbody>${tbody}</tbody>${renderTableFoot(cols, rows)}</table></section>`
      )
    }
    return renderTablaPapel(node, cols, rows, shown, ranges, plan, titleHtml, carry, fltQ)
  }
  // Las señales las marca quien emite la feature (no un sniff del HTML de salida): drills → celdas
  // `vt-actions`; tabla interactiva (default salvo `interactive:false`) → runtime + bandeja + CSS.
  if (drills.length > 0) opts.signals.drillActions = true

  // Heurística de plataforma (TX-11 WP4·1): una tabla DISPLAY —single_row, o que rinde 1 fila— es
  // presentación pura, no recibe maquinaria (runtime interactivo, iconos de filtro por columna, kit
  // de la bandeja). `interactive: true` explícito la conserva. El kill-switch `interactive: false`
  // fuerza estática igual.
  const displayByRows = node.interactive !== true && rows.length === 1
  if (node.interactive === false || displayByRows) {
    // Estática/display: sin runtime que complete después → el tbody lleva TODAS las filas.
    const tbody = renderTableBody(cols, rows, ranges, drills, carry, node.ancla, fltQ)
    const head =
      cols.map((c) => `<th class="align-${c.align ?? 'left'}">${escapeHtml(c.label ?? c.field)}</th>`).join('') +
      (drills.length ? `<th class="vt-actions" aria-label="Acciones"></th>` : '')
    return (
      `<section class="table">${titleHtml}` +
      `<table><thead><tr>${head}</tr></thead><tbody>${tbody}</tbody>${renderTableFoot(cols, rows, drills)}</table></section>`
    )
  }
  // Interactiva (auto-on): recién aquí se prende la señal → runtime + bandeja + CSS interactivo.
  opts.signals.interactiveTable = true
  // #451 · solo la tabla INTERACTIVA agrupa: la estática y el papel no reciben la variante.
  if (node.groupStart === 'collapsed') opts.signals.tableGroupsCollapsed = true
  // #480 · ídem el orden de grupos por un campo: solo la tabla interactiva lo usa.
  if (groupSortOf(cols)) opts.signals.tableGroupSort = true
  // #45 · ídem la jerarquía declarada. Con `label`, las columnas de los niveles declarados no se sirven
  // en el cuerpo (el runtime abre la tabla agrupada y las mantiene ocultas mientras sean niveles).
  if (node.groupDecl) opts.signals.tableGroupDecl = true
  const hidden = labelHiddenOf(node)
  const bodyCols = hidden ? cols.filter((c) => !hidden.has(c.field)) : cols
  const ssrComplete = rows.length <= TABLE_SSR_MAX_ROWS
  const tbody = renderTableBody(bodyCols, ssrComplete ? rows : rows.slice(0, TABLE_SSR_MAX_ROWS), ranges, drills, carry, node.ancla, fltQ)
  return renderInteractiveTable(node, cols, rows, ranges, tbody, titleHtml, drills, carry, ssrComplete, fltQ, stateKey)
}

/**
 * Pie de totales de la tabla (#314) — `<tfoot>` con el agregado de cada columna que lo DECLARE.
 *
 * Devuelve `''` si ninguna columna declara `total`: una tabla que no lo pidió no cambia en nada.
 *
 * Tres decisiones que se leen del HTML que emite:
 * 1. **Se calcula sobre TODAS las filas del nodo**, no sobre el recorte SSR del cuerpo: el pie servido
 *    es el total del dataset, no el de las 500 filas que alcanzó a pintar el primer paint. En modo
 *    interactivo el runtime lo recalcula sobre las filas filtradas y pisa estas celdas.
 * 2. **El rótulo `Total` va en la PRIMERA columna sin total.** Si todas totalizan, no hay rótulo —
 *    poner uno encima de un número lo falsearía.
 * 3. **Ninguna celda del pie lleva `--mag`**: el color de magnitud rampea valores comparables entre
 *    sí, y un total no es comparable con sus propios sumandos.
 */
export function renderTableFoot(
  cols: TableColumn[],
  rows: Record<string, unknown>[],
  drills: Drill[] = [],
  lbl?: { field: string; hidden: Set<string> },
): string {
  if (!cols.some((c) => c.total)) return ''
  const totals = vtTotals(cols, rows)
  // #45 · con `group.label`, el rótulo `Total` va en la columna de rótulos (las de nivel se ocultan).
  let labelPuesto = false
  const enRotulo = !!lbl && cols.some((c) => c.field === lbl.field && !c.total)
  const cells = cols
    .map((c) => {
      const align = `align-${c.align ?? 'left'}`
      if (lbl?.hidden.has(c.field)) return `<td class="${align}" hidden></td>`
      if (enRotulo && c.field === lbl!.field) {
        labelPuesto = true
        return `<td class="${align} vt-total-label">Total</td>`
      }
      if (c.total) {
        const v = totals[c.field]
        const text = v == null ? '—' : formatValue(v, c.format)
        return `<td class="${align} vt-total${vtNegCls(c.negative, text, v)}" data-total-field="${escapeHtml(c.field)}">${escapeHtml(text)}</td>`
      }
      if (!labelPuesto && !enRotulo) {
        labelPuesto = true
        return `<td class="${align} vt-total-label">Total</td>`
      }
      return `<td class="${align}"></td>`
    })
    .join('')
  const acciones = drills.length ? `<td class="vt-actions"></td>` : ''
  return `<tfoot><tr class="vt-total-row">${cells}${acciones}</tr></tfoot>`
}

/** href server-side de una acción de drill: preserva el carry (ctx) + los filtros activos (flt) y
 *  agrega las claves `by`. Un filtro que no aplique en la página destino es inofensivo allí. */
function serverDrillHref(drill: Drill, row: Record<string, unknown>, carry: CarryCtx, fltQ = ''): string {
  const keys: Record<string, string> = {}
  for (const k of drill.by) keys[k] = String(row[k] ?? '')
  return `?page=${encodeURIComponent(drill.to)}${ctxQuery(carry, keys)}${fltQ}`
}

/** Celda de acciones de una fila: un link por drill (etiqueta del drill, o "→" si no la tiene). */
function drillActionsCell(drills: Drill[], row: Record<string, unknown>, carry: CarryCtx, fltQ = ''): string {
  if (drills.length === 0) return ''
  const links = drills
    .map((d) => {
      const href = escapeHtml(serverDrillHref(d, row, carry, fltQ))
      const label = d.label ? escapeHtml(d.label) : '→'
      const cls = d.label ? 'vt-drill-link' : 'vt-drill-link vt-drill-arrow'
      const title = d.label ? escapeHtml(d.label) : 'Ver detalle'
      return `<a class="${cls}" href="${href}" title="${title}">${label}</a>`
    })
    .join('')
  return `<td class="vt-actions">${links}</td>`
}

function renderTableBody(
  cols: TableColumn[],
  rows: Record<string, unknown>[],
  ranges: Record<string, { min: number; max: number }>,
  drills: Drill[] = [],
  carry: CarryCtx = {},
  ancla?: TablaAncla,
  fltQ = '',
  sinCorte?: Set<string>,
): string {
  return rows
    .map((r) => {
      const cells = cols
        .map((c) => {
          const raw = r[c.field]
          const text = formatValue(raw, c.format)
          // #441 · el tono es del valor CRUDO (la categoría), no del texto formateado. Con tono, el fondo
          // de magnitud cede: una celda tiene un solo fondo.
          const tone = c.tones ? vtToneCls(c.tones, raw) : ''
          const bg = ranges[c.field] && !tone ? magnitudeVar(Number(raw), ranges[c.field]) : ''
          // #78 · `vt-nw` solo en papel con escalón reducido: la fecha no se parte. Sin el set, los bytes de siempre.
          const nw = sinCorte?.has(c.field) ? ' vt-nw' : ''
          return `<td class="align-${c.align ?? 'left'}${vtNegCls(c.negative, text, raw)}${tone}${nw}"${bg}>${escapeHtml(text)}</td>`
        })
        .join('')
      // Llave de negocio de la fila (solo si el dataset declaró `anchor`): es el ancla del comentario
      // y lo que el runtime de notas usa para dibujar el marcador. Sin anchor no se emite nada.
      const nkey = ancla ? ` data-nkey="${escapeHtml(llaveCanonicaDeFila(r, ancla.key))}" data-ndataset="${escapeHtml(ancla.dataset)}"` : ''
      // Single-drill: la fila admite doble-clic (back-compat) además del link de acciones.
      const open = drills.length === 1 ? `<tr class="vt-drill-row" title="Doble clic: ver detalle" data-href="${escapeHtml(serverDrillHref(drills[0], r, carry, fltQ))}"${nkey}>` : `<tr${nkey}>`
      return `${open}${cells}${drillActionsCell(drills, r, carry, fltQ)}</tr>`
    })
    .join('\n')
}

/** ¿La columna no se parte en papel? Los números (alineados a la derecha) y las fechas. */
function columnasSinCorte(cols: TableColumn[], celdas: string[][]): Set<string> {
  const out = new Set<string>()
  cols.forEach((c, j) => {
    if (c.align === 'right' || esColumnaFecha(celdas.map((f) => f[j] ?? ''))) out.add(c.field)
  })
  return out
}

/** El texto de cada celda tal como va al papel (el mismo `formatValue` del cuerpo). */
function celdasDePapel(cols: TableColumn[], rows: Record<string, unknown>[]): string[][] {
  return rows.map((r) => cols.map((c) => formatValue(r[c.field], c.format)))
}

/**
 * #78 · El plan de papel de la tabla. Las columnas de identificación —las que se repiten en cada
 * bloque si hay que partir— son, en este orden (#84): las que el spec declara `rowHeader: true`; si
 * ninguna, las que declara agrupables (`groupBy: true`); si ninguna, la primera que distingue filas
 * (`identificacionPorOmision`).
 */
function planDeTabla(cols: TableColumn[], shown: Record<string, unknown>[], rows: Record<string, unknown>[]): PlanPapel {
  const celdas = celdasDePapel(cols, shown)
  // La identificación por omisión se decide con las filas del cuerpo, antes de sumar la de totales.
  const porOmision = identificacionPorOmision(celdas, cols.length)
  // El pie de totales también va a la tabla, y un total suele ser más largo que cualquier sumando: entra
  // al estimador como una fila más (sobre TODAS las filas, como lo calcula `renderTableFoot`).
  if (cols.some((c) => c.total)) {
    const totales = vtTotals(cols, rows)
    celdas.push(cols.map((c) => (c.total && totales[c.field] != null ? formatValue(totales[c.field], c.format) : '')))
  }
  const sinCorte = columnasSinCorte(cols, celdas)
  const declaradas = cols.flatMap((c, i) => (c.rowHeader === true ? [i] : []))
  const agrupables = cols.flatMap((c, i) => (c.groupBy === true ? [i] : []))
  return planPapel(
    cols.map((c) => ({ label: c.label ?? c.field, sinCorte: sinCorte.has(c.field) })),
    celdas,
    declaradas.length ? declaradas : agrupables.length ? agrupables : porOmision,
  )
}

/** «Columnas 1–8 de 14»: el tramo del bloque, o el de sus columnas propias si la identificación no es contigua. */
function rotuloBloque(bloque: number[], identificacion: number[], total: number): string {
  const contiguo = bloque.every((v, k) => k === 0 || v === bloque[k - 1]! + 1)
  const propias = contiguo ? bloque : bloque.filter((i) => !identificacion.includes(i))
  const desde = (propias[0] ?? 0) + 1
  const hasta = (propias[propias.length - 1] ?? 0) + 1
  return desde === hasta ? `Columna ${desde} de ${total}` : `Columnas ${desde}–${hasta} de ${total}`
}

/**
 * #78 · Una tabla en papel con escalón reducido o partida por columnas. La sección lleva la clase del
 * escalón (su CSS vive en `PAPEL_TABLA_CSS`) y una línea que lo DECLARA: un papel que cambia la forma
 * de la tabla lo dice, nunca en silencio. Partida, cada bloque repite la identificación y lleva su
 * rótulo; el pie de totales va en cada bloque con las columnas de ese bloque, sobre TODAS las filas.
 */
function renderTablaPapel(
  node: ResolvedNode,
  cols: TableColumn[],
  rows: Record<string, unknown>[],
  shown: Record<string, unknown>[],
  ranges: Record<string, { min: number; max: number }>,
  plan: PlanPapel,
  titleHtml: string,
  carry: CarryCtx,
  fltQ: string,
): string {
  const sinCorte = columnasSinCorte(cols, celdasDePapel(cols, shown))
  const tabla = (bc: TableColumn[]): string => {
    const head = bc.map((c) => `<th class="align-${c.align ?? 'left'}">${escapeHtml(c.label ?? c.field)}</th>`).join('')
    const trunc =
      rows.length > TABLE_PRINT_MAX_ROWS
        ? `<tr class="vt-trunc"><td colspan="${bc.length}">… mostrando ${TABLE_PRINT_MAX_ROWS} de ${rows.length} filas — el detalle completo se descarga en CSV</td></tr>`
        : ''
    const tbody = renderTableBody(bc, shown, ranges, [], carry, node.ancla, fltQ, sinCorte) + trunc
    return `<table><thead><tr>${head}</tr></thead><tbody>${tbody}</tbody>${renderTableFoot(bc, rows)}</table>`
  }
  const cls = `table vt-papel vt-papel-${plan.escalon.nombre}`
  if (plan.forma === 'entera') {
    return `<section class="${cls}">${titleHtml}<p class="vt-papel-nota">Tabla compacta para el ancho de la página</p>${tabla(cols)}</section>`
  }
  const repite = plan.identificacion.map((i) => cols[i]!.label ?? cols[i]!.field)
  const nota =
    `Tabla partida en ${plan.bloques.length} bloques de columnas para el ancho de la página` +
    (repite.length ? `; cada bloque repite ${repite.join(', ')}` : '')
  const bloques = plan.bloques
    .map((b) => `<p class="vt-papel-bloque">${escapeHtml(rotuloBloque(b, plan.identificacion, cols.length))}</p>${tabla(b.map((i) => cols[i]!))}`)
    .join('')
  return `<section class="${cls} vt-papel-partida">${titleHtml}<p class="vt-papel-nota">${escapeHtml(nota)}</p>${bloques}</section>`
}

function renderInteractiveTable(
  node: ResolvedNode,
  cols: TableColumn[],
  rows: Record<string, unknown>[],
  ranges: Record<string, { min: number; max: number }>,
  tbody: string,
  titleHtml: string,
  drills: Drill[] = [],
  carry: CarryCtx = {},
  ssrComplete = true,
  fltQ = '',
  stateKey?: string,
): string {
  // Meta de columnas que viaja al runtime (sortable/searchable resueltos; filter/groupBy tri-estado).
  const colMeta = cols.map((c) => ({
    field: c.field,
    label: c.label ?? c.field,
    align: c.align ?? 'left',
    format: c.format,
    colorscale: ranges[c.field] ? true : undefined,
    ranges: ranges[c.field],
    sortable: c.sortable !== false,
    searchable: c.searchable !== false,
    filter: c.filter,
    // #480 · `sortBy` implica agrupable: sin `groupBy` declarado, la columna entra a «Agrupar por» aunque
    // la heurística de cardinalidad no la eligiera. Sin `sortBy`, el valor de siempre.
    groupBy: c.groupBy === undefined && c.sortBy ? true : c.groupBy,
    total: c.total,
    // #421 · la salida viaja al cliente: sin ella, la columna plain se pintaría al re-renderizar.
    negative: c.negative,
    // #441 · los tonos viajan al cliente: sin ellos, la celda perdería su color al filtrar u ordenar.
    tones: c.tones,
  }))
  // Cada columna filtrable lleva un ícono discreto (embudo) en su header. Al clickearlo se
  // abre un popover (estilo autofiltro): buscador que acota + selector de valores únicos.
  // Sin fila de búsqueda siempre visible.
  // #45 · con `group.label`, las columnas de los niveles declarados nacen ocultas (el runtime las sigue).
  const hidden = labelHiddenOf(node)
  const headCells = colMeta
    .map((c) => {
      const sortAttr = c.sortable ? ' data-sortable="1"' : ''
      const sortCls = c.sortable ? ' vt-sortable' : ''
      const filterCtrl =
        c.filter !== false
          ? `<button type="button" class="vt-filter-btn" data-field="${escapeHtml(c.field)}" aria-label="Filtrar y buscar en ${escapeHtml(c.label)}" title="Filtrar / buscar">` +
            `<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M1.7 3h12.6l-5 6v4.1l-2.6 1.2V9z" fill="currentColor"/></svg></button>` +
            `<div class="vt-col-pop" data-field="${escapeHtml(c.field)}" hidden></div>`
          : ''
      return (
        `<th class="align-${c.align}${sortCls} vt-col" data-field="${escapeHtml(c.field)}"${sortAttr} aria-sort="none"${hidden?.has(c.field) ? ' hidden' : ''}>` +
        `<span class="vt-th-inner"><span class="vt-th-label">${escapeHtml(c.label)}<span class="vt-sort-ind"></span></span>${filterCtrl}</span></th>`
      )
    })
    .join('') + (drills.length ? `<th class="vt-actions" aria-label="Acciones"></th>` : '')

  // Los controles globales (búsqueda en toda la tabla, agrupar, limpiar, conteo) NO van inline:
  // el runtime los inyecta en la BANDEJA COMÚN (.tray-sections). Inline solo quedan los chips de
  // filtros activos (feedback visible sin abrir la bandeja) y el ícono por columna en el header.
  const chips = `<div class="vt-chips"></div>`

  // Datos embebidos (raw, ya RLS-filtrados) + meta. Escape de `<` para no romper el </script>.
  // `drills` (si la tabla las tiene): el runtime renderiza la columna de acciones (1 link por drill);
  //   con un solo drill, además habilita el doble-clic de fila. `carryCtx` se preserva en cada href.
  // `ssrComplete`: el tbody servido trae TODAS las filas (≤ TABLE_SSR_MAX_ROWS) — el runtime puede
  //   saltarse el render() inicial (que reconstruiría un tbody idéntico) si el estado es vacío.
  // `groupStart` (#451) solo viaja si la tabla lo declaró: sin él, el payload es el de siempre.
  const groupStart = node.groupStart === 'collapsed' ? node.groupStart : undefined
  // `groupSort` (#480) solo viaja si alguna columna declaró `sortBy`: `{campo que agrupa: campo de orden}`.
  const groupSort = groupSortOf(cols)
  // `groupDecl` (#45) solo viaja si la tabla declaró su jerarquía.
  const groupDecl = node.groupDecl
  const payload = JSON.stringify({ rows, cols: colMeta, drills, carryCtx: carry, fltQ, ssrComplete, ancla: node.ancla, stateKey, groupStart, groupSort, groupDecl }).replace(/</g, '\\u003c')

  // Pie con el contador de filas (TX-11 WP4·3): información del documento, no control — vive en la
  // CARA de cada tabla interactiva (el runtime lo puebla) y se imprime (estado honesto).
  return (
    `<section class="table vtable">${titleHtml}${chips}` +
    `<div class="vt-scroll"><table><thead><tr class="vt-head-row">${headCells}</tr></thead>` +
    `<tbody>${tbody}</tbody>${renderTableFoot(cols, rows, drills, hidden && node.groupDecl?.label ? { field: node.groupDecl.label, hidden } : undefined)}</table></div>` +
    `<div class="vt-count-foot" role="status" aria-live="polite"></div>` +
    `<script type="application/json" class="vtable-data">${payload}</script></section>`
  )
}

/**
 * #45 · Las columnas que nacen ocultas en una tabla con `group.label`: los niveles declarados (`by`),
 * nunca la propia columna de rótulos. `undefined` sin `label` o sin niveles: la tabla de siempre.
 */
export function labelHiddenOf(node: ResolvedNode): Set<string> | undefined {
  const g = node.groupDecl
  if (!g?.label || !g.by?.length) return undefined
  return new Set(g.by.filter((f) => f !== g.label))
}

/**
 * #480 · El mapa `{campo que agrupa: campo de orden}` de las columnas que declaran `sortBy` y siguen
 * siendo agrupables (`groupBy: false` lo rechaza el validador; si llegara, no entra). `undefined` si
 * ninguna lo declara: el payload y el runtime de una tabla sin la opción no cambian.
 */
export function groupSortOf(cols: TableColumn[]): Record<string, string> | undefined {
  let out: Record<string, string> | undefined
  for (const c of cols) {
    if (typeof c.sortBy !== 'string' || c.sortBy === '' || c.groupBy === false) continue
    if (!out) out = {}
    out[c.field] = c.sortBy
  }
  return out
}

function colorscaleRanges(cols: TableColumn[], rows: Record<string, unknown>[]): Record<string, { min: number; max: number }> {
  const ranges: Record<string, { min: number; max: number }> = {}
  const candidatas = magnitudeColumns(cols, rows)
  for (const c of cols) {
    if (!candidatas.has(c.field)) continue
    // Loop en vez de `Math.min(...nums)` / `Math.max(...nums)`: el spread de un arreglo de cientos de
    // miles de filas revienta el stack (RangeError: too many arguments). El loop es O(n) sin ese límite.
    let min = Infinity
    let max = -Infinity
    for (const r of rows) {
      const n = Number(r[c.field])
      if (Number.isNaN(n)) continue
      if (n < min) min = n
      if (n > max) max = n
    }
    ranges[c.field] = { min, max }
  }
  return ranges
}

/**
 * Columnas candidatas al color de magnitud (#210).
 *
 * El color de magnitud es una **afordancia de lectura**, de la misma familia que orden, filtro y
 * export: el spec declara QUÉ dato, la plataforma decide CÓMO se manipula. Por eso la candidatura no
 * la decide el spec sino el dato: toda columna cuyos valores son numéricos puede recibirlo.
 *
 * `colorscale: true` sobrevive con un rol distinto y honesto: **acota** las candidatas a las que el
 * autor del spec consideró relevantes. Si ninguna columna lo declara, candidatas son todas las
 * numéricas. En los dos casos el color nace APAGADO y lo enciende el lector desde la bandeja.
 */
export function magnitudeColumns(cols: TableColumn[], rows: Record<string, unknown>[]): Set<string> {
  const declaradas = cols.filter((c) => c.colorscale).map((c) => c.field)
  if (declaradas.length > 0) return new Set(declaradas)
  const numericas = cols
    .filter((c) => {
      let vistos = 0
      for (const r of rows) {
        const v = r[c.field]
        if (v == null || v === '') continue
        if (Number.isNaN(Number(v))) return false
        vistos++
      }
      return vistos > 0
    })
    .map((c) => c.field)
  return new Set(numericas)
}

/**
 * Posición del valor en la rampa de magnitud, como custom property — NO como color.
 *
 * Dos propiedades salen de emitir `--mag` en vez de un `background` resuelto:
 *
 * 1. **Nace apagado.** El color solo existe cuando el documento lleva `data-magnitude="on"`, que es
 *    el interruptor de la bandeja. Un `background` inline no se puede apagar sin re-renderizar, que
 *    es exactamente por qué el lector no tenía salida cuando la semántica del color no le calzaba.
 * 2. **La rampa la decide el theme, no esta función.** El hue y la saturación son variables CSS del
 *    theme. La rampa roja cableada acá (`hsl(8, …)` — hue 8 es rojo) es la que hizo leer «la cifra
 *    más grande es la más MALA» en un informe donde solo significaba «la más grande».
 */
function magnitudeVar(value: number, range?: { min: number; max: number }): string {
  if (!range || Number.isNaN(value) || range.max === range.min) return ''
  const t = (value - range.min) / (range.max - range.min)
  return ` style="--mag:${t.toFixed(4)}"`
}
