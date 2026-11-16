// CAP-234 · Filtros fijados en la cabecera — el render (work/021 §7, pruebas a–g y k–l).
//
// El dueño de un PI fija hasta dos filtros de la bandeja, y esos aparecen además en la barra superior
// con su valor. Es el MISMO filtro: un solo estado (`flt.<id>` de la URL), dos vistas que emiten los
// mismos enlaces. Estas pruebas miden el render con las tres specs genéricas de `fijados-fixtures.ts`.
// La parte de gobierno (permisos, tope, huérfanos en `/config`) está en `filtros-fijados-config.test.ts`;
// el ancho en un teléfono, en el arnés de navegador `scripts/fijados-navegador.ts`.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { resolvePins } from '../server/pinned-filters'
import { renderFijado, SPEC_A, SPEC_C, type SpecId } from './fijados-fixtures'

const OWNER = { action: '/pi-x/config/fijados', csrf: 'tok123' }
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const dec = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"')

/** El fragmento del fijado `id` en la barra (de su `<span>` a su `</details></span>`). */
function pinSeg(html: string, id: string): string {
  return new RegExp(`<span class="vctx-item vctx-pin" data-pin="${id}">[\\s\\S]*?</details></span>`).exec(html)?.[0] ?? ''
}
/** La sección del filtro `id` en la bandeja. */
function traySeg(html: string, id: string): string {
  return new RegExp(`<div class="faceta" data-flt="${id}">[\\s\\S]*?(?:Ninguna opción coincide\\.|Sin opciones para la selección actual\\.)</div></div>`).exec(html)?.[0] ?? ''
}
/** Los enlaces que operan el filtro en un fragmento: cada opción y el «limpiar». */
function hrefs(seg: string): string[] {
  return [...seg.matchAll(/<a (?:class="faceta-clear" )?href="([^"]*)"(?: role="checkbox")?/g)].map((m) => dec(m[1])).sort()
}
/** La barra superior completa. */
const barra = (html: string) => /<div class="vctxbar[^"]*">[\s\S]*?(?=<div class="vfltbar|<nav class="vpages|<div class="layout|<section|<div class="table|<div class="vtable)/.exec(html)?.[0] ?? ''

describe('a · el dato visible: el alcance y los filtros activos se ven sin abrir nada', () => {
  // Lo que la convención promete (§4): la barra lleva el valor vigente de cada control de alcance, y
  // cada filtro activo tiene chip en pantalla y línea en papel. Ya existía; esto lo deja fijado.
  const casos: { id: SpecId; valores: string[]; query: string; chip: string; papel: string }[] = [
    { id: 'A', valores: ['2026-11'], query: '?page=resumen&flt.local=L02', chip: '<b>Local:</b> L02', papel: 'Local: L02' },
    { id: 'B', valores: ['2026', '11'], query: '?flt.region=Sur', chip: '<b>Región:</b> Sur', papel: 'Región: Sur' },
    { id: 'C', valores: ['2026-W46'], query: '?flt.umbral=Alto', chip: '<b>Umbral:</b> Alto', papel: 'Umbral: Alto' },
  ]
  const datoVisible = (html: string, c: (typeof casos)[number]): boolean => {
    const b = barra(html)
    return c.valores.every((v) => b.includes(`<span class="vctx-v vctx-print">${v}</span>`)) && html.includes(c.chip) && html.includes(`Filtros — ${c.papel}`)
  }
  for (const c of casos) {
    it(`${c.id}: la barra muestra el valor de cada control y el filtro activo tiene chip y papel`, async () => {
      const { html } = await renderFijado(c.id, { query: c.query })
      expect(datoVisible(html, c)).toBe(true)
      // Control negativo: sin la barra en el cuerpo, la prueba lo detecta.
      expect(datoVisible(html.replace(barra(html), ''), c)).toBe(false)
    })
  }
})

