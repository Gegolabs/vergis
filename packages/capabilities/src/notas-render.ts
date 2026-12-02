// Superficie de COMENTARIOS Y ANOTACIONES dentro de un PI servido (vergis#84).
//
// En el PI vivo se COMENTA y se crea un REPORTE; no se anota. Desde CAP-238 las dos cosas viven donde
// las busca quien usa la bandeja, gobernadas por un único contexto que el server inyecta
// (`NotasRenderContext`):
//  1. «Crear reporte» — en el tab Vista, sección «Sacar una copia», junto al PDF y al CSV: congela la
//     vista actual tal como se ve, para anotarla en `/reportes/<id>`.
//  2. Comentarios — un tab propio, con el número de comentarios en la pestaña: el hilo del PI (la
//     conversación de todos sobre este PI), que se lee la primera vez que se abre el tab.
//
// La tabla del PI no lleva marcadores por fila ni acción por registro: el comentario es del PI.
// Nada de esto lee ni escribe dato de negocio: el motor jamás lee una nota.

import { escapeHtml } from './markdown'

/** Lo que la sección de la bandeja necesita saber para este render. */
export interface NotasRenderContext {
  /** `POST` — congela un reporte de la vista actual. */
  crearReporteUrl: string
  /** `POST` crea un comentario en el hilo del PI · `GET` lee el hilo. */
  comentariosUrl: string
  /** Dónde viven los reportes del usuario (el enlace de descubrimiento tras crear uno). */
  reportesUrl: string
  /** Cuántos comentarios tiene hoy el hilo del PI (la insignia). */
  comentarios?: number
  /** Token CSRF de la identidad del render. */
  csrf: string
  /** Recorte vigente: viaja en cada escritura para que el reporte congele LO QUE SE VE y el
   *  comentario registre su contexto de lectura. */
  page?: string
  ctx?: Record<string, string | string[]>
  /** Fecha del dato de la página servida (ISO): el comentario la guarda como contexto de lectura. */
  watermark?: string
}

/**
 * Llave de negocio de las filas de una tabla. Mira ya no la emite —el comentario es del PI, no de un
 * registro—; se conserva porque los reportes congelados con versiones anteriores la traen en su árbol
 * y su render no debe cambiar. No se dibuja marcador ni acción con ella.
 */
export interface TablaAncla {
  dataset: string
  /** Entidad gobernada normalizada (`schema.tabla`). */
  entity: string
  /** Columnas del dataset que componen la llave. */
  key: string[]
  display?: string
  /** Conteo heredado del árbol congelado; no se usa para dibujar nada. */
  comentarios: Record<string, { count: number; porCampo: Record<string, number> }>
}

/**
 * Llave canónica de una fila (columnas ordenadas, valores coercionados a texto). La usa el render de
 * los árboles congelados que todavía traen `ancla`.
 */
export function llaveCanonicaDeFila(row: Record<string, unknown>, key: string[]): string {
  const cols = [...key].sort()
  return `{${cols.map((k) => `${JSON.stringify(k)}:${JSON.stringify(row[k] == null ? '' : String(row[k]))}`).join(',')}}`
}

/** Número de comentarios saneado (la insignia nunca muestra algo que no sea un entero ≥ 0). */
function cuenta(comentarios: number): number {
  return Number.isFinite(comentarios) && comentarios > 0 ? Math.trunc(comentarios) : 0
}

/** «Crear reporte», con la línea que lo distingue de una descarga y el aviso de su resultado. */
export function renderNotasCrearReporte(): string {
  return (
    `<div class="tray-copia-op tray-copia-reporte">` +
    `<button type="button" class="notas-crear-reporte tray-copia-btn" title="Crear reporte: congela esta vista tal como se ve, para anotarla">Crear reporte</button>` +
    `<div class="tray-copia-hint">Queda congelado en Vergis: se anota y se comparte.</div>` +
    `<div class="notas-msg" role="status" aria-live="polite"></div>` +
    `</div>`
  )
}

/** La insignia del tab Comentarios: el número de comentarios del hilo del PI. */
export function renderNotasBadge(comentarios = 0): string {
  const n = cuenta(comentarios)
  return `<span class="notas-badge" aria-label="${n} comentario${n === 1 ? '' : 's'}">${n}</span>`
}

