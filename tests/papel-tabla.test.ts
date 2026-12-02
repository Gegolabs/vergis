// #78 · La regla de papel de las tablas: el estimador de ancho, el escalón, la partición por columnas y
// lo que el render emite en papel. Lo que vitest no alcanza —que el PDF de WeasyPrint 63.1 quede dentro
// de la hoja y traiga todas las filas— lo mide el arnés `scripts/arnes-pdf-caja.ts` (fuera de CI).
import { describe, expect, it } from 'vitest'
import {
  ESCALONES_PAPEL,
  PAPEL_ANCHO_UTIL_PX,
  anchosColumnas,
  esColumnaFecha,
  largosMinimos,
  partirColumnas,
  planPapel,
  renderHtmlPiece,
  type ResolvedNode,
  type TableColumn,
} from '@vergis/capabilities'

const LARGA = 'Comercializadora de Insumos del Valle Central Limitada'

describe('#78 · estimador de ancho', () => {
  it('una columna que se parte mide su palabra más larga; una sin corte, el texto entero', () => {
    const [txt, num] = largosMinimos(
      [{ label: 'Proveedor', sinCorte: false }, { label: 'Monto', sinCorte: true }],
      [[LARGA, '123.456.789'], ['Otro', '1']],
    )
    expect(txt).toEqual({ encabezado: 9, celda: 'Comercializadora'.length })
    expect(num).toEqual({ encabezado: 5, celda: 11 })
  })

  it('el ancho baja de escalón en escalón y siempre incluye el relleno de la celda', () => {
    const largos = [{ encabezado: 5, celda: 10 }]
    const [normal, compacta, minima] = ESCALONES_PAPEL.map((e) => anchosColumnas(largos, e)[0]!)
    expect(normal).toBeGreaterThan(compacta!)
    expect(compacta).toBeGreaterThan(minima!)
    expect(anchosColumnas([{ encabezado: 0, celda: 0 }], ESCALONES_PAPEL[0]!)[0]).toBe(2 * ESCALONES_PAPEL[0]!.padXPx)
  })

  it('fecha: todos los valores no vacíos con forma de fecha; una columna vacía no es fecha', () => {
    expect(esColumnaFecha(['2026-11-01', '', '2026-12-31'])).toBe(true)
    expect(esColumnaFecha(['2026-11-01', 'pendiente'])).toBe(false)
    expect(esColumnaFecha(['', ''])).toBe(false)
  })
})

describe('#78 · escalón', () => {
  const col = (label: string, sinCorte = false) => ({ label, sinCorte })
  it('una tabla angosta queda en el escalón normal', () => {
    const p = planPapel([col('A'), col('B')], [['uno', 'dos']], [0])
    expect(p).toMatchObject({ forma: 'entera', escalon: { nombre: 'normal' } })
  })

  it('una tabla que no cabe en normal baja al escalón mayor en que cabe', () => {
    // 9 columnas de 14 caracteres sin corte: ~1.200 px en normal; ~890 en compacta.
    const cols = Array.from({ length: 9 }, (_, i) => col(`C${i}`, true))
    const p = planPapel(cols, [cols.map(() => '12.345.678.901')], [0])
    expect(p.forma).toBe('entera')
    expect(p.escalon.nombre).toBe('compacta')
  })

  it('si ni la mínima cabe, la tabla se parte', () => {
    const cols = Array.from({ length: 40 }, (_, i) => col(`C${i}`, true))
    const p = planPapel(cols, [cols.map(() => '12.345.678.901')], [0])
    expect(p.forma).toBe('partida')
    expect(p.escalon.nombre).toBe('minima')
  })
})

