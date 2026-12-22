// #78, #84 · La regla de papel de las tablas: el estimador de ancho, el escalón, la partición por columnas,
// la identificación que cada bloque repite y lo que el render emite en papel. Lo que vitest no alcanza —que el PDF de WeasyPrint 63.1 quede dentro
// de la hoja y traiga todas las filas— lo mide el arnés `scripts/arnes-pdf-caja.ts` (fuera de CI).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseSpec, validateSpec } from '@vergis/mira'
import {
  ESCALONES_PAPEL,
  PAPEL_ANCHO_UTIL_PX,
  anchosColumnas,
  esColumnaFecha,
  identificacionPorOmision,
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
    const anchos = ESCALONES_PAPEL.map((e) => anchosColumnas(largos, e)[0]!)
    expect(ESCALONES_PAPEL.map((e) => e.nombre)).toEqual(['normal', 'compacta', 'minima', 'ajustada', 'limite'])
    for (let k = 1; k < anchos.length; k++) expect(anchos[k - 1]).toBeGreaterThan(anchos[k]!)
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

  it('#84 · una tabla que no cabe en la mínima sale entera en un escalón menor, no partida', () => {
    // 15 columnas de 10 caracteres sin corte: 15 × (10 × 0,64 × f + 2 × relleno) px.
    // mínima (9/5) = 1.014 px, no cabe en 983; ajustada (8/4) = 888 px, cabe.
    const cols = Array.from({ length: 15 }, (_, i) => col(`C${i}`, true))
    const celdas = [cols.map(() => '12.345.678')]
    const largos = largosMinimos(cols, celdas)
    const total = (nombre: string): number => anchosColumnas(largos, ESCALONES_PAPEL.find((e) => e.nombre === nombre)!).reduce((a, b) => a + b, 0)
    expect(total('minima')).toBeGreaterThan(PAPEL_ANCHO_UTIL_PX)
    expect(total('ajustada')).toBeLessThanOrEqual(PAPEL_ANCHO_UTIL_PX)
    expect(planPapel(cols, celdas, [0])).toMatchObject({ forma: 'entera', escalon: { nombre: 'ajustada', fontPx: 8 } })
    // …y con 17 columnas, que tampoco caben en la ajustada (1.006 px), en el límite (7/3 = 864 px).
    const cols17 = Array.from({ length: 17 }, (_, i) => col(`C${i}`, true))
    expect(planPapel(cols17, [cols17.map(() => '12.345.678')], [0])).toMatchObject({ forma: 'entera', escalon: { nombre: 'limite', fontPx: 7 } })
  })

  it('el piso es 7 px: no hay escalón de letra más chica', () => {
    expect(Math.min(...ESCALONES_PAPEL.map((e) => e.fontPx))).toBe(7)
  })

  it('si ni el límite cabe, la tabla se parte', () => {
    const cols = Array.from({ length: 40 }, (_, i) => col(`C${i}`, true))
    const p = planPapel(cols, [cols.map(() => '12.345.678.901')], [0])
    expect(p.forma).toBe('partida')
  })

  it('#84 · partida: gana el escalón con menos bloques y, a igualdad de bloques, el de letra más grande', () => {
    const bloquesEn = (n: number, nombre: string): number => {
      const cols = Array.from({ length: n }, (_, i) => col(`C${i}`, true))
      const largos = largosMinimos(cols, [cols.map(() => '12.345.678.901')])
      return partirColumnas(anchosColumnas(largos, ESCALONES_PAPEL.find((e) => e.nombre === nombre)!), [0]).bloques.length
    }
    const plan = (n: number) => {
      const cols = Array.from({ length: n }, (_, i) => col(`C${i}`, true))
      return planPapel(cols, [cols.map(() => '12.345.678.901')], [0])
    }
    // 40 columnas: el límite ahorra un bloque frente a la mínima, y se achica la letra.
    expect(bloquesEn(40, 'limite')).toBeLessThan(bloquesEn(40, 'minima'))
    const p40 = plan(40)
    expect(p40.forma === 'partida' && p40.bloques.length).toBe(bloquesEn(40, 'limite'))
    // 16 columnas: los tres escalones dan 2 bloques, y la letra se queda en la mínima (9 px).
    expect([bloquesEn(16, 'minima'), bloquesEn(16, 'ajustada'), bloquesEn(16, 'limite')]).toEqual([2, 2, 2])
    expect(plan(16)).toMatchObject({ forma: 'partida', escalon: { nombre: 'minima' } })
  })
})

