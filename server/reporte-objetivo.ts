/**
 * El OBJETIVO de una anotación dentro de un reporte: la vista entera, una fila, una celda o un
 * agregado (el total de una columna o un indicador).
 *
 * **Una fila se identifica por su posición en el congelado.** El reporte es inmutable: su árbol
 * resuelto se guardó una vez, con sus filas en el orden en que se sirvieron, y no vuelve a cambiar.
 * La posición de una fila dentro de `rows` de su tabla es, por eso, estable para siempre, y no hace
 * falta ninguna llave de negocio. Una tabla se identifica por su orden de recorrido en el árbol
 * (`tabla`: 0, 1, …) y un indicador por el suyo entre los indicadores (`kpi`). Vale también para los
 * reportes creados antes de esta forma: su árbol trae las filas en el orden guardado.
 *
 * El índice se deriva al MOSTRAR el reporte (`indexarCongelado`), nunca se escribe en el congelado:
 * cada fila de la copia que se renderiza lleva `__fila`, y la tabla una `ancla` sobre esa columna,
 * que el render y el runtime de tabla ya saben pintar como `data-nkey` en cada `<tr>` (también tras
 * ordenar, filtrar o agrupar en el navegador). El objetivo que llega del navegador se valida contra
 * el mismo árbol (`validarObjetivo`): una fila, una columna o un indicador que el reporte no tiene no
 * se anota.
 */
import type { ResolvedNode } from '@vergis/mira'

/** Columna sintética con la posición de la fila en su tabla del congelado. Nunca se muestra. */
export const COL_FILA = '__fila'

export type ObjetivoReporte =
  | { tipo: 'impresion' }
  | { tipo: 'fila'; tabla: number; fila: number }
  | { tipo: 'celda'; tabla: number; fila: number; campo: string }
  | { tipo: 'agregado'; tabla: number; campo: string }
  | { tipo: 'agregado'; kpi: number }

export class ObjetivoInvalido extends Error {}

interface Mapa {
  tablas: ResolvedNode[]
  kpis: ResolvedNode[]
}

function recorrer(node: ResolvedNode, acc: Mapa): void {
  if (node.type === 'table') acc.tablas.push(node)
  if (node.type === 'kpi') acc.kpis.push(node)
  for (const c of node.elements ?? []) recorrer(c, acc)
}

/** Tablas e indicadores del árbol, en orden de recorrido (el mismo orden en que se renderizan). */
export function mapaDelCongelado(tree: ResolvedNode): Mapa {
  const acc: Mapa = { tablas: [], kpis: [] }
  recorrer(tree, acc)
  return acc
}

/**
 * Copia del árbol lista para mostrar en el reporte: cada fila de cada tabla lleva su posición
 * (`__fila`) y la tabla una `ancla` sobre esa columna (`dataset` = `t<k>`). No muta el original.
 */
export function indexarCongelado(tree: ResolvedNode): ResolvedNode {
  let k = 0
  const visitar = (node: ResolvedNode): ResolvedNode => {
    const out: ResolvedNode = { ...node }
    if (node.type === 'table') {
      const t = k++
      out.rows = (node.rows ?? []).map((r, i) => ({ ...r, [COL_FILA]: i }))
      out.ancla = { dataset: `t${t}`, entity: 'reporte', key: [COL_FILA], comentarios: {} }
    }
    if (node.elements) out.elements = node.elements.map(visitar)
    return out
  }
  return visitar(tree)
}

const entero = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null
}