describe('#78 · partición por columnas', () => {
  /** Las invariantes de toda partición: cada bloque cabe (salvo una columna que sola no cabe), las
   *  columnas propias suman las de la tabla sin repetirse, y cada bloque repite la identificación. */
  function invariantes(anchos: number[], id: number[], util: number): number[][] {
    const { bloques, identificacion } = partirColumnas(anchos, id, util)
    const propias = bloques.flatMap((b) => b.filter((i) => !identificacion.includes(i)))
    expect([...propias].sort((a, b) => a - b)).toEqual(anchos.map((_, i) => i).filter((i) => !identificacion.includes(i)))
    expect(new Set(propias).size).toBe(propias.length)
    for (const b of bloques) {
      for (const i of identificacion) expect(b).toContain(i)
      expect([...b]).toEqual([...b].sort((x, y) => x - y))
      const ancho = b.reduce((a, i) => a + anchos[i]!, 0)
      const solas = b.filter((i) => !identificacion.includes(i))
      if (solas.length > 1) expect(ancho).toBeLessThanOrEqual(util)
    }
    return bloques
  }

  it('30 columnas de 60 px en 400 px con la primera de identificación', () => {
    const anchos = Array.from({ length: 30 }, () => 60)
    const bloques = invariantes(anchos, [0], 400)
    expect(bloques.length).toBe(6) // 60 de identificación + 5 × 60 = 360 ≤ 400; 29 propias / 5 = 6 bloques
    expect(bloques[1]![0]).toBe(0)
  })

  it('identificación declarada en medio de la tabla: va en su lugar en cada bloque', () => {
    const anchos = Array.from({ length: 20 }, (_, i) => 40 + (i % 5) * 20)
    invariantes(anchos, [3, 7], 300)
  })

  it('identificación más ancha que la página: se reduce a la primera, y si ni así, se va', () => {
    expect(partirColumnas([300, 300, 150, 150], [0, 1], 650).identificacion).toEqual([0])
    expect(partirColumnas([700, 50, 50], [0], 600).identificacion).toEqual([])
    invariantes([700, 50, 50], [0], 600)
  })

  it('la identificación cabe junto a CADA columna propia, no solo junto a la más angosta', () => {
    // 100 + 950 > 983: con la identificación, el bloque de la columna 1 se saldría de la hoja.
    const { bloques, identificacion } = partirColumnas([100, 950, 100], [0], 983)
    expect(identificacion).toEqual([])
    for (const b of bloques) expect(b.reduce((a, i) => a + [100, 950, 100][i]!, 0)).toBeLessThanOrEqual(983)
  })

  it('todas las columnas de identificación y más anchas que la página: se parte sin identificación', () => {
    const { bloques, identificacion } = partirColumnas([50, 50, 50], [0, 1, 2], 100)
    expect(identificacion).toEqual([])
    expect(bloques.length).toBe(2)
    for (const b of bloques) expect(b.length * 50).toBeLessThanOrEqual(100)
  })

  it('una columna que sola no cabe va en su propio bloque, no se pierde', () => {
    const bloques = invariantes([50, 900, 50, 50], [0], 600)
    expect(bloques.some((b) => b.includes(1))).toBe(true)
  })
})

