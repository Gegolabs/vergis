// Tipos compartidos del render de piezas — extraídos de render-html-piece.ts (NEXT · Ola 3·B).
// Módulo NEUTRAL de tipos: lo importan tanto render-html-piece como los renderers extraídos
// (render-table, …) sin crear ciclo de imports. Aquí no vive lógica, solo el contrato del árbol
// resuelto (ResolvedNode) y las opciones/señales del render.
import type { TopbarParams } from './topbar'
import type { TableFilters } from './table-filters'
import type { DashboardMeta, ThemeTokens } from './themes'
import type { NotasRenderContext, TablaAncla } from './notas-render'

export interface FilterSpec {
  dataset: string
  field: string
  label?: string
  multi?: boolean
}
export interface Interactive {
  datasets: Record<string, Record<string, unknown>[]>
  /** Los filtros disponibles que viven en la bandeja. */
  filters: FilterSpec[]
}
export interface PagesNav {
  items: { id: string; title: string }[]
  active: string
  /**
   * La vista PEDIDA que el spec NO declara (`?page=<id>` roto). Presente SOLO cuando hubo fallback a
   * la primera vista. Es texto crudo de la URL: el render lo trunca y lo escapa antes de emitirlo.
   */
  unknown?: string
}
/** Control de cabecera ya resuelto por Mira: opciones + valor(es) seleccionado(s). */
export interface ControlResolved {
  id: string
  /** Clave de contexto que fija (default = `id`); dos controles con igual `param` = llaves alternativas. */
  param?: string
  label: string
  /** Opciones: pares `{value, label}` (el render tolera `string[]` con label = value por compat). */
  options: (string | { value: string; label: string })[]
  /** Valor VIGENTE (la llave; multi: los valores unidos por ", "). */
  value: string
  /** Etiqueta del valor vigente para el print/summary (default = `value`). */
  displayLabel?: string
  /** Solo multi-select: los valores seleccionados. */
  values?: string[]
  /** `true` si el control es multi-select (grupo de checkboxes en la bandeja). */
  multi?: boolean
}
/**
 * Un filtro de bandeja ya resuelto por Mira (#82): sus opciones vigentes (cascadeadas) y la selección
 * efectiva. Su superficie es el tab «Controles» de la bandeja + un chip removible en la cara.
 * Semántica: SUSTRACCIÓN opcional (sin selección = documento completo) — a diferencia del control de
 * cabecera, que es ALCANCE (siempre acota).
 */
export interface FilterResolved {
  id: string
  label: string
  multi: boolean
  /**
   * Opciones vigentes. Pares `{value,label}` (#420): `value` es lo que viaja en `flt.<id>` y `label` lo
   * que se ve en la bandeja, el chip y el buscador. Se acepta también la cadena sola (= valor y rótulo).
   */
  options: (string | FilterOption)[]
  /** Selección efectiva, por `value`. */
  selected: string[]
}

/** Opción de un filtro de bandeja: llave que se bindea + rótulo visible (#420). */
export interface FilterOption {
  value: string
  label: string
}

