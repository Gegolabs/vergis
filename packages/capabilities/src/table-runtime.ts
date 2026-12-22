/**
 * Runtime de la tabla interactiva — lógica PURA, compartida entre Node y el navegador.
 *
 * Una sola fuente de verdad: estas funciones se testean en Node y se EMBEBEN en el
 * HTML vía `.toString()` (ver `TABLE_RUNTIME_SOURCE`). No hay reimplementación paralela
 * en el cliente → cero drift entre lo testeado y lo servido.
 *
 * Todo opera sobre las filas YA materializadas y RLS-filtradas por el push-down. Orden,
 * filtro, búsqueda y agrupación son presentación pura, client-side: el consumidor solo
 * reordena lo que ya tiene permitido ver (authz-blind, sin queries nuevas).
 *
 * IMPORTANTE: cada función es autocontenida o referencia solo a sus pares de este módulo,
 * porque se concatenan dentro de un mismo IIFE en el navegador. No introducir dependencias
 * externas (imports, globals de Node) en las funciones marcadas como runtime.
 */

export interface VtState {
  /** Orden activo: campo + dirección. `field` vacío = sin orden (orden de origen). */
  sort: { field: string; dir: 'asc' | 'desc' }
  /** Búsqueda global (todas las columnas). */
  globalSearch: string
  /** Búsqueda por columna: field → substring. */
  colSearch: Record<string, string>
  /** Filtros faceteados: field → valores seleccionados (vacío = sin filtro en ese campo). */
  facets: Record<string, string[]>
  /** Columna por la que agrupar (categorización). Vacío = tabla plana. */
  groupBy: string
  /** Campos sobre los que corre la búsqueda GLOBAL. Si está definido, la búsqueda se limita a ellos
   *  (las columnas mostradas y buscables) — así no matchea campos ocultos del payload (tokens de
   *  anotación, claves de drill). Ausente → todos los campos de la fila (back-compat). */
  searchCols?: string[]
  /** Filtros de NÚMERO por columna: field → rango. Ausente/vacío = sin filtro numérico
   *  (opcional por back-compat: un estado construido antes de esta capacidad sigue siendo válido). */
  numFilters?: Record<string, VtNumFilter>
  /** Filtros de FECHA por columna: field → rango ISO. Ausente/vacío = sin filtro de fecha
   *  (opcional por back-compat, igual que `numFilters`: un estado guardado antes de esta
   *  capacidad sigue siendo válido y se lee como «sin filtro»). */
  dateFilters?: Record<string, VtDateFilter>
}

/**
 * Rango de un filtro de número sobre una columna. Cada borde es opcional y trae su inclusividad:
 * `> 0` = `{min:0, minIncl:false}` · `< 0` = `{max:0, maxIncl:false}` ·
 * `= 0` = `{min:0, max:0, minIncl:true, maxIncl:true}` · `entre a y b` = ambos bordes inclusivos.
 * Un filtro sin `min` ni `max` NO existe: se borra del estado en vez de guardarse vacío.
 */
export interface VtNumFilter {
  min?: number
  max?: number
  minIncl?: boolean
  maxIncl?: boolean
}

/**
 * Rango de un filtro de FECHA sobre una columna, en ISO `YYYY-MM-DD`. Ambos bordes son opcionales
 * y ambos son INCLUSIVOS —«del 1 al 31 de julio» incluye el 1 y el 31—: a diferencia del filtro de
 * número no hay operadores estrictos, porque un rango de fechas se pide por sus extremos y no por
 * «mayor que». Un filtro sin `min` ni `max` NO existe: se borra del estado en vez de guardarse vacío.
 */
export interface VtDateFilter {
  min?: string
  max?: string
}

/** Normaliza para comparar: minúsculas + sin acentos. */
export function vtNorm(s: unknown): string {
  return String(s == null ? '' : s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}

/** ¿La columna es numérica? (todos los valores no vacíos parsean a número). */
export function vtIsNumericCol(rows: Record<string, unknown>[], field: string): boolean {
  let seen = false
  for (const r of rows) {
    const v = r[field]
    if (v == null || v === '') continue
    seen = true
    if (typeof v === 'number') continue
    if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) continue
    return false
  }
  return seen
}

/**
 * ¿La columna es de FECHA? Todos sus valores no vacíos son fechas ISO `YYYY-MM-DD`, con hora
 * opcional (`T`/espacio + `HH:MM[:SS]`). La regla es DELIBERADAMENTE estricta: un folio `20260703`
 * o un `2026-7-3` no califican, porque un falso positivo cambiaría el popover de una columna que
 * no es de fechas y le quitaría al lector la lista de valores que sí le servía.
 *
 * Se evalúa DESPUÉS de `vtIsNumericCol`: una columna numérica jamás es de fecha (un año suelto,
 * `2026`, es un número). Autocontenida (la regex es local): viaja al browser vía `.toString()`.
 */
export function vtIsDateCol(rows: Record<string, unknown>[], field: string): boolean {
  const re = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/
  let seen = false
  for (const r of rows) {
    const v = r[field]
    if (v == null || v === '') continue
    seen = true
    if (typeof v === 'string' && re.test(v.trim())) continue
    return false
  }
  return seen
}

/**
 * CLASE DE EMBUDO de una columna — la decisión única que antes vivía repartida en `buildPop`.
 *
 * Manda la COLUMNA cuando declara su clase (`filter: 'vals' | 'num' | 'date'`, CAP-192): un
 * identificador numérico —«Id Persona», un folio, un número de documento— no quiere «Positivos /
 * Negativos / En cero», quiere su lista de valores, y el dato solo no puede saberlo. Si no la
 * declara, la decide el DATO, en este orden: numérica → `num`, de fecha → `date`, si no → `vals`.
 *
 * PURA y autocontenida: viaja al browser vía `.toString()` como el resto de PURE_FNS.
 */
export function vtPopKind(
  rows: Record<string, unknown>[],
  field: string,
  declared?: boolean | string,
): 'num' | 'date' | 'vals' {
  if (declared === 'num' || declared === 'date' || declared === 'vals') return declared
  if (vtIsNumericCol(rows, field)) return 'num'
  if (vtIsDateCol(rows, field)) return 'date'
  return 'vals'
}

/** Valores distintos de una columna (como strings), preservando orden de aparición. */
export function vtDistinct(rows: Record<string, unknown>[], field: string): string[] {
  const seen: Record<string, boolean> = {}
  const out: string[] = []
  for (const r of rows) {
    const k = String(r[field] == null ? '' : r[field])
    if (!seen[k]) {
      seen[k] = true
      out.push(k)
    }
  }
  return out
}

/**
 * ORDEN NATURAL de un conjunto de valores de columna (#285) — el orden en que una persona los
 * escribiría, no el alfabético del `localeCompare`.
 *
 * La regla la decide el CONJUNTO, jamás el par: un comparador que cambia de modo según cada par es
 * no-transitivo y `Array.sort` devuelve órdenes arbitrarios (la misma disciplina que `vtIsNumericCol`
 * en `vtApply`). Se prueba una familia tras otra sobre los valores no vacíos, y basta que UNO no
 * califique para caer a la siguiente:
 *
 * 1. Todos numéricos → ascendente por número (`2` antes que `10`).
 * 2. Todos fecha ISO `YYYY-MM-DD[…]` → lexicográfico, que en ISO ES el cronológico.
 * 3. Todos `prefijo alfabético corto + número` con EL MISMO prefijo (`W1 W2 … W10`, `Q1 Q2`,
 *    `S-3`) → por el número. El mismo prefijo es condición: `A1` junto a `B2` no es una serie.
 * 4. Todos nombres de mes en español o inglés, completos o abreviados a tres letras, insensibles
 *    a mayúsculas, acentos y punto final → orden calendario (`Enero` antes que `Abril`).
 * 5. Si no califica ninguna → `vtNorm(a).localeCompare(vtNorm(b))`, el orden de siempre.
 *
 * El vacío `''` va SIEMPRE al final, sea cual sea la familia: no es un valor de la serie.
 * Dentro de una familia, los empates (dos `W3`, un mes repetido) se desempatan por texto para que
 * el resultado sea determinista.
 *
 * AUTOCONTENIDA a propósito —la tabla de meses es local, sin closures ni imports— salvo por su par
 * `vtNorm`, que también viaja en `PURE_FNS`: esta función se emite al navegador vía `.toString()`.
 */
export function vtSortValues(vals: string[]): string[] {
  // Nombres de mes es/en, completos y abreviados a 3 letras, ya normalizados (minúsculas, sin
  // acentos). `mar`/`may`/`jun`/`jul` valen para los dos idiomas porque coinciden en el mismo mes.
  const MONTHS: Record<string, number> = {
    enero: 1, ene: 1, january: 1, jan: 1,
    febrero: 2, feb: 2, february: 2,
    marzo: 3, mar: 3, march: 3,
    abril: 4, abr: 4, april: 4, apr: 4,
    mayo: 5, may: 5,
    junio: 6, jun: 6, june: 6,
    julio: 7, jul: 7, july: 7,
    agosto: 8, ago: 8, august: 8, aug: 8,
    septiembre: 9, setiembre: 9, september: 9, sep: 9, sept: 9, set: 9,
    octubre: 10, oct: 10, october: 10,
    noviembre: 11, nov: 11, november: 11,
    diciembre: 12, dic: 12, december: 12, dec: 12,
  }
  const RE_PREFIX = /^\s*([A-Za-z]{1,3})\s*-?\s*(\d+)\s*$/
  const RE_ISO = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/
  const monthKey = function (s: string): string {
    return vtNorm(s).trim().replace(/\.$/, '')
  }
  const items: string[] = []
  const blanks: string[] = []
  for (const v of vals) {
    const s = String(v == null ? '' : v)
    if (s.trim() === '') blanks.push(s)
    else items.push(s)
  }
  const every = function (fn: (s: string) => boolean): boolean {
    if (items.length === 0) return false
    for (const s of items) if (!fn(s)) return false
    return true
  }
  let cmp: ((a: string, b: string) => number) | null = null
  if (every((s) => !Number.isNaN(Number(s.trim())))) {
    cmp = (a, b) => Number(a.trim()) - Number(b.trim())
  } else if (every((s) => RE_ISO.test(s.trim()))) {
    cmp = (a, b) => (a.trim() < b.trim() ? -1 : a.trim() > b.trim() ? 1 : 0)
  } else if (
    every((s) => RE_PREFIX.test(s)) &&
    every((s) => {
      const m = s.match(RE_PREFIX) as RegExpMatchArray
      const p0 = (items[0].match(RE_PREFIX) as RegExpMatchArray)[1]
      return m[1].toLowerCase() === p0.toLowerCase()
    })
  ) {
    cmp = (a, b) =>
      Number((a.match(RE_PREFIX) as RegExpMatchArray)[2]) - Number((b.match(RE_PREFIX) as RegExpMatchArray)[2])
  } else if (every((s) => MONTHS[monthKey(s)] != null)) {
    cmp = (a, b) => MONTHS[monthKey(a)] - MONTHS[monthKey(b)]
  }
  const out = items.slice().sort(function (a, b) {
    const c = cmp ? cmp(a, b) : 0
    return c !== 0 ? c : vtNorm(a).localeCompare(vtNorm(b))
  })
  return out.concat(blanks)
}

/**
 * ¿Columna categórica? (apta para faceta de filtro y para agrupar). Heurística: no numérica
 * y de baja cardinalidad. `override` (true/false) gana sobre la heurística.
 *
 * El `filter` de una columna puede llegar como STRING (la clase de embudo declarada, CAP-192).
 * Ese string NO gobierna acá: declara de qué clase es el embudo, no que la columna sea agrupable
 * —`filter: vals` sobre «Id Persona» no vuelve útil «agrupar por Id Persona»—. Para la agrupación
 * manda `groupBy` explícito o la heurística, como siempre.
 */
export function vtIsCategorical(
  rows: Record<string, unknown>[],
  field: string,
  override?: boolean | string,
): boolean {
  if (override === true) return true
  if (override === false) return false
  if (rows.length === 0) return false
  if (vtIsNumericCol(rows, field)) return false
  const n = vtDistinct(rows, field).length
  // Categórica = ≤25 valores distintos (faceta manejable) Y con repetición (distinct < filas:
  // si cada fila es única no hay valor de agrupar/filtrar). Escala a tablas grandes (cap 25).
  const cap = Math.min(25, rows.length - 1)
  return n >= 1 && n <= cap
}

/**
 * #421 · ¿El valor MOSTRADO es negativo? Decide sobre el texto ya formateado, no sobre el crudo: un
 * `-0,4` con `int_0` se muestra `0` y no se pinta, y un `-0` de `abbr` ya sale `0`. Negativo = el texto
 * empieza con el signo (`-` o `−`), sigue con dígitos y separadores, tiene al menos un dígito distinto
 * de cero y termina, a lo sumo, en `%`, `K` o `M`. Una fecha (`2026-10-21`), un guion suelto (`—`, `-`)
 * o un texto que empieza con guion no son números negativos y no se pintan.
 *
 * Es la ÚNICA regla: la usan el SSR (`render-table`, `render-html-piece`) y el runtime del cliente.
 * Si divergen, la tabla hidratada y la SSR se pintan distinto (el mismo modo de falla que cuidan
 * `vtNKey` y `vtColorBg`). AUTOCONTENIDA: viaja al browser vía `.toString()` (PURE_FNS).
 */
export function vtIsNeg(text: unknown): boolean {
  const s = String(text == null ? '' : text).trim()
  return /^[-\u2212]\s?[\d.,]*[1-9][\d.,]*\s?(%|K|M)?$/.test(s)
}

/**
 * #421 · La clase de signo de una celda: ` vt-neg` si el valor mostrado es negativo, la columna (o el
 * elemento) no declaró la salida `negative: plain` y el valor CRUDO es numérico (number o string
 * numérico, como el BIGINT de un driver SQL): un texto que empieza con «-5» en una columna de texto no
 * es una cifra. Vacío en otro caso. AUTOCONTENIDA salvo `vtIsNeg` (en PURE_FNS): viaja al browser vía
 * `.toString()`.
 */
export function vtNegCls(negative: unknown, text: unknown, raw: unknown): string {
  if (negative === 'plain') return ''
  const numeric = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '' && !Number.isNaN(Number(raw)))
  return numeric && vtIsNeg(text) ? ' vt-neg' : ''
}

/**
 * #422 · La llave bajo la que una tabla guarda su estado en `sessionStorage`: el path del PI, la llave
 * de la VISTA que calcula el servidor (página + ctx efectivo + filtros, sin la cadena de regreso) y la
 * posición de la tabla en el documento. Sin llave de vista (PI de una sola vista) cae a la query.
 * AUTOCONTENIDA: viaja al browser vía `.toString()` (PURE_FNS).
 */
export function vtStateKey(path: string, viewKey: string | undefined, search: string, idx: number): string {
  return 'vt-state:' + path + '|' + (viewKey || String(search || '').replace(/^\?/, '')) + '#' + idx
}

/** #462 · Alto mínimo de la caja de una tabla: por debajo, una caja «que cabe» ya no deja leer filas. */
export const VT_FIT_MIN = 240
/** #462 · Aire entre el fondo de la caja y el borde inferior de la ventana (la barra no queda rasante). */
export const VT_FIT_GAP = 16

/**
 * #462 · Alto máximo de la caja de una tabla (`.vt-scroll`), en px, para que su fondo —la barra de
 * desplazamiento horizontal y las últimas filas— quede DENTRO de la pantalla.
 *
 * Antes era un `70vh` fijo, ciego a lo que la tabla tiene encima (cabecera, navegación, controles,
 * chips, aviso de frescura): con todo eso, el fondo de la caja quedaba bajo el pliegue y en una tabla
 * ancha la barra horizontal no se veía. Ahora:
 *
 * - Si desde donde empieza la caja hasta el borde inferior queda al menos `min`, la caja mide eso: su
 *   fondo se ve al cargar, sin desplazar la página.
 * - Si no (la tabla vive más abajo, tras gráficos), la caja mide lo que deja la banda de contexto
 *   pegajosa (`stickyH`): al llegar a la tabla, entera en pantalla con su barra horizontal.
 *
 * `topDoc` es el borde superior de la caja medido en el DOCUMENTO (no en la ventana), para que el
 * resultado no dependa de cuánto se haya desplazado la página. AUTOCONTENIDA (PURE_FNS).
 */
