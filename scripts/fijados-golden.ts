/**
 * CAP-234 · Compuerta de la prueba f (work/021 §7): sin fijados, quien no es dueño ve el documento de
 * siempre, BYTE A BYTE. Imprime el sha256 del HTML de pantalla y de papel de las tres specs de prueba
 * en varias navegaciones. Se corre en la rama y en `main` (copiando este script y
 * `tests/fijados-fixtures.ts`) y se comparan las dos salidas: tienen que ser idénticas.
 *
 *   npx tsx scripts/fijados-golden.ts
 *
 * Es una compuerta de PR, no una prueba permanente: cualquier cambio legítimo posterior del render la
 * movería. La propiedad permanente («sin fijados ni dueño, ninguna marca del fijado») vive en
 * `tests/filtros-fijados.test.ts` §f.
 */
import { createHash } from 'node:crypto'
import { renderFijado, type SpecId } from '../tests/fijados-fixtures'

const CASOS: [SpecId, string][] = [
  ['A', '?page=resumen'],
  ['A', '?page=resumen&flt.zona=Z1&flt.local=L02'],
  ['A', '?page=detalle&ctx.cuenta=K1&from=page%3Dresumen'],
  ['B', ''],
  ['B', '?flt.region=Norte&flt.comuna=N1'],
  ['C', ''],
  ['C', '?flt.umbral=Alto'],
]

for (const [id, query] of CASOS) {
  for (const print of [false, true]) {
    const { html } = await renderFijado(id, { query, print })
    console.log(`${createHash('sha256').update(html).digest('hex')}  ${id} ${print ? 'print ' : 'screen'} ${query || '(sin query)'}`)
  }
}