/** Valor(es) de una clave de contexto a preservar en la navegación (multi-select → varios). */
export type CarryCtx = Record<string, string | string[]>
export interface RenderParams {
  piece: ResolvedNode
  title?: string
  theme?: string
  /** Paleta inicial del theme (default por tipo de PI; el usuario la cambia en la bandeja). */
  palette?: string
  meta?: DashboardMeta
  interactive?: Interactive
  /** PI multi-vista: barra de navegación de páginas (links `?page=<id>`). */
  pages?: PagesNav
  /** Controles de cabecera (server-side): selectores que fijan `:ctx.<id>` en las queries. */
  controls?: ControlResolved[]
  /** Contexto que toda navegación (nav de páginas, drills, selectores) debe preservar (p.ej. la semana). */
  carryCtx?: CarryCtx
  /** Capa de NOTAS (vergis#84): endpoints + CSRF + recorte vigente. Ausente ⇒ el PI se sirve sin
   *  sección de reportes y comentarios (p.ej. el render de un reporte congelado, que es read-only). */
  notas?: NotasRenderContext
  /** Filtros de bandeja resueltos (#82): control en la bandeja, chip en la cara. */
  filters?: FilterResolved[]
  /** Selección activa de filtros, a preservar en toda navegación (`flt.<id>` repetido). */
  fltCarry?: Record<string, string[]>
  /**
   * Modo PRINT (issue #65 · D4): el documento se rinde para PAPEL (el sidecar HTML→PDF, o el print
   * del navegador). Mismo pipeline, misma identidad, mismo árbol resuelto — pero sin maquinaria: sin
   * shell de bandeja, sin ningún `<script>` (en un motor de print el JS no corre, así que mandarlo
   * solo puede mentir) y con las tablas estáticas y completas. La CARA sí se conserva: banda de
   * contexto, chips de filtros y banner de staleness imprimen el estado bajo el que se generó.
   */
  print?: boolean
  /**
   * URL de descarga del PDF server-side de ESTE documento (issue #65 · D9). Presente ⇒ la bandeja
   * emite el grupo «Descargar» con el botón «Descargar PDF». Ausente ⇒ no existe el botón (la feature
   * está apagada: sin `VERGIS_PDF_SERVICE_URL` no hay ni endpoint ni botón — el mismo `if`).
   */
  pdfUrl?: string
  /** #422 · Sellos de solo lectura de la banda de contexto: las claves recibidas por el drill. */
  contextSeals?: { key: string; label: string; value: string }[]
  /** #422 · Cadena de regreso (de la vista más cercana a la más antigua): título del spec + su query. */
  back?: { title: string; query: string }[]
  /** #422 · Query de ESTA vista: cada drill desde ella la lleva como `from`. */
  drillFrom?: string
  /** #422 · Llave de la vista para el estado de sus tablas (sin la cadena de regreso). */
  stateKey?: string
  /** #458 · Lo que conservan los enlaces de los filtros de bandeja (aplicar, quitar, limpiar): el ctx
   *  COMPLETO de la vista —carry de cabecera + claves del drill— y su `from`. Ausente ⇒ solo el carry. */
  fltNav?: { ctx: CarryCtx; from?: string }
  /**
   * CAP-234 · Filtros fijados en la barra superior por el dueño del PI: ids de `filters:` en el orden
   * de la barra. Es el MISMO filtro que el de la bandeja (un solo estado, `flt.<id>`); fijarlo lo repite
   * arriba con su valor y le quita el chip. Ausente o vacío ⇒ el render es el de siempre, byte a byte.
   * En papel se ignora: el fijado es una comodidad de pantalla, no estado del documento.
   */
  pinned?: string[]
  /**
   * CAP-234 · Presente SOLO si quien mira es dueño del PI según el store de gobierno: la bandeja pinta
   * el alfiler de cada filtro (un formulario a `action` con el CSRF de `/config`). El serving nunca lo
   * manda sin store de gobierno, aunque sin store todos «sean dueños» (work/021 §2.6). `refs` es la
   * lista GUARDADA completa (`flt:<id>`, huérfanos incluidos): decide qué alfiler dice «fijado» y si el
   * tope está lleno.
   */
  pinOwner?: { action: string; csrf: string; refs: string[] }
  /**
   * CAP-238 · La barra superior de la plataforma: las marcas de la instancia, el destino del título y
   * el avatar. La manda el serving SOLO para la página viva de un PI; ausente (papel, congelado, vistas
   * previas) ⇒ la cabecera del theme de siempre. En papel se ignora.
   */
  topbar?: TopbarParams
  /**
   * Filtros de COLUMNA de las tablas interactivas (clave = posición de la tabla en el documento) que el
   * papel debe respetar: solo los trae el PDF (`?tf=`). Ausente ⇒ las tablas salen completas, como siempre.
   */
  tableFilters?: TableFilters
  /**
   * CAP-239 · MODO REPORTE: el árbol es un reporte congelado y la página es su vista de trabajo (o, con
   * `print`, su PDF). Lo manda la vista de `/reportes/<id>`; ausente ⇒ el render de siempre, byte a byte.
   */
  reporte?: ReporteDocumento
}

/**
 * Lo que el modo reporte agrega a la página: lo compone quien conoce el reporte (dueño, nombre,
 * anotaciones) y el render lo ubica. Los HTML llegan YA escapados: el render no los interpreta.
 */