export function vtFitHeight(viewH: number, topDoc: number, stickyH: number, min: number, gap: number): number {
  const below = Math.floor(viewH - topDoc - gap)
  if (below >= min) return below
  return Math.max(min, Math.floor(viewH - stickyH - gap))
}

/**
 * #422 · ¿Se restituye el estado guardado? Solo al VOLVER: por atrás/adelante del navegador
 * (`PerformanceNavigationTiming.type === 'back_forward'`) o por una miga de regreso (`vret=1` en la
 * query). Una entrada nueva (enlace, pestaña, recarga) parte limpia. AUTOCONTENIDA (PURE_FNS).
 */
export function vtShouldRestore(navType: unknown, search: string): boolean {
  if (navType === 'back_forward') return true
  return /(^|[?&])vret=1(&|$)/.test(String(search || ''))
}

/**
 * #441 · Vocabulario CERRADO de tonos de celda: nombres del sistema de diseño (los mismos colores
 * semánticos del theme), nunca hex. `neutral` declara a propósito «sin color» (p. ej. un estado
 * «Eliminado» que se lee en blanco). El tema define, por paleta, el fondo y el texto de cada uno
 * con contraste AA (`--tone-<t>-bg` / `--tone-<t>-fg`).
 */
export const TABLE_TONES = ['green', 'blue', 'red', 'yellow', 'orange', 'purple', 'gray', 'neutral'] as const

/**
 * #441 · Llave de comparación de un valor categórico: sin tildes (NFD sin marcas combinantes), sin
 * mayúsculas y sin espacios de borde. `Sin Información`, `SIN INFORMACION` y ` sin información `
 * dan la misma llave. Un valor nulo da `''`. AUTOCONTENIDA: viaja al browser vía `.toString()`.
 */
export function vtToneKey(value: unknown): string {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
}

/**
 * #441 · La clase de tono de una celda: ` vt-tone vt-tone-<t>` si la columna declaró `tones` y el
 * valor CRUDO cae (normalizado) en una de sus llaves; vacío en otro caso — un valor sin tono queda
 * neutro. El tono se acepta solo si es una palabra en minúsculas (el validador ya cerró el
 * vocabulario; acá solo se impide inyectar una clase arbitraria si el render se invoca suelto).
 * Es la ÚNICA regla: la usan el SSR (`render-table`) y el runtime del cliente.
 * AUTOCONTENIDA salvo `vtToneKey`: viaja al browser vía `.toString()`.
 */
export function vtToneCls(tones: unknown, raw: unknown): string {
  if (tones == null || typeof tones !== 'object') return ''
  const k = vtToneKey(raw)
  if (k === '') return ''
  const map = tones as Record<string, unknown>
  for (const key in map) {
    if (vtToneKey(key) !== k) continue
    const t = map[key]
    return typeof t === 'string' && /^[a-z]+$/.test(t) ? ' vt-tone vt-tone-' + t : ''
  }
  return ''
}

