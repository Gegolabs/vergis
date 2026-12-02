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
  /** `filas` (#77, 0.54.0): una anotación de VARIAS filas de la misma tabla; `fila` es la primera. */
  | { tipo: 'fila'; tabla: number; fila: number; filas?: number[] }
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
    if (o['filas'] === undefined) return { tipo: 'fila', tabla: t.idx, fila: filaDe(t.node) }
    return variasFilas(o['filas'], t.idx, t.node)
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

/** Tope de filas de una anotación (#77). Más que eso no es una nota a varias filas: es una nota a la tabla. */
export const FILAS_MAX = 500

/**
 * #77 · Una anotación de VARIAS filas de la misma tabla. `filas` trae posiciones (o `{tabla, fila}`); las
 * repetidas se colapsan y quedan ordenadas; `fila` es la primera. Una sola fila es una anotación de
 * fila de siempre. Una posición que no existe, filas de dos tablas o más de `FILAS_MAX` ⇒ 400.
 */
function variasFilas(raw: unknown, tabla: number, node: ResolvedNode): ObjetivoReporte {
  if (!Array.isArray(raw) || !raw.length) throw new ObjetivoInvalido('Indica las filas que se quieren anotar.')
  const total = (node.rows ?? []).length
  const posiciones = raw.map((x) => {
    if (x && typeof x === 'object') {
      const r = x as Record<string, unknown>
      if (entero(r['tabla']) !== tabla) throw new ObjetivoInvalido('Una anotación de varias filas vive en una sola tabla: no se mezclan filas de dos tablas.')
      return entero(r['fila'])
    }
    return entero(x)
  })
  if (posiciones.some((f) => f === null || f >= total)) throw new ObjetivoInvalido('La fila que se quiere anotar no está en este reporte.')
  const unicas = [...new Set(posiciones as number[])].sort((a, b) => a - b)
  if (unicas.length > FILAS_MAX)
    throw new ObjetivoInvalido(`Una anotación ancla hasta ${FILAS_MAX} filas. Más que eso no es una nota a varias filas: es una nota a la tabla (anota el reporte completo).`)
  return unicas.length === 1 ? { tipo: 'fila', tabla, fila: unicas[0] } : { tipo: 'fila', tabla, fila: unicas[0], filas: unicas }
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
  if (tipo === 'fila' && node && Array.isArray(o['filas']) && (o['filas'] as unknown[]).length > 1) return `sobre ${(o['filas'] as unknown[]).length} filas`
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

/** Cuántas filas nombra el rótulo de una anotación de varias filas antes del «…». */
const ROTULO_FILAS_MAX = 6

/** El objetivo de una anotación, leído de lo que guarda el store. Ilegible o de otra forma ⇒ null. */
export function objetivoDe(objetivoJson: string | undefined, tipo: string | undefined): ObjetivoReporte | null {
  if (!tipo || tipo === 'impresion') return { tipo: 'impresion' }
  let o: Record<string, unknown>
  try {
    o = JSON.parse(objetivoJson ?? '{}') as Record<string, unknown>
  } catch {
    return null
  }
  const t = entero(o['tabla'])
  const f = entero(o['fila'])
  if (tipo === 'fila' && t !== null && f !== null) {
    const filas = Array.isArray(o['filas']) ? (o['filas'] as unknown[]).map(entero).filter((x): x is number => x !== null) : []
    return filas.length > 1 ? { tipo: 'fila', tabla: t, fila: f, filas } : { tipo: 'fila', tabla: t, fila: f }
  }
  if (tipo === 'celda' && t !== null && f !== null && typeof o['campo'] === 'string') return { tipo: 'celda', tabla: t, fila: f, campo: o['campo'] }
  if (tipo === 'agregado') {
    const k = entero(o['kpi'])
    if (k !== null) return { tipo: 'agregado', kpi: k }
    if (t !== null && typeof o['campo'] === 'string') return { tipo: 'agregado', tabla: t, campo: o['campo'] }
  }
  return null
}

/** Las filas (posiciones en el congelado) que ancla un objetivo: una, varias o ninguna. */
export function filasDelObjetivo(o: ObjetivoReporte | null): number[] {
  if (!o) return []
  if (o.tipo === 'fila') return o.filas && o.filas.length ? o.filas : [o.fila]
  if (o.tipo === 'celda') return [o.fila]
  return []
}

/** «folio 100474»: la primera columna de la fila con su valor, para nombrar filas en el índice. */
function idDeFila(node: ResolvedNode, fila: number): string {
  const c = (node.columnsSpec ?? [])[0]
  const v = c ? (node.rows ?? [])[fila]?.[c.field] : undefined
  if (v == null || v === '') return `fila ${fila + 1}`
  return `${String(c?.label ?? c?.field ?? '').toLowerCase()} ${String(v)}`
}

/**
 * Cómo se nombra lo anotado en el índice y en el globo: «Reporte completo», «Fila · folio 100733»,
 * «3 filas · folios 100474, 100511, 100622», «Monto de la fila · folio 100807», «Total de IVA»,
 * «Indicador «Ventas»». Lo que no se puede ubicar se dice como tal.
 */
export function rotuloObjetivo(o: ObjetivoReporte | null, tree: ResolvedNode): string {
  if (!o) return 'Sin ubicación en este reporte'
  if (o.tipo === 'impresion') return 'Reporte completo'
  const { tablas, kpis } = mapaDelCongelado(tree)
  if (o.tipo === 'agregado' && 'kpi' in o) return `Indicador «${String(kpis[o.kpi]?.label ?? o.kpi + 1)}»`
  const node = tablas[o.tabla]
  if (!node) return 'Sin ubicación en este reporte'
  if (o.tipo === 'agregado') return `Total de ${etiquetaDe(node, o.campo)}`
  if (o.tipo === 'celda') return `${etiquetaDe(node, o.campo)} de la fila · ${idDeFila(node, o.fila)}`
  const filas = filasDelObjetivo(o)
  if (filas.length === 1) return `Fila · ${idDeFila(node, filas[0])}`
  // Se nombran las primeras: una anotación de 500 filas no lista 500 folios en el índice.
  const ids = filas.slice(0, ROTULO_FILAS_MAX).map((f) => idDeFila(node, f))
  const resto = filas.length > ROTULO_FILAS_MAX ? '…' : ''
  // «folios 100474, 100511…»: si todas empiezan con la misma etiqueta, se dice una vez en plural.
  const etiqueta = ids[0].split(' ')[0]
  const mismas = !ids[0].startsWith('fila ') && ids.every((x) => x.startsWith(`${etiqueta} `))
  const lista = mismas ? `${etiqueta}s ${ids.map((x) => x.slice(etiqueta.length + 1)).join(', ')}` : ids.join(', ')
  return `${filas.length} filas · ${lista}${resto}`
}

/**
 * El orden del DOCUMENTO para el índice de anotaciones: el reporte completo; después tabla por tabla y
 * fila por fila (la anotación de varias filas, en su primera; la de fila antes que la de sus celdas, y
 * las celdas en el orden de las columnas); después los totales, en el orden de las columnas; después
 * los indicadores; al final lo que no se puede ubicar. A igual lugar, el orden de creación.
 */
export function claveDeOrden(o: ObjetivoReporte | null, tree: ResolvedNode): number[] {
  if (!o) return [9]
  if (o.tipo === 'impresion') return [0]
  const { tablas } = mapaDelCongelado(tree)
  if (o.tipo === 'agregado' && 'kpi' in o) return [3, o.kpi]
  const col = (campo: string): number => Math.max(0, (tablas[o.tabla]?.columnsSpec ?? []).findIndex((c) => c.field === campo))
  if (o.tipo === 'agregado') return [2, o.tabla, col(o.campo)]
  if (o.tipo === 'celda') return [1, o.tabla, o.fila, 1, col(o.campo)]
  return [1, o.tabla, Math.min(...filasDelObjetivo(o)), 0, 0]
}

/** Compara dos claves de `claveDeOrden` (lexicográfico). */
export function compararClaves(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1)
    if (d) return d
  }
  return 0
}

