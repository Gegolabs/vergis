// Genera las páginas estáticas de la maqueta (datos sintéticos). node generar.mjs
import { writeFileSync } from 'node:fs'
const ICO = '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M2 2h12v9H6l-4 3z"/></svg>'
const PROV = ['Comercial Andina SpA', 'Servicios Logísticos del Norte', 'Distribuidora Los Aromos S.A.', 'Transportes Cordillera Ltda.', 'Insumos del Valle Central', 'Ferretería El Roble SpA']
const EST = ['Conciliado', 'Diferencia de monto', 'Solo en origen', 'Solo en contabilidad']
let s = 11; const r = () => ((s = (s * 48271) % 2147483647) / 2147483647)
const fmt = (n) => n.toLocaleString('es-CL')
const filas = Array.from({ length: 14 }, (_, i) => {
  const neto = Math.round(r() * 90_000_000); const iva = Math.round(neto * 0.19)
  return { folio: 100400 + i * 37, prov: PROV[Math.floor(r() * PROV.length)], fecha: `2026-11-${String(3 + i).padStart(2, '0')}`, neto, iva, total: neto + iva, est: EST[Math.floor(r() * EST.length)] }
})
const tot = (k) => filas.reduce((a, f) => a + f[k], 0)
const head = (titulo) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${titulo}</title><link rel="stylesheet" href="maqueta.css"></head><body>`
const topbar = (vista) => `<header class="vtop"><a class="vtop-plat" href="#"><span class="logo"></span>Vergis</a>
<div class="vtop-ident"><a class="vtop-pi" href="#" title="Ir al PI vivo">PI-99 · Documentos de compra</a><span class="vtop-vista">› ${vista}</span></div>
<div class="vtop-acc"><span class="vtop-tray">☰ Anotaciones 5</span><span class="av">AP</span></div><span class="vtop-org">Organización Ejemplo</span></header>`
const ident = (editando) => `<div class="ident"><div>
${editando
  ? `<div class="nombre"><input value="Cierre noviembre · para el comité" style="font:inherit;font-size:19px;padding:3px 8px;border:2px solid var(--accent);border-radius:7px;width:430px"><button class="btn pri">Guardar</button><button class="btn">Cancelar</button></div><div class="sub">Vacío = vuelve al nombre de omisión: «Documentos de compra · Cruce · dato del 30-11-2026»</div>`
  : `<h1 class="nombre">Cierre noviembre · para el comité <button class="lapiz" title="Cambiar el nombre (solo el autor)">✎ Renombrar</button></h1>`}