// ── Lo que emite el render en papel ──────────────────────────────────────────────────────────────
function tabla(columnsSpec: TableColumn[], rows: Record<string, unknown>[]): ResolvedNode {
  return { type: 'layout', layout: 'rows', elements: [{ type: 'table', title: 'Detalle', columnsSpec, rows }] } as unknown as ResolvedNode
}
async function papel(piece: ResolvedNode, theme = 'default'): Promise<string> {
  const { html } = (await renderHtmlPiece.execute({ theme, title: 'X', piece, print: true }, { agent: 'test' })) as { html: string }
  return html
}
const seccion = (html: string): string => html.match(/<section class="table[\s\S]*?<\/section>/)?.[0] ?? ''

/** La sección de la tabla tal como la emitía 0.53.1 en papel (la rama de entonces, copiada). */
function seccion0531(cols: TableColumn[], rows: Record<string, unknown>[]): string {
  const head = cols.map((c) => `<th class="align-${c.align ?? 'left'}">${c.label ?? c.field}</th>`).join('')
  const body = rows.map((r) => `<tr>${cols.map((c) => `<td class="align-${c.align ?? 'left'}">${String(r[c.field])}</td>`).join('')}</tr>`).join('\n')
  return `<section class="table"><h3>Detalle</h3><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`
}

describe('#78 · render en papel', () => {
  const angostas: TableColumn[] = [{ field: 'id', label: 'ID' }, { field: 'nombre', label: 'Nombre' }]
  const filasAngostas = Array.from({ length: 30 }, (_, i) => ({ id: `R${i + 1}`, nombre: `Fila ${i + 1}` }))

  it('tabla angosta: la sección sale byte a byte como en 0.53.1 (escalón normal)', async () => {
    const html = await papel(tabla(angostas, filasAngostas))
    expect(seccion(html)).toBe(seccion0531(angostas, filasAngostas))
    expect(seccion(html)).not.toContain('vt-papel')
  })

  it('con tabla, el papel lleva el flujo en bloque; sin tabla, no', async () => {
    expect(await papel(tabla(angostas, filasAngostas))).toContain('.layout-rows{display:block}')
    const sinTabla = { type: 'layout', layout: 'rows', elements: [{ type: 'dato', label: 'A', value: '1' }] } as unknown as ResolvedNode
    expect(await papel(sinTabla)).not.toContain('.layout-rows{display:block}')
  })

  it('en pantalla no cambia nada: ni clase de papel ni su hoja', async () => {
    const anchas = Array.from({ length: 20 }, (_, i) => ({ field: `c${i}`, label: `Columna ${i}`, align: 'right' }))
    const { html } = (await renderHtmlPiece.execute({ theme: 'default', title: 'X', piece: tabla(anchas, [Object.fromEntries(anchas.map((c) => [c.field, '12.345.678.901']))]) }, { agent: 'test' })) as { html: string }
    expect(html).not.toContain('vt-papel')
  })

  it('tabla ancha: escalón reducido declarado, fechas sin corte, todas las filas', async () => {
    const cols: TableColumn[] = [
      { field: 'razon', label: 'Proveedor' },
      { field: 'fecha', label: 'Fecha' },
      ...Array.from({ length: 10 }, (_, i) => ({ field: `m${i}`, label: `Monto ${i}`, align: 'right', format: 'int_0' })),
    ]
    const rows = Array.from({ length: 40 }, (_, i) => ({ razon: LARGA, fecha: '2026-11-01', ...Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`m${k}`, 123456789 + i])) }))
    const html = await papel(tabla(cols, rows))
    const s = seccion(html)
    expect(s).toMatch(/class="table vt-papel vt-papel-(compacta|minima)"/)
    expect(s).toContain('Tabla compacta para el ancho de la página')
    expect(s).toContain('<td class="align-left vt-nw">2026-11-01</td>')
    expect((s.match(/<tr>/g) ?? []).length).toBe(1 + 40)
  })

  it('tabla que ni en la mínima cabe: bloques con la identificación repetida, rótulos y Σ columnas', async () => {
    const cols: TableColumn[] = [
      { field: 'doc', label: 'Documento' },
      ...Array.from({ length: 35 }, (_, i) => ({ field: `m${i}`, label: `Monto ${i}`, align: 'right', format: 'int_0', total: 'sum' as const })),
    ]
    const rows = Array.from({ length: 5 }, (_, i) => ({ doc: `D-${i}`, ...Object.fromEntries(Array.from({ length: 35 }, (_, k) => [`m${k}`, 1234567890 + k])) }))
    const html = await papel(tabla(cols, rows))
    const s = seccion(html)
    expect(s).toContain('vt-papel-partida')
    const tablas = s.split('<table>').slice(1)
    expect(tablas.length).toBeGreaterThan(1)
    expect(s).toContain(`Tabla partida en ${tablas.length} bloques de columnas para el ancho de la página; cada bloque repite Documento`)
    // Cada bloque repite «Documento» y trae las 5 filas; las columnas propias suman 35.
    let propias = 0
    for (const t of tablas) {
      const ths = t.match(/<th[^>]*>([^<]*)<\/th>/g) ?? []
      expect(ths[0]).toContain('Documento')
      propias += ths.length - 1
      expect((t.match(/<tbody>([\s\S]*?)<\/tbody>/)![1]!.match(/<tr>/g) ?? []).length).toBe(5)
      expect(t).toContain('vt-total-label')
    }
    expect(propias).toBe(35)
    expect(s).toMatch(/Columnas 1–\d+ de 36/)
    expect(s).toMatch(/Columnas \d+–36 de 36/)
  })

  it('el pie de totales entra al estimador: celdas cortas con un total largo bajan de escalón', async () => {
    // 12 columnas de montos «999.999»: caben en normal; sus totales sobre 100 filas («99.999.900») no.
    const cols: TableColumn[] = Array.from({ length: 12 }, (_, i) => ({ field: `m${i}`, label: `M${i}`, align: 'right', format: 'int_0', total: 'sum' as const }))
    const rows = Array.from({ length: 100 }, () => Object.fromEntries(cols.map((c) => [c.field, 999_999])))
    const conTotal = seccion(await papel(tabla(cols, rows.map((r) => ({ ...r })))))
    expect(conTotal).toContain('vt-papel')
    const sinTotal = cols.map((c) => ({ ...c, total: undefined }))
    expect(seccion(await papel(tabla(sinTotal, rows)))).not.toContain('vt-papel')
  })

  it('el plan usa el ancho útil de A4 apaisado con 12 mm', () => {
    expect(PAPEL_ANCHO_UTIL_PX).toBeGreaterThan(900)
    expect(PAPEL_ANCHO_UTIL_PX).toBeLessThan(1031)
  })
})
