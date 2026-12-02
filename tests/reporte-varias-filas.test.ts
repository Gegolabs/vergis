// UNA ANOTACIÓN SOBRE VARIAS FILAS (#77, 0.54.0) — lo que valida y guarda el servidor. La selección
// (Shift/Ctrl + clic, casillas), las cuatro marcas y el iluminado los mide `scripts/arnes-reportes-anotar.ts`
// en Chromium; que 0.53 lea la anotación en su primera fila, `scripts/arnes-notas-rollback-053.ts`.
//  · `{tipo: 'fila', tabla, filas}`: las repetidas se colapsan, quedan ordenadas y `fila` es la primera;
//    una sola fila es una anotación de fila de siempre (sin `filas`);
//  · una posición que no existe, filas de dos tablas o más de 500 ⇒ 400 y no se escribe nada
//    (control: el mismo pedido válido pasa);
//  · la vista la nombra «N filas · folios …» y la cuenta UNA vez; editar y borrar son de la anotación entera.
import { describe, it, expect } from 'vitest'
import { armar } from './notas-arnes'
import { FILAS_MAX } from '../server/reporte-objetivo'
import type { ResolvedNode } from '@vergis/capabilities'

const anotar = (a: Awaited<ReturnType<typeof armar>>, id: string, objetivo: Record<string, unknown>, contenido = 'varias') =>
  a.post(`/reportes/${id}/anotaciones`, 'ana@x.com', { contenido, objetivo })

const guardado = async (a: Awaited<ReturnType<typeof armar>>, id: string) => {
  const ns = await a.store.notasDe(id)
  return ns.map((n) => JSON.parse(n.objetivoJson ?? '{}') as Record<string, unknown>)
}

describe('#77 · una anotación de varias filas', () => {
  it('colapsa las repetidas, ordena, y `fila` es la primera; una sola fila es una anotación de fila', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    expect((await anotar(a, id, { tipo: 'fila', tabla: 0, filas: [4, 1, 4, 2, 1] })).statusCode).toBe(200)
    expect((await anotar(a, id, { tipo: 'fila', tabla: 0, filas: [{ tabla: 0, fila: 5 }, { tabla: 0, fila: 3 }] })).statusCode).toBe(200)
    expect((await anotar(a, id, { tipo: 'fila', tabla: 0, filas: [3, 3] })).statusCode).toBe(200)
    expect(await guardado(a, id)).toEqual([
      { tipo: 'fila', tabla: 0, fila: 1, filas: [1, 2, 4] },
      { tipo: 'fila', tabla: 0, fila: 3, filas: [3, 5] },
      { tipo: 'fila', tabla: 0, fila: 3 },
    ])
    expect(a.audit.filter((e) => e.type === 'reporte-anotar').map((e) => (e as { filas?: number }).filas)).toEqual([3, 2, undefined])
  })

  it('una posición que no existe, filas de dos tablas o más de 500 ⇒ 400 sin escribir; el pedido válido pasa', async () => {
    const grande: ResolvedNode = {
      type: 'layout',
      layout: 'stack',
      elements: [
        { type: 'table', dataset: 'a', rows: Array.from({ length: 600 }, (_, i) => ({ folio: String(i) })), columnsSpec: [{ field: 'folio', label: 'Folio' }] },
        { type: 'table', dataset: 'b', rows: [{ folio: 'x' }], columnsSpec: [{ field: 'folio', label: 'Folio' }] },
      ],
    }
    const a = await armar({ congelado: { resolved: grande } })
    const id = await a.crearReporte()
    const malos = [
      { tipo: 'fila', tabla: 0, filas: [1, 600] },
      { tipo: 'fila', tabla: 0, filas: [1, -1] },
      { tipo: 'fila', tabla: 0, filas: [1, 'x'] },
      { tipo: 'fila', tabla: 0, filas: [{ tabla: 0, fila: 1 }, { tabla: 1, fila: 0 }] },
      { tipo: 'fila', tabla: 0, filas: Array.from({ length: FILAS_MAX + 1 }, (_, i) => i) },
      { tipo: 'fila', tabla: 0, filas: [] },
      { tipo: 'fila', tabla: 0, filas: 'todas' },
    ]
    for (const m of malos) {
      const r = await anotar(a, id, m)
      expect(r.statusCode, JSON.stringify(m).slice(0, 80)).toBe(400)
    }
    expect(JSON.parse((await anotar(a, id, malos[4])).body).error).toContain('500')
    expect(JSON.parse((await anotar(a, id, malos[3])).body).error).toContain('dos tablas')
    expect(await a.store.notasDe(id)).toHaveLength(0)
    // Control negativo: 500 justas, en una sola tabla, pasan.
    expect((await anotar(a, id, { tipo: 'fila', tabla: 0, filas: Array.from({ length: FILAS_MAX }, (_, i) => i) })).statusCode).toBe(200)
    expect(((await guardado(a, id))[0]['filas'] as number[]).length).toBe(FILAS_MAX)
  })

  it('la vista la nombra «N filas · folios …», la cuenta una vez, y la manda al gesto con sus filas', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await anotar(a, id, { tipo: 'fila', tabla: 0, filas: [0, 1, 2] }, 'tres sin OC')
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(html).toContain('<span class="ann-que">3 filas · folios 100474, 100511, 100622</span>')
    expect(html).toMatch(/<span class="vtop-nanot">1<\/span>/)
    const cfg = JSON.parse(/<script type="application\/json" id="reporte-gesto">([\s\S]*?)<\/script>/.exec(html)![1])
    expect(cfg.notas[0].obj).toEqual({ tipo: 'fila', tabla: 0, fila: 0, filas: [0, 1, 2] })
    // Con muchas filas, el rótulo nombra las primeras seis y sigue con «…».
    await anotar(a, id, { tipo: 'fila', tabla: 0, filas: [0, 1, 2, 3, 4, 5] }, 'seis')
    const vistas = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(vistas).toContain('<span class="ann-que">6 filas · folios 100474, 100511, 100622, 100701, 100755, 100802</span>')
    // «Seleccionar filas» (casillas) está a la mano en un reporte con tablas.
    expect(html).toContain('data-accion="sel-modo"')
  })

  it('editar y borrar son de la anotación entera: un solo registro para todas sus filas', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    const nid = (JSON.parse((await anotar(a, id, { tipo: 'fila', tabla: 0, filas: [0, 3, 5] }, 'antes')).body) as { id: string }).id
    expect((await a.post(`/reportes/${id}/anotaciones/${nid}/editar`, 'ana@x.com', { contenido: 'después' })).statusCode).toBe(200)
    const n = (await a.store.notasDe(id))[0]
    expect(n.contenido).toBe('después')
    expect(JSON.parse(n.objetivoJson!).filas).toEqual([0, 3, 5])
    expect((await a.post(`/reportes/${id}/anotaciones/${nid}/borrar`, 'ana@x.com')).statusCode).toBe(200)
    expect(await a.store.notasDe(id)).toHaveLength(0)
  })
})