/**
 * El GESTO de anotar EN EL LUGAR dentro de un reporte (`/reportes/<id>`, #75). Lee `script#reporte-gesto`:
 * `{csrf, url, tablas[{campos}], notas[{id, parentId, autor, correo, fecha, editada, contenido, mia,
 * obj, rotulo}]}` y cablea, sobre `.reporte-cuerpo`:
 *
 *  · las MARCAS: en cada tabla con anotaciones, una celda de marcas al final de cada fila (no es dato:
 *    sin encabezado, fuera del CSV y del orden). La de una fila anotada lleva el ícono y cuántas
 *    anotaciones tiene esa fila (una de varias filas dice «1 · 3 filas»); la celda anotada lleva una
 *    esquina; el total anotado, una esquina y la marca al final del pie; el indicador, su marca. Las
 *    marcas se re-aplican cuando el runtime de tabla reconstruye el cuerpo (ordenar, filtrar, agrupar):
 *    usan la posición en el congelado (`data-nkey` → `__fila`), no la posición en pantalla;
 *  · el GLOBO: clic en una fila, una celda, un total o un indicador abre un globo anclado ahí, con el
 *    hilo de lo anotado (autor, fecha, respuestas; «Responder»; «Editar» y «Borrar» para su autor) y el
 *    campo para anotar ahí mismo; pasar sobre la marca de una anotación de varias filas ilumina todas;
 *  · el ÍNDICE de la bandeja (`a.ann-idx[data-nota]`): clic lleva a lo anotado y abre su globo;
 *  · la FRANJA del reporte completo: «Anotar el reporte completo», y las acciones de cada anotación;
 *  · VARIAS FILAS (#77): Shift + clic suma el rango desde la última fila elegida, Ctrl/⌘ + clic suma o
 *    quita una, y «Seleccionar filas» pone casillas (pantalla táctil, sin teclado). Una barra flotante
 *    dice «N filas seleccionadas · Anotar · Quitar la selección». La selección no cruza tablas.
 */