/** Valida el objetivo recibido contra el árbol del reporte y lo devuelve normalizado. */
export function validarObjetivo(raw: unknown, tree: ResolvedNode): ObjetivoReporte {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const tipo = String(o['tipo'] ?? 'impresion')
  if (tipo === 'impresion') return { tipo: 'impresion' }
  const { tablas, kpis } = mapaDelCongelado(tree)
  const tablaDe = (): { idx: number; node: ResolvedNode } => {
    const idx = entero(o['tabla'])
    if (idx === null || idx >= tablas.length) throw new ObjetivoInvalido('La tabla que se quiere anotar no está en este reporte.')
    return { idx, node: tablas[idx] }
  }
  const filaDe = (node: ResolvedNode): number => {
    const f = entero(o['fila'])
    if (f === null || f >= (node.rows ?? []).length) throw new ObjetivoInvalido('La fila que se quiere anotar no está en este reporte.')
    return f
  }
  const campoDe = (node: ResolvedNode, soloTotal = false): string => {
    const campo = String(o['campo'] ?? '')
    const col = (node.columnsSpec ?? []).find((c) => c.field === campo)
    if (!col) throw new ObjetivoInvalido('La columna que se quiere anotar no está en este reporte.')
    if (soloTotal && !col.total) throw new ObjetivoInvalido('Esa columna no tiene total en este reporte.')
    return campo
  }
  if (tipo === 'fila') {
    const t = tablaDe()
    return { tipo: 'fila', tabla: t.idx, fila: filaDe(t.node) }
  }
  if (tipo === 'celda') {
    const t = tablaDe()
    return { tipo: 'celda', tabla: t.idx, fila: filaDe(t.node), campo: campoDe(t.node) }
  }
  if (tipo === 'agregado') {
    if (o['kpi'] !== undefined) {
      const k = entero(o['kpi'])
      if (k === null || k >= kpis.length) throw new ObjetivoInvalido('El indicador que se quiere anotar no está en este reporte.')
      return { tipo: 'agregado', kpi: k }
    }
    const t = tablaDe()
    return { tipo: 'agregado', tabla: t.idx, campo: campoDe(t.node, true) }
  }
  throw new ObjetivoInvalido(`No se anota un objetivo de tipo «${tipo}»: se anota la vista entera, una fila, una celda o un agregado.`)
}

const etiquetaDe = (node: ResolvedNode, campo: string): string =>
  String((node.columnsSpec ?? []).find((c) => c.field === campo)?.label ?? campo)

/** Primer valor visible de la fila: lo que la nombra para quien lee (p. ej. el número de factura). */
function nombreDeFila(node: ResolvedNode, fila: number): string {
  const row = (node.rows ?? [])[fila] ?? {}
  const primera = (node.columnsSpec ?? [])[0]?.field
  const v = primera ? row[primera] : undefined
  return v == null || v === '' ? `fila ${fila + 1}` : `fila ${fila + 1} · ${String(v)}`
}

/**
 * Lo que se lee junto a una anotación: «sobre la fila 3 · 762», «sobre Monto de la fila 3 · 762»,
 * «sobre el total de Monto», «sobre el indicador Ventas», «sobre el reporte completo». Un objetivo que
 * no se puede ubicar (de una versión anterior, por llave de negocio) se dice como tal, sin inventar.
 */
export function describirObjetivo(objetivoJson: string | undefined, tipo: string | undefined, tree: ResolvedNode): string {
  if (!tipo || tipo === 'impresion') return 'sobre el reporte completo'
  let o: Record<string, unknown> = {}
  try {
    o = JSON.parse(objetivoJson ?? '{}') as Record<string, unknown>
  } catch {
    /* objetivo ilegible: se describe por su tipo */
  }
  const { tablas, kpis } = mapaDelCongelado(tree)
  const t = entero(o['tabla'])
  const node = t !== null ? tablas[t] : undefined
  const f = entero(o['fila'])
  if (tipo === 'fila' && node && f !== null && f < (node.rows ?? []).length) return `sobre la ${nombreDeFila(node, f)}`
  if (tipo === 'celda' && node && f !== null && typeof o['campo'] === 'string')
    return `sobre ${etiquetaDe(node, o['campo'])} de la ${nombreDeFila(node, f)}`
  if (tipo === 'agregado') {
    const k = entero(o['kpi'])
    if (k !== null && kpis[k]) return `sobre el indicador ${String(kpis[k].label ?? k + 1)}`
    if (node && typeof o['campo'] === 'string') return `sobre el total de ${etiquetaDe(node, o['campo'])}`
  }
  // Objetivo de una versión anterior (p. ej. una fila por su llave de negocio): se dice su tipo y,
  // si la trae, la llave tal como se guardó.
  const llave = o['llave'] && typeof o['llave'] === 'object' ? Object.values(o['llave'] as Record<string, unknown>).map(String).join(' · ') : ''
  return llave ? `sobre la ${tipo} con llave ${llave}` : `sobre ${tipo}`
}