/** Formatea un valor de celda en el cliente (espejo del formatValue del render). */
export function vtFormat(value: unknown, format?: string): string {
  // Los drivers SQL entregan los enteros de 64 bits como STRING para no perder precisión (p. ej.
  // SUM sobre BIGINT) — un `format` numérico debe formatear también el string numérico. Un entero
  // se agrupa SOBRE el string (convertir a Number perdería dígitos más allá de MAX_SAFE_INTEGER);
  // un string no numérico sigue su camino normal (se sirve tal cual, sin romper el render).
  // AUTOCONTENIDO a propósito: esta función viaja al browser vía `.toString()` (PURE_FNS).
  if (typeof value === 'string' && (format === 'int_0' || format === 'percent_1' || format === 'percent' || format === 'abbr')) {
    const s = value.trim()
    if (format === 'int_0' && /^[+-]?\d+$/.test(s)) {
      const digits = s.replace(/^[+-]/, '').replace(/^0+(?=\d)/, '')
      const neg = s.charAt(0) === '-' && digits !== '0' ? '-' : ''
      return neg + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    }
    if (s !== '' && !Number.isNaN(Number(s))) return vtFormat(Number(s), format)
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '—'
    if (format === 'int_0')
      return new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(Math.round(value))
    if (format === 'percent_1') return (value * 100).toFixed(1) + '%'
    if (format === 'percent') return Math.round(value * 100) + '%'
    // `abbr` — magnitud abreviada es-CL para rótulos de chart, donde el ancho de la marca es el
    // presupuesto: `1,2M` · `340K` · `2.500M`. Escalera de DOS sufijos a propósito: K (miles) y M
    // (millones). NO se usa «B»: en español «billón» es 10^12, así que 2,5e9 se rotula `2.500M`
    // (millones, la unidad idiomática en Chile) en vez de un `2,5B` que se leería mil veces mayor.
    // Coma decimal y punto de miles como el resto del formateador; un decimal solo si la mantisa es
    // menor a 100 (con más dígitos el decimal no aporta y roba ancho), y se poda el `,0`.
    if (format === 'abbr') {
      const abs = Math.abs(value)
      const [div, suffix] = abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : [1, '']
      const mant = value / div
      const decimals = Math.abs(mant) < 100 && suffix !== '' ? 1 : 0
      const txt = new Intl.NumberFormat('es-CL', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(mant)
      const trimmed = decimals ? txt.replace(/,0$/, '') : txt
      // `-0` (redondeo de una magnitud negativa diminuta) se rotula `0`: el signo miente sobre el dato.
      return (trimmed === '-0' ? '0' : trimmed) + suffix
    }
    return String(value)
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const s = String(value == null ? '' : value)
  if (/^\d{4}-\d\d-\d\dT/.test(s)) return s.slice(0, 10)
  return s
}

/** Aplica facetas + filtros de número + búsqueda (global y por columna) + orden. Arreglo nuevo. */
export function vtApply(rows: Record<string, unknown>[], state: VtState): Record<string, unknown>[] {
  const gq = vtNorm(state.globalSearch)
  const nf = state.numFilters || {}
  const df = state.dateFilters || {}
  const out = rows.filter((r) => {
    for (const f in state.facets) {
      const sel = state.facets[f]
      if (sel && sel.length && sel.indexOf(String(r[f] == null ? '' : r[f])) === -1) return false
    }
    // Filtros de número: se aplican DESPUÉS de las facetas. Una celda vacía o no numérica queda
    // FUERA cuando su columna tiene filtro numérico activo — «los negativos» no incluye «los que
    // no tienen dato»: un vacío no es un número que cumpla el predicado.
    for (const f in nf) {
      const flt = nf[f]
      if (!flt || (flt.min == null && flt.max == null)) continue
      const raw = r[f]
      if (raw == null || raw === '') return false
      const n = Number(raw)
      if (Number.isNaN(n)) return false
      if (flt.min != null && (flt.minIncl ? n < flt.min : n <= flt.min)) return false
      if (flt.max != null && (flt.maxIncl ? n > flt.max : n >= flt.max)) return false
    }
    // Filtros de fecha: comparación LEXICOGRÁFICA sobre los primeros 10 caracteres del valor
    // (`YYYY-MM-DD`), sin `Date.parse` — en ISO el orden léxico ES el cronológico, y parsear
    // introduciría husos horarios donde el dato no los tiene. Ambos bordes inclusivos. Una celda
    // vacía queda FUERA mientras su columna tenga filtro de fecha activo, igual que en el numérico:
    // «entre el 1 y el 31 de julio» no incluye «las que no tienen fecha».
    for (const f in df) {
      const flt = df[f]
      // Un borde en cadena vacía es un borde AUSENTE: es lo que entrega un `<input type=date>` sin
      // valor, y un filtro sin bordes no existe (no puede dejar fuera a las celdas vacías).
      const lo = flt && flt.min ? flt.min : ''
      const hi = flt && flt.max ? flt.max : ''
      if (!lo && !hi) continue
      const raw = r[f]
      if (raw == null || raw === '') return false
      const d = String(raw).slice(0, 10)
      if (lo && d < lo) return false
      if (hi && d > hi) return false
    }
    if (gq) {
      let hit = false
      // Solo las columnas buscables si están declaradas; si no, todos los campos (back-compat).
      const keys = state.searchCols && state.searchCols.length ? state.searchCols : Object.keys(r)
      for (const k of keys) {
        if (vtNorm(r[k]).indexOf(gq) !== -1) {
          hit = true
          break
        }
      }
      if (!hit) return false
    }
    for (const f in state.colSearch) {
      const q = vtNorm(state.colSearch[f])
      if (q && vtNorm(r[f]).indexOf(q) === -1) return false
    }
    return true
  })
  if (state.sort && state.sort.field) {
    const field = state.sort.field
    const k = state.sort.dir === 'desc' ? -1 : 1
    // Decidir el modo UNA vez por columna (no por par): un comparador que alterna numérico/léxico
    // según cada par es NO-transitivo → Array.sort da órdenes arbitrarios en columnas mixtas.
    const numeric = vtIsNumericCol(out, field)
    const num = (v: unknown): number => (v == null || v === '' ? NaN : Number(v))
    out.sort((a, b) => {
      let c: number
      if (numeric) {
        const an = num(a[field])
        const bn = num(b[field])
        const aN = Number.isNaN(an)
        const bN = Number.isNaN(bn)
        c = aN && bN ? 0 : aN ? 1 : bN ? -1 : an - bn // celdas no-numéricas/vacías al final
      } else {
        c = vtNorm(a[field]).localeCompare(vtNorm(b[field]))
      }
      return c * k
    })
  }
  return out
}

/**
 * OPCIONES DE UNA FACETA acotadas por los demás filtros (#286) — la convención del autofiltro de
 * Excel, adoptada como convención de plataforma (sin vocabulario nuevo en el DSL).
 *
 * Lista y conteos de la columna `field` se calculan sobre las filas que sobreviven a **el resto** del
 * estado: las demás facetas, `numFilters`, `dateFilters`, `globalSearch` y `colSearch` siguen
 * aplicando; solo la faceta de `field` se retira. El caso medido en PI-15 (0.25.1): con `Mes = Marzo`
 * puesto, `Week` ofrecía las 52 semanas con el conteo del dataset completo — se marcaba una y la tabla
 * quedaba vacía sin que nada explicara por qué.
 *
 * Es SIMÉTRICA, no jerárquica: retirar la propia faceta es lo único que la distingue de las demás, así
 * que `Mes` acota a `Week` exactamente igual que `Week` acota a `Mes`. Y **la propia faceta nunca se
 * auto-acota**: si se acotara, marcar un valor haría desaparecer a los otros y no habría cómo agregar
 * un segundo.
 *
 * Los valores **ya seleccionados** en `field` que no tengan filas bajo el resto de los filtros se
 * conservan en la lista con conteo `0`: son justamente los que hay que poder desmarcar para salir del
 * cero filas. El orden es el natural de `vtSortValues` (#285).
 *
 * El `sort` del estado se descarta a propósito: ordenar filas que solo se van a contar es trabajo
 * tirado, y el orden de la lista lo pone `vtSortValues`.
 */
export function vtFacetOptions(
  rows: Record<string, unknown>[],
  state: VtState,
  field: string,
): { value: string; count: number }[] {
  const facets: Record<string, string[]> = {}
  for (const f in state.facets) if (f !== field) facets[f] = state.facets[f]
  const base = vtApply(rows, {
    sort: { field: '', dir: 'asc' },
    globalSearch: state.globalSearch,
    colSearch: state.colSearch,
    facets: facets,
    groupBy: state.groupBy,
    searchCols: state.searchCols,
    numFilters: state.numFilters,
    dateFilters: state.dateFilters,
  })
  const counts: Record<string, number> = {}
  const keys: string[] = []
  const has = function (k: string): boolean {
    return Object.prototype.hasOwnProperty.call(counts, k)
  }
  for (const r of base) {
    const k = String(r[field] == null ? '' : r[field])
    if (!has(k)) {
      counts[k] = 0
      keys.push(k)
    }
    counts[k] = counts[k] + 1
  }
  const sel = state.facets && state.facets[field] ? state.facets[field] : []
  for (const v of sel) {
    if (!has(v)) {
      counts[v] = 0
      keys.push(v)
    }
  }
  return vtSortValues(keys).map((v) => ({ value: v, count: counts[v] }))
}

/**
 * Etiqueta legible de un filtro de número, la que va en el chip: `< 0` · `> 0` · `= 0` ·
 * `> 1.000` · `entre 1.000 y 5.000`. Los números se formatean con `vtFormat(v, fmt)` si la columna
 * declara `format`, y si no con `Intl` es-CL (punto de miles) — el chip lee como lee la celda.
 * Un filtro sin bordes devuelve `''` (no existe, no se pinta chip).
 *
 * PURA a propósito, y exportada, para poder testear la etiqueta sin montar un DOM.
 */
export function vtNumFilterLabel(filter: VtNumFilter, fmt?: string): string {
  if (!filter || (filter.min == null && filter.max == null)) return ''
  const n = function (v: number): string {
    return fmt ? vtFormat(v, fmt) : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(v)
  }
  const lo = filter.min
  const hi = filter.max
  if (lo != null && hi != null) return lo === hi ? '= ' + n(lo) : 'entre ' + n(lo) + ' y ' + n(hi)
  if (lo != null) return (filter.minIncl ? '≥ ' : '> ') + n(lo)
  return (filter.maxIncl ? '≤ ' : '< ') + n(hi as number)
}

/**
 * Etiqueta legible de un filtro de FECHA, la que va en el chip: `01-07-2026 → 31-07-2026` ·
 * `desde 01-07-2026` · `hasta 31-07-2026`. El ISO del estado se lee al derecho (DD-MM-AAAA), que
 * es como se escribe una fecha en Chile; el estado sigue siendo ISO. Un filtro sin bordes devuelve
 * `''` (no existe, no se pinta chip).
 *
 * PURA y autocontenida a propósito, y exportada, para testear la etiqueta sin montar un DOM.
 */
export function vtDateFilterLabel(filter: VtDateFilter): string {
  if (!filter || ((filter.min == null || filter.min === '') && (filter.max == null || filter.max === '')))
    return ''
  const d = function (iso: string): string {
    const p = String(iso).slice(0, 10).split('-')
    return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : String(iso)
  }
  const lo = filter.min ? filter.min : ''
  const hi = filter.max ? filter.max : ''
  if (lo && hi) return lo === hi ? d(lo) : d(lo) + ' → ' + d(hi)
  if (lo) return 'desde ' + d(lo)
  return 'hasta ' + d(hi)
}

/**
 * HTML del popover de una columna. LA convención de plataforma: `kind='num'` → **Filtros de número**
 * (atajos + operador), `kind='date'` → **Rango de fechas** (Desde/Hasta + atajos), `kind='vals'` → la
 * lista de valores distintos de siempre. **Lo decide el DATO** (`vtIsNumericCol` / `vtIsDateCol`),
 * **salvo que la columna declare `filter: vals | num | date`**, que prevalece (CAP-192). Quien
 * resuelve el `kind` es `vtPopKind`; ver también el comentario junto a `buildPop`.
 *
 * PURA y autocontenida (el escapador es local) para poder verificar el HTML emitido sin navegador;
 * viaja al browser vía `.toString()` como el resto de PURE_FNS.
 */
export function vtPopHtml(
  kind: string,
  label: string,
  optsHtml: string,
  filter?: VtNumFilter,
  dateFilter?: VtDateFilter,
): string {
  const esc = function (s: unknown): string {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }
  if (kind === 'date') {
    const f: VtDateFilter = dateFilter || {}
    const v = function (s?: string): string {
      return esc(s == null ? '' : String(s).slice(0, 10))
    }
    // Los atajos NO se marcan «activos» acá: cuál rango es «este mes» depende del día de hoy, y
    // esta función es pura (no lee el reloj). El feedback lo dan los dos campos, que quedan con
    // las fechas que el atajo puso.
    const q = function (key: string, txt: string): string {
      return '<button type="button" class="vt-pop-q" data-dq="' + key + '">' + txt + '</button>'
    }
    return (
      '<div class="vt-pop-date">' +
      '<div class="vt-pop-title">Rango de fechas — ' +
      esc(label) +
      '</div>' +
      '<div class="vt-pop-quick">' +
      q('mes', 'Este mes') +
      q('mesant', 'Mes anterior') +
      q('d30', 'Últimos 30 días') +
      '</div>' +
      '<div class="vt-pop-dates">' +
      '<label>Desde<input class="vt-pop-from" type="date" value="' +
      v(f.min) +
      '" aria-label="Fecha desde"></label>' +
      '<label>Hasta<input class="vt-pop-to" type="date" value="' +
      v(f.max) +
      '" aria-label="Fecha hasta"></label>' +
      '</div>' +
      '<div class="vt-pop-actions">' +
      '<button type="button" class="vt-pop-apply">Aplicar</button>' +
      '<button type="button" class="vt-pop-clear">Limpiar</button>' +
      '</div>' +
      '</div>'
    )
  }
  if (kind === 'num') {
    const f: VtNumFilter = filter || {}
    const isPos = f.min === 0 && !f.minIncl && f.max == null
    const isNeg = f.max === 0 && !f.maxIncl && f.min == null
    const isZero = f.min === 0 && f.max === 0 && !!f.minIncl && !!f.maxIncl
    const q = function (key: string, txt: string, on: boolean): string {
      return (
        '<button type="button" class="vt-pop-q' +
        (on ? ' on' : '') +
        '" data-q="' +
        key +
        '" aria-pressed="' +
        (on ? 'true' : 'false') +
        '">' +
        txt +
        '</button>'
      )
    }
    return (
      '<div class="vt-pop-num">' +
      '<div class="vt-pop-title">Filtros de número — ' +
      esc(label) +
      '</div>' +
      '<div class="vt-pop-quick">' +
      q('pos', 'Positivos (&gt; 0)', isPos) +
      q('neg', 'Negativos (&lt; 0)', isNeg) +
      q('zero', 'En cero', isZero) +
      '</div>' +
      '<div class="vt-pop-range">' +
      '<select class="vt-pop-op" aria-label="Operador del filtro de número">' +
      '<option value="gt">mayor que</option>' +
      '<option value="lt">menor que</option>' +
      '<option value="between">entre</option>' +
      '<option value="eq">igual a</option>' +
      '</select>' +
      '<input class="vt-pop-a" type="number" step="any" placeholder="valor" aria-label="Valor">' +
      '<input class="vt-pop-b" type="number" step="any" placeholder="y" aria-label="Segundo valor" hidden>' +
      '</div>' +
      '<div class="vt-pop-actions">' +
      '<button type="button" class="vt-pop-apply">Aplicar</button>' +
      '<button type="button" class="vt-pop-clear">Limpiar</button>' +
      '</div>' +
      '</div>'
    )
  }
  return (
    '<input class="vt-pop-search" type="search" placeholder="Buscar valor…" aria-label="Buscar valor en ' +
    esc(label) +
    '">' +
    '<div class="vt-pop-actions"><button type="button" class="vt-pop-all">Todos</button><button type="button" class="vt-pop-clear">Limpiar</button></div>' +
    '<div class="vt-pop-opts">' +
    optsHtml +
    '</div>'
  )
}

/** Agrupa filas (ya filtradas/ordenadas) por una columna. Grupos en ORDEN NATURAL (`vtSortValues`:
 *  meses por calendario, `W2` antes que `W10`, fechas en cronológico, el resto alfabético);
 *  el orden de filas dentro de cada grupo se preserva (hereda el sort activo). */
export function vtGroup(
  rows: Record<string, unknown>[],
  field: string,
): { key: string; rows: Record<string, unknown>[] }[] {
  const buckets: Record<string, Record<string, unknown>[]> = {}
  const order: string[] = []
  for (const r of rows) {
    const key = String(r[field] == null ? '' : r[field])
    if (!buckets[key]) {
      buckets[key] = []
      order.push(key)
    }
    buckets[key].push(r)
  }
  return vtSortValues(order).map((key) => ({ key, rows: buckets[key] }))
}

/** Nodo del árbol de agrupación multinivel. Hoja = filas; interno = grupos por `field`.
 *  Cada grupo lleva las filas de su SUBÁRBOL COMPLETO (`rows`, por referencia — no se copian):
 *  es lo que permite el subtotal por grupo (#316) sin recorrer el árbol una segunda vez. */
export interface VtTreeNode {
  leaf: boolean
  rows?: Record<string, unknown>[]
  field?: string
  groups?: { key: string; count: number; rows: Record<string, unknown>[]; child: VtTreeNode }[]
}

/** Agrupación JERÁRQUICA por varios campos en orden (Área › Empresa › Estado…). Recursivo:
 *  agrupa por `fields[0]`, luego cada subgrupo por el resto. Sin campos → hoja con las filas. */
export function vtGroupTree(rows: Record<string, unknown>[], fields: string[]): VtTreeNode {
  if (!fields || fields.length === 0) return { leaf: true, rows }
  const groups = vtGroup(rows, fields[0])
  return {
    leaf: false,
    field: fields[0],
    groups: groups.map((g) => ({
      key: g.key,
      count: g.rows.length,
      rows: g.rows,
      child: vtGroupTree(g.rows, fields.slice(1)),
    })),
  }
}

/**
 * #480 · Ordena los grupos de cada nivel del árbol por un CAMPO DE ORDEN que no se muestra: `sortBy`
 * mapea el campo que agrupa (`nivel1`) al campo que da su orden (`nivel1_orden`). Un nivel sin campo de
 * orden conserva el orden natural de su etiqueta (`vtGroup`), así que un mapa vacío o ausente devuelve
 * el árbol tal cual.
 *
 * La llave de orden de un grupo es el MENOR valor de orden entre sus filas (un grupo cuyas filas traen
 * órdenes distintos no queda en una posición arbitraria que dependa del orden de las filas). Los valores
 * se comparan con el mismo orden natural de las etiquetas (`vtSortValues`: numérico si todos son
 * números, cronológico si todos son fechas, alfabético si no), calculado UNA vez por nivel sobre todos
 * sus valores. Un grupo sin valor de orden va al final; a igual llave, manda el orden de la etiqueta.
 *
 * Pura y AUTOCONTENIDA: viaja al browser vía `.toString()` en la variante del runtime con orden de
 * grupos. No muta el árbol que recibe.
 */
export function vtGroupSortTree(node: VtTreeNode, sortBy: Record<string, string> | null | undefined): VtTreeNode {
  if (!node || node.leaf || !node.groups || !sortBy) return node
  const sf = node.field ? sortBy[node.field] : undefined
  let groups = node.groups
  if (sf) {
    const text = function (v: unknown): string {
      return String(v == null ? '' : v)
    }
    const distinct: string[] = []
    const seen = new Set<string>()
    for (const g of groups) {
      for (const r of g.rows) {
        const s = text(r[sf])
        if (s.trim() !== '' && !seen.has(s)) {
          seen.add(s)
          distinct.push(s)
        }
      }
    }
    const rank = new Map<string, number>()
    vtSortValues(distinct).forEach(function (s, i) {
      rank.set(s, i)
    })
    const ranked = groups.map(function (g, i) {
      let k = Infinity
      for (const r of g.rows) {
        const n = rank.get(text(r[sf]))
        if (n !== undefined && n < k) k = n
      }
      return { g: g, k: k, i: i }
    })
    ranked.sort(function (a, b) {
      return a.k === b.k ? a.i - b.i : a.k - b.k
    })
    groups = ranked.map(function (x) {
      return x.g
    })
  }
  return {
    leaf: false,
    field: node.field,
    groups: groups.map(function (g) {
      return { key: g.key, count: g.count, rows: g.rows, child: vtGroupSortTree(g.child, sortBy) }
    }),
  }
}

/**
 * #451 · ¿Está colapsado el grupo `path`? El estado de los grupos es un DEFECTO más sus EXCEPCIONES:
 * `collapsedByDefault` dice cómo nace todo grupo y `flips` guarda las rutas que el lector invirtió con
 * un clic. Así, un grupo que aparece después (al filtrar o buscar) nace como dice el defecto, y no
 * abierto por no estar en una lista de rutas cerradas — que es lo que pasaría con «colapsado por
 * omisión» si se conservara el conjunto de rutas cerradas de siempre.
 *
 * Con `collapsedByDefault = false` es exactamente la regla de siempre (`!!collapsed[path]`).
 * AUTOCONTENIDA: viaja al browser vía `.toString()` en la variante de grupos colapsados.
 */
export function vtGroupCollapsed(collapsedByDefault: boolean, flips: Record<string, unknown>, path: string): boolean {
  const flipped = !!(flips && flips[path])
  return collapsedByDefault ? !flipped : flipped
}

/**
 * #45 · ¿Está colapsado el grupo `path`, de profundidad `depth`? Generaliza `vtGroupCollapsed` (#451) a
 * «abre hasta el nivel N»: el DEFECTO de un grupo es cerrado si su profundidad es ≥ `openDepth`, y
 * `flips` guarda las rutas que el lector invirtió con un clic. `openDepth = 0` es todo cerrado (el
 * `start: collapsed` de #451); un número mayor que cualquier profundidad es todo abierto.
 * AUTOCONTENIDA: viaja al browser vía `.toString()` en la variante de jerarquía declarada.
 */
export function vtGroupCollapsedAt(openDepth: number, flips: Record<string, unknown>, path: string, depth: number): boolean {
  const flipped = !!(flips && flips[path])
  const byDefault = depth >= openDepth
  return byDefault ? !flipped : flipped
}

/**
 * #45 · Celdas de una fila de grupo —cabecera o fila de cierre— con el rótulo en una columna ELEGIDA.
 *
 * - `labelIdx < 0` y `rows` presente: es exactamente `vtGroupHeadCells` (la cabecera de siempre, con el
 *   rótulo en la primera columna sin total). Una tabla sin `label` no cambia ni un byte de su cabecera.
 * - `labelIdx ≥ 0`: el rótulo va en esa columna (la de `label`), una celda por columna.
 * - `rows = null`: las columnas con total quedan VACÍAS (la cabecera de un grupo abierto con
 *   `subtotal: foot`, cuyo número va en la fila de cierre).
 *
 * AUTOCONTENIDA salvo `vtGroupHeadCells`, `vtTotals`, `vtFormat` y `vtNegCls` (en `PURE_FNS`).
 */
export function vtGroupRowCells(
  cols: { field: string; label?: string; align?: string; format?: string; total?: 'sum' | 'avg' | 'count' | true; negative?: string }[],
  rows: Record<string, unknown>[] | null,
  nactions: number,
  labelHtml: string,
  padPx: number,
  labelIdx: number,
): string {
  if (labelIdx < 0 && rows) return vtGroupHeadCells(cols, rows, nactions, labelHtml, padPx)
  let li = labelIdx
  if (li < 0) {
    for (let i = 0; i < cols.length; i++)
      if (cols[i] && !cols[i].total) {
        li = i
        break
      }
    if (li < 0) li = 0
  }
  const tot: Record<string, number | null> = rows ? vtTotals(cols, rows) : {}
  let out = ''
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]
    if (i === li) {
      out += '<td style="padding-left:' + padPx + 'px">' + labelHtml + '</td>'
      continue
    }
    if (c && c.total && rows) {
      const v = tot[c.field]
      const field = String(c.field).replace(/"/g, '&quot;')
      const txt = v == null ? '—' : vtFormat(v, c.format)
      out += '<td class="align-' + (c.align || 'left') + ' vt-gtotal' + vtNegCls(c.negative, txt, v) + '" data-total-field="' + field + '">' + txt + '</td>'
    } else {
      out += '<td></td>'
    }
  }
  for (let a = 0; a < nactions; a++) out += '<td class="vt-actions"></td>'
  return out
}

/**
 * #45 · Las filas de UN grupo de la tabla jerárquica: su cabecera y, si está abierto, su detalle
 * (`childHtml`, ya pintado por quien recorre el árbol) más la fila de cierre cuando `foot`.
 *
 * - `label` (la columna de rótulos) no vacío: el rótulo es solo el valor, sin «Campo:» ni «(n)», y va
 *   en la columna `label` de `rc`; vacío: `Campo: valor (n)` en la primera columna sin total, como siempre.
 * - `foot` (`subtotal: foot` con alguna columna que totaliza) y el grupo ABIERTO: la cabecera lleva solo
 *   el rótulo y la fila de cierre `vt-group-foot`, al final del detalle, lleva rótulo y subtotales.
 *   Cerrado, el número vuelve a la cabecera y no hay fila de cierre.
 *
 * Es la lógica que decide qué fila lleva el número, sacada del cableado para que se mida sin DOM.
 * AUTOCONTENIDA salvo `vtGroupRowCells` (y lo que esta usa): viaja al browser vía `.toString()`.
 */
export function vtGroupRowsHtml(
  rc: { field: string; label?: string; align?: string; format?: string; total?: 'sum' | 'avg' | 'count' | true; negative?: string }[],
  g: { key: string; count: number; rows: Record<string, unknown>[] },
  fieldLabel: string,
  depth: number,
  path: string,
  collapsed: boolean,
  nactions: number,
  label: string,
  foot: boolean,
  childHtml: string,
): string {
  const esc = function (v: unknown): string {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  }
  let li = -1
  if (label) for (let i = 0; i < rc.length; i++) if (rc[i].field === label) li = i
  const name = label ? esc(g.key || '(vacío)') : esc(fieldLabel) + ': ' + esc(g.key || '(vacío)')
  const caret = collapsed ? '▸' : '▾'
  const labelHtml = '<span class="vt-gcaret">' + caret + '</span> ' + name + (label ? '' : ' <span class="vt-gcount">(' + g.count + ')</span>')
  const pad = depth * 18 + 12
  const conCierre = foot && !collapsed
  const head = '<tr class="vt-group-head" data-depth="' + depth + '" data-path="' + esc(path) + '">' + vtGroupRowCells(rc, conCierre ? null : g.rows, nactions, labelHtml, pad, li) + '</tr>'
  if (collapsed) return head
  const tail = conCierre ? '<tr class="vt-group-foot" data-depth="' + depth + '">' + vtGroupRowCells(rc, g.rows, nactions, '<span class="vt-gcaret"></span> ' + name, pad, li) + '</tr>' : ''
  return head + childHtml + tail
}

/**
 * #45 · Los niveles con que queda la tabla al aplicar una vista guardada: los de la vista si trae
 * alguno; si no, los declarados por el spec (`by`). Una vista sin niveles NO vuelve plana una tabla con
 * jerarquía declarada. La columna de rótulos (`label`) nunca es nivel: se descarta si la vista la trae.
 * AUTOCONTENIDA: viaja al browser vía `.toString()` en la variante de jerarquía declarada.
 */
export function vtDeclLevels(saved: unknown, by: string[], label: string): string[] {
  const lv = Array.isArray(saved)
    ? saved.filter(function (f) {
        return typeof f === 'string' && f !== label
      })
    : []
  return lv.length ? (lv as string[]) : by.slice()
}

/**
 * Agregado al pie de UNA tabla por columna (#314) — la ÚNICA implementación del cálculo: la usan el
 * render server-side (`renderTableFoot`) y el runtime del browser (viaja en `PURE_FNS` vía
 * `.toString()`), para que el pie servido y el pie recalculado tras un filtro no puedan divergir.
 *
 * Solo entran las columnas que DECLARAN `total` (opt-in: un total en la columna equivocada —un
 * porcentaje, un promedio, un stock a fechas distintas— es peor que ninguno, porque nadie lo
 * cuestiona). El resto ni siquiera aparece en el resultado.
 *
 * Qué celdas se consideran: las que COACCIONAN a número finito. Un `number` finito, o un `string` no
 * vacío cuyo `Number()` es finito (los drivers SQL entregan los enteros de 64 bits como string). Los
 * `null`, los vacíos y los no numéricos (`'n/a'`) se SALTAN — no anulan el total ni lo vuelven `NaN`.
 * Un valor de otro tipo (boolean, Date, objeto) tampoco entra: `Number(true)` daría 1 y sumaría un
 * dato que nadie escribió.
 *
 * `sum` = Σ de los considerados · `avg` = Σ / n de los considerados (n = 0 ⇒ `null`) · `count` = n.
 *
 * PRECISIÓN: la suma es en `Number` (doble IEEE-754). Un SUM sobre BIGINT que supere
 * `Number.MAX_SAFE_INTEGER` (9.007.199.254.740.991) pierde dígitos bajos. No se implementa BigInt en
 * esta issue: el caso vivo (cantidades, montos en pesos) está órdenes de magnitud por debajo.
 *
 * AUTOCONTENIDA a propósito (sin imports, sin helpers): viaja al browser en `PURE_FNS`.
 */
export function vtTotals(
  // `true` (alias de `sum`) lo normaliza compose; acá se acepta igual porque esta función también
  // corre en el browser sobre el payload embebido, y un alias sin normalizar no puede caer en `sum`
  // por accidente ni dejar la columna muda.
  cols: { field: string; total?: 'sum' | 'avg' | 'count' | true }[],
  rows: Record<string, unknown>[],
): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (let ci = 0; ci < cols.length; ci++) {
    const col = cols[ci]
    if (!col || !col.total) continue
    const op = col.total === true ? 'sum' : String(col.total)
    let suma = 0
    let n = 0
    for (let ri = 0; ri < rows.length; ri++) {
      const v = rows[ri][col.field]
      if (typeof v !== 'number' && typeof v !== 'string') continue
      if (v === '') continue
      const num = Number(v)
      if (!isFinite(num)) continue
      suma += num
      n++
    }
    out[col.field] = op === 'count' ? n : op === 'avg' ? (n ? suma / n : null) : suma
  }
  return out
}

