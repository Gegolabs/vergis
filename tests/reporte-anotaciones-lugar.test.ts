// LAS ANOTACIONES, JUNTO A LO QUE ANOTAN (#75, 0.54.0) — lo que se mide en el servidor; las marcas, el
// globo y el clic en el índice los mide `scripts/arnes-reportes-anotar.ts` en Chromium.
//  · la franja «Sobre el reporte completo» va ARRIBA del cuerpo, con las anotaciones del reporte entero
//    (y las que no se pueden ubicar) y el botón «Anotar el reporte completo»; la lista al final ya no existe;
//  · el índice de la bandeja va en el ORDEN DEL DOCUMENTO, no en el de creación;
//  · editar y borrar una anotación: su autor 200; otro que ve el reporte 403; sin CSRF 403; un id de otro
//    reporte 404. Borrar una con respuestas la vacía (el hilo no se rompe).
import { describe, it, expect } from 'vitest'
import { armar, csrf } from './notas-arnes'
import { anotacionesDeLaVista, enOrdenDeDocumento, indiceAnotaciones } from '../server/notas'
import { ROBLE } from './notas-arnes'

const anotar = (a: Awaited<ReturnType<typeof armar>>, id: string, objetivo: Record<string, unknown>, contenido: string, user = 'ana@x.com', parentId?: string) =>
  a.post(`/reportes/${id}/anotaciones`, user, { contenido, objetivo, ...(parentId ? { parentId } : {}) }).then((r) => {
    if (r.statusCode !== 200) throw new Error(r.body)
    return (JSON.parse(r.body) as { id: string }).id
  })

describe('#75 · la franja del reporte completo y el índice', () => {
  it('la franja va arriba del cuerpo, con las anotaciones del reporte entero y su botón; no hay lista al final', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await anotar(a, id, { tipo: 'impresion' }, 'Cuadra con el mayor salvo tres filas')
    await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 2 }, 'esta no')
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    const franja = html.match(/<section class="reporte-franja"[\s\S]*?<\/section>/)?.[0] ?? ''
    expect(franja).toContain('Sobre el reporte completo')
    expect(franja).toContain('Cuadra con el mayor salvo tres filas')
    expect(franja).not.toContain('esta no')
    expect(franja).toContain('>Anotar el reporte completo</button>')
    expect(html.indexOf('class="reporte-franja"')).toBeLessThan(html.indexOf('class="reporte-cuerpo'))
    expect(html.indexOf('class="reporte-ident"')).toBeLessThan(html.indexOf('class="reporte-franja"'))
    // La lista de 0.53 (`ul.notas` después del cuerpo) no existe.
    expect(html).not.toContain('<ul class="notas">')
    expect(html).not.toContain('id="nota-nueva"')
  })

  it('el índice va en el orden del documento: reporte completo, tabla fila por fila, totales, indicadores', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    // Creadas en desorden a propósito.
    await anotar(a, id, { tipo: 'agregado', kpi: 0 }, 'K')
    await anotar(a, id, { tipo: 'agregado', tabla: 0, campo: 'monto' }, 'T')
    await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 3 }, 'F3')
    await anotar(a, id, { tipo: 'celda', tabla: 0, fila: 1, campo: 'monto' }, 'C1')
    await anotar(a, id, { tipo: 'impresion' }, 'R')
    await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 1 }, 'F1')
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    const panel = html.match(/<div class="tray-panel tray-panel-anotaciones">([\s\S]*?)<\/ol>/)?.[1] ?? ''
    const textos = [...panel.matchAll(/<span class="ann-texto">«([^»]*)»<\/span>/g)].map((m) => m[1])
    expect(textos).toEqual(['R', 'F1', 'C1', 'F3', 'T', 'K'])
    const rotulos = [...panel.matchAll(/<span class="ann-que">([^<]*)<\/span>/g)].map((m) => m[1])
    expect(rotulos).toEqual(['Reporte completo', 'Fila · folio 100511', 'Monto de la fila · folio 100511', 'Fila · folio 100701', 'Total de Monto', 'Indicador «Total comprado»'])
    // Control: en orden de creación habría salido otra cosa.
    expect(textos).not.toEqual(['K', 'T', 'F3', 'C1', 'R', 'F1'])
    // La barra lo cuenta.
    expect(html).toMatch(/<span class="vtop-nanot">6<\/span>/)
  })

  it('el índice cuenta las respuestas y no las lista como entradas', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    const raiz = await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 0 }, 'raíz')
    const r1 = await anotar(a, id, { tipo: 'impresion' }, 'respuesta', 'ana@x.com', raiz)
    await anotar(a, id, { tipo: 'impresion' }, 'respuesta a la respuesta', 'ana@x.com', r1)
    const vistas = anotacionesDeLaVista(await a.store.notasDe(id), ROBLE, 'ana@x.com')
    expect(enOrdenDeDocumento(vistas, ROBLE).map((v) => v.contenido)).toEqual(['raíz'])
    expect(indiceAnotaciones(vistas, ROBLE)).toContain('· 2 respuestas')
  })
})

describe('#75 · editar y borrar la anotación propia', () => {
  it('el autor edita (200) y el texto cambia; otro que ve el reporte recibe 403; sin CSRF 403; de otro reporte 404', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })
    const nid = await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 0 }, 'original')
    const url = `/reportes/${id}/anotaciones/${nid}/editar`
    expect((await a.post(url, 'beto@x.com', { contenido: 'de beto' })).statusCode).toBe(403)
    expect((await a.pedir('POST', url, 'ana@x.com', { contenido: 'sin csrf' })).statusCode).toBe(403)
    expect((await a.post(url, 'caro@x.com', { contenido: 'tercero' })).statusCode).toBe(403)
    const otro = await a.crearReporte()
    expect((await a.post(`/reportes/${otro}/anotaciones/${nid}/editar`, 'ana@x.com', { contenido: 'cruzado' })).statusCode).toBe(404)
    expect((await a.store.getNota(nid))!.contenido).toBe('original')
    // Control negativo: el mismo pedido con el autor.
    expect((await a.post(url, 'ana@x.com', { contenido: 'editada' })).statusCode).toBe(200)
    expect((await a.store.getNota(nid))!.contenido).toBe('editada')
    expect(a.audit.some((e) => e.type === 'reporte-anotacion-editar')).toBe(true)
  })

  it('el autor borra (200); otro 403; con respuestas se vacía en vez de borrarse', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })
    const sola = await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 0 }, 'sola')
    const conResp = await anotar(a, id, { tipo: 'fila', tabla: 0, fila: 1 }, 'con respuesta')
    await anotar(a, id, { tipo: 'impresion' }, 'la respuesta de beto', 'beto@x.com', conResp)
    expect((await a.post(`/reportes/${id}/anotaciones/${sola}/borrar`, 'beto@x.com')).statusCode).toBe(403)
    expect(await a.store.getNota(sola)).not.toBeNull()
    expect((await a.post(`/reportes/${id}/anotaciones/${sola}/borrar`, 'ana@x.com')).statusCode).toBe(200)
    expect(await a.store.getNota(sola)).toBeNull()
    const r = await a.post(`/reportes/${id}/anotaciones/${conResp}/borrar`, 'ana@x.com')
    expect(JSON.parse(r.body)).toMatchObject({ ok: true, vaciada: true })
    expect((await a.store.getNota(conResp))!.contenido).toBe('')
  })
})