export const GESTO_REPORTE_SOURCE: string = String.raw`(function(){
var el=document.getElementById('reporte-gesto'); if(!el) return;
var CFG=JSON.parse(el.textContent||'{}');
var cuerpo=document.querySelector('.reporte-cuerpo'); if(!cuerpo) return;
var NOTAS=CFG.notas||[], RAICES=NOTAS.filter(function(n){ return !n.parentId; });
var ICONO='<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M2 2.5h12v8.5H6.5L3 14v-3H2z" fill="currentColor"/></svg>';
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function arr(x){ return Array.prototype.slice.call(x||[]); }
function filasDe(o){ if(!o) return []; if(o.tipo==='fila') return o.filas&&o.filas.length?o.filas:[o.fila]; if(o.tipo==='celda') return [o.fila]; return []; }
function kDe(tr){ var k=parseInt(String(tr.getAttribute('data-ndataset')||'').slice(1),10); return isNaN(k)?null:k; }
function filaDe(tr){ try{ var f=parseInt(JSON.parse(tr.getAttribute('data-nkey')).__fila,10); return isNaN(f)?null:f; }catch(e){ return null; } }
function tablaDe(node){ var t=node.closest('table'); var tr=t && t.querySelector('tr[data-ndataset]'); return tr?kDe(tr):null; }
function hijosDe(id){ return NOTAS.filter(function(n){ return n.parentId===id; }); }
function deFila(k,f){ return RAICES.filter(function(n){ var o=n.obj; return o && (o.tipo==='fila'||o.tipo==='celda') && o.tabla===k && filasDe(o).indexOf(f)>=0; }); }
function deTotal(k,campo){ return RAICES.filter(function(n){ var o=n.obj; return o && o.tipo==='agregado' && o.tabla===k && o.campo===campo; }); }
function deKpi(i){ return RAICES.filter(function(n){ var o=n.obj; return o && o.tipo==='agregado' && o.kpi===i; }); }
function conNotas(k){ return RAICES.some(function(n){ var o=n.obj; return o && o.tabla===k && o.kpi===undefined; }); }
function campos(k){ return (CFG.tablas[k]||{campos:[]}).campos||[]; }
function etiqueta(k,campo){ var c=campos(k).filter(function(x){ return x.field===campo; })[0]; return c?c.label:campo; }
/** Las celdas de DATO de una fila (sin la de marcas ni las de acciones del runtime). */
function celdasDato(tr){ return arr(tr.children).filter(function(td){ return !td.classList.contains('nota-marca') && !td.classList.contains('vt-actions'); }); }
function campoDeCelda(td,k){
  var tbl=td.closest('table');
  var ths=arr(tbl.querySelectorAll('thead th')).filter(function(th){ return !th.hidden && !th.classList.contains('vt-actions') && !th.classList.contains('nota-marca'); });
  var i=celdasDato(td.parentElement).indexOf(td);
  var th=ths[i]; if(th && th.getAttribute('data-field')) return th.getAttribute('data-field');
  var c=campos(k)[i]; return c?c.field:null;
}
function celdaDeCampo(tr,k,campo){
  var tbl=tr.closest('table');
  var ths=arr(tbl.querySelectorAll('thead th')).filter(function(th){ return !th.hidden && !th.classList.contains('vt-actions') && !th.classList.contains('nota-marca'); });
  var i=-1; ths.forEach(function(th,j){ if(th.getAttribute('data-field')===campo) i=j; });
  if(i<0) campos(k).forEach(function(c,j){ if(c.field===campo) i=j; });
  return i<0?null:celdasDato(tr)[i]||null;
}
function filaTr(k,f){ return arr(cuerpo.querySelectorAll('tr[data-nkey]')).filter(function(tr){ return kDe(tr)===k && filaDe(tr)===f; })[0]||null; }
function adelanto(ns){ return ns.map(function(n){ return n.autor+': '+String(n.contenido||'(anotación retirada)').slice(0,90); }).join('\n'); }
function marcaHtml(ns){
  var multi=ns.length===1 && filasDe(ns[0].obj).length>1 ? ' · '+filasDe(ns[0].obj).length+' filas' : '';
  return '<button type="button" class="nota-marca-btn" data-n="'+ns.length+'" title="'+esc(adelanto(ns))+'">'+ICONO+'<span>'+ns.length+multi+'</span></button>';
}
/** La celda de marcas al final de una fila: existe en toda fila de una tabla con anotaciones. */
function celdaMarca(tr, th){
  var last=tr.lastElementChild;
  if(last && last.classList.contains('nota-marca')) return last;
  var c=document.createElement(th?'th':'td'); c.className='nota-marca'; tr.appendChild(c); return c;
}
var obs=null, PINTAR_SEL=null;
function marcar(){
  arr(cuerpo.querySelectorAll('table')).forEach(function(tbl){
    var k=tablaDe(tbl); if(k===null || !conNotas(k)) return;
    arr(tbl.querySelectorAll('thead tr')).forEach(function(tr){ celdaMarca(tr,true); });
    arr(tbl.querySelectorAll('tbody tr')).forEach(function(tr){
      var c=celdaMarca(tr,false);
      if(!tr.hasAttribute('data-nkey')) return;
      var ns=deFila(k,filaDe(tr));
      tr.classList.toggle('anotada', ns.length>0);
      var html=ns.length?marcaHtml(ns):'';
      if(c.getAttribute('data-html')!==html){ c.innerHTML=html; c.setAttribute('data-html',html); }
      arr(tr.querySelectorAll('.nota-esquina')).forEach(function(x){ x.classList.remove('nota-esquina'); });
      ns.forEach(function(n){ if(n.obj.tipo==='celda'){ var td=celdaDeCampo(tr,k,n.obj.campo); if(td) td.classList.add('nota-esquina'); } });
    });
    arr(tbl.querySelectorAll('tfoot tr')).forEach(function(tr){
      var c=celdaMarca(tr,false), total=[];
      arr(tr.querySelectorAll('td.vt-total[data-total-field]')).forEach(function(td){
        var ns=deTotal(k,td.getAttribute('data-total-field'));
        td.classList.toggle('nota-esquina', ns.length>0); total=total.concat(ns);
      });
      var html=total.length?marcaHtml(total):'';
      if(c.getAttribute('data-html')!==html){ c.innerHTML=html; c.setAttribute('data-html',html); }
    });
  });
  arr(cuerpo.querySelectorAll('section.kpi')).forEach(function(sec,i){
    var ns=deKpi(i), m=sec.querySelector('.nota-marca-kpi');
    if(!ns.length){ if(m) m.remove(); return; }
    if(!m){ m=document.createElement('span'); m.className='nota-marca-kpi'; sec.appendChild(m); }
    m.innerHTML=marcaHtml(ns);
  });
  if(obs) obs.takeRecords();
}
marcar();
if(window.MutationObserver){
  var pend=false;
  obs=new MutationObserver(function(){ if(pend) return; pend=true; setTimeout(function(){ pend=false; marcar(); if(PINTAR_SEL) PINTAR_SEL(); if(VIVO) VIVO(); },0); });
  obs.observe(cuerpo,{childList:true,subtree:true});
}
/* ── Iluminar las filas de una anotación de varias filas ── */
function iluminar(n, si){
  if(!n || !n.obj) return;
  filasDe(n.obj).forEach(function(f){ var tr=filaTr(n.obj.tabla,f); if(tr) tr.classList.toggle('nota-luz', si); });
}
cuerpo.addEventListener('mouseover', function(e){
  var b=e.target.closest && e.target.closest('.nota-marca-btn'); if(!b) return;
  var tr=b.closest('tr[data-nkey]'); if(!tr) return;
  deFila(kDe(tr),filaDe(tr)).forEach(function(n){ if(filasDe(n.obj).length>1) iluminar(n,true); });
});
cuerpo.addEventListener('mouseout', function(e){
  var b=e.target.closest && e.target.closest('.nota-marca-btn'); if(!b) return;
  arr(cuerpo.querySelectorAll('.nota-luz')).forEach(function(tr){ tr.classList.remove('nota-luz'); });
});
/* ── El globo ── */
var globo=document.createElement('div'); globo.id='nota-globo'; globo.className='nota-globo'; globo.setAttribute('role','dialog'); globo.hidden=true;
document.body.appendChild(globo);
var SEL=null, VIVO=null;
function fecha(n){ return esc(n.autor)+' · '+esc(n.fecha)+(n.editada?' · editada':''); }
function notaHtml(n, resp){
  var acc='<button type="button" data-accion="responder" data-id="'+esc(resp||n.id)+'">Responder</button>';
  if(n.mia) acc+='<button type="button" data-accion="editar" data-id="'+esc(n.id)+'">Editar</button><button type="button" data-accion="borrar" data-id="'+esc(n.id)+'">Borrar</button>';
  return '<div class="ng-nota'+(n.parentId?' ng-resp':'')+'" data-id="'+esc(n.id)+'"><div class="ng-meta" title="'+esc(n.correo)+'">'+fecha(n)+'</div>'+
    '<div class="ng-texto">'+esc(n.contenido||'(anotación retirada)')+'</div><div class="ng-acc">'+acc+'</div></div>';
}
function hiloHtml(n){
  var cab='';
  var fs=filasDe(n.obj);
  if(fs.length>1) cab='<div class="ng-cab">Anotación de '+fs.length+' filas · '+esc(n.rotulo.replace(/^\d+ filas · /,''))+' · <a href="#" data-accion="ver" data-id="'+esc(n.id)+'">ver las '+fs.length+'</a></div>';
  var h=hijosDe(n.id), out=[], cola=h.slice();
  while(cola.length){ var x=cola.shift(); out.push(x); cola=hijosDe(x.id).concat(cola); }
  return '<div class="ng-hilo">'+cab+notaHtml(n)+out.map(function(r){ return notaHtml(r,r.id); }).join('')+'</div>';
}
function posicionar(ancla){
  var r=ancla.getBoundingClientRect();
  var ancho=Math.min(380, window.innerWidth-24);
  var left=Math.max(12, Math.min(window.scrollX+r.right-ancho, window.scrollX+window.innerWidth-ancho-12));
  globo.style.width=ancho+'px'; globo.style.left=left+'px'; globo.style.top=(window.scrollY+r.bottom+6)+'px';
}
function cerrar(){
  globo.hidden=true; globo.innerHTML='';
  if(SEL){ SEL.classList.remove('obj-sel'); SEL=null; }
  VIVO=null;
}
/** Abre el globo sobre "ancla": el hilo de "ns" y, si "opciones", el campo para anotar ahí mismo. */
function abrir(ancla, ns, opciones, titulo){
  if(SEL) SEL.classList.remove('obj-sel');
  SEL=ancla; ancla.classList.add('obj-sel');
  var html='<button type="button" class="ng-cerrar" title="Cerrar" aria-label="Cerrar">✕</button>';
  if(titulo) html+='<div class="ng-titulo">'+esc(titulo)+'</div>';
  html+=ns.map(hiloHtml).join('');
  if(opciones && opciones.length){
    html+='<div class="ng-nueva">';
    if(opciones.length>1) html+='<div class="ng-opciones">'+opciones.map(function(o,i){ return '<label><input type="radio" name="ng-obj" value="'+i+'"'+(i===0?' checked':'')+'> '+esc(o.txt)+'</label>'; }).join('')+'</div>';
    else html+='<div class="ng-sobre">Nueva anotación sobre '+esc(opciones[0].txt)+'</div>';
    html+='<textarea aria-label="Nueva anotación" placeholder="Anota…"></textarea><div class="ng-botones"><button type="button" class="add" data-accion="anotar">Anotar</button></div></div>';
  }
  globo.innerHTML=html; globo.hidden=false;
  globo._opciones=opciones||[];
  posicionar(ancla);
  VIVO=function(){ if(!document.body.contains(ancla)) cerrar(); else posicionar(ancla); };
  var ta=globo.querySelector('.ng-nueva textarea'); if(ta && !ns.length) ta.focus();
}
function abrirFila(tr, td){
  var k=kDe(tr), f=filaDe(tr); if(k===null||f===null) return;
  var nombre=(celdasDato(tr)[0]||{textContent:''}).textContent.trim();
  var dice='la fila '+(f+1)+(nombre?' · '+nombre:'');
  var ops=[{txt:dice, obj:{tipo:'fila', tabla:k, fila:f}}];
  var campo=td && !td.classList.contains('nota-marca') ? campoDeCelda(td,k) : null;
  if(campo) ops.push({txt:'«'+etiqueta(k,campo)+'» de '+dice, obj:{tipo:'celda', tabla:k, fila:f, campo:campo}});
  abrir(tr, deFila(k,f), ops);
}
function abrirTotal(td){
  var k=tablaDe(td); if(k===null) return; var campo=td.getAttribute('data-total-field');
  abrir(td, deTotal(k,campo), [{txt:'el total de «'+etiqueta(k,campo)+'»', obj:{tipo:'agregado', tabla:k, campo:campo}}]);
}
function abrirKpi(sec){
  var i=arr(cuerpo.querySelectorAll('section.kpi')).indexOf(sec);
  var lab=sec.querySelector('.kpi-label');
  abrir(sec, deKpi(i), [{txt:'el indicador «'+(lab?lab.childNodes[0].textContent.trim():'')+'»', obj:{tipo:'agregado', kpi:i}}]);
}
var SELECCION=null;
function clicEnCuerpo(e){
  var t=e.target;
  if(t.closest('.nota-globo')) return;
  var cas=t.closest('input.sel-casilla'); if(cas){ var trc=cas.closest('tr[data-nkey]'); if(trc && SELECCION) SELECCION(e,trc); return; }
  if(t.closest('a,input,select,textarea,label,summary,.vt-group-toggle,.vt-th-label') && !t.closest('.nota-marca-btn')) return;
  var kpi=t.closest('section.kpi'); if(kpi){ abrirKpi(kpi); return; }
  var tot=t.closest('td.vt-total[data-total-field]'); if(tot){ abrirTotal(tot); return; }
  var pie=t.closest('tfoot tr'); if(pie){ var tt=pie.querySelector('td.vt-total[data-total-field].nota-esquina')||pie.querySelector('td.vt-total[data-total-field]'); if(tt) abrirTotal(tt); return; }
  var td=t.closest('td,th'); var tr=td && td.closest('tr[data-nkey]'); if(!tr) return;
  if(SELECCION && SELECCION(e, tr)) return;
  abrirFila(tr, td);
}
/* ── #77 · Varias filas: Shift + clic suma el rango, Ctrl/⌘ + clic suma o quita una, o casillas ── */
var SEL_K=null, SEL_F=[], ANCLA=null, CASILLAS=false;
var barraSel=document.createElement('div'); barraSel.className='sel-barra'; barraSel.hidden=true; barraSel.setAttribute('role','status');
document.body.appendChild(barraSel);
function trsDe(k){ return arr(cuerpo.querySelectorAll('tr[data-nkey]')).filter(function(tr){ return kDe(tr)===k; }); }
function pintarSel(){
  arr(cuerpo.querySelectorAll('tr[data-nkey]')).forEach(function(tr){
    var dentro=kDe(tr)===SEL_K && SEL_F.indexOf(filaDe(tr))>=0;
    tr.classList.toggle('sel-fila', dentro);
    if(CASILLAS){
      // La casilla va DENTRO de la primera celda de dato, no en una celda propia: el runtime de tabla
      // indexa encabezados y totales por posición (columnas ocultas de una jerarquía), y una celda
      // insertada al inicio correría esa cuenta.
      var td0=celdasDato(tr)[0], cb=td0 && td0.querySelector('input.sel-casilla');
      if(td0 && !cb){ cb=document.createElement('input'); cb.type='checkbox'; cb.className='sel-casilla'; cb.setAttribute('aria-label','Seleccionar la fila'); td0.insertBefore(cb, td0.firstChild); }
      if(cb) cb.checked=dentro;
    }
  });
  var n=SEL_F.length, activa=n>1 || (CASILLAS && n>0);
  // Lo elegido que un filtro dejó fuera de la vista se dice: la anotación lo incluiría igual.
  var presentes=SEL_K===null?[]:trsDe(SEL_K).map(filaDe);
  var ocultas=SEL_F.filter(function(f){ return presentes.indexOf(f)<0; }).length;
  cuerpo.classList.toggle('sel-activa', activa);
  barraSel.hidden=!activa;
  barraSel.innerHTML='<strong>'+n+(n===1?' fila seleccionada':' filas seleccionadas')+(ocultas?' ('+ocultas+(ocultas===1?' oculta':' ocultas')+' por un filtro)':'')+'</strong>'+
    '<button type="button" class="add" data-accion="sel-anotar">Anotar</button><button type="button" data-accion="sel-quitar">Quitar la selección</button>';
  if(obs) obs.takeRecords();
}
function quitarCasillas(){ arr(cuerpo.querySelectorAll('input.sel-casilla')).forEach(function(c){ c.remove(); }); if(obs) obs.takeRecords(); }
function elegir(k,f,modo){
  if(SEL_K!==k){ SEL_K=k; SEL_F=[]; ANCLA=null; }
  if(modo==='rango' && ANCLA!==null){
    var orden=trsDe(k).map(filaDe), a=orden.indexOf(ANCLA), b=orden.indexOf(f);
    if(a>=0 && b>=0){ orden.slice(Math.min(a,b), Math.max(a,b)+1).forEach(function(x){ if(SEL_F.indexOf(x)<0) SEL_F.push(x); }); }
  } else if(modo==='alternar'){
    var i=SEL_F.indexOf(f); if(i>=0) SEL_F.splice(i,1); else SEL_F.push(f);
  } else { SEL_F=[f]; }
  ANCLA=f;
  pintarSel();
}
function quitarSel(){ SEL_K=null; SEL_F=[]; ANCLA=null; pintarSel(); }
SELECCION=function(e, tr){
  var k=kDe(tr), f=filaDe(tr); if(k===null||f===null) return false;
  var casilla=e.target.closest('input.sel-casilla');
  if(casilla){ elegir(k,f,'alternar'); return true; }
  if(e.shiftKey){ cerrar(); elegir(k,f,ANCLA===null||SEL_K!==k?'uno':'rango'); return true; }
  if(e.ctrlKey||e.metaKey){ cerrar(); elegir(k,f,'alternar'); return true; }
  if(CASILLAS){ elegir(k,f,'alternar'); return true; }
  // Clic simple: la fila queda como ancla de un rango y se abre su globo.
  SEL_K=k; SEL_F=[f]; ANCLA=f; pintarSel();
  return false;
};
PINTAR_SEL=pintarSel;
cuerpo.addEventListener('mousedown', function(e){ if(e.shiftKey && e.target.closest('tr[data-nkey]')) e.preventDefault(); });
function nombreFila(k,f){ var tr=filaTr(k,f); return tr?(celdasDato(tr)[0]||{textContent:''}).textContent.trim():String(f+1); }
document.addEventListener('click', function(e){
  var b=e.target.closest && e.target.closest('[data-accion]'); if(!b) return;
  var acc=b.getAttribute('data-accion');
  if(acc==='sel-quitar'){ e.preventDefault(); quitarSel(); return; }
  if(acc==='sel-modo'){ e.preventDefault(); CASILLAS=!CASILLAS; b.classList.toggle('activo',CASILLAS); b.textContent=CASILLAS?'Dejar de seleccionar':'Seleccionar filas'; if(!CASILLAS){ quitarCasillas(); quitarSel(); } else pintarSel(); return; }
  if(acc==='sel-anotar'){
    e.preventDefault(); if(SEL_K===null || !SEL_F.length) return;
    var filas=SEL_F.slice().sort(function(a,b){ return a-b; });
    var enPantalla=trsDe(SEL_K).filter(function(tr){ return filas.indexOf(filaDe(tr))>=0; });
    var ancla=enPantalla[0]||cuerpo;
    var nombres=filas.slice(0,6).map(function(f){ return nombreFila(SEL_K,f); }).join(', ')+(filas.length>6?'…':'');
    var obj=filas.length>1?{tipo:'fila', tabla:SEL_K, fila:filas[0], filas:filas}:{tipo:'fila', tabla:SEL_K, fila:filas[0]};
    abrir(ancla, [], [{txt:(filas.length>1?filas.length+' filas':'la fila')+' · '+nombres, obj:obj}]);
    if(SEL){ SEL.classList.remove('obj-sel'); }
    return;
  }
});
cuerpo.addEventListener('click', clicEnCuerpo);
document.addEventListener('keydown', function(e){ if(e.key==='Escape') cerrar(); });
document.addEventListener('click', function(e){ if(!globo.hidden && !globo.contains(e.target) && !cuerpo.contains(e.target) && !e.target.closest('.ann-idx,.reporte-franja,.sel-barra')) cerrar(); });
/* ── Escribir: anotar, responder, editar, borrar ── */
function post(url, cuerpoJson, btn){
  if(btn) btn.disabled=true;
  cuerpoJson._csrf=CFG.csrf;
  return fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(cuerpoJson)})
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ if(!r.ok) throw new Error((j&&j.error)||'no se pudo guardar'); location.reload(); }); })
    .catch(function(err){ if(btn) btn.disabled=false; alert(err.message); });
}
function editor(nodo, inicial, rotulo, alGuardar){
  var cont=nodo.querySelector(':scope > .ng-editor'); if(cont){ cont.querySelector('textarea').focus(); return; }
  cont=document.createElement('div'); cont.className='ng-editor';
  cont.innerHTML='<textarea aria-label="'+esc(rotulo)+'"></textarea><div class="ng-botones"><button type="button" class="add">'+esc(rotulo)+'</button><button type="button" class="ng-cancelar">Cancelar</button></div>';
  cont.querySelector('textarea').value=inicial||'';
  nodo.appendChild(cont); cont.querySelector('textarea').focus();
  cont.querySelector('.ng-cancelar').addEventListener('click', function(){ cont.remove(); });
  cont.querySelector('.add').addEventListener('click', function(){ var tx=cont.querySelector('textarea').value.trim(); if(tx) alGuardar(tx, this); });
}
function porId(id){ return NOTAS.filter(function(n){ return n.id===id; })[0]; }
document.addEventListener('click', function(e){
  var b=e.target.closest && e.target.closest('[data-accion]'); if(!b) return;
  var acc=b.getAttribute('data-accion'), id=b.getAttribute('data-id'), nodo=b.closest('.ng-nota')||b.closest('.reporte-franja');
  if(acc==='anotar'){
    var cont=b.closest('.ng-nueva, .franja-nueva'); var tx=cont.querySelector('textarea').value.trim(); if(!tx) return;
    var obj={tipo:'impresion'};
    if(cont.classList.contains('ng-nueva')){ var ops=globo._opciones||[]; var r=cont.querySelector('input[name=ng-obj]:checked'); obj=(ops[r?parseInt(r.value,10):0]||{}).obj; }
    e.preventDefault(); post(CFG.url,{contenido:tx, objetivo:obj}, b); return;
  }
  if(acc==='responder'){ e.preventDefault(); editor(nodo,'','Responder',function(tx,btn){ post(CFG.url,{contenido:tx, parentId:id}, btn); }); return; }
  if(acc==='editar'){ e.preventDefault(); var n=porId(id); editor(nodo,n?n.contenido:'','Guardar',function(tx,btn){ post(CFG.url+'/'+encodeURIComponent(id)+'/editar',{contenido:tx}, btn); }); return; }
  if(acc==='borrar'){
    e.preventDefault(); var nb=porId(id); var fs=nb?filasDe(nb.obj).length:0;
    if(confirm(fs>1?'¿Borrar esta anotación de sus '+fs+' filas?':'¿Borrar esta anotación?')) post(CFG.url+'/'+encodeURIComponent(id)+'/borrar',{}, b);
    return;
  }
  if(acc==='ver'){ e.preventDefault(); var nv=porId(id); arr(cuerpo.querySelectorAll('.nota-luz')).forEach(function(tr){ tr.classList.remove('nota-luz'); }); iluminar(nv,true); var p=filaTr(nv.obj.tabla, Math.min.apply(null, filasDe(nv.obj))); if(p) p.scrollIntoView({block:'center'}); return; }
  if(acc==='anotar-reporte'){ e.preventDefault(); var fr=document.querySelector('.franja-nueva'); if(fr){ fr.hidden=false; fr.querySelector('textarea').focus(); } return; }
});
/* ── El índice de la bandeja: ir a lo anotado ── */
function irA(n){
  var o=n.obj; if(!o) return;
  if(o.tipo==='impresion'){ var it=document.querySelector('.reporte-franja .ng-nota[data-id="'+n.id+'"]')||document.querySelector('.reporte-franja'); if(it){ it.scrollIntoView({block:'center'}); it.classList.add('nota-luz-franja'); setTimeout(function(){ it.classList.remove('nota-luz-franja'); },1600); } return; }
  if(o.kpi!==undefined){ var sec=arr(cuerpo.querySelectorAll('section.kpi'))[o.kpi]; if(sec){ sec.scrollIntoView({block:'center'}); abrirKpi(sec); } return; }
  if(o.tipo==='agregado'){ var tbl=arr(cuerpo.querySelectorAll('table')).filter(function(t){ return tablaDe(t)===o.tabla; })[0]; var td=tbl&&tbl.querySelector('tfoot td.vt-total[data-total-field="'+o.campo+'"]'); if(td){ td.scrollIntoView({block:'center'}); abrirTotal(td); } return; }
  var f=Math.min.apply(null, filasDe(o)); var tr=filaTr(o.tabla,f);
  if(!tr) { alert('Esa fila no está a la vista: puede haber un filtro aplicado en la tabla.'); return; }
  tr.scrollIntoView({block:'center'});
  if(filasDe(o).length>1) iluminar(n,true);
  abrirFila(tr, o.tipo==='celda'?celdaDeCampo(tr,o.tabla,o.campo):null);
}
arr(document.querySelectorAll('a.ann-idx[data-nota]')).forEach(function(a){
  a.addEventListener('click', function(e){ e.preventDefault(); var n=porId(a.getAttribute('data-nota')); if(n) irA(n); });
});
})();`