/** El panel del tab Comentarios: el hilo se pinta al abrir el tab (`NOTAS_RUNTIME_SOURCE`). */
export function renderNotasComentariosPanel(): string {
  return `<div class="faceta vt-notas-hilo"><div class="notas-hilo-pi"><div class="notas-vacia">Abre este tab para leer el hilo del PI.</div></div></div>`
}

export const NOTAS_CSS = `
.tray .notas-badge{display:inline-block;margin-left:5px;min-width:16px;padding:0 4px;border-radius:8px;background:var(--border,#e2e8f0);color:var(--fg,#1f2937);font-size:10.5px;line-height:16px;text-align:center;font-weight:600}
.tray .notas-msg{margin-top:6px;font-size:11.5px;color:var(--fg-dim,#64748b);line-height:1.45}
.tray .notas-msg:empty{display:none}
.tray .notas-msg a{color:var(--green,#2563eb)}
.tray .notas-hilo-pi{font-size:12.5px}
.tray .notas-hilo-pi .notas-lista{max-height:52vh;overflow:auto;margin:0 0 9px}
.tray .notas-hilo-pi .notas-item{padding:7px 0;border-top:1px solid var(--border,#e2e8f0)}
.tray .notas-hilo-pi .notas-item.resp{margin-left:16px}
.tray .notas-hilo-pi .notas-item:first-child{border-top:none}
.tray .notas-hilo-pi .notas-meta{font-size:10.5px;color:var(--fg-dim,#94a3b8);margin-bottom:2px}
.tray .notas-hilo-pi .notas-vacia{color:var(--fg-dim,#94a3b8)}
.tray .notas-hilo-pi .notas-acc{display:flex;gap:8px;margin-top:3px}
.tray .notas-hilo-pi .notas-acc button{padding:1px 6px;font-size:11px;border:none;background:none;color:var(--fg-dim,#94a3b8);cursor:pointer}
.tray .notas-hilo-pi textarea{width:100%;box-sizing:border-box;min-height:60px;background:var(--bg,#fff);color:var(--fg,#1f2937);border:1px solid var(--border,#e2e8f0);border-radius:7px;padding:7px 9px;font:inherit;font-size:12.5px;resize:vertical}
.tray .notas-hilo-pi .notas-actions{display:flex;gap:8px;margin-top:8px}
.tray .notas-hilo-pi .notas-enviar{background:var(--card,#f8fafc);color:var(--fg,#1f2937);border:1px solid var(--border,#e2e8f0);border-radius:7px;padding:7px 14px;font-size:12.5px;font-family:inherit;cursor:pointer}
.tray .notas-hilo-pi .notas-enviar:hover{border-color:var(--green,#2563eb);color:var(--green,#2563eb)}
.tray .notas-hilo-pi .notas-err{color:var(--red,#dc2626);font-size:11.5px}
`

/**
 * Runtime de la superficie. Lee el contexto de `script#vergis-notas` y cablea «Crear reporte» (tab
 * Vista) y el hilo del PI en su tab (leer, comentar, responder, editar y borrar lo propio).
 */
