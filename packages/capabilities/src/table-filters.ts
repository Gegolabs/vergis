// Filtros de COLUMNA de una tabla interactiva que viajan al PDF (el papel los respeta).
//
// El estado de filtros (facetas, rangos de número y fecha, búsqueda global y por columna) vive en el
// navegador. El PDF lo arma el servidor desde la URL del botón: sin este puente, el papel traía las
// filas SIN filtrar aunque la pantalla mostrara pocas. El runtime pone el estado en `?tf=` (JSON,
// clave = posición de la tabla interactiva en el documento) y el servidor lo sanea acá y lo aplica
// con `vtApply`, la MISMA función que filtra en pantalla.
import type { VtState } from './table-runtime'

/** Estado de filtros de UNA tabla, tal como lo serializa el runtime. Nunca trae orden ni agrupación. */
export type TableFilterState = Pick<VtState, 'facets' | 'colSearch' | 'numFilters' | 'dateFilters' | 'globalSearch'>
/** posición (0, 1, …) de la tabla interactiva en el documento → su estado. */
export type TableFilters = Record<string, TableFilterState>

const MAX_RAW = 16_000
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** ¿Hay algún filtro activo en este estado? */
export function tableFilterActive(s: TableFilterState): boolean {
  if (s.globalSearch) return true
  if (Object.values(s.facets).some((v) => v.length)) return true
  if (Object.values(s.colSearch).some((v) => v)) return true
  if (Object.values(s.numFilters ?? {}).some((f) => f.min != null || f.max != null)) return true
  return Object.values(s.dateFilters ?? {}).some((f) => f.min || f.max)
}

/**
 * Sanea el valor del parámetro `tf` (cadena JSON de la URL, input NO confiable). Devuelve solo las
 * tablas con algún filtro activo y solo campos de tipo conocido; lo mal formado se descarta sin
 * error —un enlace viejo o recortado produce un PDF sin filtrar, nunca una caída—. Los campos no se
 * validan contra las columnas: `vtApply` solo lee `row[campo]` sobre los datos que el render ya
 * autorizó (RLS), así que un campo ajeno no filtra nada ni filtra de más.
 */
export function parseTableFilters(raw: unknown): TableFilters | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_RAW) return undefined
  let j: unknown
  try {
    j = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!isObj(j)) return undefined
  const out: TableFilters = {}
  for (const [idx, v] of Object.entries(j)) {
    if (!/^\d{1,3}$/.test(idx) || !isObj(v)) continue
    const s: TableFilterState = { facets: {}, colSearch: {}, numFilters: {}, dateFilters: {}, globalSearch: typeof v.globalSearch === 'string' ? v.globalSearch : '' }
    if (isObj(v.facets))
      for (const [f, sel] of Object.entries(v.facets)) if (Array.isArray(sel)) s.facets[f] = sel.filter((x): x is string => typeof x === 'string')
    if (isObj(v.colSearch)) for (const [f, q] of Object.entries(v.colSearch)) if (typeof q === 'string') s.colSearch[f] = q
    if (isObj(v.numFilters))
      for (const [f, r] of Object.entries(v.numFilters)) {
        if (!isObj(r)) continue
        const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)
        s.numFilters![f] = { min: num(r.min), max: num(r.max), minIncl: r.minIncl === true, maxIncl: r.maxIncl === true }
      }
    if (isObj(v.dateFilters))
      for (const [f, r] of Object.entries(v.dateFilters)) {
        if (!isObj(r)) continue
        const d = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d\d-\d\d/.test(x) ? x.slice(0, 10) : undefined)
        s.dateFilters![f] = { min: d(r.min), max: d(r.max) }
      }
    if (tableFilterActive(s)) out[idx] = s
  }
  return Object.keys(out).length ? out : undefined
}