/** Filas anotadas por tabla (`t<k>` → posiciones), para marcarlas en la vista. */
export function filasAnotadas(objetivos: { tipo?: string; json?: string }[]): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const { tipo, json } of objetivos) {
    if (tipo !== 'fila' && tipo !== 'celda') continue
    try {
      const o = JSON.parse(json ?? '{}') as Record<string, unknown>
      const t = entero(o['tabla'])
      const f = entero(o['fila'])
      if (t === null || f === null) continue
      ;(out[`t${t}`] ??= []).push(f)
    } catch {
      /* ignorar */
    }
  }
  return out
}

/**
 * El gesto de anotar dentro de un reporte (`/reportes/<id>`). Lee `script#reporte-gesto` y cablea:
 *  · clic en una celda del cuerpo de una tabla → se anota la FILA (o, a elección, esa CELDA);
 *  · clic en un total del pie de una tabla → se anota ese AGREGADO;
 *  · clic en un indicador → se anota ese AGREGADO;
 *  · «Anotar el reporte completo» —el gesto primero, siempre a la vista— anota el reporte entero;
 *    «Anotar la selección» aparece solo cuando hay algo elegido.
 * La fila sale de `data-nkey` (`{"__fila":"<posición>"}`) y la tabla de `data-ndataset` (`t<k>`), que
 * el render pinta también tras ordenar, filtrar o agrupar. Las filas ya anotadas se marcan, y la marca
 * se re-aplica cuando el runtime de tabla reconstruye el cuerpo.
 */
