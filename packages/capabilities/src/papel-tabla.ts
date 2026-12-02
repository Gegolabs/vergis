/**
 * La regla de papel de las tablas (#78): qué tamaño de letra lleva una tabla en el PDF y, si ni el
 * menor cabe, en qué bloques de columnas se parte. Puro: decide con el texto ya formateado de cada
 * celda, sin DOM ni motor de PDF.
 *
 * Por qué se decide en el servidor y no con CSS: el motor del PDF (WeasyPrint 63.1, el del sidecar)
 * no achica ni parte una tabla que no cabe —la dibuja de largo y lo que pasa del borde de la hoja se
 * pierde—, y CSS no tiene cómo decir «si no cabes, usa letra más chica». El servidor sí tiene el dato
 * a la vista: estima el ancho mínimo de la tabla y elige el escalón.
 *
 * El estimador es deliberadamente CONSERVADOR (ancho de carácter por encima del promedio de las
 * fuentes del sidecar, DejaVu y Liberation): equivocarse hacia arriba cuesta una letra más chica de lo
 * necesario; hacia abajo, una tabla que se sale de la hoja, que es el defecto que esto corrige.
 */

/** Un escalón de tamaño: letra y relleno horizontal de la celda, en px CSS. */
export interface EscalonPapel {
  nombre: 'normal' | 'compacta' | 'minima'
  fontPx: number
  padXPx: number
}

/**
 * Los tres escalones, de mayor a menor. `normal` es la tabla de siempre (13 px, relleno 6×10 de los
 * themes): una tabla que cabe así sale byte a byte igual que antes de esta regla.
 */
export const ESCALONES_PAPEL: readonly EscalonPapel[] = [
  { nombre: 'normal', fontPx: 13, padXPx: 10 },
  { nombre: 'compacta', fontPx: 10, padXPx: 6 },
  { nombre: 'minima', fontPx: 9, padXPx: 5 },
]

/**
 * Ancho útil de una tabla en papel, en px CSS. A4 apaisado (297 mm) menos los 12 mm de margen de
 * `@page` a cada lado = 273 mm = 1.031 px; menos el marco de `.table` (16 px de relleno y 1 px de
 * borde por lado) y el relleno lateral del body en papel del theme que más usa (`roble`, 4 px por
 * lado); menos 6 px de holgura. Los dos themes imprimen en A4 apaisado con 12 mm.
 */
export const PAPEL_ANCHO_UTIL_PX = 1031 - 34 - 8 - 6

/**
 * Ancho de un carácter, en `em`, para el texto de la celda y para el encabezado (que va en negrita).
 * Los dígitos de DejaVu Sans miden 0,636 em; la celda se estima por encima de eso.
 */
const EM_CELDA = 0.64
const EM_ENCABEZADO = 0.7