/**
 * Celdas de la fila de CABECERA de un grupo cuando la tabla está agrupada (#316).
 *
 * OPT-IN DOBLE, nada automático: la columna declara `total` (#314) **y** el usuario agrupa por la
 * bandeja. Si ninguna columna declara `total`, devuelve exactamente el `<td colspan>` de siempre —
 * byte a byte —: una tabla que no lo pidió no cambia en nada.
 *
 * Con columnas que totalizan, emite UNA celda por columna renderizada (más `nactions` celdas de
 * acciones si hay drills, para que el número de `<td>` cuadre con el de `<th>`):
 * - la PRIMERA columna sin `total` lleva el rótulo (`labelHtml`: caret + `Campo: valor (n)`) con la
 *   sangría por profundidad, igual que hoy;
 * - cada columna con `total` lleva `<td class="align-… vt-gtotal" data-total-field="…">` con el
 *   valor formateado por `vtFormat` (y `—` si es `null`);
 * - el resto, celdas vacías.
 *
 * CASO LÍMITE: si TODAS las columnas declaran `total`, el rótulo va en la PRIMERA y su subtotal no
 * se muestra — se prefiere perder un número (que igual está en el pie) antes que inventar una fila
 * extra o dejar el grupo sin nombre.
 *
 * El subtotal es sobre `rows` = las filas del SUBÁRBOL COMPLETO del grupo, no solo sus hojas
 * directas, y se calcula con `vtTotals` — el mismo y único cálculo del pie, para que Σ de los
 * subtotales de un nivel no pueda divergir del total de la tabla.
 *
 * Ninguna celda lleva `--mag` ni clase de magnitud, por la misma razón que el pie: el color de
 * magnitud rampea valores comparables entre sí, y un subtotal no es comparable con sus sumandos.
 *
 * AUTOCONTENIDA salvo `vtTotals` y `vtFormat` (ambas en `PURE_FNS`, resolubles por nombre en el
 * browser): esta función viaja al navegador vía `.toString()`.
 */
export function vtGroupHeadCells(
  cols: { field: string; label?: string; align?: string; format?: string; total?: 'sum' | 'avg' | 'count' | true; negative?: string }[],
  rows: Record<string, unknown>[],
  nactions: number,
  labelHtml: string,
  padPx: number,
): string {
  let hasTotal = false
  for (let i = 0; i < cols.length; i++) if (cols[i] && cols[i].total) hasTotal = true
  if (!hasTotal) return '<td colspan="' + (cols.length + nactions) + '" style="padding-left:' + padPx + 'px">' + labelHtml + '</td>'
  const tot = vtTotals(cols, rows)
  let labelIdx = -1
  for (let i = 0; i < cols.length; i++)
    if (cols[i] && !cols[i].total) {
      labelIdx = i
      break
    }
  if (labelIdx < 0) labelIdx = 0
  let out = ''
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]
    if (i === labelIdx) {
      out += '<td style="padding-left:' + padPx + 'px">' + labelHtml + '</td>'
      continue
    }
    if (c && c.total) {
      const v = tot[c.field]
      const field = String(c.field).replace(/"/g, '&quot;')
      const txt = v == null ? '—' : vtFormat(v, c.format)
      out += '<td class="align-' + (c.align || 'left') + ' vt-gtotal' + vtNegCls(c.negative, txt, v) + '" data-total-field="' + field + '">' + txt + '</td>'
    } else {
      out += '<td></td>'
    }
  }
  for (let a = 0; a < nactions; a++) out += '<td class="vt-actions"></td>'
  return out
}

/**
 * Una celda CSV — la ÚNICA regla de celda de la plataforma (GH #61 / D4). La usan el export del
 * cliente (viaja al browser en PURE_FNS) y el CSV de delivery (`render-csv-piece` la importa),
 * con el separador como parámetro: `;` en el cliente (Excel es-CL usa coma decimal) y `,` en
 * delivery. El separador es OBLIGATORIO: un default de parámetro es riesgo evitable en código
 * que viaja serializado por `toString`.
 *
 * Valor RAW (sin formatear: `640838`, no `640.838`); `null`/`undefined` → vacío; `Date` → ISO
 * `YYYY-MM-DD`; strings tal cual.
 *
 * Neutralización de formula injection (D5): se antepone `'` a un STRING que empieza con
 * `= @`, tab o CR, o que empieza con `+`/`-` y NO es un número. La excepción numérica importa:
 * los drivers SQL entregan los BIGINT como string (`"-2644239500"`) y prefijarlos los corrompe.
 * Los `number` nativos jamás se tocan.
 *
 * Quoting RFC 4180: se cita si el valor contiene comilla, salto de línea o el separador; la
 * comilla interna se dobla.
 */
export function vtCsvCell(v: unknown, sep: string): string {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  let s = String(v)
  if (typeof v === 'string') {
    const inj = /^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && Number.isNaN(Number(s)))
    if (inj) s = "'" + s
  }
  const needsQuote = s.indexOf('"') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0 || s.indexOf(sep) >= 0
  return needsQuote ? '"' + s.replace(/"/g, '""') + '"' : s
}

/**
 * Un número para el CSV del CLIENTE (#87), que se abre en un Excel con coma decimal y punto de miles
 * (es-CL; por eso el separador es `;`). Escrito con punto, `1234567.891` no es un decimal para esa
 * planilla. Devuelve el texto de la celda, o `null` si el valor no es numérico (y entonces rige
 * `vtCsvCell`).
 *
 * Numérico = `number` finito, o string de driver con forma decimal simple (`-2644239500`,
 * `1234.5`). Con `format: int_0` se redondea al entero, como se ve en pantalla; un string entero
 * se deja tal cual (un BIGINT puede no caber en un `number`). Todo otro número va con su valor
 * crudo y la coma como separador decimal, sin separador de miles (un porcentaje sigue `0,432`).
 * Un `number` en notación exponencial (`1e-7`) se deja crudo: no es un caso de dato de negocio.
 *
 * El CSV de delivery (`render-csv-piece`, separador `,`) no la usa: es para máquinas.
 * AUTOCONTENIDA: viaja al browser vía `.toString()` (PURE_FNS).
 */
export function vtCsvNum(v: unknown, format?: string): string | null {
  let s: string
  if (typeof v === 'number') {
    if (!isFinite(v)) return null
    s = String(v)
  } else if (typeof v === 'string' && /^[+-]?\d+(\.\d+)?$/.test(v)) {
    s = v
  } else return null
  if (/e/i.test(s)) return s
  if (format === 'int_0') {
    if (/^[+-]?\d+$/.test(s)) return s.charAt(0) === '+' ? s.slice(1) : s
    const r = Math.round(Number(s))
    return String(r === 0 ? 0 : r)
  }
  return s.replace('.', ',')
}

/**
 * Armado del CSV del export del cliente (GH #61 / D6): línea de header (`label ?? field`) más
 * una línea por fila, con las COLUMNAS VISIBLES únicamente — los campos ocultos del payload
 * (tokens de notas, claves de drill) no están en `cols` y por eso no viajan: garantía estructural.
 * Separador `;`, líneas unidas con CRLF (convención Windows/Excel).
 *
 * Los números pasan por `vtCsvNum` (#87): coma decimal, y redondeados si la columna es `int_0`.
 * Su salida va directo a la celda, sin `vtCsvCell`: un negativo con coma (`-1234,5`) no es un
 * `Number` y la neutralización de fórmulas lo prefijaría con `'`.
 *
 * SIN BOM: el BOM es asunto del envoltorio (el handler lo antepone en el Blob; el CSV de delivery
 * lo mantiene opt-in).
 */
export function vtCsv(cols: { field: string; label?: string; format?: string }[], rows: Record<string, unknown>[]): string {
  const lines = [cols.map((c) => vtCsvCell(c.label == null ? c.field : c.label, ';')).join(';')]
  for (const r of rows)
    lines.push(
      cols
        .map((c) => {
          const n = vtCsvNum(r[c.field], c.format)
          return n == null ? vtCsvCell(r[c.field], ';') : n
        })
        .join(';'),
    )
  return lines.join('\r\n')
}

/**
 * Nombre del archivo descargado (GH #61 / D7): `<doc>--<tabla>--YYYY-MM-DD[--filtrado].csv`.
 * El título del documento identifica el PI; el rótulo del kit distingue CUÁL tabla cuando la
 * página trae varias; la fecha ancla la foto; el sufijo `--filtrado` avisa que lo descargado NO
 * es el dataset completo. Separador `--` entre segmentos porque los slugs internos usan `-`.
 * Si el slug de la tabla es vacío o igual al del documento, el segmento se omite (sin
 * `reporte--reporte`).
 *
 * AUTOCONTENIDA a propósito (el slug es una función local): viaja al browser vía `.toString()`.
 */
export function vtCsvName(docTitle: unknown, kitLabel: unknown, dateISO: string, filtered: boolean): string {
  return vtDownloadName(docTitle, kitLabel, dateISO, filtered, 'csv', 'tabla')
}

/**
 * LA gramática de nombre de archivo descargable de la plataforma — única implementación.
 * `<doc>[--<segmento>]--YYYY-MM-DD[--filtrado].<ext>`
 *
 * El título identifica el PI; el segmento (la tabla en el CSV, la página en el PDF) aparece solo
 * cuando aporta —se omite si es vacío o igual al slug del título, para no producir
 * `reporte--reporte`—; la fecha ancla la foto; el sufijo `--filtrado` avisa que el archivo NO es
 * el completo. Separador `--` porque los slugs internos ya usan `-`.
 *
 * Nació dos veces —`vtCsvName` (#61 · D7) y `pdfFilename` (#65 · D10)— con la misma gramática
 * escrita dos veces. Unificada acá: `vtCsvName` la envuelve para el navegador y `server/pdf.ts`
 * la importa para el PDF. Un cambio de gramática se hace ahora en un solo sitio.
 *
 * AUTOCONTENIDA a propósito (el slug es una función local, sin imports): viaja al browser vía
 * `.toString()` en `PURE_FNS`, igual que su envoltorio. No introducir dependencias acá.
 */
export function vtDownloadName(
  docTitle: unknown,
  segment: unknown,
  dateISO: string,
  filtered: boolean,
  ext: string,
  fallback: string,
): string {
  const slug = function (s: unknown): string {
    return String(s == null ? '' : s)
      .trim()
      .replace(/[^\wÀ-ÿ -]+/g, '')
      .replace(/\s+/g, '-')
      .toLowerCase()
  }
  const base = slug(docTitle) || fallback
  const seg = slug(segment)
  const mid = seg && seg !== base ? '--' + seg : ''
  return base + mid + '--' + dateISO + (filtered ? '--filtrado' : '') + '.' + ext
}

/**
 * Fuente JS que se inyecta en el navegador: las funciones puras de arriba (vía toString,
 * sin tipos tras la transpilación de esbuild) + el cableado del DOM. Se emite UNA vez por
 * documento; cada `.vtable` se autoarranca leyendo su JSON embebido.
 */
const PURE_FNS = [
  vtNorm,
  vtIsNumericCol,
  vtIsDateCol,
  vtPopKind,
  vtDistinct,
  vtSortValues,
  vtIsCategorical,
  vtIsNeg,
  vtNegCls,
  vtStateKey,
  vtShouldRestore,
  vtFitHeight,
  vtFormat,
  vtApply,
  vtFacetOptions,
  vtNumFilterLabel,
  vtDateFilterLabel,
  vtPopHtml,
  vtGroup,
  vtGroupTree,
  vtTotals,
  vtGroupHeadCells,
  vtCsvCell,
  vtCsvNum,
  vtCsv,
  vtCsvName,
  // `vtCsvName` la llama: sin ella emitida acá, el CSV del navegador rompería.
  vtDownloadName,
]

/**
 * Snippet COMPARTIDO del tab "Vistas" (presets) — lo usan TODOS los PI (tabla y dashboard).
 * Genérico vía callbacks: `opts.snapshot()` captura el estado del PI, `opts.apply(state)` lo
 * restituye. La UI (guardar/aplicar/actualizar/eliminar), persistencia por reporte en
 * localStorage, pin de vista por defecto y confirmaciones viven acá, una sola vez. Cada runtime
 * (table-runtime / renderInteractiveScript del dashboard) lo incluye y lo invoca con SUS callbacks.
 */