export const GESTO_REPORTE_SOURCE: string = String.raw`(function(){
var el=document.getElementById('reporte-gesto'); if(!el) return;
var CFG=JSON.parse(el.textContent||'{}');
var cuerpo=document.querySelector('.imp-cuerpo'); if(!cuerpo) return;
var caja=document.getElementById('nota-objetivo');
var nueva=document.getElementById('nota-nueva');
var btnSel=document.getElementById('anotar-seleccion');
var btnRep=document.getElementById('anotar-reporte');
var AYUDA='Para anotar una fila, una celda, un total o un indicador, haz clic sobre él en el reporte.';
var OBJ=null, OPCIONES=[], SELEL=null;
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function tablaDe(node){ var tr=node.closest('table') && node.closest('table').querySelector('tr[data-ndataset]'); if(!tr) return null; var k=parseInt(String(tr.getAttribute('data-ndataset')).slice(1),10); return isNaN(k)?null:k; }
function filaDe(tr){ try{ var f=parseInt(JSON.parse(tr.getAttribute('data-nkey')).__fila,10); return isNaN(f)?null:f; }catch(e){ return null; } }
function campoDe(td, k){
  var tbl=td.closest('table');
  var ths=Array.prototype.filter.call(tbl.querySelectorAll('thead th'), function(th){ return !th.hidden && !th.classList.contains('vt-actions'); });
  var th=ths[td.cellIndex];
  if(th && th.getAttribute('data-field')) return th.getAttribute('data-field');
  var c=(CFG.tablas[k]||{campos:[]}).campos[td.cellIndex];
  return c ? c.field : null;
}
function etiqueta(k, campo){ var c=((CFG.tablas[k]||{campos:[]}).campos||[]).filter(function(x){ return x.field===campo; })[0]; return c?c.label:campo; }
function pintar(){
  if(!OPCIONES.length){ caja.textContent=AYUDA; if(btnSel) btnSel.hidden=true; return; }
  var html='Selección: ';
  OPCIONES.forEach(function(o,i){
    html+='<label><input type="radio" name="obj" value="'+i+'"'+(o.obj===OBJ?' checked':'')+'> '+esc(o.txt)+'</label>';
  });
  html+='<button type="button" class="nota-quitar">Quitar la selección</button>';
  caja.innerHTML=html;
  if(btnSel) btnSel.hidden=false;
  Array.prototype.forEach.call(caja.querySelectorAll('input[name=obj]'), function(r){
    r.addEventListener('change', function(){ OBJ=OPCIONES[parseInt(r.value,10)].obj; });
  });
  caja.querySelector('.nota-quitar').addEventListener('click', function(){ if(SELEL) SELEL.classList.remove('obj-sel'); SELEL=null; OPCIONES=[]; OBJ=null; pintar(); });
}
function seleccionar(node, opciones){
  if(SELEL) SELEL.classList.remove('obj-sel');
  SELEL=node; node.classList.add('obj-sel');
  OPCIONES=opciones; OBJ=opciones[0].obj; pintar();
}
cuerpo.addEventListener('click', function(e){
  var t=e.target;
  var kpi=t.closest('section.kpi');
  if(kpi){
    var kpis=Array.prototype.slice.call(cuerpo.querySelectorAll('section.kpi'));
    var lab=kpi.querySelector('.kpi-label');
    seleccionar(kpi,[{txt:'el indicador «'+(lab?lab.childNodes[0].textContent.trim():'')+'»', obj:{tipo:'agregado', kpi:kpis.indexOf(kpi)}}]);
    return;
  }
  var tot=t.closest('td.vt-total[data-total-field]');
  if(tot){
    var kt=tablaDe(tot); if(kt===null) return;
    var campoT=tot.getAttribute('data-total-field');
    seleccionar(tot,[{txt:'el total de «'+etiqueta(kt,campoT)+'»', obj:{tipo:'agregado', tabla:kt, campo:campoT}}]);
    return;
  }
  var td=t.closest('td'); var tr=td && td.closest('tr[data-nkey]');
  if(!tr) return;
  var k=parseInt(String(tr.getAttribute('data-ndataset')).slice(1),10), f=filaDe(tr);
  if(isNaN(k) || f===null) return;
  var nombre=(tr.cells[0]?tr.cells[0].textContent.trim():'');
  var dice='la fila '+(f+1)+(nombre?' · '+nombre:'');
  var ops=[{txt:dice, obj:{tipo:'fila', tabla:k, fila:f}}];
  var campo=campoDe(td,k);
  if(campo) ops.push({txt:'«'+etiqueta(k,campo)+'» de '+dice, obj:{tipo:'celda', tabla:k, fila:f, campo:campo}});
  seleccionar(tr, ops);
});
function marcar(){
  Array.prototype.forEach.call(cuerpo.querySelectorAll('tr[data-nkey]'), function(tr){
    var k=parseInt(String(tr.getAttribute('data-ndataset')).slice(1),10), f=filaDe(tr);
    var an=(CFG.tablas[k]||{anotadas:[]}).anotadas||[];
    if(an.indexOf(f)>=0){ tr.classList.add('anotada'); tr.setAttribute('title','Fila anotada'); }
  });
}
marcar();
if(window.MutationObserver) Array.prototype.forEach.call(cuerpo.querySelectorAll('tbody'), function(tb){ new MutationObserver(marcar).observe(tb,{childList:true}); });
function enviar(contenido, parentId, objetivo, btn){
  btn.disabled=true;
  fetch(CFG.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({_csrf:CFG.csrf,contenido:contenido,parentId:parentId,objetivo:objetivo||{tipo:'impresion'}})})
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ if(!r.ok) throw new Error((j&&j.error)||'no se pudo guardar la anotación'); location.reload(); }); })
    .catch(function(e){ btn.disabled=false; alert(e.message); });
}
if(btnRep) btnRep.addEventListener('click', function(){
  var tx=nueva.querySelector('textarea').value.trim(); if(tx) enviar(tx, null, {tipo:'impresion'}, this);
});
if(btnSel) btnSel.addEventListener('click', function(){
  var tx=nueva.querySelector('textarea').value.trim(); if(tx && OBJ) enviar(tx, null, OBJ, this);
});
Array.prototype.forEach.call(document.querySelectorAll('.notas-responder'), function(fm){
  fm.querySelector('button').addEventListener('click', function(){
    var tx=fm.querySelector('textarea').value.trim(); if(tx) enviar(tx, fm.getAttribute('data-parent'), null, this);
  });
});
})();`