/** Una columna, en lo que al ancho le importa. */
export interface ColumnaPapel {
  /** El rótulo del encabezado. */
  label: string
  /**
   * La celda no se parte (números y fechas): su ancho mínimo es el del texto entero. Las demás se
   * parten entre palabras, así que su mínimo es el de su palabra más larga.
   */
  sinCorte: boolean
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$|^\d{2}[/-]\d{2}[/-]\d{4}$/

/**
 * ¿La columna es de fecha? Lo es si todos sus valores no vacíos tienen forma de fecha (y hay al menos
 * uno). Se mira el texto ya formateado, que es lo que va al papel.
 */
export function esColumnaFecha(textos: Iterable<string>): boolean {
  let vistos = 0
  for (const t of textos) {
    if (t === '') continue
    if (!FECHA_RE.test(t)) return false
    vistos++
  }
  return vistos > 0
}

/** Largo, en caracteres, de lo que no se puede partir en un texto: el texto entero o su palabra más larga. */
export function largoSinCorte(texto: string, sinCorte: boolean): number {
  if (sinCorte) return [...texto].length
  let max = 0
  for (const p of texto.split(/\s+/)) max = Math.max(max, [...p].length)
  return max
}

/**
 * Largo mínimo de cada columna, en caracteres, separado en encabezado y celdas (el encabezado se mide
 * con otro ancho de carácter porque va en negrita). El encabezado siempre se puede partir entre
 * palabras.
 */
export function largosMinimos(cols: ColumnaPapel[], celdas: string[][]): { encabezado: number; celda: number }[] {
  return cols.map((c, j) => {
    let celda = 0
    for (const fila of celdas) celda = Math.max(celda, largoSinCorte(fila[j] ?? '', c.sinCorte))
    return { encabezado: largoSinCorte(c.label, false), celda }
  })
}

/** Ancho mínimo estimado de cada columna en un escalón, en px CSS (incluye el relleno de la celda). */
export function anchosColumnas(largos: { encabezado: number; celda: number }[], e: EscalonPapel): number[] {
  return largos.map((l) => Math.max(l.encabezado * EM_ENCABEZADO, l.celda * EM_CELDA) * e.fontPx + 2 * e.padXPx)
}

const suma = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

/** El plan de papel de una tabla. */
export type PlanPapel =
  | { forma: 'entera'; escalon: EscalonPapel }
  /** Partida en bloques: cada bloque son índices de columna en el orden de la tabla. */
  | { forma: 'partida'; escalon: EscalonPapel; bloques: number[][]; identificacion: number[] }

/**
 * Elige el escalón: el mayor en que la tabla entera cabe en `anchoUtil`. Si ni el menor alcanza, la
 * parte por columnas en ese escalón (`partirColumnas`).
 */
export function planPapel(
  cols: ColumnaPapel[],
  celdas: string[][],
  identificacion: number[],
  anchoUtil = PAPEL_ANCHO_UTIL_PX,
): PlanPapel {
  const largos = largosMinimos(cols, celdas)
  for (const e of ESCALONES_PAPEL) {
    if (suma(anchosColumnas(largos, e)) <= anchoUtil) return { forma: 'entera', escalon: e }
  }
  const minima = ESCALONES_PAPEL[ESCALONES_PAPEL.length - 1]!
  const anchos = anchosColumnas(largos, minima)
  const { bloques, identificacion: id } = partirColumnas(anchos, identificacion, anchoUtil)
  return { forma: 'partida', escalon: minima, bloques, identificacion: id }
}

/**
 * Parte las columnas en bloques que caben en `anchoUtil`, cada uno con las columnas de
 * identificación repetidas. Las demás columnas se reparten en orden, sin repetirse ni perderse, y
 * cada bloque se devuelve en el orden de la tabla.
 *
 * Si la identificación no cabe junto a cada columna propia, se reduce a su primera columna; y si ni
 * así cabe, se va sin identificación (un bloque por columna en el peor caso). Si todas las columnas
 * son de identificación, se parte sin ella. Una columna que sola no cabe va igual en su propio
 * bloque: partirla no es posible y perderla tampoco.
 */
export function partirColumnas(
  anchos: number[],
  identificacion: number[],
  anchoUtil = PAPEL_ANCHO_UTIL_PX,
): { bloques: number[][]; identificacion: number[] } {
  const n = anchos.length
  let id = [...new Set(identificacion)].filter((i) => i >= 0 && i < n).sort((a, b) => a - b)
  const resto = (ids: number[]): number[] => Array.from({ length: n }, (_, i) => i).filter((i) => !ids.includes(i))
  // Si todas las columnas son de identificación no hay nada que repetir: se parte sin identificación.
  if (resto(id).length === 0) id = []
  // La identificación tiene que caber junto a CADA columna propia que sola cabe en la página (no solo
  // junto a la más angosta): si no, el bloque de esa columna se saldría de la hoja.
  const cabe = (ids: number[]): boolean => {
    const propias = resto(ids).map((i) => anchos[i]!).filter((a) => a <= anchoUtil)
    return propias.length === 0 || suma(ids.map((i) => anchos[i]!)) + Math.max(...propias) <= anchoUtil
  }
  if (!cabe(id)) id = id.slice(0, 1)
  if (!cabe(id)) id = []
  const base = suma(id.map((i) => anchos[i]!))
  const bloques: number[][] = []
  let actual: number[] = []
  let ancho = base
  for (const i of resto(id)) {
    if (actual.length > 0 && ancho + anchos[i]! > anchoUtil) {
      bloques.push(actual)
      actual = []
      ancho = base
    }
    actual.push(i)
    ancho += anchos[i]!
  }
  if (actual.length > 0 || bloques.length === 0) bloques.push(actual)
  return { bloques: bloques.map((b) => [...id, ...b].sort((a, z) => a - z)), identificacion: id }
}