export const SAVED_VIEWS_JS = `
function vergisSavedViews(opts){
  var wrap = document.querySelector('.tray-saved'); if(!wrap) return;
  var key = 'vergis:saved:'+((typeof location!=='undefined' && location.pathname) || 'pi');
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function load(){ try{ return JSON.parse(localStorage.getItem(key)||'[]'); }catch(e){ return []; } }
  function store(a){ try{ localStorage.setItem(key, JSON.stringify(a)); }catch(e){} }
  function ask(m){ try{ return (typeof window!=='undefined' && typeof window.confirm==='function') ? window.confirm(m) : true; }catch(e){ return true; } }
  function renderList(){
    var list=wrap.querySelector('.vt-saved-list'); if(!list) return;
    var arr=load();
    list.innerHTML = arr.length ? arr.map(function(p,i){
      return '<div class="vt-saved-row'+(p.pinned?' pinned':'')+'">'+
        '<button type="button" class="vt-saved-pin" data-i="'+i+'" title="'+(p.pinned?'Vista por defecto (quitar)':'Fijar como vista por defecto al entrar')+'">'+(p.pinned?'★':'☆')+'</button>'+
        '<span class="vt-saved-name" data-i="'+i+'" title="Aplicar esta vista">'+esc(p.name)+'</span>'+
        '<span class="vt-saved-actions"><button type="button" class="vt-saved-upd" data-i="'+i+'" title="Actualizar con la vista actual">↻</button><button type="button" class="vt-saved-del" data-i="'+i+'" title="Eliminar">×</button></span>'+
        '</div>';
    }).join('') : '<div class="vt-saved-empty">Sin vistas guardadas</div>';
  }
  wrap.innerHTML = '<div class="faceta-title">Guardar la vista actual</div><div class="vt-save-new"><input class="vt-save-name" type="text" placeholder="Nombre de la vista…"><button type="button" class="vt-save-btn">Guardar</button></div><div class="vt-saved-list"></div><div class="vt-saved-hint">★ = vista por defecto al entrar al reporte</div>';
  var nameInp=wrap.querySelector('.vt-save-name');
  wrap.querySelector('.vt-save-btn').addEventListener('click', function(){
    var arr=load(); var nm=(nameInp.value||'').trim()||('Vista '+(arr.length+1));
    arr.push({ name: nm, state: opts.snapshot() }); store(arr); nameInp.value=''; renderList();
  });
  wrap.querySelector('.vt-saved-list').addEventListener('click', function(e){
    var pin=e.target.closest('.vt-saved-pin'), del=e.target.closest('.vt-saved-del'), upd=e.target.closest('.vt-saved-upd'), nm=e.target.closest('.vt-saved-name');
    if(pin){ var ap=load(); var ip=+pin.getAttribute('data-i'); var was=ap[ip]&&ap[ip].pinned; ap.forEach(function(v){v.pinned=false;}); if(ap[ip]) ap[ip].pinned=!was; store(ap); renderList(); }
    else if(del){ var a=load(); var idd=+del.getAttribute('data-i'); var vd=a[idd]; if(vd && ask('¿Eliminar la vista “'+vd.name+'”?')){ a.splice(idd,1); store(a); renderList(); } }
    else if(upd){ var a2=load(); var i2=+upd.getAttribute('data-i'); if(a2[i2] && ask('¿Actualizar la vista “'+a2[i2].name+'” con la vista actual?')){ a2[i2].state=opts.snapshot(); store(a2); } }
    else if(nm){ var a3=load(); var i3=+nm.getAttribute('data-i'); if(a3[i3]) opts.apply(a3[i3].state); }
  });
  renderList();
  var def=load().filter(function(v){return v.pinned;})[0]; if(def) opts.apply(def.state);
}
`

/** La celda del cliente SIN tonos: el texto exacto que el runtime viene emitiendo (no-regresión #441). */
const VT_CELL = `function vtCell(col, r){
  var raw=r[col.field]; var text=vtFormat(raw, col.format);
  var bg=col.colorscale ? vtColorBg(Number(raw), col.ranges) : '';
  return '<td class="align-'+(col.align||'left')+vtNegCls(col.negative, text, raw)+'"'+bg+'>'+vtEsc(text)+'</td>';
}`

/**
 * #441 · La celda del cliente CON tonos: espejo de `renderTableBody` — la clase sale de `vtToneCls` y,
 * si hay tono, el fondo de magnitud cede (una celda tiene un solo fondo).
 */
const VT_CELL_TONES = `function vtCell(col, r){
  var raw=r[col.field]; var text=vtFormat(raw, col.format);
  var tone=col.tones ? vtToneCls(col.tones, raw) : '';
  var bg=(col.colorscale && !tone) ? vtColorBg(Number(raw), col.ranges) : '';
  return '<td class="align-'+(col.align||'left')+vtNegCls(col.negative, text, raw)+tone+'"'+bg+'>'+vtEsc(text)+'</td>';
}`

