// RENOMBRAR UN REPORTE (#80, 0.54.0). `POST /reportes/<id>/renombrar` (formulario con CSRF).
//  · el dueño lo renombra y el nombre cambia en las cinco superficies (lista, compartidos, <h1>, <title>,
//    PDF); vacío vuelve al nombre de omisión; más de 120 caracteres ⇒ 400 sin escribir;
//  · `<script>` en el nombre sale escapado en las cinco;
//  · queda en la auditoría `reporte-renombrar` con el nombre de antes y el de después;
//  · el contenido del reporte no cambia;
//  · nadie más lo renombra: receptor de una compartición vigente ⇒ 403; tercero ⇒ 404 (no se delata);
//    sin identidad ⇒ 403; sin CSRF ⇒ 403 — y el MISMO pedido con el dueño ⇒ 200 (control negativo).
import { describe, it, expect } from 'vitest'
import { armar, csrf, type Arnes } from './notas-arnes'

async function superficies(a: Arnes, id: string): Promise<Record<string, string>> {
  const lista = (await a.pedir('GET', '/reportes', 'ana@x.com')).body
  const compartidos = (await a.pedir('GET', '/reportes', 'beto@x.com')).body
  const detalle = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
  a.alSidecar.length = 0
  await a.pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
  const enlace = (html: string, seccion: string): string => {
    const desde = html.indexOf(`<h2>${seccion}</h2>`)
    return html.slice(desde).match(new RegExp(`<a href="/reportes/${id}">([^<]*)</a>`))?.[1] ?? ''
  }
  const cuerpo = detalle.slice(detalle.indexOf('<body'))
  return {
    lista: enlace(lista, 'Míos'),
    compartidos: enlace(compartidos, 'Compartidos conmigo'),
    h1: cuerpo.match(/<h1[^>]*>([^<]*)</)?.[1] ?? '',
    title: detalle.match(/<title>([^<]*)<\/title>/)?.[1] ?? '',
    pdf: a.alSidecar[0] ?? '',
  }
}

describe('#80 · renombrar un reporte', () => {
  it('el dueño lo renombra: cambia en las cinco superficies, se audita, y el contenido no cambia', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })
    const antes = (await a.store.getImpresion(id))!
    // Formulario con `accept: application/json`: responde 200 con el nombre resultante.
    const cuerpo = new URLSearchParams({ _csrf: csrf('ana@x.com'), nombre: '  Cierre noviembre · para el comité  ' }).toString()
    const r = await a.pedir('POST', `/reportes/${id}/renombrar`, 'ana@x.com', cuerpo, true)
    expect(r.statusCode).toBe(200)
    expect(JSON.parse(r.body)).toMatchObject({ ok: true, nombre: 'Cierre noviembre · para el comité', propio: true })

    const s = await superficies(a, id)
    expect([s.lista, s.compartidos, s.h1, s.title]).toEqual(Array(4).fill('Cierre noviembre · para el comité'))
    expect(s.pdf).toContain('Cierre noviembre · para el comité')

    const ev = a.audit.find((e) => e.type === 'reporte-renombrar') as Record<string, unknown>
    expect(ev).toMatchObject({ reporte: id, antes: 'Documentos de compra · cruce · dato del 30-11-2026', despues: 'Cierre noviembre · para el comité', by: 'ana@x.com' })
    expect((await a.store.getImpresion(id))!.frozenJson).toBe(antes.frozenJson)
  })

  it('por formulario responde 303 de vuelta a donde se pidió (la lista o el detalle), nunca a otro lado', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    expect((await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'A', volver: '/reportes' })).headers['location']).toBe('/reportes')
    expect((await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'B' })).headers['location']).toBe(`/reportes/${id}`)
    expect((await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'C', volver: 'https://otro.example/' })).headers['location']).toBe(`/reportes/${id}`)
  })

  it('vacío vuelve al nombre de omisión; 120 caracteres pasan y 121 ⇒ 400 sin escribir', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'Propio' })
    await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: '   ' })
    expect((await superficies(a, id)).title).toBe('Documentos de compra · cruce · dato del 30-11-2026')

    expect((await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'ñ'.repeat(120) })).statusCode).toBe(303)
    expect((await a.store.getImpresion(id))!.nombre).toBe('ñ'.repeat(120))
    const largo = await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'x'.repeat(121) })
    expect(largo.statusCode).toBe(400)
    expect(JSON.parse(largo.body).error).toContain('120')
    expect((await a.store.getImpresion(id))!.nombre).toBe('ñ'.repeat(120))
  })

  it('los caracteres de control del nombre se vuelven espacios', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'Cierre\nnoviembre\u0000 comité' })
    expect((await a.store.getImpresion(id))!.nombre).toBe('Cierre noviembre  comité')
  })

  it('un nombre con <script> sale escapado en las cinco superficies', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })
    await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: '<script>alert(1)</script>' })
    const s = await superficies(a, id)
    const escapado = '&lt;script&gt;alert(1)&lt;/script&gt;'
    expect([s.lista, s.compartidos, s.h1, s.title]).toEqual(Array(4).fill(escapado))
    expect(s.pdf).toContain(escapado)
    for (const html of [s.pdf, (await a.pedir('GET', '/reportes', 'ana@x.com')).body, (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body]) {
      expect(html).not.toContain('<script>alert(1)')
    }
  })

  it('nadie más lo renombra: receptor ⇒ 403, tercero ⇒ 404, sin identidad ⇒ 403, sin CSRF ⇒ 403; el dueño ⇒ 303', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })
    const pedido = { nombre: 'Intruso' }
    expect((await a.form(`/reportes/${id}/renombrar`, 'beto@x.com', pedido)).statusCode).toBe(403)
    expect((await a.form(`/reportes/${id}/renombrar`, 'caro@x.com', pedido)).statusCode).toBe(404)
    expect((await a.form(`/reportes/${id}/renombrar`, undefined, pedido)).statusCode).toBe(403)
    expect((await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', pedido, false)).statusCode).toBe(403)
    expect((await a.store.getImpresion(id))!.nombre).toBeUndefined()
    expect(a.audit.filter((e) => e.type === 'reporte-renombrar')).toHaveLength(0)
    // Control negativo: el MISMO pedido, con el dueño y su CSRF.
    expect((await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', pedido)).statusCode).toBe(303)
    expect((await a.store.getImpresion(id))!.nombre).toBe('Intruso')
  })

  it('quien lo recibe compartido ve el nombre del autor y no tiene el ✎; el dueño sí', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.form(`/reportes/${id}/compartir`, 'ana@x.com', { receptor: 'beto@x.com' })
    await a.form(`/reportes/${id}/renombrar`, 'ana@x.com', { nombre: 'Del autor' })
    const deBeto = (await a.pedir('GET', `/reportes/${id}`, 'beto@x.com')).body
    expect(deBeto).toContain('<title>Del autor</title>')
    expect(deBeto).not.toContain(`/reportes/${id}/renombrar`)
    expect((await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body).toContain(`action="/reportes/${id}/renombrar"`)
    expect((await a.pedir('GET', '/reportes', 'ana@x.com')).body).toContain(`action="/reportes/${id}/renombrar"`)
    expect((await a.pedir('GET', '/reportes', 'beto@x.com')).body).not.toContain(`/reportes/${id}/renombrar`)
  })
})
