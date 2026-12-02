// LA VISTA DE TRABAJO DEL REPORTE ES UN DOCUMENTO DE LA PLATAFORMA (#76, CAP-239).
//  · un solo `<html>` (antes, el documento del congelado iba anidado dentro del shell de administración);
//  · la barra de CAP-238 con sus elementos en orden: marca → catálogo, `<código> · <PI>` → el PI vivo,
//    vista `› Reportes › <nombre>`, la bandeja («Anotaciones N»), el avatar y la organización;
//  · debajo, la identificación: nombre, PI y vista, fecha del dato, autor;
//  · sin la cabecera del theme, sin «Inicio» ni «Catálogo», sin pestaña Comentarios ni «Crear reporte»;
//    la bandeja tiene Anotaciones, Controles y Config;
//  · el PDF del mismo reporte NO lleva la barra y SÍ la cabecera de documento (control negativo);
//  · un reporte se ve con el theme del PI que lo produjo.
import { describe, it, expect } from 'vitest'
import { armar } from './notas-arnes'
import { paramsRenderCongelado, conThemeDelPi, type CongeladoPi } from '../server/notas'
import { renderHtmlPiece } from '@vergis/capabilities'
import { ROBLE } from './notas-arnes'

const cuenta = (html: string, s: string | RegExp): number => (typeof s === 'string' ? html.split(s).length - 1 : (html.match(s) ?? []).length)