const DOM_GLUE = `
function vtEsc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
/* #210 · espejo EXACTO de magnitudeVar (render-table): emite la POSICION en la rampa, no un color.
   El color lo pinta el CSS solo con data-magnitude="on" en el documento, y la rampa sale del theme.
   Si las dos implementaciones divergen, una tabla hidratada por el runtime y la misma tabla SSR se
   pintan distinto — el mismo modo de falla que ya cuida vtNKey. */
function vtColorBg(value, range){
  if(!range || isNaN(value) || range.max===range.min) return '';
  var t=(value-range.min)/(range.max-range.min);
  return ' style="--mag:'+t.toFixed(4)+'"';
}
${VT_CELL}
/* Una clave multi-valor del carry (control multi-select) se repite: &ctx.k=a&ctx.k=b (espejo de ctxQuery server-side). */
function vtCtxQuery(carry, keys){ var m={},k,q=''; for(k in (carry||{})) m[k]=carry[k]; for(k in (keys||{})) m[k]=keys[k]; for(k in m){ var vs=Array.isArray(m[k])?m[k]:[m[k]]; for(var i=0;i<vs.length;i++){ if(vs[i]!=null&&vs[i]!=='') q+='&ctx.'+encodeURIComponent(k)+'='+encodeURIComponent(String(vs[i])); } } return q; }
/* fltQ = sufijo &flt.k=v YA serializado server-side (filtros de bandeja activos): se anexa tal cual, sin re-implementar su carry aqui. */
function vtDrillHref(drill, r, carry, fltQ){ var keys={}; for(var i=0;i<drill.by.length;i++){ var b=drill.by[i]; keys[b]=String(r[b]==null?'':r[b]); } return '?page='+encodeURIComponent(drill.to)+vtCtxQuery(carry,keys)+(fltQ||''); }
function vtDrillActions(drills, r, carry, fltQ){
  if(!drills||!drills.length) return '';
  var links=drills.map(function(d){ var href=vtEsc(vtDrillHref(d,r,carry,fltQ)); var label=d.label?vtEsc(d.label):'→'; var cls=d.label?'vt-drill-link':'vt-drill-link vt-drill-arrow'; var title=d.label?vtEsc(d.label):'Ver detalle'; return '<a class="'+cls+'" href="'+href+'" title="'+title+'">'+label+'</a>'; }).join('');
  return '<td class="vt-actions">'+links+'</td>';
}
/* Llave canónica de negocio de una fila — espejo EXACTO de llaveCanonicaDeFila (server) y de
   llaveDeFila+canonicalKey (store): columnas ordenadas y valores coercionados a texto. Si las dos
   implementaciones divergen, el marcador aparece o no según por dónde se pregunte. */
function vtNKey(r, key){
  var cols=key.slice().sort();
  return '{'+cols.map(function(k){ return JSON.stringify(k)+':'+JSON.stringify(r[k]==null?'':String(r[k])); }).join(',')+'}';
}
function vtBodyRows(cols, rows, drills, carry, ancla, fltQ){
  var single = drills && drills.length===1;
  return rows.map(function(r){
    var nkey = ancla ? ' data-nkey="'+vtEsc(vtNKey(r,ancla.key))+'" data-ndataset="'+vtEsc(ancla.dataset)+'"' : '';
    var open = single ? '<tr class="vt-drill-row" title="Doble clic: ver detalle" data-href="'+vtEsc(vtDrillHref(drills[0],r,carry,fltQ))+'"'+nkey+'>' : '<tr'+nkey+'>';
    return open+cols.map(function(c){return vtCell(c,r);}).join('')+vtDrillActions(drills,r,carry,fltQ)+'</tr>';
  }).join('');
}
function vtBootstrap(root){
  var dataEl = root.querySelector('script.vtable-data');
  if(!dataEl) return;
  var payload = JSON.parse(dataEl.textContent);
  var rows = payload.rows, cols = payload.cols;
  // Drill-through: acciones por fila (1 link por drill). Con un solo drill, además doble-clic de fila.
  // carry (ctx de cabecera, p.ej. la semana) se preserva en cada href de drill.
  var drills = payload.drills || [];
  var carry = payload.carryCtx || {};
  var ancla = payload.ancla || null;
  var fltQ = payload.fltQ || '';
  /* #422 · el estado de la tabla sobrevive al ir y volver: se guarda en sessionStorage bajo la llave de
     la VISTA (la calcula el servidor) y se restituye solo al volver (atrás/adelante o miga). */
  var vtIdx = Array.prototype.indexOf.call(document.querySelectorAll('.vtable'), root);
  var stKey = vtStateKey(location.pathname, payload.stateKey, location.search, vtIdx);
  var restoreY = null, restoreT = null;
  function scrollBox(){ return root.querySelector('.vt-scroll'); }
  function saveState(){ try{ var sb=scrollBox(); sessionStorage.setItem(stKey, JSON.stringify({ s: snapshot(), y: window.scrollY, t: sb ? sb.scrollTop : 0 })); }catch(e){} }
  window.addEventListener('pagehide', saveState);
  /* #462 · la caja de la tabla mide hasta el borde inferior de la pantalla, descontando lo que tiene
     encima (vtFitHeight). Se recalcula al cambiar el tamaño de la ventana y al abrir o cerrar la
     bandeja, que encoge el contenido y cambia el alto de lo que va arriba. */
  function fitBox(){
    var sb=scrollBox(); if(!sb) return;
    var bar=document.querySelector('.vctxbar');
    var sh=(bar && window.getComputedStyle(bar).position==='sticky') ? bar.getBoundingClientRect().height : 0;
    /* lo que la tabla trae DEBAJO de la caja (el pie con el conteo de filas, el borde de la tarjeta)
       también tiene que caber: se suma al aire del borde inferior. */
    var r=sb.getBoundingClientRect(), tail=Math.max(0, root.getBoundingClientRect().bottom - r.bottom);
    sb.style.maxHeight = vtFitHeight(window.innerHeight, r.top + window.scrollY, sh, ${VT_FIT_MIN}, ${VT_FIT_GAP} + tail) + 'px';
  }
  window.addEventListener('resize', fitBox);
  var trayTg=document.getElementById('vergis-tray-toggle');
  if(trayTg) trayTg.addEventListener('change', function(){ setTimeout(fitBox, 260); });
  var nactions = drills.length ? 1 : 0;
  function renderCols(){ return cols; }
  var groupFields = cols.filter(function(c){ return c.groupBy===false?false:(c.groupBy===true?true:vtIsCategorical(rows, c.field, c.filter)); });
  // groupLevels = jerarquía de agrupación (orden = anidamiento). collapsed = paths de grupos colapsados.
  var state = { sort:{field:'',dir:'asc'}, globalSearch:'', colSearch:{}, facets:{}, numFilters:{}, dateFilters:{}, groupLevels:[], collapsed:{} };
  // Busqueda global acotada a las columnas mostradas y buscables: los campos ocultos del payload
  // (claves de drill) no estan en cols, asi que no se buscan por texto.
  state.searchCols = cols.filter(function(c){ return c.searchable!==false; }).map(function(c){ return c.field; });
  var rendered = false; // ¿render() ya corrió? (p.ej. una vista pinneada aplicada vía applySnapshot)
  var tbody = root.querySelector('tbody');
  var chipsEl = root.querySelector('.vt-chips');
  var footEl = root.querySelector('.vt-count-foot'); // pie de la CARA de esta tabla (contador de filas)
  var totEl = root.querySelector('tfoot .vt-total-row'); /* fila de TOTALES (#314), si alguna columna la declaro */
  var badge = document.getElementById('vergis-count'); // uña/pestaña de la bandeja común
  var SEP = '~|~'; // separador de path de grupo (token improbable en datos reales)
  function colLabel(field){ var c=cols.filter(function(x){return x.field===field;})[0]; return c?(c.label||c.field):field; }

  // ---- KIT de afordancias en la BANDEJA COMÚN (.tray-sections): buscar, agrupar (multinivel),
  //      limpiar (el CSV vive en el tab Vista, CAP-238). El contador de filas YA NO vive aquí: es pie de la CARA (footEl). El kit
  //      se marca (.vt-kit + label + nº filas) para que el coordinador imponga UN kit por página
  //      (con selector de objetivo si hay ≥2 tablas interactivas) — TX-11 WP4·2. ----
  var gs=null, levelsEl=null, addSel=null, groupActions=null;
  var trayWrap = document.querySelector('.tray-sections');
  if(trayWrap){
    var h3=root.querySelector('h3');
    var kitLabel=(h3 && (h3.textContent||'').trim()) || (cols[0] ? (cols[0].label||cols[0].field) : 'Tabla');
    var sec=document.createElement('div'); sec.className='faceta vt-tray-section vt-kit';
    sec.setAttribute('data-kit-label', kitLabel); sec.setAttribute('data-kit-rows', String(rows.length));
    // Cada control en su grupo lógico (label pegado a su campo; grupos separados entre sí).
    sec.innerHTML =
      '<div class="vt-ctl-grp"><div class="faceta-title">Buscar</div>' +
      '<input class="vt-global-search" type="search" placeholder="Buscar en toda la tabla…" aria-label="Buscar en toda la tabla"></div>' +
      (groupFields.length ? (
        '<div class="vt-ctl-grp"><div class="faceta-title">Agrupar por</div>' +
        '<div class="vt-group-levels"></div>' +
        '<select class="vt-group-add"></select>' +
        '<div class="vt-group-actions"><button type="button" class="vt-expand-all">Expandir todo</button><button type="button" class="vt-collapse-all">Colapsar todo</button></div></div>'
      ) : '') +
      '<div class="vt-ctl-grp"><button type="button" class="vt-clear-all">Limpiar todo</button></div>';
    trayWrap.appendChild(sec);
    gs=sec.querySelector('.vt-global-search');
    levelsEl=sec.querySelector('.vt-group-levels'); addSel=sec.querySelector('.vt-group-add'); groupActions=sec.querySelector('.vt-group-actions');
    // Debounce (~150ms): en una tabla grande, re-renderizar en CADA tecla trababa el input. Se acumulan
    // las pulsaciones y se renderiza una vez que el usuario pausa (el value del input sigue instantáneo).
    var gsTimer; gs.addEventListener('input', function(){ clearTimeout(gsTimer); gsTimer=setTimeout(function(){ state.globalSearch=gs.value; render(); }, 150); });
    sec.querySelector('.vt-clear-all').addEventListener('click', function(){ clearAll(); });
    // Export CSV (issue #61 / TX-01): exporta la VISTA ACTUAL (filtros/búsqueda aplicados) con las
    // columnas visibles. Las NOTAS jamás viajan en el export. La regla de celda y el armado viven
    // en las puras vtCsvCell/vtCsv/vtCsvName (una sola fuente, testeada, compartida con el CSV de
    // delivery): acá solo el envoltorio — BOM UTF-8 + Blob + download. Sin dependencias.
    // CAP-238 · El botón vive en el tab Vista («Sacar una copia»), no en el kit: el kit solo guarda la
    // exportación de SU tabla y el coordinador de abajo la dispara para la tabla elegida en Controles.
    sec.__vtExport = function(){
      var rc = renderCols();
      var view = vtApply(rows, state);
      // «Filtrado» = el CONJUNTO de filas se redujo (búsqueda global, faceta o búsqueda por
      // columna). El orden y la agrupación no cuentan: no cambian qué filas viajan.
      var filtered = !!state.globalSearch;
      for(var ff in state.facets){ if((state.facets[ff]||[]).length) filtered=true; }
      for(var cf in state.colSearch){ if(state.colSearch[cf]) filtered=true; }
      for(var nff in state.numFilters){ if(state.numFilters[nff]) filtered=true; }
      for(var dff in state.dateFilters){ if(state.dateFilters[dff]) filtered=true; }
      var blob = new Blob(['\\ufeff'+vtCsv(rc, view)], {type:'text/csv;charset=utf-8'});
      var a = document.createElement('a');
      a.href = window.URL.createObjectURL(blob);
      a.download = vtCsvName(document.title, kitLabel, new Date().toISOString().slice(0,10), filtered);
      document.body.appendChild(a); a.click();
      setTimeout(function(){ window.URL.revokeObjectURL(a.href); a.remove(); }, 500);
    };
    if(addSel){
      addSel.addEventListener('change', function(){ if(!addSel.value) return; state.groupLevels.push(addSel.value); state.collapsed={}; renderGroupUI(); render(); });
      levelsEl.addEventListener('click', function(e){ var rm=e.target.closest('.vt-gl-rm'); if(!rm) return; var f=rm.getAttribute('data-field'); state.groupLevels=state.groupLevels.filter(function(x){return x!==f;}); state.collapsed={}; renderGroupUI(); render(); });
      sec.querySelector('.vt-expand-all').addEventListener('click', function(){ state.collapsed={}; render(); });
      sec.querySelector('.vt-collapse-all').addEventListener('click', function(){ collapseAll(); render(); });
      renderGroupUI();
    }
  }
  function renderGroupUI(){
    if(!levelsEl) return;
    levelsEl.innerHTML = state.groupLevels.map(function(f,i){ return '<div class="vt-gl-chip"><span><span class="vt-gl-num">'+(i+1)+'.</span> '+vtEsc(colLabel(f))+'</span><span class="vt-gl-rm" data-field="'+vtEsc(f)+'" title="Quitar nivel">×</span></div>'; }).join('');
    var avail=groupFields.filter(function(c){ return state.groupLevels.indexOf(c.field)===-1; });
    addSel.innerHTML='<option value="">'+(state.groupLevels.length?'+ añadir nivel…':'+ agrupar por…')+'</option>'+avail.map(function(c){ return '<option value="'+vtEsc(c.field)+'">'+vtEsc(c.label||c.field)+'</option>'; }).join('');
    addSel.style.display = avail.length ? '' : 'none';
    if(groupActions) groupActions.style.display = state.groupLevels.length ? '' : 'none';
  }
  function collapseAll(){ var acc=[]; gatherPaths(vtGroupTree(vtApply(rows,state), state.groupLevels), '', acc); acc.forEach(function(p){ state.collapsed[p]=1; }); }
  function gatherPaths(node, prefix, acc){ if(node.leaf) return; node.groups.forEach(function(g){ var p=prefix+node.field+SEP+g.key; acc.push(p); gatherPaths(g.child, p+SEP, acc); }); }
  function clearAll(){
    state.facets={}; state.numFilters={}; state.dateFilters={}; state.globalSearch=''; state.groupLevels=[]; state.collapsed={};
    if(gs) gs.value='';
    Array.prototype.forEach.call(root.querySelectorAll('.vt-col-pop input[type=checkbox]'), function(b){ b.checked=false; });
    // Los popovers ya construidos se vacían: se reconstruyen al abrirlos, reflejando el estado limpio
    // (el de una columna numérica no tiene checkboxes que desmarcar — su estado vive en numFilters).
    Array.prototype.forEach.call(root.querySelectorAll('.vt-col-pop'), function(p){ if(p.innerHTML) p.innerHTML=''; });
    renderGroupUI(); render();
  }

  // ---- Tab "Vistas": presets persistidos por reporte. La UI/persistencia/pin/confirmación viven
  //      en el snippet COMPARTIDO vergisSavedViews; acá solo el snapshot/apply propios de la tabla. ----
  function snapshot(){ return { facets: JSON.parse(JSON.stringify(state.facets)), numFilters: JSON.parse(JSON.stringify(state.numFilters)), dateFilters: JSON.parse(JSON.stringify(state.dateFilters)), globalSearch: state.globalSearch, groupLevels: state.groupLevels.slice(), sort: { field: state.sort.field, dir: state.sort.dir } }; }
  function applySnapshot(s){
    state.facets = s.facets ? JSON.parse(JSON.stringify(s.facets)) : {};
    state.numFilters = s.numFilters ? JSON.parse(JSON.stringify(s.numFilters)) : {};
    state.dateFilters = s.dateFilters ? JSON.parse(JSON.stringify(s.dateFilters)) : {};
    state.globalSearch = s.globalSearch || '';
    state.groupLevels = (s.groupLevels||[]).slice();
    state.sort = { field: (s.sort&&s.sort.field)||'', dir: (s.sort&&s.sort.dir)||'asc' };
    state.collapsed = {};
    if(gs) gs.value = state.globalSearch;
    // popovers ya construidos → vaciarlos para que se reconstruyan reflejando las nuevas selecciones
    Array.prototype.forEach.call(root.querySelectorAll('.vt-col-pop'), function(p){ if(p.innerHTML) p.innerHTML=''; });
    renderGroupUI(); render();
  }
  vergisSavedViews({ snapshot: snapshot, apply: applySnapshot });
  (function(){
    var nav = (window.performance && performance.getEntriesByType) ? (performance.getEntriesByType('navigation')[0] || {}) : {};
    if(!vtShouldRestore(nav.type, location.search)) return;
    try{
      var saved = JSON.parse(sessionStorage.getItem(stKey) || 'null');
      if(saved && saved.s){ applySnapshot(saved.s); restoreY = (typeof saved.y === 'number') ? saved.y : null; restoreT = (typeof saved.t === 'number') ? saved.t : null; }
      /* vret ya cumplió: se quita de la URL (sin entrada de historial) para que una recarga parta limpia. */
      if(/(^|[?&])vret=1(&|$)/.test(location.search) && history.replaceState){
        var u2 = new window.URL(location.href); u2.searchParams.delete('vret'); history.replaceState(history.state, '', u2.pathname + u2.search + u2.hash);
      }
    }catch(e){}
  })();

  // ---- Popover por columna (ícono embudo en el header) ----
  //      CONVENCIÓN DE PLATAFORMA, no configurable por spec: una columna NUMÉRICA no ofrece filtro
  //      por valor —cada monto es único y marcar valores no expresa «los negativos»—: ofrece
  //      FILTROS DE NÚMERO (atajos + operador, como Excel). Una columna de TEXTO ofrece la lista de
  //      valores distintos, y una columna de FECHA ofrece un RANGO (Desde/Hasta): acotar «del 1 al
  //      31 de julio» son dos campos, no treinta clics. Lo decide el DATO (vtIsNumericCol), SALVO que
  //      la columna declare filter: vals|num|date (CAP-192), que prevalece: un identificador
  //      numérico —«Id Persona», un folio— recibe filtros de número que no le dicen nada al lector, y
  //      el dato solo no puede distinguirlo de un monto. Quien resuelve la clase es vtPopKind.
  function closeAllPops(except){ Array.prototype.forEach.call(root.querySelectorAll('.vt-col-pop'), function(p){ if(p!==except) p.hidden=true; }); }
  function colFormat(field){ var c=cols.filter(function(x){return x.field===field;})[0]; return c?c.format:undefined; }
  // Clase de embudo DECLARADA por la columna (string) o undefined si la decide el dato (CAP-192).
  function colFilterKind(field){ var c=cols.filter(function(x){return x.field===field;})[0]; return (c && typeof c.filter==='string') ? c.filter : undefined; }
  function sameNumFilter(a,b){
    if(!a||!b) return false;
    return a.min===b.min && a.max===b.max && !!a.minIncl===!!b.minIncl && !!a.maxIncl===!!b.maxIncl;
  }
  var VT_QUICK={ pos:{min:0,minIncl:false}, neg:{max:0,maxIncl:false}, zero:{min:0,max:0,minIncl:true,maxIncl:true} };
  function setNumFilter(field, nf){
    if(nf) state.numFilters[field]=nf; else delete state.numFilters[field];
    var th=root.querySelector('th[data-field="'+field+'"]'); var pop=th&&th.querySelector('.vt-col-pop');
    if(pop && !pop.hidden) buildNumPop(pop, field); else if(pop) pop.innerHTML='';
    render();
  }
  function buildNumPop(pop, field){
    var cur=state.numFilters[field];
    pop.innerHTML = vtPopHtml('num', colLabel(field), '', cur);
    Array.prototype.forEach.call(pop.querySelectorAll('.vt-pop-q'), function(b){
      b.addEventListener('click', function(){
        var k=b.getAttribute('data-q');
        setNumFilter(field, sameNumFilter(state.numFilters[field], VT_QUICK[k]) ? null : VT_QUICK[k]);
      });
    });
    var op=pop.querySelector('.vt-pop-op'), ia=pop.querySelector('.vt-pop-a'), ib=pop.querySelector('.vt-pop-b');
    function syncOp(){ ib.hidden = op.value!=='between'; }
    op.addEventListener('change', syncOp); syncOp();
    pop.querySelector('.vt-pop-apply').addEventListener('click', function(){
      var a=parseFloat(ia.value), b=parseFloat(ib.value), nf=null;
      if(op.value==='gt' && !isNaN(a)) nf={min:a,minIncl:false};
      else if(op.value==='lt' && !isNaN(a)) nf={max:a,maxIncl:false};
      else if(op.value==='eq' && !isNaN(a)) nf={min:a,max:a,minIncl:true,maxIncl:true};
      else if(op.value==='between' && !isNaN(a) && !isNaN(b)) nf={min:Math.min(a,b),max:Math.max(a,b),minIncl:true,maxIncl:true};
      if(nf) setNumFilter(field, nf);
    });
    pop.querySelector('.vt-pop-clear').addEventListener('click', function(){ setNumFilter(field, null); });
  }
  // ---- Filtro de RANGO de fechas (hermano del numérico). El estado es ISO YYYY-MM-DD y los
  //      bordes son inclusivos; el predicado (lexicográfico sobre el ISO) vive en vtApply. ----
  function vtISODay(d){ var m=String(d.getMonth()+1), dd=String(d.getDate()); return d.getFullYear()+'-'+(m.length<2?'0'+m:m)+'-'+(dd.length<2?'0'+dd:dd); }
  function vtDateQuick(k){
    var now=new Date(), y=now.getFullYear(), m=now.getMonth();
    // new Date(y, m+1, 0) = último día del mes m (día 0 del siguiente). Todo en hora local:
    // el usuario pide «este mes» según SU calendario, no según UTC.
    if(k==='mes') return { min:vtISODay(new Date(y,m,1)), max:vtISODay(new Date(y,m+1,0)) };
    if(k==='mesant') return { min:vtISODay(new Date(y,m-1,1)), max:vtISODay(new Date(y,m,0)) };
    if(k==='d30') return { min:vtISODay(new Date(y,m,now.getDate()-29)), max:vtISODay(now) }; // hoy incluido
    return null;
  }
  function setDateFilter(field, df){
    if(df) state.dateFilters[field]=df; else delete state.dateFilters[field];
    var th=root.querySelector('th[data-field="'+field+'"]'); var pop=th&&th.querySelector('.vt-col-pop');
    if(pop && !pop.hidden) buildDatePop(pop, field); else if(pop) pop.innerHTML='';
    render();
  }
  function buildDatePop(pop, field){
    pop.innerHTML = vtPopHtml('date', colLabel(field), '', null, state.dateFilters[field]);
    var from=pop.querySelector('.vt-pop-from'), to=pop.querySelector('.vt-pop-to');
    function applyNow(){
      var a=from.value, b=to.value;
      // Un filtro sin bordes NO existe: se borra del estado (misma regla que numFilters).
      if(!a && !b){ setDateFilter(field, null); return; }
      var df={};
      if(a) df.min=a;
      if(b) df.max=b;
      // Rango al revés (Desde > Hasta) se endereza en vez de devolver cero filas.
      if(df.min && df.max && df.min>df.max){ var t=df.min; df.min=df.max; df.max=t; }
      setDateFilter(field, df);
    }
    Array.prototype.forEach.call(pop.querySelectorAll('.vt-pop-q'), function(b){
      b.addEventListener('click', function(){ setDateFilter(field, vtDateQuick(b.getAttribute('data-dq'))); });
    });
    pop.querySelector('.vt-pop-apply').addEventListener('click', applyNow);
    pop.querySelector('.vt-pop-clear').addEventListener('click', function(){ setDateFilter(field, null); });
  }
  // Sello del RESTO del estado (todo menos la faceta de la propia columna): si cambió desde que se
  // construyó el embudo, su lista está rancia y hay que rehacerla al abrir. La faceta propia queda
  // FUERA a propósito — marcar un valor en ella no debe rehacer su propia lista (#286).
  function facetSello(field){
    var f={};
    for(var k in state.facets){ if(k!==field && state.facets[k] && state.facets[k].length) f[k]=state.facets[k]; }
    return JSON.stringify([f, state.numFilters, state.dateFilters, state.globalSearch, state.colSearch]);
  }
  function buildPop(pop, field){
    var kind = vtPopKind(rows, field, colFilterKind(field));
    if(kind==='num'){ buildNumPop(pop, field); return; }
    if(kind==='date'){ buildDatePop(pop, field); return; }
    // Lista y conteos acotados por los demás filtros (#286), en orden natural (#285).
    var vals=vtFacetOptions(rows, state, field);
    var sel=state.facets[field]||[];
    var opts=vals.map(function(o){ var v=o.value; var ck=sel.indexOf(v)!==-1?' checked':''; return '<label><input type="checkbox" value="'+vtEsc(v)+'"'+ck+'> <span class="vt-pop-val">'+vtEsc(v||'(vacío)')+'</span> <span class="vt-pop-count">'+o.count+'</span></label>'; }).join('');
    pop.innerHTML = vtPopHtml('vals', colLabel(field), opts);
    pop.setAttribute('data-built-for', facetSello(field));
    var ps=pop.querySelector('.vt-pop-search');
    ps.addEventListener('input', function(){ var q=vtNorm(ps.value); Array.prototype.forEach.call(pop.querySelectorAll('.vt-pop-opts label'), function(l){ l.style.display=(!q||vtNorm(l.textContent).indexOf(q)!==-1)?'':'none'; }); });
    var optsBox=pop.querySelector('.vt-pop-opts');
    function syncFacet(){ state.facets[field]=Array.prototype.slice.call(optsBox.querySelectorAll('input:checked')).map(function(b){return b.value;}); render(); }
    optsBox.addEventListener('change', syncFacet);
    pop.querySelector('.vt-pop-all').addEventListener('click', function(){ Array.prototype.forEach.call(optsBox.querySelectorAll('label'), function(l){ if(l.style.display!=='none') l.querySelector('input').checked=true; }); syncFacet(); });
    pop.querySelector('.vt-pop-clear').addEventListener('click', function(){ Array.prototype.forEach.call(optsBox.querySelectorAll('input'), function(b){b.checked=false;}); state.facets[field]=[]; render(); });
  }
  Array.prototype.forEach.call(root.querySelectorAll('.vt-filter-btn'), function(btn){
    btn.addEventListener('click', function(e){
      e.stopPropagation();
      var th=btn.closest('th'); var pop=th.querySelector('.vt-col-pop'); var willOpen=pop.hidden;
      closeAllPops(willOpen?pop:null);
      if(willOpen){
        // Se reconstruye si nunca se armó, o si el resto del estado cambió desde que se armó (#286).
        // Los embudos de número y fecha no llevan sello y por eso nunca entran por la segunda vía:
        // su conducta no cambia.
        var pf=btn.getAttribute('data-field'); var sello=pop.getAttribute('data-built-for');
        if(!pop.innerHTML || (sello!==null && sello!==facetSello(pf))) buildPop(pop, pf);
        pop.hidden=false;
        // position:fixed anclado al botón → ningún contenedor con overflow lo recorta
        // (la tabla vive en .vt-scroll, cuyo overflow recortaría un popover absoluto).
        var r=btn.getBoundingClientRect(); var vw=window.innerWidth||1024;
        pop.style.top=(r.bottom+4)+'px';
        pop.style.left=Math.max(8, Math.min(r.left, vw-288))+'px';
        var ps=pop.querySelector('.vt-pop-search'); if(ps) ps.focus();
      }
      else pop.hidden=true;
    });
  });
  Array.prototype.forEach.call(root.querySelectorAll('.vt-col-pop'), function(p){ p.addEventListener('click', function(e){ e.stopPropagation(); }); });
  document.addEventListener('click', function(){ closeAllPops(null); });

  // ---- Orden: click en la etiqueta del header (ciclo asc → desc → sin orden) ----
  Array.prototype.forEach.call(root.querySelectorAll('th[data-sortable="1"]'), function(th){
    var label=th.querySelector('.vt-th-label')||th;
    label.addEventListener('click', function(e){
      if(e.target.closest('.vt-filter-btn')||e.target.closest('.vt-col-pop')) return;
      var f=th.getAttribute('data-field');
      if(state.sort.field!==f){ state.sort={field:f,dir:'asc'}; }
      else if(state.sort.dir==='asc'){ state.sort.dir='desc'; }
      else { state.sort={field:'',dir:'asc'}; }
      render();
    });
  });

  // ---- Colapsar/expandir un grupo: clic en su encabezado (delegado, sobrevive al re-render) ----
  tbody.addEventListener('click', function(e){
    var gh=e.target.closest('tr.vt-group-head'); if(!gh) return;
    var path=gh.getAttribute('data-path');
    if(state.collapsed[path]) delete state.collapsed[path]; else state.collapsed[path]=1;
    render();
  });

  // ---- Selección de registro: UN clic en una fila hoja la marca como seleccionada (feedback visual).
  //      Selección única (limpia las demás). Ignora los encabezados de grupo. ----
  tbody.addEventListener('click', function(e){
    var tr=e.target.closest('tbody > tr'); if(!tr) return;
    if(tr.classList.contains('vt-group-head') || tr.classList.contains('vt-empty')) return;
    Array.prototype.forEach.call(tbody.querySelectorAll('tr.vt-selected'), function(x){ x.classList.remove('vt-selected'); });
    tr.classList.add('vt-selected');
  });

  // ---- Drill-through: DOBLE clic en una fila hoja → navega a la vista destino con el contexto del
  //      registro. Doble clic (no simple) para no disparar la navegación con un clic casual; deja el
  //      clic simple libre (seleccionar, arriba). Ignora los encabezados de grupo. ----
  if(drills.length===1) tbody.addEventListener('dblclick', function(e){
    if(e.target.closest('tr.vt-group-head')) return;
    if(e.target.closest('.vt-drill-link')) return; // el link ya navega por sí mismo
    var tr=e.target.closest('tr.vt-drill-row'); if(!tr) return;
    var href=tr.getAttribute('data-href'); if(href) location.assign(href);
  });

  // ---- Chips de filtros activos (sobre la tabla): clic = quitar ----
  if(chipsEl) chipsEl.addEventListener('click', function(e){
    var chip=e.target.closest('.vt-chip'); if(!chip) return;
    if(chip.getAttribute('data-search')==='global'){ state.globalSearch=''; if(gs) gs.value=''; }
    else if(chip.getAttribute('data-numfield')){ setNumFilter(chip.getAttribute('data-numfield'), null); return; }
    else if(chip.getAttribute('data-datefield')){ setDateFilter(chip.getAttribute('data-datefield'), null); return; }
    else { var f=chip.getAttribute('data-field'), v=chip.getAttribute('data-val'); state.facets[f]=(state.facets[f]||[]).filter(function(x){return x!==v;}); var th=root.querySelector('th[data-field="'+f+'"]'); var pop=th&&th.querySelector('.vt-col-pop'); if(pop&&pop.innerHTML){ var ins=pop.querySelectorAll('.vt-pop-opts input'); for(var bi=0;bi<ins.length;bi++){ if(ins[bi].value===v){ ins[bi].checked=false; break; } } } }
    render();
  });

  // Walk del árbol multinivel → filas <tr>. Cada grupo: encabezado con caret (▾/▸), nivel
  // (data-depth, indentado) y conteo; si está colapsado, no se renderizan sus descendientes.
  function renderNodeTree(rc, node, depth, prefix){
    if(node.leaf) return vtBodyRows(rc, node.rows, drills, carry, ancla, fltQ);
    return node.groups.map(function(g){
      var path=prefix+node.field+SEP+g.key;
      var collapsed=!!state.collapsed[path];
      var caret=collapsed?'▸':'▾';
      /* #316 · subtotal por grupo: las celdas de la cabecera las arma vtGroupHeadCells sobre las
         filas del SUBARBOL (g.rows). Sin columnas que declaren total devuelve el mismo td colspan de
         siempre, asi que una tabla que no lo pidio no cambia. */
      var labelHtml='<span class="vt-gcaret">'+caret+'</span> '+vtEsc(colLabel(node.field))+': '+vtEsc(g.key||'(vacío)')+' <span class="vt-gcount">('+g.count+')</span>';
      var head='<tr class="vt-group-head" data-depth="'+depth+'" data-path="'+vtEsc(path)+'">'+vtGroupHeadCells(rc, g.rows, nactions, labelHtml, depth*18+12)+'</tr>';
      return head + (collapsed ? '' : renderNodeTree(rc, g.child, depth+1, path+SEP));
    }).join('');
  }
  /* El PDF lo arma el servidor desde la URL del botón: los filtros de COLUMNA viven acá, así que viajan
     en \`tf\` (clave = posición de esta tabla entre las .vtable). Se reescribe el href en cada render,
     no al hacer clic: así también sirve «abrir en otra pestaña» y copiar el enlace. */
  function syncPdf(){
    var a=document.querySelector('.tray .tray-pdfbtn'); if(!a) return;
    var reg=(window.__vtTf=window.__vtTf||{});
    var f={facets:{},numFilters:{},dateFilters:{},colSearch:{},globalSearch:state.globalSearch||''}, any=!!state.globalSearch, k;
    for(k in state.facets){ if((state.facets[k]||[]).length){ f.facets[k]=state.facets[k]; any=true; } }
    for(k in state.numFilters){ if(state.numFilters[k]){ f.numFilters[k]=state.numFilters[k]; any=true; } }
    for(k in state.dateFilters){ if(state.dateFilters[k]){ f.dateFilters[k]=state.dateFilters[k]; any=true; } }
    for(k in state.colSearch){ if(state.colSearch[k]){ f.colSearch[k]=state.colSearch[k]; any=true; } }
    if(any) reg[vtIdx]=f; else delete reg[vtIdx];
    if(a.__vtBase==null) a.__vtBase=a.getAttribute('href');
    a.setAttribute('href', Object.keys(reg).length ? a.__vtBase+(a.__vtBase.indexOf('?')<0?'?':'&')+'tf='+encodeURIComponent(JSON.stringify(reg)) : a.__vtBase);
  }
  function render(){
    rendered = true;
    syncPdf();
    var rc = renderCols(), ncols = rc.length + nactions;
    var view = vtApply(rows, state);
    if(state.groupLevels.length){
      tbody.innerHTML = renderNodeTree(rc, vtGroupTree(view, state.groupLevels), 0, '') || '<tr class="vt-empty"><td colspan="'+ncols+'">Sin resultados</td></tr>';
    } else {
      tbody.innerHTML = vtBodyRows(rc, view, drills, carry, ancla, fltQ) || '<tr class="vt-empty"><td colspan="'+ncols+'">Sin resultados</td></tr>';
    }
    if(footEl) footEl.textContent = view.length + (view.length===1?' fila':' filas') + (view.length!==rows.length?(' de '+rows.length):'');
    /* #314 · el total SIGUE A LOS FILTROS: se recalcula sobre view (las filas tras vtApply), no
       sobre el dataset. Con agrupacion activa sigue siendo el total de todas las filas filtradas:
       los subtotales por grupo no existen. Mismo calculo que el servidor (vtTotals, una sola vez). */
    if(totEl){
      var tot = vtTotals(cols, view);
      var tds = totEl.querySelectorAll('td[data-total-field]');
      for(var ti=0; ti<tds.length; ti++){
        var tf = tds[ti].getAttribute('data-total-field');
        var tv = tot[tf];
        var ttx = (tv==null) ? '—' : vtFormat(tv, colFormat(tf));
        tds[ti].textContent = ttx;
        var tcol = cols.filter(function(x){return x.field===tf;})[0];
        tds[ti].classList.toggle('vt-neg', vtNegCls(tcol ? tcol.negative : undefined, ttx, tv) !== '');
      }
    }
    Array.prototype.forEach.call(root.querySelectorAll('th[data-field]'), function(th){
      var f=th.getAttribute('data-field'); var ind=th.querySelector('.vt-sort-ind');
      if(ind) ind.textContent = (state.sort.field===f) ? (state.sort.dir==='asc'?'▲':'▼') : '';
      th.setAttribute('aria-sort', state.sort.field===f ? (state.sort.dir==='asc'?'ascending':'descending') : 'none');
      var btn=th.querySelector('.vt-filter-btn'); if(btn) btn.classList.toggle('on',(state.facets[f]||[]).length>0 || !!state.numFilters[f] || !!state.dateFilters[f]);
    });
    if(chipsEl){
      var chips=[];
      for(var f in state.facets){ (state.facets[f]||[]).forEach(function(v){ chips.push('<span class="vt-chip" data-field="'+vtEsc(f)+'" data-val="'+vtEsc(v)+'">'+vtEsc(colLabel(f)+': '+(v||'(vacío)'))+' <span class="vt-chip-x">×</span></span>'); }); }
      for(var nf in state.numFilters){
        var lab=vtNumFilterLabel(state.numFilters[nf], colFormat(nf));
        if(lab) chips.push('<span class="vt-chip" data-numfield="'+vtEsc(nf)+'">'+vtEsc(colLabel(nf)+': '+lab)+' <span class="vt-chip-x">×</span></span>');
      }
      for(var dfk in state.dateFilters){
        var dlab=vtDateFilterLabel(state.dateFilters[dfk]);
        if(dlab) chips.push('<span class="vt-chip" data-datefield="'+vtEsc(dfk)+'">'+vtEsc(colLabel(dfk)+': '+dlab)+' <span class="vt-chip-x">×</span></span>');
      }
      if(state.globalSearch) chips.push('<span class="vt-chip vt-chip-search" data-search="global">buscar: '+vtEsc(state.globalSearch)+' <span class="vt-chip-x">×</span></span>');
      chipsEl.innerHTML = chips.join('');
    }
    if(badge){ var n=0; for(var k in state.facets){ if((state.facets[k]||[]).length) n++; } for(var nk in state.numFilters){ if(state.numFilters[nk]) n++; } for(var dk in state.dateFilters){ if(state.dateFilters[dk]) n++; } if(state.globalSearch) n++; if(state.groupLevels.length) n++; badge.textContent = n?String(n):''; }
  }
  // Arranque: si una vista pinneada ya aplicó (applySnapshot → render), no hay nada que hacer.
  // Si el tbody servido ya trae TODAS las filas (ssrComplete) y el estado inicial es vacío (sin
  // orden/búsqueda/facetas/grupos) — el render() inicial reconstruiría un tbody IDÉNTICO al
  // servido: se salta, pintando
  // solo el conteo (que de otro modo solo pinta render()). En cualquier otro caso, render() normal.
  var stateEmpty = !state.sort.field && !state.globalSearch && !state.groupLevels.length;
  for(var fk in state.facets){ if((state.facets[fk]||[]).length) stateEmpty=false; }
  for(var nfk in state.numFilters){ if(state.numFilters[nfk]) stateEmpty=false; }
  for(var dfk2 in state.dateFilters){ if(state.dateFilters[dfk2]) stateEmpty=false; }
  if(!rendered){
    // Con 0 filas NO se salta: render() pinta la fila «Sin resultados» (el tbody servido va vacío).
    if(payload.ssrComplete && stateEmpty && rows.length){
      if(footEl) footEl.textContent = rows.length + (rows.length===1?' fila':' filas');
    } else {
      render();
    }
  }
  fitBox();
  /* La fila visible arriba: la tabla hace scroll dentro de .vt-scroll; la página, en la ventana. El
     navegador no restituye solo (scrollRestoration manual mientras se restituye). */
  if(restoreY != null || restoreT != null){
    try{ if('scrollRestoration' in history) history.scrollRestoration = 'manual'; }catch(e){}
    var y = restoreY, t = restoreT;
    (window.requestAnimationFrame || setTimeout)(function(){ var sb=scrollBox(); if(sb && t != null) sb.scrollTop = t; if(y != null) window.scrollTo(0, y); });
  }
}
Array.prototype.forEach.call(document.querySelectorAll('.vtable'), vtBootstrap);
// ---- Kit ÚNICO en la bandeja (TX-11 WP4·2): con 1 tabla interactiva, su kit va tal cual. Con ≥2
//      (raro tras la heurística display), un solo kit visible + selector de objetivo (default = la de
//      más filas) — jamás kits apilados. Cada tabla ya cableó su propio kit; aquí solo se impone la
//      visibilidad y el conmutador.
//      CAP-238 · …y el botón CSV del tab Vista exporta la tabla del kit visible: con varias tablas lo
//      dice («CSV de <tabla>»), y cambia con el selector. ----
(function(){
  var tray=document.querySelector('.tray-sections'); if(!tray) return;
  var kits=Array.prototype.slice.call(tray.querySelectorAll('.vt-kit'));
  if(!kits.length) return;
  var csv=document.querySelector('.tray .tray-csvbtn');
  var cur=0;
  function rotular(){
    if(!csv) return;
    csv.disabled=!kits[cur].__vtExport;
    csv.textContent = kits.length>1 ? 'CSV de '+(kits[cur].getAttribute('data-kit-label')||'la tabla') : 'CSV';
  }
  if(csv) csv.addEventListener('click', function(){ var k=kits[cur]; if(k && k.__vtExport) k.__vtExport(); });
  if(kits.length<2){ rotular(); return; }
  var def=0; for(var i=1;i<kits.length;i++){ if((+kits[i].getAttribute('data-kit-rows'))>(+kits[def].getAttribute('data-kit-rows'))) def=i; }
  var bar=document.createElement('div'); bar.className='faceta vt-kit-target';
  bar.innerHTML='<div class="faceta-title">Tabla</div><select class="vt-kit-target-sel" aria-label="Tabla objetivo del panel">'+kits.map(function(k,i){return '<option value="'+i+'">'+vtEsc(k.getAttribute('data-kit-label'))+'</option>';}).join('')+'</select>';
  tray.insertBefore(bar, tray.firstChild);
  var sel=bar.querySelector('select');
  function show(i){ for(var j=0;j<kits.length;j++){ kits[j].style.display=(j===i)?'':'none'; } sel.value=String(i); cur=i; rotular(); }
  sel.addEventListener('change', function(){ show(+sel.value); });
  show(def);
})();
`