describe('b · el fijado se ve en la barra, después de los sellos', () => {
  it('B con «Región» fijado y sin selección: rótulo, «Sin filtrar» y después de los dos sellos', async () => {
    const { html } = await renderFijado('B', { pins: { refs: ['flt:region'] } })
    const seg = pinSeg(html, 'region')
    expect(seg).toContain('Región')
    expect(seg).toContain('<summary class="vctx-pinv">Sin filtrar</summary>')
    const b = barra(html)
    expect(b.indexOf('data-pin="region"')).toBeGreaterThan(b.indexOf('aria-label="Mes"'))
    expect(b.indexOf('data-pin="region"')).toBeGreaterThan(b.indexOf('aria-label="Año"'))
    expect(b).toContain('vctx-pinsep') // separado de los sellos
    // Control negativo: el mismo render sin fijados no lo contiene.
    const sin = (await renderFijado('B')).html
    expect(sin).not.toContain('data-pin=')
  })

  it('con un valor dice el rótulo; con varios, «N de M»', async () => {
    const uno = (await renderFijado('A', { query: '?page=resumen&flt.zona=Z2', pins: { refs: ['flt:zona'] } })).html
    expect(pinSeg(uno, 'zona')).toContain('<summary class="vctx-pinv">Zona Sur</summary>') // el rótulo (`display`), no la llave
    const dos = (await renderFijado('A', { query: '?page=resumen&flt.local=L01&flt.local=L05', pins: { refs: ['flt:local'] } })).html
    expect(pinSeg(dos, 'local')).toContain('<summary class="vctx-pinv">2 de 31</summary>')
  })

  it('un PI sin controles de alcance también pinta la barra si tiene un fijado, sin separador', async () => {
    const yaml = SPEC_A.replace(/controls:\n.*\n/, '').replace(/ AND periodo = :ctx\.periodo/g, '').replace(/ WHERE periodo = :ctx\.periodo AND/, ' WHERE')
    const { html } = await renderFijado({ yaml }, { query: '?page=resumen', pins: { refs: ['flt:zona'] } })
    expect(html).toContain('<div class="vctxbar vctx-haspin"><span class="vctx-pins">')
    expect(pinSeg(html, 'zona')).not.toBe('')
  })
})

describe('c · mismo filtro, mismo estado: el fijado emite los enlaces de la bandeja', () => {
  for (const query of ['?page=resumen', '?page=resumen&flt.zona=Z1', '?page=resumen&flt.zona=Z1&flt.local=L03']) {
    it(`A, «Zona» (con display) fijado · ${query}`, async () => {
      const { html } = await renderFijado('A', { query, pins: { refs: ['flt:zona'] } })
      const enBarra = hrefs(pinSeg(html, 'zona'))
      const enBandeja = hrefs(traySeg(html, 'zona'))
      expect(enBarra.length).toBeGreaterThan(0)
      expect(enBarra).toEqual(enBandeja)
      // Control negativo: un href alterado SOLO en el fijado rompe la igualdad.
      const alterado = pinSeg(html, 'zona').replace(/flt\.zona=Z2/, 'flt.zona=ZX')
      expect(hrefs(alterado)).not.toEqual(enBandeja)
    })
  }

  it('un catálogo largo trae en el fijado el mismo buscador y plegado, con su propio id', async () => {
    const { html } = await renderFijado('A', { query: '?page=resumen', pins: { refs: ['flt:local'] } })
    const seg = pinSeg(html, 'local')
    expect(seg).toContain('placeholder="Buscar entre 31…"')
    expect(seg).toContain('id="vflt-allp-local"')
    expect(traySeg(html, 'local')).toContain('id="vflt-all-local"')
    expect(hrefs(seg)).toEqual(hrefs(traySeg(html, 'local')))
  })
})

