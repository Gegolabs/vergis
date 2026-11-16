/**
 * CAP-234 · Filtros fijados en la cabecera — las dos constantes que comparten el store de gobierno
 * (que valida y guarda) y el render (que pinta el alfiler deshabilitado con el tope lleno). Viven en
 * un módulo propio para que el render no arrastre el store (SQLite) solo por leer un número.
 */

/**
 * Cuántos filtros puede fijar el dueño de un PI en la barra superior. Tope de PLATAFORMA, no por PI:
 * la barra es el lugar del alcance, y dos fijados caben en una línea a 1280 px junto a dos sellos y en
 * dos filas en un teléfono (work/021, D2).
 */
export const PI_PINNED_FILTERS_MAX = 2

/**
 * Forma de una referencia de filtro fijable. Esta entrega solo fija filtros de servidor (`flt:<id>`,
 * con el mismo patrón de id que el schema de `filters:`); las facetas client-side (`faceta:<field>`,
 * `col:<page>.<field>`) son la fase 2, y como el esquema ya las nombra, entonces no cambia el
 * almacenamiento: solo esta expresión.
 */
export const PIN_REF_RE = /^flt:[A-Za-z0-9_]+$/