export interface ReporteDocumento {
  /** El nombre del reporte: `<title>` de la página y la vista de la barra («Reportes › <nombre>»). */
  nombre: string
  /** Pantalla: la identificación y las acciones, arriba del cuerpo, bajo la barra. */
  identificacion?: string
  /** Pantalla: lo que va entre la identificación y el cuerpo (la franja del reporte completo). */
  antesDelCuerpo?: string
  /** Pantalla: el panel «Anotaciones» de la bandeja y cuántas hay (el botón de la barra lo dice). */
  anotaciones?: { panel: string; total: number }
  /** Pantalla: CSS propio de la vista (va con el resto del CSS, arriba). */
  css?: string
  /** Pantalla: lo que va al final del body (los scripts de la vista). */
  tail?: string
  /** Papel: la cabecera de documento (HTML) y el texto del pie de cada página (texto plano). */
  papel?: { cabecera: string; pie: string }
}

export interface TableColumn {
  field: string
  label?: string
  format?: string
  align?: string
  colorscale?: boolean
  /** Override del auto-on: orden por esta columna (default: true). */
  sortable?: boolean
  /** Override del auto-on: búsqueda por esta columna (default: true). */
  searchable?: boolean
  /**
   * Embudo de la columna. Dos cosas distintas según el tipo del valor:
   *
   * - **Booleano** — override del auto-on de la faceta: `true` fuerza embudo (y agrupable),
   *   `false` lo quita; sin declarar, la heurística de cardinalidad decide (`vtIsCategorical`).
   * - **String** — fija la CLASE de embudo de la columna y **prevalece sobre la heurística del
   *   dato** (`vtIsNumericCol` / `vtIsDateCol`): `'vals'` lista de valores distintos, `'num'`
   *   filtros de número (atajos + operador), `'date'` rango de fechas. Un string implica además
   *   que la columna SÍ tiene embudo. Es la salida para los identificadores numéricos —un
   *   «Id Persona», un folio, un número de documento— a los que «Positivos / Negativos / En cero»
   *   no les dice nada: `filter: vals` les devuelve la lista de valores.
   *
   * Cualquier otro string es error de DSL.
   */
  filter?: boolean | 'vals' | 'num' | 'date'
  /** Override de la heurística: disponible para agrupar (default: igual que filter). */
  groupBy?: boolean
  /**
   * #84 · La columna identifica la fila. Hoy lo usa el papel: si la tabla no cabe en el ancho de la
   * página ni con la letra más chica y hay que partirla en bloques de columnas, cada bloque repite las
   * columnas que lo declaran. Sin ninguna declarada, se repiten las `groupBy: true` y, si tampoco
   * hay, la primera columna que distingue filas.
   */
  rowHeader?: boolean
  /**
   * #480 · Campo de orden de los grupos de esta columna: al agrupar por ella, los grupos se ordenan por
   * el valor de `sortBy` (un campo del dataset que no necesita mostrarse) y se rotulan con el de
   * `field`. Sin declarar, los grupos van en el orden natural de su etiqueta. Implica `groupBy` (la
   * columna queda disponible para agrupar), igual que un `filter` string implica embudo.
   */
  sortBy?: string
  /**
   * Agregado al pie de la tabla para ESTA columna (#314), opt-in: `sum` · `avg` · `count`.
   * Ya NORMALIZADO por compose (el DSL admite `true` como alias de `sum`).
   */
  total?: 'sum' | 'avg' | 'count'
  /** #421 · salida de la convención de signo: `plain` = los negativos de esta columna no se pintan de rojo. */
  negative?: 'plain'
  /**
   * #441 · Color de celda por valor categórico: `{<valor>: <tono>}`. El valor se compara normalizado
   * (`vtToneKey`: sin mayúsculas, sin tildes, sin espacios de borde); el tono es un nombre del
   * vocabulario cerrado `TABLE_TONES`. Un valor sin tono declarado queda neutro.
   */
  tones?: Record<string, string>
}
export interface Aggregation {
  dataset?: string
  op: 'sum' | 'ratio' | 'avg' | 'count' | 'min' | 'max' | 'count_distinct'
  field?: string
  num?: string
  den?: string
}