export const NOTAS_RUNTIME_SOURCE: string = `(function(){
var cfgEl=document.getElementById('vergis-notas'); if(!cfgEl) return;
var CFG=JSON.parse(cfgEl.textContent||'{}');
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function post(url, body){
  var payload={}; for(var k in body) payload[k]=body[k];
  payload._csrf=CFG.csrf; payload.page=CFG.page; payload.ctx=CFG.ctx; payload.watermark=CFG.watermark;
  return fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){
      if(!r.ok) throw new Error((j&&j.error)||('Error '+r.status));
      return j;
    }); });
}
function fecha(iso){ try{ return new Date(iso).toLocaleString('es-CL',{dateStyle:'short',timeStyle:'short'}); }catch(e){ return iso||''; } }
function dia(iso){ try{ return new Date(iso).toLocaleDateString('es-CL',{day:'2-digit',month:'2-digit'}).replace(/\\//g,'-'); }catch(e){ return iso||''; } }

var msg=document.querySelector('.tray .notas-msg');
function aviso(html){ if(msg) msg.innerHTML=html; }

// ── Crear reporte (tab Vista · «Sacar una copia») ───────────────────────────────────────────
var crear=document.querySelector('.tray .notas-crear-reporte');
if(crear) crear.addEventListener('click', function(){
  aviso('Congelando la vista…');
  post(CFG.crearReporteUrl,{}).then(function(j){
    aviso('Reporte creado. <a href="'+esc(CFG.reportesUrl)+'/'+esc(j.id)+'">Abrirlo para anotar</a> · <a href="'+esc(CFG.reportesUrl)+'">Mis reportes</a>');
  }).catch(function(e){ aviso('<span class="notas-err">No se pudo crear el reporte: '+esc(e.message)+'</span>'); });
});

// ── Comentarios (tab propio): el hilo del PI ────────────────────────────────────────────────
var hilo=document.querySelector('.tray .notas-hilo-pi'); if(!hilo) return;
var badges=document.querySelectorAll('.tray .notas-badge');
var yo=null;
function pintar(j){
  yo=j.yo||null;
  var notas=j.notas||[];
  Array.prototype.forEach.call(badges, function(b){ b.textContent=String(notas.length); });
  var porId={}; notas.forEach(function(n){ porId[n.id]=n; });
  var lista=notas.length ? notas.map(function(n){
    var ctx=n.watermark ? ' · escrito sobre el dato del '+esc(dia(n.watermark)) : '';
    var mio=yo && n.autor===yo;
    return '<div class="notas-item'+(n.parentId?' resp':'')+'" data-id="'+esc(n.id)+'"><div class="notas-meta">'+esc(n.autor)+' · '+esc(fecha(n.createdAt))+(n.editedAt?' · editado':'')+ctx+(n.page?' · vista '+esc(n.page):'')+'</div>'+
      esc(n.contenido||'(comentario retirado)')+
      '<div class="notas-acc"><button type="button" data-acc="responder">Responder</button>'+(mio?'<button type="button" data-acc="editar">Editar</button><button type="button" data-acc="borrar">Borrar</button>':'')+'</div></div>';
  }).join('') : '<div class="notas-vacia">Nadie ha comentado este PI todavía.</div>';
  hilo.innerHTML='<div class="notas-lista">'+lista+'</div>'+
    '<div class="notas-target"></div><textarea placeholder="Escribe un comentario sobre este PI…" aria-label="Comentario"></textarea>'+
    '<div class="notas-actions"><button type="button" class="notas-enviar">Comentar</button></div><div class="notas-err"></div>';
  var parentId=null;
  var target=hilo.querySelector('.notas-target');
  var err=hilo.querySelector('.notas-err');
  hilo.querySelector('.notas-enviar').addEventListener('click', function(){
    var ta=hilo.querySelector('textarea'); var texto=(ta.value||'').trim(); if(!texto) return;
    err.textContent='';
    post(CFG.comentariosUrl,{contenido:texto, parentId:parentId||undefined}).then(cargar).catch(function(e){ err.textContent=e.message; });
  });
  Array.prototype.forEach.call(hilo.querySelectorAll('.notas-item'), function(it){
    var id=it.getAttribute('data-id');
    Array.prototype.forEach.call(it.querySelectorAll('[data-acc]'), function(b){
      b.addEventListener('click', function(){
        var acc=b.getAttribute('data-acc');
        if(acc==='responder'){ parentId=id; target.textContent='Respondiendo a '+((porId[id]||{}).autor||''); hilo.querySelector('textarea').focus(); return; }
        if(acc==='borrar'){ if(!confirm('¿Borrar este comentario?')) return; post(CFG.comentariosUrl+'/'+encodeURIComponent(id)+'/borrar',{}).then(cargar).catch(function(e){ err.textContent=e.message; }); return; }
        if(acc==='editar'){ var t=prompt('Editar comentario', (porId[id]||{}).contenido||''); if(t==null||!t.trim()) return; post(CFG.comentariosUrl+'/'+encodeURIComponent(id)+'/editar',{contenido:t.trim()}).then(cargar).catch(function(e){ err.textContent=e.message; }); }
      });
    });
  });
}
function cargar(){
  return fetch(CFG.comentariosUrl,{headers:{accept:'application/json'}}).then(function(r){ return r.json(); })
    .then(pintar)
    .catch(function(){ hilo.innerHTML='<div class="notas-err">No se pudo leer el hilo del PI.</div>'; });
}
// El hilo se lee la PRIMERA vez que se abre el tab (no en cada carga de la página): leerlo es una
// consulta al almacén que la mayoría de las visitas no necesita.
var tab=document.getElementById('vergis-tt-comentarios'); var leido=false;
function abrir(){ if(leido) return; leido=true; hilo.innerHTML='<div class="notas-vacia">Cargando…</div>'; cargar(); }
if(tab){ tab.addEventListener('change', function(){ if(tab.checked) abrir(); }); if(tab.checked) abrir(); }
})();`