describe('d · un fijado no emite chip, y su estado sigue en el papel', () => {
  it('C con «Umbral» fijado y activo: sin chip, sin rótulo «Filtros» suelto, con la línea de papel', async () => {
    const { html } = await renderFijado('C', { query: '?flt.umbral=Alto', pins: { refs: ['flt:umbral'] } })
    expect(html).not.toMatch(/class="vflt-chip[^"]*"><b>Umbral:<\/b>/)
    expect(html).toContain('<div class="vfltbar vflt-solo-print"><span class="vflt-print">Filtros — Umbral: Alto</span></div>')
    expect(html).not.toContain('<span class="vflt-k vflt-screen">Filtros</span>')
    expect(html).toContain('.vfltbar.vflt-solo-print{display:none}')
    // Control negativo: desfijado, el chip vuelve.
    const desfijado = (await renderFijado('C', { query: '?flt.umbral=Alto' })).html
    expect(desfijado).toContain('<b>Umbral:</b> Alto')
  })

  it('con facetas client-side y solo el fijado activo, la línea de papel queda fuera de la franja oculta de las facetas', async () => {
    const conFacetas = SPEC_C.replace('piece:', 'interactions:\n  filters:\n    - { dataset: alertas, field: item, label: "Ítem" }\npiece:')
    const { html } = await renderFijado({ yaml: conFacetas }, { query: '?flt.umbral=Alto', pins: { refs: ['flt:umbral'] } })
    const oculta = /<div class="vfltbar" id="vergis-fltbar" hidden>[\s\S]*?<\/div>/.exec(html)?.[0] ?? ''
    expect(oculta).not.toBe('') // control: la franja de facetas existe y nace oculta
    expect(oculta).not.toContain('Filtros — Umbral: Alto')
    expect(html).toContain('<div class="vfltbar vflt-solo-print"><span class="vflt-print">Filtros — Umbral: Alto</span></div>')
    // Sin fijados, la franja de facetas es la de siempre (el chip del filtro de servidor la muestra).
    const sinFijar = (await renderFijado({ yaml: conFacetas }, { query: '?flt.umbral=Alto' })).html
    expect(sinFijar).toContain('<b>Umbral:</b> Alto')
    expect(sinFijar).not.toContain('vflt-solo-print"><span')
  })

  it('con otro filtro activo no fijado, ese sí tiene chip y la línea de papel nombra a los dos', async () => {
    const { html } = await renderFijado('A', { query: '?page=resumen&flt.zona=Z1&flt.local=L04', pins: { refs: ['flt:zona'] } })
    expect(html).not.toContain('<b>Zona:</b>')
    expect(html).toContain('<b>Local:</b> L04')
    expect(html).toContain('Filtros — Zona: Zona Norte · Local: L04')
  })
})

describe('e · el papel es idéntico con y sin fijados', () => {
  const casos: [SpecId, string, string[]][] = [
    ['A', '?page=resumen', ['flt:zona', 'flt:local']],
    ['A', '?page=resumen&flt.zona=Z1&flt.local=L02', ['flt:zona', 'flt:local']],
    ['B', '', ['flt:region', 'flt:comuna']],
    ['B', '?flt.region=Norte&flt.comuna=N1', ['flt:comuna']],
    ['C', '', ['flt:umbral']],
    ['C', '?flt.umbral=Alto', ['flt:umbral']],
  ]
  for (const [id, query, refs] of casos) {
    it(`${id} ${query || '(sin selección)'}: print con fijados ≡ print sin fijados (sha256)`, async () => {
      const sin = (await renderFijado(id, { query, print: true })).html
      const con = (await renderFijado(id, { query, print: true, pins: { refs, owner: OWNER } })).html
      expect(sha(con)).toBe(sha(sin))
    })
  }

  it('el print del navegador desde la pantalla: el widget del fijado es `.vctx-screen` y su estado va en la línea de papel', async () => {
    const { html } = await renderFijado('A', { query: '?page=resumen&flt.zona=Z1', pins: { refs: ['flt:zona'] } })
    expect(pinSeg(html, 'zona')).toContain('class="vctx-multi vctx-pinbox vctx-screen')
    expect(html).toContain('@media print{.vctxbar{position:static;')
    expect(html).toContain('.vctxbar .vctx-screen{display:none!important}')
    expect(html).toContain('Filtros — Zona: Zona Norte')
  })
})