/**
 * Criterio de orden de las categorías de un `distribution`, YA NORMALIZADO por compose (#81).
 * El DSL declara `sort: magnitude | chrono | value:<serie>` (o el token legacy `-campo`); compose lo
 * resuelve contra las métricas declaradas y el render solo lo aplica.
 * - `magnitude` — orden por magnitud descendente (contrato histórico; en agrupado, por la SUMA de las
 *   series). Es el default cuando el spec no declara `sort`.
 * - `chrono` — NO se re-ordena: manda el orden de llegada de las filas, es decir el `ORDER BY` del
 *   SQL, que es quien conoce el calendario. El motor NO parsea meses ni fechas.
 * - `value` — orden por UNA serie declarada (`field`, con su `label` para trazar el spec).
 * - `field` — token legacy (`-campo` / `campo`) del modo mono; compose ya pre-ordenó las filas.
 */
export type ChartSort =
  | { kind: 'magnitude' }
  | { kind: 'chrono' }
  | { kind: 'value'; field: string; label: string }
  | { kind: 'field'; field: string; desc: boolean }

export interface ResolvedNode {
  layout?: string
  columns?: number
  elements?: ResolvedNode[]
  type?: string
  content?: string
  value?: unknown
  label?: string
  format?: string
  accent?: string
  /** #421 · `plain` = el valor de este `kpi`/`dato` no se pinta de rojo aunque sea negativo. */
  negative?: 'plain'
  comparison?: unknown
  comparisonLabel?: string
  agg?: Aggregation
  comparisonAgg?: Aggregation
  size?: string
  span?: number
  rows?: Record<string, unknown>[]
  dimensionField?: string
  metricField?: string
  /** `distribution` multi-métrica: 2+ series agrupadas (barras). Presente ⇒ modo agrupado. */
  metricsSpec?: { field: string; label: string }[]
  /** `distribution` agrupado: apila las series en vez de yuxtaponerlas (#203). */
  stacked?: boolean
  /** `distribution` apilado: rótulo con el TOTAL de cada barra (#359). Encendido salvo `false`. */
  totals?: boolean
  /** `distribution` multi-serie y `series`: posición de la leyenda (#365). Ausente = `top` (CV-05). */
  legend?: 'top' | 'right'
  /** `distribution`: criterio de orden de las categorías, ya normalizado por compose (#81). */
  sortSpec?: ChartSort
  orientation?: string
  title?: string
  /** `series`: campo del eje x (categórico/ordinal; el SQL manda el orden de las filas). */
  xField?: string
  /** `series`: 1..N series (formato wide, una columna por serie). */
  seriesSpec?: { field: string; label: string }[]
  /** `series`: rotula cada línea con el nombre de su serie, en su último punto. Ausente = apagado. */
  seriesNames?: boolean
  columnsSpec?: TableColumn[]
  labelField?: string
  presentField?: string
  totalField?: string
  pctField?: string
  thresholds?: { green?: number; yellow?: number }
  dataset?: string
  summary?: { value?: unknown; label?: string; format?: string; accent?: string; agg?: Aggregation; dataset?: string }
  /** Tabla: `false` desactiva la interactividad (orden/filtro/búsqueda/agrupar) → tabla estática. */
  interactive?: boolean
  /** Tabla: acciones de drill-through por fila (a la vista `to` pasando las claves `by`). */
  drills?: Drill[]
  /** #451 · Tabla: al agrupar desde la bandeja, los grupos nacen colapsados. Ausente = expandidos (como siempre). */
  groupStart?: 'collapsed'
  /**
   * #45 · Tabla: la jerarquía DECLARADA por el spec (`group.by` · `label` · `open` · `subtotal`). Presente
   * solo si la tabla declara alguna de esas llaves; `start` ya viene traducido a `open` (collapsed = 0,
   * expanded = 'all'). Ausente ⇒ la tabla, su payload y su runtime son los de siempre, byte a byte.
   */
  groupDecl?: TableGroupDecl
  /** Tabla: llave de negocio heredada de los reportes congelados con versiones anteriores. Mira ya no
   *  la emite; no ofrece ningún gesto (el comentario es del PI). */
  ancla?: TablaAncla
}

