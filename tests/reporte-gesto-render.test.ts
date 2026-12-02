// El gesto de anotar una fila del reporte depende de lo que el RENDER REAL pinta: cada `<tr>` del
// cuerpo con `data-nkey={"__fila":"<posición>"}` y `data-ndataset="t<k>"`, el total del pie con
// `td.vt-total[data-total-field]` y el indicador como `section.kpi`. `notas-handler.test.ts` mide la
// vista con un render simulado y `scripts/arnes-reportes-anotar.ts` mide el gesto en un navegador,
// fuera de CI. Esta prueba ata las dos puntas dentro de CI: si el render deja de pintar la posición de
// la fila (o el soporte de `ancla` se retira), el clic sobre una fila no selecciona nada y aquí se ve.
import { describe, it, expect } from 'vitest'
import { renderHtmlPiece } from '@vergis/capabilities'
import type { ResolvedNode } from '@vergis/mira'
import { indexarCongelado, GESTO_REPORTE_SOURCE, COL_FILA } from '../server/reporte-objetivo'

const tabla = (extra: Partial<ResolvedNode>): ResolvedNode => ({
  type: 'table',
  dataset: 'facturas',
  columnsSpec: [
    { field: 'factura', label: 'Factura' },
    { field: 'monto', label: 'Monto', total: 'sum' },
  ],
  rows: [
    { factura: '761', monto: 50 },
    { factura: '762', monto: 100 },
  ],
  ...extra,
})

const ROBLE: ResolvedNode = {
  type: 'layout',
  layout: 'stack',
  elements: [{ type: 'kpi', label: 'Ventas', value: 150 }, tabla({ interactive: true }), tabla({ interactive: false })],
}

// El árbol de Mira es el que el render recibe en el servidor (`deps.renderCongelado`).
const render = async (tree: ResolvedNode): Promise<string> =>
  ((await renderHtmlPiece.execute({ piece: tree as never, title: 'Facturas' }, { agent: 'prueba' })) as { html: string }).html

/** Los `<tr …>` del cuerpo que llevan la posición de una tabla dada, como `[data-nkey decodificado]`. */
const filasDe = (html: string, dataset: string): string[] =>
  [...html.matchAll(/<tr[^>]*data-nkey="([^"]*)"[^>]*data-ndataset="([^"]*)"/g)]
    .filter((m) => m[2] === dataset)
    .map((m) => m[1].replace(/&quot;/g, '"'))

describe('el render real del reporte pinta lo que el gesto de anotar lee', () => {
  it('cada fila lleva su posición en el congelado y su tabla, en la tabla interactiva y en la estática', async () => {
    const html = await render(indexarCongelado(ROBLE))
    expect(filasDe(html, 't0')).toEqual(['{"__fila":"0"}', '{"__fila":"1"}'])
    expect(filasDe(html, 't1')).toEqual(['{"__fila":"0"}', '{"__fila":"1"}'])
    // El runtime de la tabla interactiva recibe el ancla sobre la posición: la repinta al ordenar o filtrar.
    expect(html).toMatch(/"ancla":\{"dataset":"t0","entity":"reporte","key":\["__fila"\]/)
    // Y el gesto lee exactamente esos atributos.
    expect(GESTO_REPORTE_SOURCE).toContain("tr[data-nkey]")
    expect(GESTO_REPORTE_SOURCE).toContain('.__fila')
    expect(GESTO_REPORTE_SOURCE).toContain('data-ndataset')
  })

  it('control: el mismo árbol sin indexar no pinta ninguna posición', async () => {
    const html = await render(ROBLE)
    expect(filasDe(html, 't0')).toEqual([])
    expect(filasDe(html, 't1')).toEqual([])
  })

  it('la posición no se muestra como columna, y el total y el indicador salen con lo que el gesto busca', async () => {
    const html = await render(indexarCongelado(ROBLE))
    expect(html).not.toMatch(new RegExp(`<th[^>]*>\\s*${COL_FILA}`))
    expect(html).toMatch(/<td class="[^"]*\bvt-total\b[^"]*" data-total-field="monto">/)
    expect(html).toMatch(/<section class="kpi[^"]*"/)
    expect(GESTO_REPORTE_SOURCE).toContain('td.vt-total[data-total-field]')
    expect(GESTO_REPORTE_SOURCE).toContain('section.kpi')
  })
})

// #75 · La columna de MARCAS no es dato: el render del servidor no la emite nunca (no viaja al CSV ni al
// orden), y el gesto la agrega solo en una tabla con anotaciones, al final de cada fila. Sin anotaciones,
// la columna no existe. La conducta en el navegador la mide `scripts/arnes-reportes-anotar.ts`.
describe('la columna de marcas de anotación (#75)', () => {
  it('el render no emite marcas: sin anotaciones, la columna no existe', async () => {
    const html = await render(indexarCongelado(ROBLE))
    expect(html).not.toContain('nota-marca')
    expect(html).not.toContain('nota-esquina')
  })

  it('el gesto la pone solo en tablas con anotaciones, como última celda, y la re-aplica cuando el runtime reconstruye el cuerpo', () => {
    expect(GESTO_REPORTE_SOURCE).toContain('if(k===null || !conNotas(k)) return;')
    expect(GESTO_REPORTE_SOURCE).toContain("c.className='nota-marca'; tr.appendChild(c)")
    expect(GESTO_REPORTE_SOURCE).toContain('obs.observe(cuerpo,{childList:true,subtree:true})')
  })
})