describe('#84 · partida: lo que manda antes que la cantidad de bloques', () => {
  const col = (label: string, sinCorte = false) => ({ label, sinCorte })
  const ancho = (p: ReturnType<typeof planPapel>, cols: { label: string; sinCorte: boolean }[], celdas: string[][]): number[] => {
    if (p.forma !== 'partida') return []
    const anchos = anchosColumnas(largosMinimos(cols, celdas), p.escalon)
    return p.bloques.map((b) => b.reduce((a, i) => a + anchos[i]!, 0))
  }

  it('conservar la identificación completa manda sobre dar menos bloques', () => {
    // Dos columnas de identificación de 80 caracteres sin corte y 20 de montos. A 9 px las dos no caben
    // junto a un monto (se reduciría a una, con menos bloques); a 8 y a 7 px sí caben las dos.
    const cols = [col('Id A', true), col('Id B', true), ...Array.from({ length: 20 }, (_, i) => col(`C${i}`, true))]
    const celdas = [['x'.repeat(80), 'y'.repeat(80), ...Array.from({ length: 20 }, () => '12.345.678.901')]]
    const largos = largosMinimos(cols, celdas)
    const en = (nombre: string) => partirColumnas(anchosColumnas(largos, ESCALONES_PAPEL.find((e) => e.nombre === nombre)!), [0, 1])
    expect(en('minima').identificacion).toEqual([0])
    expect(en('limite').identificacion).toEqual([0, 1])
    expect(en('minima').bloques.length).toBeLessThan(en('limite').bloques.length)
    const p = planPapel(cols, celdas, [0, 1])
    expect(p).toMatchObject({ forma: 'partida', identificacion: [0, 1], escalon: { nombre: 'limite' } })
    for (const b of p.forma === 'partida' ? p.bloques : []) expect(b.slice(0, 2)).toEqual([0, 1])
  })

  it('un escalón en que todos los bloques caben manda sobre uno de letra más grande con un bloque fuera de la hoja', () => {
    // Tres columnas de montos y una de 175 caracteres sin corte: a 9 px esa columna sola pasa el ancho
    // de la hoja; a 8 y a 7 px cabe. Los tres escalones dan 2 bloques y conservan la identificación:
    // lo único que los distingue es el bloque fuera de la hoja.
    const cols = [col('Id', true), ...Array.from({ length: 3 }, (_, i) => col(`C${i}`, true)), col('Larga', true)]
    const celdas = [['A-1', ...Array.from({ length: 3 }, () => '12.345.678.901'), 'x'.repeat(175)]]
    const largos = largosMinimos(cols, celdas)
    const minima = ESCALONES_PAPEL.find((e) => e.nombre === 'minima')!
    expect(Math.max(...anchosColumnas(largos, minima))).toBeGreaterThan(PAPEL_ANCHO_UTIL_PX)
    for (const e of ESCALONES_PAPEL.slice(2)) {
      const r = partirColumnas(anchosColumnas(largos, e), [0])
      expect([r.bloques.length, r.identificacion.length]).toEqual([2, 1])
    }
    const p = planPapel(cols, celdas, [0])
    expect(p.forma).toBe('partida')
    expect(p.escalon.nombre).not.toBe('minima')
    expect(Math.max(...ancho(p, cols, celdas))).toBeLessThanOrEqual(PAPEL_ANCHO_UTIL_PX)
  })

  it('no dejar bloques fuera de la hoja manda sobre conservar la identificación completa', () => {
    // Identificación de dos columnas de 20 caracteres, 10 montos y una columna de 185 caracteres. A 9 px
    // la larga no cabe sola (un bloque fuera); a 8 px cabe pero la identificación se pierde entera; a
    // 7 px cabe y conserva una de las dos. Gana 7 px: sin bloques fuera y con más identificación que 8.
    const cols = [col('Id A', true), col('Id B', true), ...Array.from({ length: 10 }, (_, i) => col(`C${i}`, true)), col('Larga', true)]
    const celdas = [['a'.repeat(20), 'b'.repeat(20), ...Array.from({ length: 10 }, () => '12.345.678.901'), 'x'.repeat(185)]]
    const largos = largosMinimos(cols, celdas)
    const clave = (nombre: string): number[] => {
      const anchos = anchosColumnas(largos, ESCALONES_PAPEL.find((e) => e.nombre === nombre)!)
      const r = partirColumnas(anchos, [0, 1])
      return [r.bloques.filter((b) => b.reduce((a, i) => a + anchos[i]!, 0) > PAPEL_ANCHO_UTIL_PX).length, r.identificacion.length]
    }
    expect(clave('minima')).toEqual([1, 2])
    expect(clave('ajustada')).toEqual([0, 0])
    expect(clave('limite')).toEqual([0, 1])
    const p = planPapel(cols, celdas, [0, 1])
    expect(p).toMatchObject({ forma: 'partida', escalon: { nombre: 'limite' } })
    expect(Math.max(...ancho(p, cols, celdas))).toBeLessThanOrEqual(PAPEL_ANCHO_UTIL_PX)
  })
})