export const TABLE_RUNTIME_SOURCE: string =
  '(function(){\n' + PURE_FNS.map((f) => f.toString()).join('\n') + '\n' + SAVED_VIEWS_JS + '\n' + DOM_GLUE + '\n})();'

/**
 * #451 · Los puntos del cableado que cambian cuando un documento trae alguna tabla con
 * `group: { start: collapsed }`. Cada par es [texto de siempre, texto de la variante] y cada texto de
 * siempre aparece EXACTAMENTE una vez en `DOM_GLUE` (lo exige `groupsCollapsedGlue` al cargar el
 * módulo): si alguien edita el cableado y un ancla deja de calzar, el módulo no carga en vez de emitir
 * una variante a medias.
 *
 * El modelo: `state.gDefault` es el defecto de la tabla (colapsado o no) y `state.collapsed` pasa a
 * ser el conjunto de rutas INVERTIDAS respecto de ese defecto (`vtGroupCollapsed`). Una tabla del
 * mismo documento que no declaró la opción tiene `gStart = false` y conserva la conducta de siempre,
 * incluido «Colapsar todo», que para ella sigue marcando las rutas presentes.
 */
const GROUPS_COLLAPSED_PATCHES: [string, string][] = [
  [
    `var state = { sort:{field:'',dir:'asc'}, globalSearch:'', colSearch:{}, facets:{}, numFilters:{}, dateFilters:{}, groupLevels:[], collapsed:{} };`,
    `var state = { sort:{field:'',dir:'asc'}, globalSearch:'', colSearch:{}, facets:{}, numFilters:{}, dateFilters:{}, groupLevels:[], collapsed:{} };
  /* #451 · gStart = la tabla declaró group.start: collapsed. gDefault = el defecto vigente (lo cambian
     Expandir/Colapsar todo); state.collapsed = rutas invertidas respecto de ese defecto. */
  var gStart = payload.groupStart==='collapsed'; state.gDefault = gStart;
  function resetGroups(){ state.gDefault = gStart; state.collapsed = {}; }`,
  ],
  [
    `state.groupLevels.push(addSel.value); state.collapsed={};`,
    `state.groupLevels.push(addSel.value); resetGroups();`,
  ],
  [
    `state.groupLevels=state.groupLevels.filter(function(x){return x!==f;}); state.collapsed={};`,
    `state.groupLevels=state.groupLevels.filter(function(x){return x!==f;}); resetGroups();`,
  ],
  [
    `addEventListener('click', function(){ state.collapsed={}; render(); });`,
    `addEventListener('click', function(){ state.gDefault=false; state.collapsed={}; render(); });`,
  ],
  [
    `addEventListener('click', function(){ collapseAll(); render(); });`,
    `addEventListener('click', function(){ if(gStart){ state.gDefault=true; state.collapsed={}; } else collapseAll(); render(); });`,
  ],
  [`state.groupLevels=[]; state.collapsed={};`, `state.groupLevels=[]; resetGroups();`],
  [`    state.collapsed = {};\n    if(gs) gs.value = state.globalSearch;`, `    resetGroups();\n    if(gs) gs.value = state.globalSearch;`],
  [`var collapsed=!!state.collapsed[path];`, `var collapsed=vtGroupCollapsed(state.gDefault, state.collapsed, path);`],
  /* Al ir al detalle y volver (#422), la tabla vuelve con los grupos que el lector tenía abiertos: sin
     esto, en una tabla que parte colapsada el regreso cerraría el grupo que se estaba mirando. */
  [
    `JSON.stringify({ s: snapshot(), y: window.scrollY, t: sb ? sb.scrollTop : 0 })`,
    `JSON.stringify({ s: snapshot(), y: window.scrollY, t: sb ? sb.scrollTop : 0, g: { d: state.gDefault, c: state.collapsed } })`,
  ],
  [
    `if(saved && saved.s){ applySnapshot(saved.s);`,
    `if(saved && saved.s){ applySnapshot(saved.s); if(gStart && saved.g && state.groupLevels.length){ state.gDefault=!!saved.g.d; state.collapsed=saved.g.c||{}; render(); }`,
  ],
]