describe('#76 · la vista de trabajo del reporte', () => {
  it('es un solo documento, con la barra de la plataforma y sus elementos en orden', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(cuenta(html, /<html[\s>]/g)).toBe(1)
    expect(cuenta(html, /<!doctype/gi)).toBe(1)
    expect(cuenta(html, /<body[\s>]/g)).toBe(1)

    const barra = html.match(/<header class="vtop"[\s\S]*?<\/header>/)?.[0] ?? ''
    const orden = ['class="vtop-plat', 'class="vtop-pi"', 'class="vtop-vista"', 'class="vtop-tray', 'class="vtop-avatar"', 'class="vtop-org"']
    const pos = orden.map((c) => barra.indexOf(c))
    expect(pos.every((p) => p >= 0)).toBe(true)
    expect([...pos].sort((x, y) => x - y)).toEqual(pos)
    expect(barra).toMatch(/<a class="vtop-plat[^"]*" href="\/\?catalogo"/)
    expect(barra).toContain('<a class="vtop-pi" href="/pi-16"')
    expect(barra).toContain('>PI-16 · Documentos de compra</a>')
    expect(barra).toContain('› Reportes › Documentos de compra · cruce · dato del 30-11-2026</span>')
    expect(barra).toMatch(/Anotaciones<\/span><span class="vtop-nanot">0<\/span>/)
  })

  it('la identificación: nombre, PI y vista, fecha del dato y autor, bajo la barra y antes del cuerpo', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    const ident = html.match(/<div class="reporte-ident">[\s\S]*?<div class="reporte-cuerpo/)?.[0] ?? ''
    expect(ident).toContain('<h1 class="ri-nombre">Documentos de compra · cruce · dato del 30-11-2026</h1>')
    expect(ident).toContain('Reporte de <b>PI-16 · Documentos de compra › cruce</b>')
    expect(ident).toContain('<b>dato del 30-11-2026</b>')
    expect(ident).toContain('creado por <span title="ana@x.com">Ana</span>')
    expect(ident).toContain('congelado, solo lectura')
    expect(html.indexOf('class="vtop"')).toBeLessThan(html.indexOf('class="reporte-ident"'))
    expect(html.indexOf('class="reporte-ident"')).toBeLessThan(html.indexOf('class="reporte-cuerpo'))
  })

  it('sin la cabecera del theme, sin «Inicio» ni «Catálogo», sin Comentarios ni «Crear reporte»; la bandeja es del reporte', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(html).not.toContain('class="app-header')
    expect(html).not.toMatch(/class="brand"/)
    expect(html).not.toMatch(/>\s*Inicio\s*</)
    expect(html).not.toMatch(/class="vnav/)
    expect(html).not.toContain('id="vergis-tt-comentarios"')
    expect(html).not.toContain('Crear reporte')
    expect(html).not.toContain('id="vergis-tt-vista"')
    const tabs = [...html.matchAll(/class="tray-tablabel tt-([a-z]+)"/g)].map((m) => m[1])
    expect(tabs).toEqual(['anotaciones', 'controles', 'config'])
    expect(html).toMatch(/id="vergis-tt-anotaciones" class="tray-tabin" checked/)
    expect(cuenta(html, 'id="vergis-tray-toggle"')).toBe(1)
  })

  it('control negativo: el PDF del mismo reporte NO lleva la barra y SÍ la cabecera de documento', async () => {
    const a = await armar()
    const id = await a.crearReporte()
    await a.pedir('GET', `/reportes/${id}/pdf`, 'ana@x.com')
    const pdf = a.alSidecar[0]
    expect(pdf).not.toContain('class="vtop"')
    expect(pdf).not.toContain('class="reporte-ident"')
    expect(pdf).not.toContain('class="tray')
    expect(pdf).toContain('<header class="reporte-doc-cab">')
    expect(pdf).not.toContain('class="app-header')
    expect(cuenta(pdf, /<html[\s>]/g)).toBe(1)
  })

  it('el theme del reporte es el del PI: un congelado en `roble` se ve en roble; uno sin theme, en el default', async () => {
    const render = async (f: Partial<CongeladoPi>) =>
      ((await renderHtmlPiece.execute(
        paramsRenderCongelado({ piSlug: 'pi-16', piName: 'D', title: 'D', autor: 'a@x.com', resolved: ROBLE, ...f } as CongeladoPi, { reporte: { nombre: 'R' } }),
        { agent: 't' },
      )) as { html: string }).html
    const roble = await render({ theme: 'roble', palette: 'blanco' })
    const def = await render({})
    // Firma de cada theme: roble declara su paleta en el <html>; el default pinta su fondo propio.
    expect(roble).toMatch(/<html[^>]*data-palette="blanco"/)
    expect(def).not.toMatch(/<html[^>]*data-palette=/)
    expect(def).toContain('background: #f8fafc')
    expect(roble).not.toContain('background: #f8fafc')
  })

  it('el reporte nuevo congela el theme y la paleta con que se sirvió el PI', async () => {
    const a = await armar({ congelado: { theme: 'roble', palette: 'blanco' } })
    const id = await a.crearReporte()
    expect(JSON.parse((await a.store.getImpresion(id))!.frozenJson)).toMatchObject({ theme: 'roble', palette: 'blanco' })
    const html = (await a.pedir('GET', `/reportes/${id}`, 'ana@x.com')).body
    expect(html).toMatch(/<html[^>]*data-palette="blanco"/)
  })
})

describe('#76 · el theme de un reporte anterior (sin theme congelado)', () => {
  const base = { piSlug: 'pi-16', piName: 'D', title: 'D', autor: 'a@x.com', resolved: ROBLE } as CongeladoPi
  const spec = (render: unknown[]) => ({ identity: { id: 'pi-16' }, delivery: { render } }) as never
  it('toma el theme que HOY resuelve su PI', () => {
    expect(conThemeDelPi(base, spec([{ format: 'html', target: 'web', theme: 'roble' }])).theme).toBe('roble')
  })
  it('el theme congelado manda sobre el del PI', () => {
    expect(conThemeDelPi({ ...base, theme: 'default' }, spec([{ format: 'html', theme: 'roble' }])).theme).toBe('default')
  })
  it('sin PI (borrado), el congelado queda tal cual y el render cae al default', () => {
    expect(conThemeDelPi(base, undefined)).toBe(base)
  })
})