describe('#84 · identificación por omisión', () => {
  it('la primera columna que distingue filas', () => {
    expect(identificacionPorOmision([['A', 'x', '1'], ['B', 'x', '2']], 3)).toEqual([0])
    // La primera trae un solo valor (la dejó así un filtro): no identifica nada; se toma la siguiente.
    expect(identificacionPorOmision([['A', 'x', '1'], ['A', 'y', '2']], 3)).toEqual([1])
    expect(identificacionPorOmision([['A', 'x', '1'], ['A', 'x', '2']], 3)).toEqual([2])
  })
  it('si ninguna distingue (una fila, todas constantes, sin filas), la primera', () => {
    expect(identificacionPorOmision([['A', 'x']], 2)).toEqual([0])
    expect(identificacionPorOmision([['A', 'x'], ['A', 'x']], 2)).toEqual([0])
    expect(identificacionPorOmision([], 2)).toEqual([0])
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

// #84 · La tabla ancha del pedido: 21 columnas (6 de texto, 15 de montos con pie de totales). Datos
// SINTÉTICOS; la forma es la de una tabla de saldos por semana.
describe('#84 · tabla de 21 columnas en papel', () => {
  const num = (field: string, label: string): TableColumn => ({ field, label, format: 'int_0', align: 'right', total: 'sum' })
  const cols21 = (extra: Record<string, Partial<TableColumn>> = {}): TableColumn[] =>
    [
      { field: 'empresa', label: 'Empresa' },
      { field: 'socio', label: 'Socio' },
      { field: 'codigo', label: 'Código' },
      { field: 'vendedor', label: 'Vendedor' },
      { field: 'zona', label: 'Zona' },
      { field: 'condicion', label: 'Condición de pago' },
      num('limite', 'Límite de crédito'), num('saldo', 'Saldo'), num('vencido', 'Vencido'), num('porvencer', 'Por vencer'), num('antes', 'Anterior'),
      ...Array.from({ length: 9 }, (_, i) => num(`w${i + 1}`, `W${i + 1}`)),
      num('mas', '+W9'),
    ].map((c) => ({ ...c, ...(extra[c.field] ?? {}) }))
  const SOCIOS = ['Insumos del Valle Central Limitada', 'Servicios del Norte SpA', 'Agrícola Los Aromos S.A.', 'Transportes Cordillera Ltda.']
  /** `tope` = el mayor monto de una celda; `empresas` = cuántos valores distintos trae la primera columna. */
  const filas21 = (tope: number, empresas = 1): Record<string, unknown>[] =>
    Array.from({ length: 40 }, (_, i) => ({
      empresa: `Empresa ${1 + (i % empresas)}`,
      socio: SOCIOS[i % SOCIOS.length],
      codigo: `C${100000 + i * 37}`,
      vendedor: ['Ana Pérez Soto', 'Luis Rojas Fuentes'][i % 2],
      zona: ['Norte', 'Centro', 'Sur'][i % 3],
      condicion: ['Contado', '30 días', '30-60-90 días'][i % 3],
      ...Object.fromEntries(cols21().slice(6).map((c, k) => [c.field, Math.round((tope * ((i * 7 + k * 13) % 97)) / 97)])),
    }))
  // Sin regex sobre el HTML (CodeQL js/polynomial-redos): se corta por las marcas que el render emite.
  const ths = (t: string): string[] => t.split('<th class="').slice(1).map((x) => x.slice(x.indexOf('>') + 1, x.indexOf('</th>')))
  const filasDelCuerpo = (t: string): number => t.slice(t.indexOf('<tbody>'), t.indexOf('</tbody>')).split('<tr>').length - 1

  it('sale con todas sus columnas en una fila: una sola tabla de 21 columnas, declarada compacta', async () => {
    const cols = cols21()
    const rows = filas21(400_000)
    const s = seccion(await papel(tabla(cols, rows)))
    expect(s).toMatch(/class="table vt-papel vt-papel-(ajustada|limite)"/)
    expect(s).not.toContain('vt-papel-partida')
    expect(s).toContain('Tabla compacta para el ancho de la página')
    const tablas = s.split('<table>').slice(1)
    expect(tablas.length).toBe(1)
    expect(ths(tablas[0]!)).toEqual(cols.map((c) => c.label))
    expect(filasDelCuerpo(tablas[0]!)).toBe(40)
    // Control: esta misma tabla NO cabe en la mínima de 9 px, el piso de 0.54.3, donde salía partida.
    const celdas = rows.map((r) => cols.map((c) => (typeof r[c.field] === 'number' ? (r[c.field] as number).toLocaleString('de-DE') : String(r[c.field]))))
    const largos = largosMinimos(cols.map((c) => ({ label: c.label!, sinCorte: c.align === 'right' })), celdas)
    const minima = ESCALONES_PAPEL.find((e) => e.nombre === 'minima')!
    expect(partirColumnas(anchosColumnas(largos, minima), [0]).bloques.length).toBeGreaterThan(1)
  })

  it('el CSS de los dos escalones nuevos viaja en la hoja de papel', async () => {
    const html = await papel(tabla(cols21(), filas21(400_000)))
    expect(html).toContain('.vt-papel-ajustada table{font-size:8px}')
    expect(html).toContain('.vt-papel-limite table{font-size:7px}')
  })

  // De acá en adelante, la tabla con montos de nueve cifras: no cabe ni a 7 px y se parte.
  const bloquesDe = async (cols: TableColumn[], rows: Record<string, unknown>[]): Promise<{ s: string; tablas: string[][] }> => {
    const s = seccion(await papel(tabla(cols, rows)))
    expect(s).toContain('vt-papel-partida')
    return { s, tablas: s.split('<table>').slice(1).map(ths) }
  }
  /** Cada columna que no es de identificación sale en un bloque y solo en uno. */
  const propiasUnaVez = (tablas: string[][], cols: TableColumn[], repetidas: string[]): void => {
    const propias = tablas.flatMap((t) => t.filter((l) => !repetidas.includes(l)))
    expect([...propias].sort()).toEqual(cols.map((c) => c.label!).filter((l) => !repetidas.includes(l)).sort())
  }

  it('partida, con la primera columna de un solo valor: cada bloque repite la primera que distingue filas', async () => {
    const cols = cols21()
    const { s, tablas } = await bloquesDe(cols, filas21(900_000_000, 1))
    expect(tablas.length).toBeGreaterThan(1)
    expect(s).toContain('; cada bloque repite Socio</p>')
    for (const t of tablas) expect(t).toContain('Socio')
    expect(tablas.filter((t) => t.includes('Empresa')).length).toBe(1)
    propiasUnaVez(tablas, cols, ['Socio'])
  })

  it('partida, con la primera columna de varios valores: se repite la primera, como antes', async () => {
    const { s, tablas } = await bloquesDe(cols21(), filas21(900_000_000, 3))
    expect(s).toContain('; cada bloque repite Empresa</p>')
    for (const t of tablas) expect(t[0]).toBe('Empresa')
  })

  it('partida con `rowHeader: true`: cada bloque repite las columnas declaradas, en su lugar, y solo esas', async () => {
    const cols = cols21({ socio: { rowHeader: true }, codigo: { rowHeader: true } })
    const { s, tablas } = await bloquesDe(cols, filas21(900_000_000, 3))
    expect(s).toContain('; cada bloque repite Socio, Código</p>')
    for (const t of tablas) expect(t.filter((l) => l === 'Socio' || l === 'Código')).toEqual(['Socio', 'Código'])
    expect(tablas.filter((t) => t.includes('Empresa')).length).toBe(1)
    propiasUnaVez(tablas, cols, ['Socio', 'Código'])
  })

  it('`rowHeader` manda sobre `groupBy: true`; sin `rowHeader`, `groupBy: true` sigue valiendo', async () => {
    const soloGroupBy = cols21({ zona: { groupBy: true } })
    expect((await bloquesDe(soloGroupBy, filas21(900_000_000, 3))).s).toContain('; cada bloque repite Zona</p>')
    const ambos = cols21({ zona: { groupBy: true }, codigo: { rowHeader: true } })
    expect((await bloquesDe(ambos, filas21(900_000_000, 3))).s).toContain('; cada bloque repite Código</p>')
  })

  it('`rowHeader` no cambia nada en pantalla ni en una tabla que cabe', async () => {
    const con = cols21({ socio: { rowHeader: true } })
    const rows = filas21(400_000)
    expect(seccion(await papel(tabla(con, rows)))).toBe(seccion(await papel(tabla(cols21(), rows))))
    const pantalla = async (c: TableColumn[]): Promise<string> =>
      ((await renderHtmlPiece.execute({ theme: 'default', title: 'X', piece: tabla(c, rows), interactive: false }, { agent: 'test' })) as { html: string }).html
    expect(seccion(await pantalla(con))).toBe(seccion(await pantalla(cols21())))
  })
})

describe('#84 · DSL · table.columns[].rowHeader', () => {
  const SCHEMA = JSON.parse(readFileSync(resolve(fileURLToPath(new URL('../schema/mira-spec.schema.json', import.meta.url))), 'utf8')) as object
  const CAPS = ['mock-sql', 'render-html-piece', 'publicar-artefacto']
  const spec = (rowHeader: string): string => `
mira_version: "1.0"
identity: { id: pi-rowheader, display_name: "Identificación", classification: internal }
piece:
  layout: rows
  elements:
    - table:
        data: data.datos
        columns:
          - { field: area, rowHeader: ${rowHeader} }
          - { field: n, format: int_0 }
data:
  datos:
    capability: mock-sql
    params: { sql: "SELECT area, n FROM dbo.datos" }
    shape: { type: rows, fields: { area: string, n: integer } }
quality:
  freshness: { source_watermark: required, max_age: P1D, watermark_field: datos.area }
delivery: { render: [{ format: html, target: web }] }
`
  const validar = (v: string) => validateSpec(parseSpec(spec(v)), { capabilities: CAPS, schema: SCHEMA })

  it('true y false pasan', () => {
    expect(() => validar('true')).not.toThrow()
    expect(() => validar('false')).not.toThrow()
  })
  it('un valor que no es booleano ⇒ table-column-rowheader-invalid', () => {
    for (const v of ['si', '1', '"true"']) {
      try {
        validar(v)
        throw new Error('debió lanzar')
      } catch (e) {
        expect((e as { structured?: { code?: string } }).structured?.code).toBe('table-column-rowheader-invalid')
      }
    }
  })
})