describe('f · sin fijados, quien no es dueño ve el documento de siempre', () => {
  // La versión permanente de la prueba (M-4 del juicio): sin fijados y sin rol de dueño, el HTML no
  // trae NINGÚN marcador del fijado ni su CSS. La comparación byte a byte contra `main` se corrió una
  // vez como compuerta del PR (`scripts/fijados-golden.ts`), y queda en su cuerpo.
  const MARCAS = ['vctx-pin', 'data-pin', 'vflt-pin', 'vctx-haspin', 'vflt-solo-print', 'config/fijados', 'vflt-allp-']
  for (const id of ['A', 'B', 'C'] as SpecId[]) {
    for (const role of ['viewer', 'collaborator'] as const) {
      it(`${id} como ${role}: ninguna marca del fijado`, async () => {
        const pins = await resolvePins({ governed: true, refs: [], email: 'lector@ejemplo.test', roleOf: async () => role, csrfOf: () => 'x', action: OWNER.action })
        expect(pins).toBeUndefined()
        const { html } = await renderFijado(id, { query: id === 'A' ? '?page=resumen&flt.local=L01' : '' })
        for (const m of MARCAS) expect(html, m).not.toContain(m)
      })
    }
  }
})

describe('k · el fijado en una vista alcanzada por drill conserva el registro', () => {
  it('elegir en el fijado conserva las claves del drill, el período y el from', async () => {
    const resumen = (await renderFijado('A', { query: '?page=resumen', pins: { refs: ['flt:local'] } })).html
    const drill = dec(/<a[^>]*class="vt-drill-link"[^>]*href="([^"]*)"|<a[^>]*href="([^"]*)"[^>]*class="vt-drill-link"/.exec(resumen)!.slice(1).find(Boolean)!)
    const detalle = (await renderFijado('A', { query: drill, pins: { refs: ['flt:local'] } })).html
    const opcion = dec(/<a href="([^"]*)" role="checkbox"[^>]*><span class="vflt-box">[^<]*<\/span> L07<\/a>/.exec(pinSeg(detalle, 'local'))![1])
    const q = new URLSearchParams(opcion.replace(/^\?/, ''))
    expect(q.get('page')).toBe('detalle')
    expect(q.get('ctx.cuenta')).toBe(new URLSearchParams(drill.replace(/^\?/, '')).get('ctx.cuenta'))
    expect(q.get('ctx.periodo')).toBe('2026-11')
    expect(q.get('from')).toBe(new URLSearchParams(drill.replace(/^\?/, '')).get('from'))
    expect(q.getAll('flt.local')).toEqual(['L07'])
    const filtrada = (await renderFijado('A', { query: opcion, pins: { refs: ['flt:local'] } })).html
    expect(filtrada).toContain('M-1')
    expect(filtrada).not.toContain('Selecciona un registro en otra vista')
    // Control negativo: el mismo enlace armado sin las claves del drill (sin `fltNav`) cae en la pieza-guía.
    const sinNav = new URLSearchParams(q)
    sinNav.delete('ctx.cuenta')
    sinNav.delete('from')
    const caida = (await renderFijado('A', { query: `?${sinNav.toString()}` })).html
    expect(caida).toContain('Selecciona un registro en otra vista')
  })
})

