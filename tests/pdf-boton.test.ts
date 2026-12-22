// Botón «PDF» (issue #65 · D9) — a nivel de DOCUMENTO, server-rendered en la sección «Sacar una copia»
// del tab Vista de la bandeja (CAP-238), junto a «Crear reporte» y al CSV. Su href preserva la navegación SERVER-SIDE (página activa + `ctx.*`
// + `flt.*`): el PDF congela exactamente lo que el consumidor está mirando del lado del servidor.
//
// El binario es UNO solo: sin `pdfUrl` no hay botón (y sin la env no hay endpoint). Un botón muerto es
// estructuralmente imposible.
import { describe, expect, it } from 'vitest'
import { renderHtmlPiece, type ResolvedNode, type FilterResolved } from '@vergis/capabilities'

const PIECE: ResolvedNode = {
  type: 'table',
  title: 'Detalle',
  columnsSpec: [{ field: 'id', label: 'ID' }],
  rows: [{ id: 1 }, { id: 2 }],
}

const DASHBOARD: ResolvedNode = {
  layout: 'grid',
  columns: 2,
  elements: [
    { type: 'kpi', label: 'Total', value: 42 },
    { type: 'kpi', label: 'Abiertos', value: 7 },
  ],
}

async function render(params: Record<string, unknown>): Promise<string> {
  const { html } = (await renderHtmlPiece.execute({ theme: 'roble', title: 'X', ...params }, { agent: 'test' })) as { html: string }
  return html
}

describe('bandeja · el PDF en «Sacar una copia» (D9 · CAP-238)', () => {
  it('el href preserva página activa, ctx y flt del servidor', async () => {
    const filters: FilterResolved[] = [{ id: 'tipo', label: 'Tipo', multi: true, options: ['a', 'b'], selected: ['a'] }]
    const html = await render({
      piece: PIECE,
      pdfUrl: '/pi-01/pdf',
      pages: { items: [{ id: 'resumen', title: 'Resumen' }, { id: 'detalle', title: 'Detalle' }], active: 'resumen' },
      carryCtx: { oc: '123' },
      filters,
      fltCarry: { tipo: ['a'] },
    })
    expect(html).toContain('href="/pi-01/pdf?page=resumen&amp;ctx.oc=123&amp;flt.tipo=a"')
    expect(html).toContain('<div class="faceta-title">Sacar una copia</div>')
    expect(html).toMatch(/<a class="tray-pdfbtn tray-copia-btn" href="[^"]*"[^>]*>PDF<\/a>/)
    // …y vive en el panel Vista, no en Controles.
    const vista = html.slice(html.indexOf('<div class="tray-panel tray-panel-vista">'), html.indexOf('<div class="tray-panel tray-panel-config">'))
    expect(vista).toContain('tray-pdfbtn')
    // Con PDF del servidor, «Imprimir» no se ofrece: dos caminos al mismo resultado confunden.
    expect(html).not.toContain('class="tray-print')
  })

  it('sin página ni contexto → el href es la URL pelada', async () => {
    const html = await render({ piece: PIECE, pdfUrl: '/pi-01/pdf' })
    expect(html).toContain('href="/pi-01/pdf"')
  })

  it('sin pdfUrl → superficie idéntica a hoy: ni botón ni sección', async () => {
    const html = await render({ piece: PIECE })
    expect(html).not.toContain('class="tray-pdfbtn')
    // Sin PDF del servidor, «Imprimir» queda como el único camino al papel.
    expect(html).toContain('<button type="button" class="tray-print tray-copia-btn" onclick="window.print()">Imprimir</button>')
  })

  it('en print el botón no existe (el shell de la bandeja no se compone)', async () => {
    const html = await render({ piece: PIECE, pdfUrl: '/pi-01/pdf', print: true })
    expect(html).not.toContain('class="tray-pdfbtn')
    expect(html).not.toContain('tray-copia')
  })

  it('dashboard SIN tabla ni filtros, con o sin pdfUrl → aterriza en Vista; Controles dice que no hay filtros', async () => {
    for (const pdfUrl of ['/pi-02/pdf', undefined]) {
      const html = await render({ piece: DASHBOARD, ...(pdfUrl ? { pdfUrl } : {}) })
      expect(html).toContain('id="vergis-tt-vista" class="tray-tabin" checked')
      expect(html).not.toMatch(/id="vergis-tt-(controles|config)"[^>]*\schecked/)
      expect(html).toContain('Este PI no tiene filtros.')
      expect(html.includes('class="tray-pdfbtn')).toBe(!!pdfUrl)
    }
  })
})