/** #451 · Aplica los parches de grupos colapsados; cada ancla debe calzar exactamente una vez. */
function groupsCollapsedGlue(glue: string): string {
  let out = glue
  for (const [from, to] of GROUPS_COLLAPSED_PATCHES) {
    const n = out.split(from).length - 1
    if (n !== 1) throw new Error(`#451 · el ancla del cableado aparece ${n} veces (se esperaba 1): ${from.slice(0, 80)}`)
    out = out.replace(from, () => to)
  }
  return out
}

/**
 * #480 · El único punto del cableado que cambia cuando un documento trae alguna tabla con un campo de
 * orden de grupos (`columns[].sortBy`): el árbol que se pinta pasa por `vtGroupSortTree` con el mapa
 * `payload.groupSort`. Es el render, no el origen de los niveles: valen igual los niveles que arma el
 * lector en la bandeja, los de una vista guardada o restituida y los que declare el spec. Una tabla del
 * mismo documento sin `sortBy` no trae `groupSort` en su payload y `vtGroupSortTree` le devuelve el
 * árbol tal cual. El ancla debe calzar exactamente una vez, como en #451.
 */
const GROUP_SORT_PATCH: [string, string] = [
  `renderNodeTree(rc, vtGroupTree(view, state.groupLevels), 0, '')`,
  `renderNodeTree(rc, vtGroupSortTree(vtGroupTree(view, state.groupLevels), payload.groupSort), 0, '')`,
]

/** #480 · Aplica el parche del orden de grupos; el ancla debe calzar exactamente una vez. */
function groupSortGlue(glue: string): string {
  const [from, to] = GROUP_SORT_PATCH
  const n = glue.split(from).length - 1
  if (n !== 1) throw new Error(`#480 · el ancla del cableado aparece ${n} veces (se esperaba 1): ${from}`)
  return glue.replace(from, () => to)
}

/**
 * #45 · Los puntos del cableado que cambian cuando un documento trae alguna tabla con jerarquía DECLARADA
 * (`group.by` · `label` · `open` · `subtotal`, que viajan en `payload.groupDecl`). Cada texto de siempre
 * aparece EXACTAMENTE una vez en `DOM_GLUE` (lo exige `groupDeclGlue` al cargar el módulo).
 *
 * El modelo del colapso generaliza el de #451: `state.gOpen` es la profundidad hasta la que los grupos
 * nacen abiertos (`vtGroupCollapsedAt`) y `state.collapsed` son las rutas que el lector invirtió. Una
 * tabla del mismo documento sin `groupDecl` parte con `gOpen` según su `groupStart` (#451: `collapsed` =
 * 0) o todo abierto, sin niveles y sin rótulo único, que es su conducta de siempre. Por eso esta variante
 * REEMPLAZA a la de #451 cuando las dos se piden: sus parches tocan las mismas anclas.
 *
 * - Niveles: la tabla abre con `groupDecl.by`; «Limpiar todo» vuelve a ellos; una vista guardada con
 *   niveles manda; el regreso del detalle (#422) restituye los niveles y el colapso tal como estaban.
 * - Rótulo único (`label`): las columnas que son niveles vigentes se ocultan (cabecera, celdas y pie),
 *   la cabecera de grupo muestra solo el valor y la celda `label` de cada hoja lleva la sangría.
 * - `subtotal: foot`: la cabecera de un grupo abierto lleva solo el rótulo y una fila de cierre
 *   (`vt-group-foot`) lleva el rótulo y los subtotales; cerrado, el número vuelve a la cabecera.
 */
/** #45 · El cuerpo de cada grupo en `renderNodeTree`, del caret al `return`: lo reemplaza `vtGroupRowsHtml`. */
const GROUP_BODY_FROM = `      var caret=collapsed?'▸':'▾';`
const GROUP_BODY_TO = `return head + (collapsed ? '' : renderNodeTree(rc, g.child, depth+1, path+SEP));`
const GROUP_BODY = DOM_GLUE.slice(DOM_GLUE.indexOf(GROUP_BODY_FROM), DOM_GLUE.indexOf(GROUP_BODY_TO) + GROUP_BODY_TO.length)

const GROUP_DECL_PATCHES: [string, string][] = [
  [
    `var state = { sort:{field:'',dir:'asc'}, globalSearch:'', colSearch:{}, facets:{}, numFilters:{}, dateFilters:{}, groupLevels:[], collapsed:{} };`,
    `var state = { sort:{field:'',dir:'asc'}, globalSearch:'', colSearch:{}, facets:{}, numFilters:{}, dateFilters:{}, groupLevels:[], collapsed:{} };
  /* #45 · jerarquía declarada. gOpen0 = profundidad hasta la que los grupos nacen abiertos (1e9 = todos;
     #451 start: collapsed = 0). gBy = niveles declarados. gLabel = columna única de rótulos. */
  var gd = payload.groupDecl || null;
  var gBy = (gd && gd.by) ? gd.by.filter(function(f){ return cols.some(function(c){ return c.field===f; }); }) : [];
  var gOpen0 = gd ? ((gd.open==null || gd.open==='all') ? 1e9 : (+gd.open)) : (payload.groupStart==='collapsed' ? 0 : 1e9);
  var gLabel = (gd && gd.label) ? gd.label : '';
  var gFoot = !!(gd && gd.subtotal==='foot');
  var gHasTotal = cols.some(function(c){ return !!c.total; });
  /* la columna de rótulos no se ofrece como nivel: agrupar por ella la ocultaría y dejaría sin rótulo a la hoja */
  if(gLabel) groupFields = groupFields.filter(function(c){ return c.field!==gLabel; });
  state.gOpen = gOpen0; state.groupLevels = gBy.slice();
  function resetGroups(){ state.gOpen = gOpen0; state.collapsed = {}; }
  function vtColIdx(rc, f){ for(var i=0;i<rc.length;i++){ if(rc[i].field===f) return i; } return -1; }
  function visCols(){ return gLabel ? cols.filter(function(c){ return state.groupLevels.indexOf(c.field)===-1; }) : cols; }
  function syncHidden(){
    if(!gLabel) return;
    var ths=root.querySelectorAll('thead tr.vt-head-row > th'), fts=totEl ? totEl.children : [];
    for(var i=0;i<cols.length;i++){ var h=state.groupLevels.indexOf(cols[i].field)!==-1; if(ths[i]) ths[i].hidden=h; if(fts[i]) fts[i].hidden=h; }
  }`,
  ],
  [`state.groupLevels.push(addSel.value); state.collapsed={};`, `state.groupLevels.push(addSel.value); resetGroups();`],
  [
    `state.groupLevels=state.groupLevels.filter(function(x){return x!==f;}); state.collapsed={};`,
    `state.groupLevels=state.groupLevels.filter(function(x){return x!==f;}); resetGroups();`,
  ],
  [
    `addEventListener('click', function(){ state.collapsed={}; render(); });`,
    `addEventListener('click', function(){ state.gOpen=1e9; state.collapsed={}; render(); });`,
  ],
  [
    `addEventListener('click', function(){ collapseAll(); render(); });`,
    `addEventListener('click', function(){ if(gd||payload.groupStart){ state.gOpen=0; state.collapsed={}; } else collapseAll(); render(); });`,
  ],
  // «Limpiar todo» vuelve a lo declarado, no a plano.
  [`state.groupLevels=[]; state.collapsed={};`, `state.groupLevels=gBy.slice(); resetGroups();`],
  // Una vista guardada con niveles manda; una sin niveles deja los declarados.
  [
    `state.groupLevels = (s.groupLevels||[]).slice();`,
    `state.groupLevels = vtDeclLevels(s.groupLevels, gBy, gLabel);`,
  ],
  [`    state.collapsed = {};\n    if(gs) gs.value = state.globalSearch;`, `    resetGroups();\n    if(gs) gs.value = state.globalSearch;`],
  // Ida y vuelta al detalle (#422): los niveles (aunque el lector los haya quitado todos) y el colapso vuelven como estaban.
  [
    `JSON.stringify({ s: snapshot(), y: window.scrollY, t: sb ? sb.scrollTop : 0 })`,
    `JSON.stringify({ s: snapshot(), y: window.scrollY, t: sb ? sb.scrollTop : 0, g: { o: state.gOpen, c: state.collapsed } })`,
  ],
  [
    `if(saved && saved.s){ applySnapshot(saved.s);`,
    `if(saved && saved.s){ applySnapshot(saved.s); if(saved.g && typeof saved.g.o==='number'){ state.groupLevels=(saved.s.groupLevels||[]).slice(); state.gOpen=saved.g.o; state.collapsed=saved.g.c||{}; renderGroupUI(); render(); }`,
  ],
  // La fila de cierre no se selecciona (como la cabecera).
  [
    `if(tr.classList.contains('vt-group-head') || tr.classList.contains('vt-empty')) return;`,
    `if(tr.classList.contains('vt-group-head') || tr.classList.contains('vt-group-foot') || tr.classList.contains('vt-empty')) return;`,
  ],
  [`var collapsed=!!state.collapsed[path];`, `var collapsed=vtGroupCollapsedAt(state.gOpen, state.collapsed, path, depth);`],
  [
    GROUP_BODY,
    `return vtGroupRowsHtml(rc, g, colLabel(node.field), depth, path, collapsed, nactions, gLabel, gFoot && gHasTotal, collapsed ? '' : renderNodeTree(rc, g.child, depth+1, path+SEP));`,
  ],
  [`var rc = renderCols(), ncols = rc.length + nactions;`, `var rc = visCols(), ncols = rc.length + nactions; syncHidden();`],
  // La hoja muestra su rótulo con la sangría de su profundidad (todas las hojas cuelgan del último nivel).
  [
    `    if(footEl) footEl.textContent = view.length`,
    `    if(gLabel && state.groupLevels.length){
      var lix=vtColIdx(rc, gLabel), lpad=(state.groupLevels.length*18+12)+'px';
      if(lix>=0) Array.prototype.forEach.call(tbody.querySelectorAll('tr:not(.vt-group-head):not(.vt-group-foot):not(.vt-empty)'), function(tr){ var td=tr.children[lix]; if(td) td.style.paddingLeft=lpad; });
    }
    if(footEl) footEl.textContent = view.length`,
  ],
  // El contador de la bandeja cuenta la agrupación solo si el lector se apartó de la declarada.
  [`if(state.groupLevels.length) n++;`, `if(state.groupLevels.join(SEP)!==gBy.join(SEP)) n++;`],
]

/** #45 · Aplica los parches de la jerarquía declarada; cada ancla debe calzar exactamente una vez. */
function groupDeclGlue(glue: string): string {
  let out = glue
  for (const [from, to] of GROUP_DECL_PATCHES) {
    const n = out.split(from).length - 1
    if (n !== 1) throw new Error(`#45 · el ancla del cableado aparece ${n} veces (se esperaba 1): ${from.slice(0, 80)}`)
    out = out.replace(from, () => to)
  }
  return out
}

/** #480 · El runtime de un documento con alguna tabla que ordena sus grupos por un campo (sin otras variantes). */
export const TABLE_RUNTIME_SOURCE_GROUP_SORT: string = tableRuntimeSource({ groupSort: true })

/**
 * El runtime que corresponde a las capacidades que el documento trae. Sin ninguna, son los bytes del
 * runtime de siempre (`TABLE_RUNTIME_SOURCE`); con `tones`, los de `TABLE_RUNTIME_SOURCE_TONES`. Cada
 * capacidad agrega sus funciones al final de las puras y parcha su parte del cableado, así un
 * documento sin ella no recibe ni un byte suyo.
 */
export function tableRuntimeSource(
  opts: { tones?: boolean; groupsCollapsed?: boolean; groupSort?: boolean; groupDecl?: boolean } = {},
): string {
  const fns: { toString(): string }[] = [...PURE_FNS]
  let glue = DOM_GLUE
  if (opts.tones) {
    fns.push(vtToneKey, vtToneCls)
    glue = glue.replace(VT_CELL, () => VT_CELL_TONES)
  }
  // #45 · la jerarquía declarada subsume a #451 (lee `groupStart` de las tablas que solo declaran eso):
  // las dos tocan las mismas anclas, así que con las dos pedidas va solo la de #45.
  if (opts.groupsCollapsed && !opts.groupDecl) {
    fns.push(vtGroupCollapsed)
    glue = groupsCollapsedGlue(glue)
  }
  if (opts.groupSort) {
    fns.push(vtGroupSortTree)
    glue = groupSortGlue(glue)
  }
  if (opts.groupDecl) {
    fns.push(vtGroupCollapsedAt, vtGroupRowCells, vtGroupRowsHtml, vtDeclLevels)
    glue = groupDeclGlue(glue)
  }
  return '(function(){\n' + fns.map((f) => f.toString()).join('\n') + '\n' + SAVED_VIEWS_JS + '\n' + glue + '\n})();'
}

/** #45 · El runtime de un documento con alguna tabla con jerarquía declarada (sin otras variantes). */
export const TABLE_RUNTIME_SOURCE_GROUP_DECL: string = tableRuntimeSource({ groupDecl: true })

/** #451 · El runtime de un documento con alguna tabla que parte con los grupos colapsados (sin tonos). */
export const TABLE_RUNTIME_SOURCE_GROUPS_COLLAPSED: string = tableRuntimeSource({ groupsCollapsed: true })

/**
 * #441 · El runtime de un documento con alguna columna `tones`: las mismas piezas más `vtToneKey` /
 * `vtToneCls` y la celda que las usa. Es una variante y no un agregado al runtime de siempre para que
 * un documento SIN tonos siga recibiendo exactamente los mismos bytes.
 */
export const TABLE_RUNTIME_SOURCE_TONES: string =
  '(function(){\n' +
  [...PURE_FNS, vtToneKey, vtToneCls].map((f) => f.toString()).join('\n') +
  '\n' + SAVED_VIEWS_JS + '\n' + DOM_GLUE.replace(VT_CELL, () => VT_CELL_TONES) + '\n})();'