/**
 * #45 · Jerarquía declarada de una tabla interactiva.
 * - `by`: niveles con que abre la tabla, en orden de anidamiento (el lector los cambia en la bandeja).
 * - `label`: columna única de rótulos; las columnas que son niveles de agrupación se ocultan, la cabecera
 *   de grupo muestra solo el valor y la hoja muestra este campo con la sangría de su profundidad.
 * - `open`: los grupos de profundidad < `open` nacen abiertos y el resto cerrados (`'all'` = todos abiertos).
 * - `subtotal`: `head` (el subtotal en la cabecera del grupo) o `foot` (fila de cierre bajo el detalle;
 *   con el grupo cerrado, el número vuelve a la cabecera).
 */
export interface TableGroupDecl {
  by?: string[]
  label?: string
  open?: number | 'all'
  subtotal?: 'head' | 'foot'
}

/** Una acción de drill-through: a la vista `to`, pasando una o más claves de contexto `by`. */
export interface Drill {
  to: string
  by: string[]
  label?: string
}

export interface RenderOpts {
  tokens: ThemeTokens
  /** Mapa hex→CSS var para abrir los colores horneados del SVG al conmutador de Apariencia (#78). */
  chartVars?: Record<string, string>
  /**
   * Sufijo de query con los filtros de bandeja activos (`&flt.k=v…`), YA serializado. Se calcula una
   * vez server-side y se anexa a todo href de navegación (drills incluidos), también en el runtime
   * client-side de la tabla — así el carry de los `flt.` no se re-implementa en dos lugares.
   */
  fltQ?: string
  /** #422 · llave de la VISTA (página + ctx efectivo + filtros) bajo la que la tabla guarda su estado. */
  stateKey?: string
  interactive: boolean
  /** Modo PRINT (issue #65 · D5): las tablas se rinden estáticas y COMPLETAS (sin runtime, sin
   *  scroll-wrapper, sin payload JSON, sin drills) hasta `TABLE_PRINT_MAX_ROWS`. */
  print?: boolean
  /** Papel: filtros de columna por posición de tabla interactiva (ver `RenderParams.tableFilters`). */
  tableFilters?: TableFilters
  /** Papel: contador de tablas interactivas ya vistas (la posición que casa con `tableFilters`). Lo lleva el render. */
  printTableSeq?: number
  /** Contexto a preservar en los hrefs de drill (p.ej. la semana del control de cabecera). */
  carry: CarryCtx
  /** Señales que el render acumula para decidir qué CSS/runtime inyectar arriba. Evita re-inspeccionar
   *  el HTML ya emitido (`body.includes('class="table vtable"')`), frágil ante un rename de clase. */
  signals: RenderSignals
}

/** Qué features aparecieron en el árbol renderizado (las marca quien las emite, no un sniff de string). */
export interface RenderSignals {
  /** Hay al menos una tabla INTERACTIVA (runtime de orden/filtro/búsqueda + bandeja + CSS interactivo). */
  interactiveTable: boolean
  /** Hay celdas de acciones de drill (`vt-actions`) → requiere DRILL_ACTIONS_CSS. */
  drillActions: boolean
  /** Hay al menos una celda con color de magnitud emitido (#210) → requiere MAGNITUDE_CSS y el
   *  interruptor de la bandeja. La marca quien la emite: un interruptor que no enciende nada es
   *  peor que su ausencia, y una tabla ESTÁTICA también puede traer magnitud. */
  magnitude: boolean
  /** Hay al menos una tabla con pie de totales (#314) → requiere TABLE_TOTALS_CSS. También en una
   *  tabla estática o en papel, que no reciben el CSS interactivo. */
  tableTotals: boolean
  /** #78 · Hay al menos una tabla en papel → requiere PAPEL_TABLA_CSS (flujo en bloque y escalones). */
  printTable?: boolean
  /** #441 · Hay al menos una columna con `tones` → requiere TABLE_TONES_CSS y el runtime con tonos. */
  tableTones?: boolean
  /** #451 · Hay al menos una tabla interactiva con `group.start: collapsed` → runtime con esa variante. */
  tableGroupsCollapsed?: boolean
  /** #480 · Hay al menos una tabla interactiva con una columna `sortBy` → runtime con el orden de grupos. */
  tableGroupSort?: boolean
  /** #45 · Hay al menos una tabla interactiva con jerarquía declarada (`group.by|label|open|subtotal`). */
  tableGroupDecl?: boolean
}
