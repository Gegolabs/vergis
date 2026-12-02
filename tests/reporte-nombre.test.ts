// UN SOLO NOMBRE POR REPORTE (#79, 0.54.0). El mismo reporte se nombraba distinto en «Mis reportes»
// (`tituloDe`: «<PI> · <vista>») y en su detalle (`tituloReporte`: «Reporte de <PI> · dato del <fecha>»).
// Lo que se prueba: el nombre es UNO en las cinco superficies —la fila de «Mis reportes», la fila de
// «Compartidos conmigo», el `<h1>` y el `<title>` del detalle, y la cabecera del PDF—, y la búsqueda de
// la lista encuentra por ese nombre.
//
// Control negativo: con el `server/notas.ts` de 0.53.1 (las dos funciones) este archivo falla en la
// comparación de superficies (medido al construir 0.54.0; ver el cuerpo del PR).
import { describe, it, expect } from 'vitest'
import { armar } from './notas-arnes'
import { nombreReporte, fechaDiaChile } from '../server/notas'
import type { Impresion } from '@vergis/capabilities'

/** El texto del primer enlace a `/reportes/<id>` dentro de la sección que sigue a `<h2>…titulo…</h2>`. */
function filaDeLista(html: string, seccion: string, id: string): string | null {
  const desde = html.indexOf(`<h2>${seccion}</h2>`)
  if (desde < 0) return null
  const m = html.slice(desde).match(new RegExp(`<a href="/reportes/${id}">([^<]*)</a>`))
  return m ? m[1] : null
}

const tituloDe = (html: string): string | null => html.match(/<title>([^<]*)<\/title>/)?.[1] ?? null
const h1De = (html: string): string | null => html.match(/<h1[^>]*>([^<]*)</)?.[1] ?? null

describe('#79 · un solo nombre por reporte', () => {
  it('el nombre es el mismo en las cinco superficies y la búsqueda lo encuentra', async () => {
    const a = await armar()
    const id = await a.crearReporte('ana@x.com')
    expect((await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })).statusCode).toBe(303)

    const esperado = 'Documentos de compra · cruce · dato del 30-11-2026'
    const lista = (await a.pedir('GET', '/reportes', 'ana@x.com')).body
    const compartidos = (await a.pedir('GET', '/reportes', 'beto@x.com')).body
    const detalle = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    await a.pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    const pdf = a.alSidecar[0] ?? ''

    const superficies = {
      lista: filaDeLista(lista, 'Míos', id),
      compartidos: filaDeLista(compartidos, 'Compartidos conmigo', id),
      h1: h1De(detalle.slice(detalle.indexOf('<body'))),
      title: tituloDe(detalle),
      pdf: pdf.includes(esperado) ? esperado : null,
    }
    expect(superficies).toEqual({ lista: esperado, compartidos: esperado, h1: esperado, title: esperado, pdf: esperado })

    // La búsqueda de la lista busca por ESE nombre (también por el segmento de la fecha del dato).
    const conQ = (q: string) => a.pedir('GET', `/reportes?q=${encodeURIComponent(q)}`, 'ana@x.com').then((r) => filaDeLista(r.body, 'Míos', id))
    expect(await conQ('dato del 30-11')).toBe(esperado)
    expect(await conQ('no-existe-en-el-nombre')).toBeNull()
  })

  it('con título de vista congelado, el nombre usa el título y no el id de la vista', async () => {
    const a = await armar({ congelado: { pageTitle: 'Cruce con el mayor' } })
    const id = await a.crearReporte()
    const detalle = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(tituloDe(detalle)).toBe('Documentos de compra · Cruce con el mayor · dato del 30-11-2026')
  })

  it('un reporte anterior (sin `pageTitle`) usa el id de la vista y no se rompe; sin vista se omite el segmento', () => {
    const base = { piSlug: 'pi-16', watermark: '2026-11-30T03:00:00.000Z' } as Pick<Impresion, 'piSlug' | 'watermark'>
    const congelado = (extra: Record<string, unknown>) => JSON.stringify({ piSlug: 'pi-16', piName: 'Documentos de compra', title: 'Documentos de compra', ...extra })
    expect(nombreReporte({ ...base, frozenJson: congelado({ page: 'cruce' }) })).toBe('Documentos de compra · cruce · dato del 30-11-2026')
    expect(nombreReporte({ ...base, frozenJson: congelado({}) })).toBe('Documentos de compra · dato del 30-11-2026')
    expect(nombreReporte({ piSlug: 'pi-16', frozenJson: congelado({}) })).toBe('Documentos de compra · sin fecha del dato')
    // Congelado ilegible: el slug y la fecha bastan.
    expect(nombreReporte({ ...base, frozenJson: '{roto' })).toBe('pi-16 · dato del 30-11-2026')
  })

  it('la fecha del dato se lee DD-MM-AAAA', () => {
    expect(fechaDiaChile('2026-11-30T03:00:00.000Z')).toBe('30-11-2026')
    expect(fechaDiaChile('2026-01-05')).toBe('05-01-2026')
  })
})