<div class="sub">Reporte de <b>PI-99 · Documentos de compra</b> › Cruce · <b>dato del 30-11-2026</b> · creado por Ana Pérez el 02-12-2026 · congelado, solo lectura</div></div>
<div class="acciones"><span class="btn">PDF</span><span class="btn">CSV</span><span class="btn">Compartir</span></div></div>`
const sobre = `<div class="sobre"><b>Sobre el reporte completo</b> · Ana Pérez, 02-12 · «Cuadra con el mayor salvo las tres filas marcadas; las vemos el lunes.» <a href="#" style="color:var(--accent)">Responder</a></div>
<div class="datos"><div><div class="dato-k">Última carga origen A</div><div class="dato-v">2026-11-30 06:10</div></div><div><div class="dato-k">Última carga origen B</div><div class="dato-v">2026-11-30 05:55</div></div></div>`
// Anotaciones sintéticas: una de varias filas (2,3,6), una de fila (9), una de celda (11, Total), una del total de IVA.
const GRUPO = [2, 3, 6]
const marcaDe = (i, hl) => {
  if (GRUPO.includes(i)) return `<span class="marca g" title="Anotación de 3 filas">${ICO}1 · 3 filas</span>`
  if (i === 9) return `<span class="marca">${ICO}2</span>`
  return ''
}
const tabla = ({ hl = false, sel = [], chk = false } = {}) => `<div class="tabla"><table><thead><tr>${chk ? '<th class="chk"><input type="checkbox"></th>' : ''}<th class="r">Folio</th><th>Proveedor</th><th>Fecha</th><th class="r">Monto neto</th><th class="r">IVA</th><th class="r">Monto total</th><th>Estado</th><th class="an"></th></tr></thead><tbody>
${filas.map((f, i) => `<tr class="${hl && GRUPO.includes(i) ? 'grupo-hl' : ''}${sel.includes(i) ? ' sel' : ''}">${chk ? `<td class="chk"><input type="checkbox"${sel.includes(i) ? ' checked' : ''}></td>` : ''}<td class="r">${f.folio}</td><td>${f.prov}</td><td>${f.fecha}</td><td class="r">${fmt(f.neto)}</td><td class="r">${fmt(f.iva)}</td><td class="r${i === 11 ? ' celda-an' : ''}">${fmt(f.total)}</td><td>${f.est}</td><td class="an">${marcaDe(i)}</td></tr>`).join('\n')}
</tbody><tfoot><tr>${chk ? '<td></td>' : ''}<td>TOTAL</td><td></td><td></td><td class="r">${fmt(tot('neto'))}</td><td class="r celda-an">${fmt(tot('iva'))}</td><td class="r">${fmt(tot('total'))}</td><td></td><td class="an"><span class="marca">${ICO}1</span></td></tr></tfoot></table></div>`
const panel = (on) => `<aside class="panel"><div class="tabs"><span class="on">Anotaciones (5)</span><span>Controles</span><span>Config</span></div>
<div class="sub" style="margin:-4px 0 10px">En el orden del documento. Clic = ir a lo anotado.</div>
<div class="item"><div class="d">Reporte completo</div>«Cuadra con el mayor salvo las tres filas marcadas…» <div class="sub">Ana Pérez · 02-12</div></div>
<div class="item${on ? ' on' : ''}"><div class="d">3 filas · folios 100474, 100511, 100622</div>«Proveedor sin recepción en bodega: reclamar antes del 08-12.» <div class="sub">Ana Pérez · 02-12 · 1 respuesta</div></div>
<div class="item"><div class="d">Fila · folio 100733</div>«Pagada fuera de plazo.» <div class="sub">Beto Rojas · 02-12 · 1 respuesta</div></div>
<div class="item"><div class="d">Monto total de la fila · folio 100807</div>«Incluye flete.» <div class="sub">Ana Pérez · 02-12</div></div>
<div class="item"><div class="d">Total de IVA</div>«Difiere del libro en 12.400.» <div class="sub">Ana Pérez · 02-12</div></div>
<div style="margin-top:14px" class="sub">Para anotar: clic en una fila, una celda o un total. <b>Shift + clic</b> o <b>Ctrl/⌘ + clic</b> suma filas a la selección.</div></aside>`

// 1 · Pantalla de trabajo: barra de la plataforma, marcas al final de cada fila, una de 3 filas abierta.
writeFileSync('pantalla.html', head('Reporte · pantalla') + topbar('Reportes › Cierre noviembre · para el comité') + `<main style="position:relative">` + ident(false) + sobre + tabla({ hl: true }) +
`<div class="pop" style="top:368px;right:78px"><div class="q">Anotación de 3 filas · folios 100474, 100511, 100622 · <a href="#" style="color:var(--accent)">ver las 3</a></div>
<div class="n"><div class="meta">Ana Pérez · 02-12 10:41</div>Proveedor sin recepción en bodega: reclamar antes del 08-12.<div class="acc"><a href="#">Responder</a><a href="#">Editar</a><a href="#">Borrar</a></div></div>
<div class="n" style="margin-left:14px"><div class="meta">Beto Rojas · 02-12 11:05</div>Reclamo enviado.<div class="acc"><a href="#">Responder</a></div></div></div>
<span class="callout" style="top:186px;left:520px">Una anotación de 3 filas: la marca en cada una; al pasar sobre ella se iluminan las 3</span>
</main>` + panel(true) + `</body></html>`)

// 2 · Seleccionar varias filas y anotar una sola vez.
writeFileSync('seleccion.html', head('Reporte · varias filas') + topbar('Reportes › Cierre noviembre · para el comité') + `<main style="position:relative">` + ident(false) + sobre + tabla({ sel: [4, 7, 8, 12], chk: true }) +
`<div class="pop" style="top:322px;right:10px"><div class="q">Nueva anotación sobre <b>4 filas</b> · folios 100548, 100659, 100696, 100844</div><textarea>Estas cuatro vienen del mismo proveedor con diferencia de monto; pedir notas de crédito.</textarea><div style="display:flex;gap:8px;margin-top:8px"><span class="btn pri">Anotar las 4 filas</span><span class="btn">Cancelar</span></div></div>
</main>` + panel(false) + `<div class="barsel"><b>4 filas seleccionadas</b><span class="btn pri">Anotar</span><span class="btn">Quitar la selección</span></div></body></html>`)

// 3 · Renombrar y la lista con el mismo nombre.
const lista = [
  ['Cierre noviembre · para el comité', 'PI-99 · Documentos de compra › Cruce · dato del 30-11-2026', '02-12-2026 10:20', 5, true],
  ['Documentos de compra · Cruce · dato del 30-11-2026', 'PI-99 · Documentos de compra › Cruce · dato del 30-11-2026', '01-12-2026 18:02', 0, false],
  ['Inventario de bodegas · Resumen · dato del 29-11-2026', 'PI-98 · Inventario de bodegas › Resumen · dato del 29-11-2026', '29-11-2026 09:44', 2, false],
]
writeFileSync('renombrar.html', head('Reporte · nombre') + topbar('Reportes › Cierre noviembre · para el comité') + `<main style="margin-right:20px">` + ident(true) +
`<h2 style="font-size:16px;margin:26px 0 8px">Mis reportes <span class="sub" style="font-weight:400">· el mismo nombre en la lista, el detalle, lo compartido y el PDF</span></h2>
<div class="tabla"><table><thead><tr><th>Reporte</th><th>Creado</th><th class="r">Anotaciones</th><th></th></tr></thead><tbody>
${lista.map(([n, d, c, a, propio]) => `<tr><td><b>${n}</b>${propio ? ' <span class="chip">nombre propio</span>' : ''}<div class="sub">${d}</div></td><td>${c}</td><td class="r">${a}</td><td class="r"><span class="lapiz">✎ Renombrar</span> <span class="lapiz">Borrar</span></td></tr>`).join('')}
</tbody></table></div></main></body></html>`)

// 4 · El PDF: sin barra, con la cabecera de documento; la tabla cabe en la caja (A4 apaisado, 12 mm).
writeFileSync('pdf.html', head('Reporte · PDF') + `<style>body{background:#64748b;padding:24px}.hoja{width:1123px;height:794px;margin:0 auto 24px;background:#fff;padding:45px;position:relative;box-shadow:0 8px 30px rgba(0,0,0,.35)}.caja{position:absolute;inset:45px;border:1px dashed #f472b6;pointer-events:none}.cab{display:flex;justify-content:space-between;border-bottom:1.5px solid #1f2937;padding-bottom:8px;margin-bottom:12px}.cab h1{font-size:17px;margin:0}.cab .m{font-size:11px;color:#475569;text-align:right}.hoja table{font-size:10px}.hoja th,.hoja td{padding:3px 5px;white-space:normal}.pie{position:absolute;bottom:18px;left:45px;right:45px;display:flex;justify-content:space-between;font-size:9.5px;color:#64748b}</style>
<div class="hoja"><div class="caja"></div><div class="cab"><div><h1>Cierre noviembre · para el comité</h1><div class="sub" style="font-size:11px">PI-99 · Documentos de compra › Cruce</div></div><div class="m"><b>Dato del 30-11-2026</b><br>Creado por Ana Pérez el 02-12-2026 10:20<br>Reporte congelado · id 7f3a9c21</div></div>
<div class="datos" style="font-size:12px"><div><div class="dato-k">Última carga origen A</div><div class="dato-v">2026-11-30 06:10</div></div><div><div class="dato-k">Última carga origen B</div><div class="dato-v">2026-11-30 05:55</div></div></div>
<table><thead><tr><th>Tipo de documento</th><th>RUT proveedor</th><th>Proveedor</th><th>Comuna</th><th class="r">Folio</th><th>Fecha</th><th class="r">Monto neto</th><th class="r">Monto exento</th><th class="r">IVA</th><th class="r">Monto total</th><th>Estado</th><th>Alerta</th><th>Acción tributaria</th><th>Vencimiento</th></tr></thead><tbody>
${filas.map((f, i) => `<tr><td>Factura electrónica</td><td>7${i % 10}.4${(i * 7) % 10}2.31${i % 9}-${i % 10}</td><td>${f.prov}</td><td>${['Puerto Montt', 'Quilpué', 'La Calera'][i % 3]}</td><td class="r">${f.folio}</td><td>${f.fecha}</td><td class="r">${fmt(f.neto)}</td><td class="r">0</td><td class="r">${fmt(f.iva)}</td><td class="r">${fmt(f.total)}</td><td>${f.est}</td><td>${i % 4 ? '' : 'Monto no coincide'}</td><td>${['Aceptado tácitamente', 'Reclamado', 'Sin acción'][i % 3]}</td><td>2026-12-${String(5 + i).padStart(2, '0')}</td></tr>`).join('')}
</tbody></table><div class="pie"><span>Cierre noviembre · para el comité · dato del 30-11-2026</span><span>Página 1 de 2</span></div>
<span class="callout" style="top:8px;right:45px">caja de contenido (12 mm): el arnés exige que nada quede fuera</span></div></body></html>`)
console.log('ok')