describe('l · el alfiler es solo del dueño, y solo con store de gobierno', () => {
  const alfiler = (html: string) => html.includes('class="vflt-pinform"')
  const pinsComo = (governed: boolean, role: 'owner' | 'collaborator' | 'viewer') =>
    resolvePins({ governed, refs: [], email: 'alguien@ejemplo.test', roleOf: async () => role, csrfOf: (e) => `csrf:${e}`, action: OWNER.action })

  it('dueño: el alfiler está en la bandeja de cada filtro, con el CSRF y la vuelta a la misma vista', async () => {
    const pins = await pinsComo(true, 'owner')
    expect(pins?.owner).toEqual({ action: OWNER.action, csrf: 'csrf:alguien@ejemplo.test' })
    const { html } = await renderFijado('B', { query: '?flt.region=Norte', pins })
    expect(alfiler(html)).toBe(true)
    const form = /<div class="faceta" data-flt="comuna"><div class="faceta-title">Comuna(<form[\s\S]*?<\/form>)/.exec(html)?.[1] ?? ''
    expect(form).toContain('action="/pi-x/config/fijados"')
    expect(form).toContain('name="_csrf" value="csrf:alguien@ejemplo.test"')
    expect(form).toContain('name="ref" value="flt:comuna"')
    expect(form).toContain('name="accion" value="fijar"')
    expect(dec(/name="vuelta" value="([^"]*)"/.exec(form)![1])).toBe('?&ctx.anio=2026&ctx.mes=11&flt.region=Norte') // la misma forma que los href de la bandeja
    expect(html).toContain('.vflt-pin{') // su hoja viaja con él
  })

  for (const role of ['collaborator', 'viewer'] as const) {
    it(`${role}: sin alfiler`, async () => {
      const pins = await pinsComo(true, role)
      expect(pins).toBeUndefined()
      expect(alfiler((await renderFijado('B', { pins })).html)).toBe(false)
    })
  }

  it('sin store de gobierno: aunque el rol diga «owner» (lo que devuelve hoy sin store), no hay alfiler', async () => {
    const pins = await pinsComo(false, 'owner')
    expect(pins).toBeUndefined()
    expect(alfiler((await renderFijado('B', { pins })).html)).toBe(false)
    // Control negativo: un render que SÍ recibe el bloque del dueño pinta el alfiler — el detector lo ve,
    // y lo que lo impide arriba es `resolvePins`, no la ceguera de la prueba.
    expect(alfiler((await renderFijado('B', { pins: { refs: [], owner: OWNER } })).html)).toBe(true)
  })

  it('con el tope lleno, el alfiler de un filtro no fijado se pinta deshabilitado y dice por qué', async () => {
    const { html } = await renderFijado('A', { query: '?page=resumen', pins: { refs: ['flt:zona', 'flt:otro'], owner: OWNER } })
    const local = /<div class="faceta" data-flt="local"><div class="faceta-title">Local(<form[\s\S]*?<\/form>)/.exec(html)![1]
    expect(local).toContain(' disabled')
    expect(local).toContain('Ya hay 2 filtros fijados; quita uno para fijar este')
    const zona = /<div class="faceta" data-flt="zona"><div class="faceta-title">Zona(<form[\s\S]*?<\/form>)/.exec(html)![1]
    expect(zona).toContain('name="accion" value="quitar"')
    expect(zona).toContain('aria-pressed="true"')
    expect(zona).not.toContain(' disabled')
  })

  it('anónimo: sin alfiler aunque haya store', async () => {
    const pins = await resolvePins({ governed: true, refs: [], email: '', roleOf: async () => 'owner', csrfOf: () => 'x', action: OWNER.action })
    expect(pins).toBeUndefined()
  })
})

describe('j · huérfano: un fijado sin filtro en la spec vigente', () => {
  it('no se pinta, se nombra al operador, y vuelve cuando la spec lo declara de nuevo', async () => {
    const sinZona = SPEC_A.replace(/ {2}- \{ id: zona.*\n/, '').replace(/ AND :flt\.zona/g, '')
    const r1 = await renderFijado({ yaml: sinZona }, { query: '?page=resumen', pins: { refs: ['flt:zona', 'flt:local'] } })
    expect(pinSeg(r1.html, 'zona')).toBe('')
    expect(pinSeg(r1.html, 'local')).not.toBe('')
    const ev = r1.log.find((e) => e.type === 'mira-pin-missing') as { refs?: string[] } | undefined
    expect(ev?.refs).toEqual(['flt:zona'])
    // La spec vuelve a declararlo: el mismo fijado guardado reaparece.
    const r2 = await renderFijado('A', { query: '?page=resumen', pins: { refs: ['flt:zona', 'flt:local'] } })
    expect(pinSeg(r2.html, 'zona')).not.toBe('')
    expect(r2.log.some((e) => e.type === 'mira-pin-missing')).toBe(false)
  })
})
